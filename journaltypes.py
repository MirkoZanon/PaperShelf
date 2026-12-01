"""
journaltypes.py - find a journal's article types online and read their limits (words, figures, tables, references).

What goes out: the journal name the person typed (to OpenAlex, the public catalogue of journals) and the address of a public page
of the journal's own site, which is only read, as a browser would. Nothing about the person is sent. The result is a *proposal*:
the person checks and edits it before it is used, because journal pages differ a lot and a parser can be wrong.
"""
from __future__ import annotations

import ipaddress
import os
import re
import socket
from html.parser import HTMLParser
from urllib.parse import urljoin, urlparse

import requests

UA = "PaperShelf (local app; reads public journal pages)"
MAX_BYTES = 1_500_000


class JournalError(Exception):
    pass


def _check_url(url: str) -> str:
    u = urlparse(url.strip())
    if u.scheme not in ("http", "https") or not u.hostname:
        raise JournalError("Paste the web address of the page (it starts with https://).")
    if os.environ.get("PAPERSHELF_ALLOW_LOCAL") != "1":
        try:
            for fam, _t, _p, _c, sa in socket.getaddrinfo(u.hostname, None):
                ip = ipaddress.ip_address(sa[0])
                if ip.is_private or ip.is_loopback or ip.is_link_local or ip.is_reserved:
                    raise JournalError("That address is inside your own network: only public journal pages can be read.")
        except socket.gaierror:
            raise JournalError("That web address could not be found.")
    return u.geturl()


def fetch(url: str) -> tuple:
    url = _check_url(url)
    try:
        r = requests.get(url, headers={"User-Agent": UA, "Accept": "text/html,application/xhtml+xml"}, timeout=12, stream=True, allow_redirects=True)
    except requests.RequestException as exc:
        raise JournalError(f"The page could not be opened ({exc.__class__.__name__}).")
    if r.status_code != 200:
        raise JournalError(f"The site answered {r.status_code} (some publishers do not let programs read their pages: open it in your browser instead).")
    ct = r.headers.get("content-type", "")
    if "html" not in ct and "text" not in ct:
        raise JournalError("That address is not a web page.")
    body = b""
    for chunk in r.iter_content(65536):
        body += chunk
        if len(body) > MAX_BYTES:
            break
    r.close()
    enc = r.encoding or "utf-8"
    return body.decode(enc, errors="replace"), r.url


class _Page(HTMLParser):
    BLOCK = {"p", "div", "li", "br", "h1", "h2", "h3", "h4", "h5", "h6", "tr", "section", "article", "ul", "ol", "table", "dt", "dd"}

    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.out, self.links, self._skip, self._a = [], [], 0, None

    def handle_starttag(self, tag, attrs):
        if tag in ("script", "style", "noscript", "svg"):
            self._skip += 1
        elif tag in self.BLOCK:
            self.out.append("\n")
        elif tag in ("td", "th"):
            self.out.append(" | ")
        if tag == "a":
            self._a = [dict(attrs).get("href") or "", ""]

    def handle_endtag(self, tag):
        if tag in ("script", "style", "noscript", "svg"):
            self._skip = max(0, self._skip - 1)
        elif tag in self.BLOCK:
            self.out.append("\n")
        if tag == "a" and self._a:
            self.links.append((self._a[0], " ".join(self._a[1].split())))
            self._a = None

    def handle_data(self, data):
        if self._skip:
            return
        self.out.append(data)
        if self._a is not None:
            self._a[1] += data


def page_text(html: str, base: str = "") -> tuple:
    p = _Page()
    try:
        p.feed(html)
    except Exception:
        pass
    text = "".join(p.out)
    text = re.sub(r"[ \t  ]+", " ", text)
    text = re.sub(r"( ?\| ?)+", " | ", text)
    lines = [re.sub(r"^\s*\|\s*|\s*\|\s*$", "", l).strip() for l in text.split("\n")]
    links = [(urljoin(base, h), t) for h, t in p.links if h and not h.startswith(("#", "mailto:", "javascript:"))]
    return "\n".join(l for l in lines if l), links


def find_sources(name: str) -> list:
    """Journals called like this, from OpenAlex: name, publisher, home page."""
    name = " ".join((name or "").split())[:120]
    if len(name) < 3:
        return []
    try:
        r = requests.get("https://api.openalex.org/sources", params={"search": name, "per-page": 6, "filter": "type:journal"},
                         headers={"User-Agent": UA}, timeout=12)
    except requests.RequestException as exc:
        raise JournalError(f"The journal catalogue (OpenAlex) could not be reached ({exc.__class__.__name__}).")
    if r.status_code != 200:
        raise JournalError(f"The journal catalogue answered {r.status_code}.")
    out = []
    for s in (r.json().get("results") or []):
        if s.get("homepage_url") or s.get("display_name"):
            out.append({"name": s.get("display_name") or "", "publisher": s.get("host_organization_name") or "", "url": s.get("homepage_url") or "",
                        "issn": s.get("issn_l") or ""})
    return out


