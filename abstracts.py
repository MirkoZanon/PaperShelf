"""
abstracts.py - find the abstract (the summary text) of papers that don't have one.

Where it looks, in order:
  1. arXiv (for preprints)
  2. Europe PMC (it includes PubMed), Crossref, OpenAlex, Semantic Scholar: many papers with one request each
  3. for papers without DOI, arXiv ID or PubMed ID: Europe PMC and OpenAlex by title (same title, year and first author)
  4. the publisher's page, when it states the abstract
  5. the PDF saved on this computer, read here

Only the identifier of a paper is sent (DOI, arXiv ID or PubMed ID), or its title if it has none.
"""
from __future__ import annotations

import html
import logging
import re
import time
import xml.etree.ElementTree as ET
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from urllib.parse import quote

import requests

import metadata
from metadata import MetadataError, NetworkError, http_get

log = logging.getLogger("papershelf")

BATCH = 25                 # papers looked up together
MIN_CHARS = 80             # anything shorter is not an abstract
MAX_CHARS = 12000
FROM_PDF = "the PDF"
EPMC = "https://www.ebi.ac.uk/europepmc/webservices/rest/search"

_HEADING = re.compile(r"<(jats:title|title|h[1-6])\b[^>]*>(.*?)</\1\s*>", re.I | re.S)
_INLINE = re.compile(r"</?(?:jats:)?(?:i|b|em|strong|sub|sup|u|sc|italic|bold|underline|span)\b[^<>]*>", re.I)
_TAG = re.compile(r"</?[a-z][^<>]*>", re.I)
_LEAD = re.compile(r"^(?i:(?:graphical |structured )?abstract|summary)(?:\s*[:.\-–—]\s*|\s+(?=[A-Z0-9“\"]))")
_JUNK = re.compile(r"^(?:no abstract|abstract (?:is )?not available|not available|n/a\b|this article has no abstract|"
                   r"an abstract is not available|click (?:here|to)\b|download)", re.I)


class Offline(Exception):
    """None of the services could be reached: try again later."""


def clean(s) -> str:
    """Plain text of an abstract, or '' when it isn't one. The headings of its sections stay ("Methods: …")."""
    s = str(s or "")

    def heading(m):
        t = " ".join(_TAG.sub("", m.group(2)).split()).rstrip(" :.")
        return f" {t}: " if t and t.lower() not in ("abstract", "summary") else " "

    for _ in range(2):      # some records hold escaped tags: &lt;i&gt;
        s = html.unescape(_TAG.sub(" ", _INLINE.sub("", _HEADING.sub(heading, s))))
    s = _LEAD.sub("", " ".join(s.split())).strip()
    if len(s) < MIN_CHARS or _JUNK.match(s):
        return ""
    return s[:MAX_CHARS]


# --------------------------------------------------------------------------- #
# Identifiers of a paper
# --------------------------------------------------------------------------- #
def arxiv_of(p: dict) -> str:
    aid = (p.get("arxiv_id") or "").strip()
    if not aid:
        m = metadata.ARXIV_DOI_RE.match((p.get("doi") or "").strip())
        aid = m.group(1) if m else ""
    return re.sub(r"v\d+$", "", aid)


def doi_of(p: dict) -> str:
    d = (p.get("doi") or "").strip().lower()
    return "" if not d.startswith("10.") or metadata.ARXIV_DOI_RE.match(d) or re.search(r'[\s"]', d) else d


def pmid_of(p: dict) -> str:
    m = metadata.PMID_URL_RE.search(p.get("url") or "")
    return m.group(1) if m else ""


def _searchable(p: dict) -> bool:
    """A title long enough to be recognised without doubt."""
    return len(metadata._norm(p.get("title")).split()) >= 4


def _json(send):
    """The JSON a service answers. Raises NetworkError when it is broken, or still busy after a moment."""
    r = send()
    if r.status_code == 429:
        time.sleep(3)
        r = send()
    if r.status_code == 429 or r.status_code >= 500:
        raise NetworkError(f"{metadata._host(r.url)} answered HTTP {r.status_code}")
    if r.status_code != 200:
        return {}
    try:
        return r.json() or {}
    except ValueError:
        return {}


# --------------------------------------------------------------------------- #
# Many papers with one request: each returns {paper id: raw text}
# --------------------------------------------------------------------------- #
_ATOM = {"a": "http://www.w3.org/2005/Atom"}