_SCORES = [(r"article[- ]?types?|types? of (article|paper|manuscript)|manuscript types?|content types?", 12),
           (r"instructions? (for|to) authors?|author guidelines?|guide for authors?|information for authors?", 8),
           (r"for[- ]authors?|submission guidelines?|submit (a |your )?(manuscript|paper|article)|author (center|centre|hub|resources?)", 4),
           (r"guidelines?|submit|publish with us|preparing", 1)]


def candidate_pages(home: str) -> list:
    """The pages of the journal's site most likely to describe the article types, best first."""
    html, final = fetch(home)
    _t, links = page_text(html, final)
    host = urlparse(final).hostname or ""
    seen, scored = set(), []
    for href, txt in links:
        u = urlparse(href)
        if u.scheme not in ("http", "https") or href in seen:
            continue
        seen.add(href)
        hay = (txt + " " + u.path).lower()
        s = sum(w for pat, w in _SCORES if re.search(pat, hay))
        if s and (u.hostname or "").split(".")[-2:] == host.split(".")[-2:]:
            scored.append((s, href, txt or u.path))
    scored.sort(key=lambda x: -x[0])
    return [{"url": h, "title": t[:90]} for _s, h, t in scored[:6]]


_TYPE = re.compile(r"^(original (research|article|investigation|paper)|research (article|paper|report|letter)|(regular |full |original )?(article|paper)s?|"
                   r"(systematic |narrative |mini[- ]?|short |brief |rapid )?reviews?( article)?|meta[- ]?analys[ie]s|(brief|short|rapid) (research )?(report|communication|article|paper)s?|"
                   r"communications?|letters?( to the editor)?|perspectives?|opinions?|(general )?commentar(y|ies)|viewpoints?|editorials?|case (reports?|studies|series)|"
                   r"data (reports?|descriptors?|notes?|papers?)|(technical|methods?|software|resource|tools?|methodology) ?(notes?|articles?|reports?|papers?)?|"
                   r"hypothesis( and theory)?|(study )?protocols?|registered reports?|clinical trials?|corrections?|concept(ual)? (paper|analysis)|policy (and practice )?reviews?|"
                   r"short communications?|rapid communications?|research notes?)\b", re.I)
_N = r"(\d{1,3}(?:[, \.]\d{3})+|\d{2,6})"


def _num(s: str) -> int:
    return int(re.sub(r"[^\d]", "", s))


def _limits(w: str) -> dict:
    out = {}
    a = re.search(r"abstract[^.|\n]{0,50}?" + _N + r"\s*words?", w, re.I) or re.search(_N + r"[- ]words?\s+abstract", w, re.I)
    if a:
        out["abs"] = _num(a.group(1))
        w = w[:a.start()] + " " + w[a.end():]
    m = re.search(_N + r"\s*(?:[-–—]|to)\s*" + _N + r"\s*words?", w, re.I)      # 3,000–5,000 words: the upper limit
    if m:
        out["words"] = _num(m.group(2))
    else:
        m = re.search(_N + r"\s*\+?\s*words?", w, re.I)
        if m:
            out["words"] = _num(m.group(1))
    m = re.search(r"(\d{1,2})\s*(?:figures?|figs?\.?|display items|illustrations|images)", w, re.I)
    if m:
        out["figs"] = int(m.group(1))
    m = re.search(r"(\d{1,2})\s*tables?", w, re.I)
    if m:
        out["tabs"] = int(m.group(1))
    m = re.search(r"(\d{1,3})\s*(?:references|citations)", w, re.I) or re.search(r"references?[^.|\n]{0,25}?(?:up to|max(?:imum)?|limit(?:ed)? to)\s*(\d{1,3})", w, re.I)
    if m:
        out["refs"] = int(m.group(1))
    if "words" in out and not 100 <= out["words"] <= 40000:
        del out["words"]
    return out


def guess_base(name: str) -> str:
    n = name.lower()
    for pat, b in ((r"mini|short review|brief review", "minireview"), (r"review|meta|systematic|overview", "review"), (r"perspective|opinion|viewpoint|comment", "perspective"),
                   (r"editorial", "editorial"), (r"case", "case"), (r"brief|short|letter|communication|rapid|note", "short"),
                   (r"method|technical|protocol|resource|tool|software|data", "methods")):
        if re.search(pat, n):
            return b
    return "article"


def parse_types(text: str) -> list:
    """Article types with their limits, from the text of a journal page (a proposal to be checked by the person)."""
    lines = [l.strip() for l in (text or "").split("\n") if l.strip()]
    out, seen = [], set()
    for i, l in enumerate(lines):
        first = l.split("|")[0].strip() if "|" in l else l
        if len(first) > 70 or not _TYPE.match(first):
            continue
        if "|" in l:
            w = l
        else:
            w = l
            for nxt in lines[i + 1:i + 6]:
                nf = nxt.split("|")[0].strip()
                if len(nf) <= 70 and _TYPE.match(nf):
                    break
                w += " " + nxt
        lim = _limits(w)
        key = re.sub(r"[^a-z]+", " ", first.lower()).strip()
        if lim and key not in seen:
            seen.add(key)
            out.append({"name": first.strip(" :–-|")[:70], "base": guess_base(first), **lim})
    return out[:40]