def _arxiv(papers, email):
    ids = {arxiv_of(p): p["id"] for p in papers if arxiv_of(p)}
    if not ids:
        return None
    r = http_get("https://export.arxiv.org/api/query", params={"id_list": ",".join(ids), "max_results": len(ids)},
                 accept="application/atom+xml")
    if r.status_code != 200:
        raise NetworkError(f"arXiv answered HTTP {r.status_code}")
    out = {}
    try:
        entries = ET.fromstring(r.content).findall("a:entry", _ATOM)
    except ET.ParseError:
        return {}
    for e in entries:
        aid = re.sub(r"v\d+$", "", (e.findtext("a:id", "", _ATOM) or "").rpartition("/abs/")[2])
        if aid in ids:
            out[ids[aid]] = e.findtext("a:summary", "", _ATOM)
    return out


def _europepmc(papers, email):
    dois = {doi_of(p): p["id"] for p in papers if doi_of(p)}
    pmids = {pmid_of(p): p["id"] for p in papers if pmid_of(p) and not doi_of(p)}
    if not dois and not pmids:
        return None
    q = [f'DOI:"{d}"' for d in dois] + [f"(EXT_ID:{x} AND SRC:MED)" for x in pmids]
    d = _json(lambda: http_get(EPMC, params={"query": " OR ".join(q), "format": "json", "resultType": "core", "pageSize": 100}))
    out = {}
    for w in (d.get("resultList") or {}).get("result") or []:
        pid = dois.get((w.get("doi") or "").lower()) or pmids.get(str(w.get("pmid") or ""))
        if pid and w.get("abstractText") and pid not in out:
            out[pid] = w["abstractText"]
    return out


def _filterable(papers) -> dict:
    return {doi_of(p): p["id"] for p in papers if doi_of(p) and not re.search(r"[,|]", doi_of(p))}   # these separate the values of a filter


def _crossref(papers, email):
    dois = _filterable(papers)
    if not dois:
        return None
    d = _json(lambda: http_get("https://api.crossref.org/works", params={"filter": ",".join(f"doi:{x}" for x in dois),
                                                                 "select": "DOI,abstract", "rows": len(dois)}))
    return {dois[w["DOI"].lower()]: w["abstract"] for w in (d.get("message") or {}).get("items") or []
            if w.get("abstract") and (w.get("DOI") or "").lower() in dois}


def _openalex(papers, email):
    dois = _filterable(papers)
    if not dois:
        return None
    d = _json(lambda: http_get("https://api.openalex.org/works", params={"filter": "doi:" + "|".join(dois), "per-page": 50,
                                                                 "select": "id,doi,abstract_inverted_index"}))
    out = {}
    for w in d.get("results") or []:
        pid = dois.get(re.sub(r"^https?://doi\.org/", "", (w.get("doi") or "").lower()))
        if pid and w.get("abstract_inverted_index"):
            out[pid] = metadata.inverted_to_text(w["abstract_inverted_index"])
    return out


def _semanticscholar(papers, email):
    want = [(p["id"], "DOI:" + doi_of(p) if doi_of(p) else "ARXIV:" + arxiv_of(p) if arxiv_of(p) else "PMID:" + pmid_of(p))
            for p in papers if doi_of(p) or arxiv_of(p) or pmid_of(p)]
    if not want:
        return None

    def send():
        try:
            return requests.post("https://api.semanticscholar.org/graph/v1/paper/batch", params={"fields": "abstract"},
                                 json={"ids": [k for _, k in want]}, headers=metadata._api_headers(), timeout=metadata.TIMEOUT)
        except requests.exceptions.RequestException as exc:
            raise NetworkError(f"Could not reach Semantic Scholar ({exc.__class__.__name__})") from exc

    d = _json(send)
    return {pid: w["abstract"] for (pid, _), w in zip(want, d if isinstance(d, list) else []) if w and w.get("abstract")}


MANY = [("arXiv", _arxiv), ("Europe PMC", _europepmc), ("Crossref", _crossref), ("OpenAlex", _openalex),
        ("Semantic Scholar", _semanticscholar)]


# --------------------------------------------------------------------------- #
# One paper at a time: each returns the raw text or ''
# --------------------------------------------------------------------------- #
def _same_paper(p: dict, title, year, authors: str) -> bool:
    if metadata._norm(metadata.clean_text(title, "")) != metadata._norm(p.get("title")):
        return False
    try:
        if p.get("year") and year and abs(int(p["year"]) - int(year)) > 1:
            return False
    except (TypeError, ValueError):
        return False
    first = (p.get("authors") or [{}])[0]
    fam = metadata._norm(first.get("family") if isinstance(first, dict) else str(first))
    return not fam or not authors or fam in metadata._norm(authors)


def _by_title(p: dict, email: str) -> tuple[str, str]:
    words = metadata._norm(p["title"])
    d = _json(lambda: http_get(EPMC, params={"query": f'TITLE:"{words}"', "format": "json", "resultType": "core", "pageSize": 5}))
    for w in (d.get("resultList") or {}).get("result") or []:
        if w.get("abstractText") and _same_paper(p, w.get("title"), w.get("pubYear"), w.get("authorString") or ""):
            return w["abstractText"], "Europe PMC"
    d = _json(lambda: http_get("https://api.openalex.org/works", params={
        "filter": f"title.search:{words}", "per-page": 5, "select": "id,display_name,publication_year,authorships,abstract_inverted_index"}))
    for w in d.get("results") or []:
        names = " ".join((a.get("author") or {}).get("display_name") or "" for a in w.get("authorships") or [])
        if w.get("abstract_inverted_index") and _same_paper(p, w.get("display_name"), w.get("publication_year"), names):
            return metadata.inverted_to_text(w["abstract_inverted_index"]), "OpenAlex"
    return "", ""


def _from_page(p: dict) -> str:
    """The abstract stated in the publisher's page. A general description or a text cut short doesn't count."""
    r = http_get(f"https://doi.org/{quote(p['doi'].strip(), safe='/:;()')}", browser=True, timeout=20)
    if r.status_code != 200 or "html" not in (r.headers.get("Content-Type") or "").lower():
        return ""
    meta = metadata.parse_meta(r.text).meta
    for key, least in (("citation_abstract", MIN_CHARS), ("dcterms.abstract", MIN_CHARS), ("dc.description", 300)):
        for v in meta.get(key, []):
            t = clean(v)
            if len(t) >= least and not t.endswith(("...", "…")):
                return t
    return ""


def _from_pdf(p: dict) -> str:
    path = p.get("pdf_path") or ""
    if not path or not Path(path).is_file():
        return ""
    return metadata.pdf_profile(Path(path).read_bytes())["abstract"]


def _one(p: dict, email: str) -> tuple[str, str]:
    if doi_of(p):
        steps = [lambda: (_from_page(p), "the publisher's page")]
    elif not arxiv_of(p) and not pmid_of(p) and _searchable(p):
        steps = [lambda: _by_title(p, email)]
    else:
        steps = []
    for step in steps + [lambda: (_from_pdf(p), FROM_PDF)]:
        try:
            text, source = step()
        except MetadataError:
            continue
        except Exception as exc:  # noqa: BLE001 - an odd page or PDF must not stop the others
            log.warning("abstracts: paper %s: %s", p.get("id"), exc)
            continue
        text = clean(text)
        if text:
            return text, source
    return "", ""


# --------------------------------------------------------------------------- #
def find(papers: list[dict], email: str, tell) -> list[str]:
    """Look for the abstracts of up to BATCH papers.

    tell(paper, abstract, where it was found) is called once for each paper, as soon as it is known; the abstract
    is '' when there is none. Returns the services that did not answer. Raises Offline when none could be reached."""
    left, silent, asked = list(papers), [], 0
    for name, ask in MANY:
        try:
            got = ask(left, email) if left else None
        except MetadataError as exc:
            log.info("abstracts: %s", exc)
            asked += 1
            silent.append(name)
            continue
        if got is None:     # nothing to ask this service
            continue
        asked += 1
        still = []
        for p in left:
            text = clean(got.get(p["id"]))
            if text:
                tell(p, text, name)
            else:
                still.append(p)
        left = still
    if asked and len(silent) == asked:
        raise Offline()
    if left:
        with ThreadPoolExecutor(4) as pool:
            for p, (text, source) in zip(left, pool.map(lambda x: _one(x, email), left)):
                tell(p, text, source)
    return silent
