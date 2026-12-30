"""cv.py - the scientific CV of the researcher marked "me" in the Researchers tab.

* A CV is plain JSON (header, photo, ordered sections, design options); several copies can exist,
  each with its own style.
* new_from_profile(): a first CV filled from the ORCID / OpenAlex profile (positions, education,
  funding, awards, memberships, publications, keywords).
* suggestions(): what changed in the profile since the CV was written (new affiliation, new papers,
  new grants...) and which usual sections of a scientific CV are missing or empty.
* parse_file(): reads a CV from PDF, Word (.docx), OpenDocument (.odt), LaTeX, Europass (XML, or the
  XML that Europass embeds in its PDFs), JSON Resume, Markdown or plain text. Ordinary code with fixed
  rules (headings, dates, e-mail and ORCID patterns): no AI and nothing is sent anywhere.
* render_html() / render_text() / render_markdown() / render_latex() / docx_bytes() / pdf_bytes():
  the exports. The PDF is printed by the Chrome / Edge / Brave already on the computer (headless);
  without one the page is opened in the print dialog instead.
"""
from __future__ import annotations

import base64
import html as H
import io
import json
import os
import re
import subprocess
import sys
import tempfile
import unicodedata
import uuid
import zipfile
from datetime import date, datetime
from pathlib import Path
from xml.etree import ElementTree as ET

esc = H.escape

# --------------------------------------------------------------------------- #
# Sections
# --------------------------------------------------------------------------- #
# kind: entries (dated items) | text (a paragraph) | tags (comma list) | pubs | metrics
SECTION_TYPES = {
    "summary":      {"title": "Research profile", "kind": "text", "rec": True,
                     "hint": "Three or four lines on your field, methods and main results: the first thing a committee reads."},
    "interests":    {"title": "Research interests", "kind": "tags", "rec": True,
                     "hint": "Keywords of your research, separated by commas."},
    "positions":    {"title": "Academic positions", "kind": "entries", "rec": True,
                     "hint": "Current and previous appointments, most recent first, including visiting positions."},
    "education":    {"title": "Education", "kind": "entries", "rec": True,
                     "hint": "Degrees with institution, year, thesis title and supervisor."},
    "grants":       {"title": "Grants & funding", "kind": "entries", "rec": True,
                     "hint": "Grants, fellowships and funded projects: funder, amount, your role (PI, co-PI…)."},
    "awards":       {"title": "Awards & honours", "kind": "entries", "rec": True,
                     "hint": "Prizes, distinctions, travel awards, best-poster awards."},
    "publications": {"title": "Publications", "kind": "pubs", "rec": True,
                     "hint": "Taken from your profile and kept up to date, or typed by hand."},
    "metrics":      {"title": "Bibliometrics", "kind": "metrics", "rec": False,
                     "hint": "h-index, citations and number of papers from OpenAlex, updated with the profile."},
    "talks":        {"title": "Invited talks & conferences", "kind": "entries", "rec": True,
                     "hint": "Invited talks, seminars, oral and poster presentations."},
    "teaching":     {"title": "Teaching", "kind": "entries", "rec": True,
                     "hint": "Courses taught or assisted, lectures, workshops (with hours and level)."},
    "supervision":  {"title": "Supervision & mentoring", "kind": "entries", "rec": True,
                     "hint": "PhD, master and bachelor students you supervised or co-supervised."},
    "service":      {"title": "Academic service", "kind": "entries", "rec": True,
                     "hint": "Peer review (journals), editorial boards, committees, organisation of meetings."},
    "collaborations": {"title": "Research collaborations", "kind": "entries", "rec": False,
                     "hint": "Collaborators and groups you work with (name, institution, country)."},
    "training":     {"title": "Advanced training", "kind": "entries", "rec": False,
                     "hint": "Summer schools, advanced courses and workshops you attended."},
    "memberships":  {"title": "Professional memberships", "kind": "entries", "rec": False,
                     "hint": "Societies and networks you belong to."},
    "outreach":     {"title": "Outreach", "kind": "entries", "rec": False,
                     "hint": "Public talks, media, science communication."},
    "skills":       {"title": "Skills", "kind": "entries", "rec": True,
                     "hint": "Techniques, methods and software, grouped (e.g. “Programming: Python, MATLAB”)."},
    "languages":    {"title": "Languages", "kind": "entries", "rec": True,
                     "hint": "Each language with its level (native, C1, B2…)."},
    "references":   {"title": "References", "kind": "entries", "rec": False,
                     "hint": "Referees with title, institution and e-mail, or “Available on request”."},
    "custom":       {"title": "Other", "kind": "entries", "rec": False, "hint": "Anything else."},
}
ORDER = ["summary", "interests", "positions", "education", "training", "grants", "awards", "metrics", "publications", "talks",
         "teaching", "supervision", "service", "collaborations", "memberships", "outreach", "skills", "languages", "references", "custom"]
SIDEBAR_TYPES = {"interests", "skills", "languages", "metrics", "memberships", "references"}

# headings as written in CVs (English, Italian, French, German, Spanish, Portuguese) -> type
HEADINGS = [
    ("summary", r"(research )?(profile|summary|statement|overview|about me|biography|bio)|personal statement|profilo( professionale| scientifico| di ricerca)?|sommario|presentazione|r[ée]sum[ée]|profil|perfil|zusammenfassung|resumen"),
    ("interests", r"(research )?interests?|areas? of (research|expertise|interest)|expertise|keywords|interessi( di ricerca)?|ambiti di ricerca|th[èe]mes de recherche|forschungsinteressen|intereses"),
    ("positions", r"(academic |research |professional )?(positions?|appointments?|employment|experience|career|work experience|professional experience|research experience)( history)?|esperienz[ae]( lavorativ[ae]| professional[ei]| di ricerca)?|posizioni( accademiche)?|incarichi|carriera|exp[ée]riences?( professionnelles?)?|berufserfahrung|experiencia( laboral| profesional)?|experi[eê]ncia"),
    ("education", r"education(al background)?|academic (background|training|qualifications)|qualifications|degrees|education and training|istruzione( e formazione)?|formazione|titoli di studio|formation|ausbildung|studium|formaci[oó]n|educaci[oó]n|forma[cç][aã]o"),
    ("grants", r"(research )?(grants?|funding|fellowships?)( (and|&) (fellowships|awards|funding))?|funded projects|finanziamenti|progetti( finanziati)?|borse( di studio)?|financements?|drittmittel|f[öo]rderungen|financiaci[oó]n|becas"),
    ("awards", r"(awards?|honou?rs?|prizes?|distinctions?)( (and|&) (honou?rs?|awards?|prizes))?|premi( e riconoscimenti)?|riconoscimenti|prix|distinctions|auszeichnungen|preise|premios|pr[eê]mios"),
    ("publications", r"(selected |peer[- ]reviewed |refereed |journal )?publications?( list)?|(list of )?(papers|articles)|bibliography|pubblicazioni( scientifiche)?|elenco (delle )?pubblicazioni|publikationen|publicaciones|publica[cç][oõ]es"),
    ("metrics", r"bibliometrics?|(citation )?metrics|indicatori bibliometrici|bibliometria"),
    ("talks", r"(invited )?(talks?|presentations?|lectures|seminars)|conferences?( (presentations|contributions|talks|attended))?|(oral|poster) presentations|contributions to conferences|relazioni|presentazioni|comunicazioni|congressi|convegni|conf[ée]rences|vortr[äa]ge|ponencias|congresos"),
    ("teaching", r"teaching( experience| activities)?|courses taught|didattica|attivit[àa] didattica|insegnamento|enseignement|lehre|lehrt[äa]tigkeit|docencia|ensino"),
    ("supervision", r"(student )?(supervision|mentoring|mentorship)|supervised students|students supervised|tutorship|supervisione|tutoraggio|relatore|encadrement|betreuung|direcci[oó]n de tesis"),
    ("service", r"(academic |professional |scientific )?service|peer[- ]review(ing| activity)?|reviewer( for| activity)?|editorial (activities|boards?|work)|committees?|organi[sz]ation of (meetings|conferences|events)|attivit[àa] (di revisione|editoriale|di servizio)|revisore|incarichi istituzionali|services?|gutachtert[äa]tigkeit"),
    ("collaborations", r"(research |scientific |international )?collaborations?|collaborators|network|collaborazioni( scientifiche)?|kooperationen|colaboraciones"),
    ("training", r"(advanced |further |additional |professional )?training|summer schools?|schools and workshops|courses attended|formazione (avanzata|complementare)|corsi( di formazione)?|weiterbildung"),
    ("memberships", r"(professional )?(memberships?|affiliations|societies)|membership (of|in) (societies|associations)|associazioni|societ[àa] scientifiche|appartenenza|adh[ée]sions|mitgliedschaften|membres[ií]as"),
    ("outreach", r"outreach|public engagement|science communication|media|divulgazione|terza missione|vulgarisation|[öo]ffentlichkeitsarbeit|divulgaci[oó]n"),
    ("skills", r"(technical |research |computer |digital |personal |other )?(skills|competences|competencies|expertise and skills)|methods|techniques|software|competenze( tecniche| informatiche| digitali| personali)?|capacit[àa]|comp[ée]tences|kenntnisse|f[äa]higkeiten|habilidades|competencias"),
    ("languages", r"languages?( skills)?|language competences|mother tongue|lingue( straniere)?|lingua madre|madrelingua|langues|sprachen|sprachkenntnisse|idiomas|l[ií]nguas"),
    ("references", r"references|referees|letters of reference|referenze|r[ée]f[ée]rences|referenzen|referencias"),
]
_HEAD_RES = [(t, re.compile(rf"^(?:\d+[.)]?\s*)?(?:{rx})\s*:?$", re.I)) for t, rx in HEADINGS]
IGNORE_HEADINGS = re.compile(r"^(curriculum vitae( et studiorum)?|cv|resume|r[ée]sum[ée]|personal (information|details|data)|"
                             r"contact( details| information)?|informazioni personali|dati personali|contatti|"
                             r"informations personnelles|pers[öo]nliche (daten|angaben)|datos personales)\s*:?$", re.I)

STYLES = [
    {"id": "papershelf", "name": "PaperShelf", "note": "clean and modern, the default"},
    {"id": "classic", "name": "Classic", "note": "traditional academic, serif"},
    {"id": "sidebar", "name": "Two columns", "note": "side column for contacts, skills and languages"},
    {"id": "europass", "name": "Europass layout", "note": "labels on the left, as in the European format"},
    {"id": "compact", "name": "Compact", "note": "dense, for long publication lists"},
    {"id": "original", "name": "Like the original", "note": "fonts, sizes and colours of the file you imported"},
]
STYLE_IDS = {s["id"] for s in STYLES}
ACCENTS = ["#2e7d55", "#0e7c80", "#2f62d0", "#1f3a68", "#6a4fd1", "#8b2e3c", "#c25a1c", "#3a3f47"]
PUB_CATS = ["article", "preprint", "conference", "book", "abstract", "thesis", "data", "other"]
PAPER_CATS = ["article", "preprint", "conference", "book", "thesis"]   # "only papers": no abstracts, posters, data or other
PUB_LABELS = {"article": "Journal articles", "preprint": "Preprints", "conference": "Conference papers",
              "abstract": "Abstracts & posters", "book": "Books & chapters", "thesis": "Theses", "data": "Data & software",
              "other": "Other"}
MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"]


def _id() -> str:
    return uuid.uuid4().hex[:10]


def _now() -> str:
    return datetime.now().isoformat(timespec="seconds")


def section(typ: str, title: str = "", **kw) -> dict:
    s = {"id": _id(), "type": typ if typ in SECTION_TYPES else "custom",
         "title": title or SECTION_TYPES.get(typ, SECTION_TYPES["custom"])["title"], "hidden": False, "items": [], "text": ""}
    if typ == "publications":
        s["pubs"] = {"source": "curated", "cats": ["article", "preprint", "conference", "book"], "group": True,
                     "only_selected": False, "selected": [], "style": "apa", "numbered": True, "highlight": True,
                     "roles": "first", "max": 0, "excluded": [], "papers_only": False, "order": [], "group_order": [], "sort": "newest"}
    if typ == "metrics":
        s["metrics"] = ["works_count", "cited_by_count", "h_index", "i10_index"]
    s.update(kw)
    return s


def item(**kw) -> dict:
    it = {"id": _id(), "start": "", "end": "", "title": "", "org": "", "location": "", "description": "", "url": ""}
    it.update({k: ("" if v is None else v) for k, v in kw.items()})
    return it


def blank(name: str = "My CV") -> dict:
    return {
        "version": 1, "name": name, "style": "papershelf", "accent": ACCENTS[0], "font": "", "lang": "en",
        "options": {"photo": True, "photo_shape": "round", "page_numbers": True, "updated": True, "links": True},
        "header": {"name": "", "title": "", "affiliation": "", "email": "", "phone": "", "website": "", "address": "",
                   "orcid": "", "github": "", "scholar": "", "linkedin": "", "extra": ""},
        "photo": {"source": "none", "data": ""},
        "sections": [], "footnote": "", "origin": {"format": "manual"}, "pubs_list": {}, "pubs_skipped": [], "dismissed": [], "pubs_known": [], "look": {}, "tex": {},
        "created": _now(), "updated": _now(),
    }


# --------------------------------------------------------------------------- #
# From the profile
# --------------------------------------------------------------------------- #
COUNTRIES = {"IT": "Italy", "FR": "France", "DE": "Germany", "ES": "Spain", "PT": "Portugal", "GB": "UK", "UK": "UK", "IE": "Ireland",
             "US": "USA", "CA": "Canada", "NL": "Netherlands", "BE": "Belgium", "CH": "Switzerland", "AT": "Austria", "SE": "Sweden",
             "NO": "Norway", "DK": "Denmark", "FI": "Finland", "PL": "Poland", "CZ": "Czech Republic", "HU": "Hungary", "GR": "Greece",
             "IL": "Israel", "JP": "Japan", "CN": "China", "KR": "South Korea", "IN": "India", "AU": "Australia", "NZ": "New Zealand",
             "BR": "Brazil", "AR": "Argentina", "MX": "Mexico", "CL": "Chile", "ZA": "South Africa", "SG": "Singapore", "RU": "Russia",
             "TR": "Turkey", "LU": "Luxembourg", "SI": "Slovenia", "HR": "Croatia", "RO": "Romania", "EE": "Estonia"}


def _aff_item(a: dict, kind: str) -> dict:
    org = ", ".join(x for x in (a.get("department"), a.get("organization")) if x)
    loc = ", ".join(x for x in (a.get("city"), COUNTRIES.get(a.get("country") or "", a.get("country"))) if x)
    title = a.get("role") or ""
    if kind in ("awards", "memberships") and not title:
        title, org = a.get("organization") or "", a.get("department") or ""
    end = a.get("end") or ""
    if not end and kind in ("positions",):
        end = "present"
    return item(start=a.get("start") or "", end=end, title=title, org=org, location=loc, url=a.get("url") or "",
                src=f"orcid:{kind}:{_norm(a.get('organization'))}:{(a.get('start') or '')[:4]}")


def _fund_item(f: dict) -> dict:
    return item(start=f.get("start") or "", end=f.get("end") or "", title=f.get("title") or "", org=f.get("funder") or "",
                description=(f.get("type") or "").replace("-", " ").capitalize() if f.get("type") else "", url=f.get("url") or "",
                src=f"orcid:grants:{_norm(f.get('title'))[:40]}")


def visible_works(prof: dict, excluded=(), overrides=None) -> list:
    overrides = overrides or {}
    ex = set(excluded or [])
    out = []
    for w in prof.get("works") or []:
        if w.get("key") in ex:
            continue
        w = dict(w)
        w["category"] = overrides.get(w.get("key")) or w.get("category") or "other"
        out.append(w)
    return out


def new_from_profile(prof: dict, extra: dict | None = None) -> dict:
    """extra: {'github': login, 'photo': data-url, 'photo_source': ..., 'works': visible works}"""
    extra = extra or {}
    cv = blank("CV – " + (prof.get("name") or "me"))
    h = cv["header"]
    h["name"] = prof.get("name") or ""
    cur = (prof.get("current") or [{}])[0] if prof.get("current") else {}
    h["title"] = cur.get("role") or ""
    h["affiliation"] = ", ".join(x for x in (cur.get("department"), cur.get("organization")) if x)
    h["orcid"] = prof.get("orcid") or ""
    h["github"] = extra.get("github") or ""
    urls = [u.get("url") for u in prof.get("urls") or [] if u.get("url")]
    web = [u for u in urls if not re.search(r"linkedin|github|scholar\.google|orcid", u, re.I)]
    h["website"] = web[0] if web else ""
    h["linkedin"] = next((u for u in urls if "linkedin" in u.lower()), "")
    h["scholar"] = (prof.get("scholar") or {}).get("url") or next((u for u in urls if "scholar.google" in u.lower()), "")
    if extra.get("photo"):
        cv["photo"] = {"source": extra.get("photo_source") or "github", "data": extra["photo"]}
    secs = cv["sections"]
    if prof.get("bio"):
        secs.append(section("summary", text=re.sub(r"\s+", " ", prof["bio"]).strip()))
    else:
        secs.append(section("summary"))
    kw = list(prof.get("keywords") or []) or [t.get("name") for t in (prof.get("topics") or [])[:6] if t.get("name")]
    secs.append(section("interests", text=", ".join(kw)))
    secs.append(section("positions", items=[_aff_item(a, "positions") for a in prof.get("employments") or []]))
    secs.append(section("education", items=[_aff_item(a, "education") for a in prof.get("educations") or []]))
    secs.append(section("grants", items=[_fund_item(f) for f in prof.get("fundings") or []]))
    secs.append(section("awards", items=[_aff_item(a, "awards") for a in prof.get("distinctions") or []]))
    if (prof.get("metrics") or {}).get("h_index") is not None:
        secs.append(section("metrics"))
    secs.append(section("publications"))
    for t in ("talks", "teaching", "supervision", "service"):
        secs.append(section(t))
    if prof.get("memberships"):
        secs.append(section("memberships", items=[_aff_item(a, "memberships") for a in prof["memberships"]]))
    secs.append(section("skills"))
    secs.append(section("languages"))
    cv["pubs_known"] = [w["key"] for w in extra.get("works") or [] if w.get("key")]
    curate_init(cv, extra.get("works") or [])
    cv["origin"] = {"format": "profile", "at": _now()}
    return cv


# --------------------------------------------------------------------------- #
# Suggestions
# --------------------------------------------------------------------------- #
def _ascii(s) -> str:
    return unicodedata.normalize("NFKD", str(s or "")).encode("ascii", "ignore").decode().lower()


_STOP = {"of", "the", "and", "for", "di", "de", "del", "della", "degli", "dei", "der", "des", "la", "le", "a", "in", "at", "&"}


def _norm(s) -> str:
    return " ".join(w for w in re.sub(r"[^a-z0-9 ]+", " ", _ascii(s)).split() if w not in _STOP)


def _toks(s) -> set:
    return set(_norm(s).split())


def _similar(a, b, thr=0.6) -> bool:
    ta, tb = _toks(a), _toks(b)
    if not ta or not tb:
        return False
    return len(ta & tb) / min(len(ta), len(tb)) >= thr


def _year(s) -> str:
    m = re.search(r"(19|20)\d\d", str(s or ""))
    return m.group(0) if m else ""


def _sid(*parts) -> str:
    import hashlib
    return hashlib.sha1("|".join(str(p) for p in parts).encode()).hexdigest()[:12]


def _find_match(items: list, cand: dict):
    for it in items:
        if it.get("src") and it.get("src") == cand.get("src"):
            return it
    for it in items:
        hay = " ".join(str(it.get(k) or "") for k in ("title", "org", "description"))
        org = cand.get("org") or cand.get("title")
        if not org or not _similar(org.split(",")[-1], hay, 0.75):
            continue
        ys, yc = _year(it.get("start")), _year(cand.get("start"))
        if not ys or not yc or ys == yc:
            return it
    return None


def _describe(it: dict) -> str:
    when = date_range(it)
    return " · ".join(x for x in (it.get("title"), it.get("org"), when) if x)


def suggestions(cv: dict, prof: dict | None, works: list | None = None, github_photo: bool = False) -> dict:
    """{'updates': [...], 'fill': [...]} - each with id, text, detail and an operation to apply."""
    ups, fill = [], []
    dismissed = set(cv.get("dismissed") or [])
    secs = cv.get("sections") or []
    by_type = {}
    for s in secs:
        by_type.setdefault(s["type"], s)
    h = cv.get("header") or {}

    def up(sid, text, op, detail="", section_type=""):
        if sid not in dismissed:
            ups.append({"id": sid, "text": text, "detail": detail, "op": op, "section": section_type})

    if prof:
        if not h.get("name") and prof.get("name"):
            up(_sid("name", prof["name"]), f"Use your name from the profile: {prof['name']}",
               {"op": "header", "set": {"name": prof["name"]}})
        if prof.get("orcid") and not h.get("orcid"):
            up(_sid("orcid", prof["orcid"]), f"Add your ORCID iD {prof['orcid']} to the header", {"op": "header", "set": {"orcid": prof["orcid"]}})
        cur = (prof.get("current") or [None])[0]
        if cur and cur.get("organization"):
            aff = ", ".join(x for x in (cur.get("department"), cur.get("organization")) if x)
            if not _similar(cur["organization"], h.get("affiliation") or "", 0.75):
                st = {"affiliation": aff}
                if cur.get("role"):
                    st["title"] = cur["role"]
                up(_sid("aff", aff, cur.get("role")), f"New affiliation in your profile: {(cur.get('role') + ', ') if cur.get('role') else ''}{aff}"
                   + (f" (since {cur['since']})" if cur.get("since") else ""), {"op": "header", "set": st},
                   (f"The header says “{h['affiliation']}”." if h.get("affiliation") else "The header has no affiliation yet.") + f" Source: {cur.get('source') or 'profile'}.")
            elif cur.get("role") and not _similar(cur["role"], h.get("title") or "", 0.7):
                up(_sid("role", cur["role"]), f"Your profile gives your current position as “{cur['role']}”",
                   {"op": "header", "set": {"title": cur["role"]}}, (f"The header says “{h['title']}”." if h.get("title") else ""))
        for kind, src, mk in (("positions", "employments", lambda a: _aff_item(a, "positions")),
                              ("education", "educations", lambda a: _aff_item(a, "education")),
                              ("grants", "fundings", _fund_item),
                              ("awards", "distinctions", lambda a: _aff_item(a, "awards")),
                              ("memberships", "memberships", lambda a: _aff_item(a, "memberships"))):
            sec = by_type.get(kind)
            items = sec["items"] if sec else []
            for a in prof.get(src) or []:
                cand = mk(a)
                m = _find_match(items, cand)
                label = SECTION_TYPES[kind]["title"]
                if m is None:
                    up(_sid("add", kind, cand.get("src")), f"{label}: add “{_describe(cand)}”",
                       {"op": "add_item", "type": kind, "item": cand}, "Found in your ORCID record but not in this CV.", kind)
                elif kind == "positions" and cand.get("end") and cand["end"] != "present" and (m.get("end") in ("", "present")):
                    up(_sid("end", kind, cand.get("src"), cand["end"]), f"{label}: “{m.get('title') or m.get('org')}” ended in {cand['end']} according to ORCID",
                       {"op": "set_item", "section": sec["id"], "item": m["id"], "set": {"end": cand["end"]}}, "", kind)
        interests = by_type.get("interests")
        kw = list(prof.get("keywords") or []) or [t.get("name") for t in (prof.get("topics") or [])[:6] if t.get("name")]
        if kw and (not interests or not (interests.get("text") or "").strip()):
            up(_sid("kw", *kw), "Research interests from your profile: " + ", ".join(kw[:8]),
               {"op": "set_text", "type": "interests", "text": ", ".join(kw)}, "", "interests")
        summ = by_type.get("summary")
        if prof.get("bio") and (not summ or not (summ.get("text") or "").strip()):
            up(_sid("bio", prof["bio"][:80]), "Use the biography from your ORCID record as research profile",
               {"op": "set_text", "type": "summary", "text": re.sub(r"\s+", " ", prof["bio"]).strip()}, prof["bio"][:220], "summary")
    if works is not None:
        known = set(cv.get("pubs_known") or [])
        pubs = by_type.get("publications")
        cats = set((pubs or {}).get("pubs", {}).get("cats") or PUB_CATS)
        new = [w for w in works if w.get("key") and w["key"] not in known and w.get("category") in cats]
        new.sort(key=lambda w: -(w.get("year") or 0))
        if pubs and pubs["pubs"].get("source") == "curated":
            new = []
            pend = pending_pubs(cv, works)
            if pend:
                info = {r["key"]: r for r in review_info(cv, works)}
                good = [w for w in pend if info.get(w["key"], {}).get("rec")]
                up(_sid("review", *[w["key"] for w in pend]),
                   f"{len(pend)} new contribution{'s' if len(pend) > 1 else ''} in your profile to review"
                   + (f" ({len(good)} look{'s' if len(good) == 1 else ''} worth adding)" if len(good) != len(pend) else ""),
                   {"op": "review_pubs"},
                   "; ".join(f"{w.get('title')} ({w.get('year') or ''})" for w in pend[:4]) + (f"; and {len(pend) - 4} more" if len(pend) > 4 else "")
                   + ". Nothing is added until you choose.", "publications")
        if new and pubs:
            how = ("they are already listed automatically; this just marks them as seen" if pubs["pubs"]["source"] == "profile"
                   and not pubs["pubs"].get("only_selected") else "apply to add them to the list")
            up(_sid("pubs", *[w["key"] for w in new]), f"{len(new)} new publication{'s' if len(new) > 1 else ''} in your profile since this CV was updated",
               {"op": "pubs", "keys": [w["key"] for w in new]},
               "; ".join(f"{w.get('title')} ({w.get('venue') or ''} {w.get('year') or ''})".replace(" )", ")") for w in new[:5])
               + (f"; and {len(new) - 5} more" if len(new) > 5 else "") + f". ({how})", "publications")
        elif works and not pubs:
            up(_sid("pubsec"), f"Add your publications ({len(works)} in your profile)", {"op": "add_section", "type": "publications"}, "", "publications")
    if (cv.get("photo") or {}).get("source") in (None, "", "none") and (cv.get("options") or {}).get("photo", True):
        if github_photo:
            up(_sid("photo-gh"), "Use your GitHub profile picture as photo", {"op": "photo", "source": "github"})
        elif prof and (prof.get("photo") or {}).get("data"):
            up(_sid("photo-prof"), "Use the photo of your researcher profile", {"op": "photo", "source": "profile"})

    # sections a scientific CV usually has
    present = {s["type"] for s in secs}
    for t in ORDER:
        meta = SECTION_TYPES[t]
        if t == "custom":
            continue
        s = by_type.get(t)
        if s is None and t == "supervision" and any(re.search(r"(?i)mentor|supervis", " ".join([x.get("title") or ""] + [it.get("title") or "" for it in x.get("items") or []])) for x in secs):
            continue
        if s is None and t == "languages" and any(re.match(r"(?i)languages?|lingue", it.get("title") or "") for x in secs for it in x.get("items") or []):
            continue
        sid = _sid("fill", t, bool(s))
        if sid in dismissed:
            continue
        if s is None and meta["rec"]:
            fill.append({"id": sid, "text": f"Add “{meta['title']}”", "detail": meta["hint"], "op": {"op": "add_section", "type": t}, "section": t})
        elif s is not None and not s.get("hidden") and meta["kind"] in ("entries", "text", "tags") and not s.get("items") and not (s.get("text") or "").strip():
            fill.append({"id": sid, "text": f"Fill in “{s['title']}”", "detail": meta["hint"] + " Empty sections are left out of the exports.",
                         "op": {"op": "focus", "section": s["id"]}, "section": t})
    if not h.get("email"):
        fill.append({"id": "email", "text": "Add a contact e-mail to the header", "detail": "", "op": {"op": "focus", "field": "email"}})
    undated = [it for s in secs if SECTION_TYPES.get(s["type"], {}).get("kind") == "entries"
               and s["type"] in ("positions", "education", "grants", "awards", "talks", "teaching", "training") for it in s.get("items") or [] if not it.get("start") and not it.get("end")]
    if undated:
        fill.append({"id": _sid("undated", len(undated)), "text": f"{len(undated)} entr{'ies have' if len(undated) > 1 else 'y has'} no dates",
                     "detail": "Committees read CVs by date: " + "; ".join(_describe(i)[:60] for i in undated[:3]), "op": {"op": "none"}})
    if present and (cv.get("updated") or "")[:10] and (date.today() - date.fromisoformat(cv["updated"][:10])).days > 180:
        fill.append({"id": "stale", "text": "This CV was last changed more than six months ago", "detail": "Refresh your profile to see what is new.", "op": {"op": "none"}})
    return {"updates": ups, "fill": [f for f in fill if f["id"] not in dismissed]}


def apply(cv: dict, op: dict, prof: dict | None = None, photo: str = "") -> dict:
    o = op.get("op")
    secs = cv.setdefault("sections", [])

    def get_or_add(t):
        for s in secs:
            if s["type"] == t:
                return s
        s = section(t)
        _insert_ordered(secs, s)
        return s
    if o == "header":
        cv["header"].update(op.get("set") or {})
    elif o == "add_item":
        s = get_or_add(op["type"])
        it = dict(op["item"])
        it["id"] = _id()
        s["items"].append(it)
        s["items"].sort(key=lambda x: (x.get("end") in ("", "present") and bool(x.get("start")), _year(x.get("start")) or "0"), reverse=True)
    elif o == "set_item":
        for s in secs:
            if s["id"] == op.get("section"):
                for it in s["items"]:
                    if it["id"] == op.get("item"):
                        it.update(op.get("set") or {})
    elif o == "set_text":
        get_or_add(op["type"])["text"] = op.get("text") or ""
    elif o == "add_section":
        get_or_add(op["type"])
    elif o == "pubs":
        keys = op.get("keys") or []
        cv["pubs_known"] = list(dict.fromkeys((cv.get("pubs_known") or []) + keys))
        s = get_or_add("publications")
        p = s["pubs"]
        if p.get("only_selected"):
            p["selected"] = list(dict.fromkeys((p.get("selected") or []) + keys))
        if p.get("source") == "manual" and prof:
            import citations
            import people
            byk = {w.get("key"): w for w in prof.get("works") or []}
            for k in keys:
                if k in byk:
                    s["items"].append(item(title=citations.cite_text(people.item_to_paper(byk[k]), p.get("style") or "apa"), start=str(byk[k].get("year") or "")))
    elif o == "photo" and photo:
        cv["photo"] = {"source": op.get("source"), "data": photo}
    return cv


def _insert_ordered(secs: list, s: dict):
    rank = {t: i for i, t in enumerate(ORDER)}
    r = rank.get(s["type"], 99)
    for i, x in enumerate(secs):
        if rank.get(x["type"], 99) > r:
            secs.insert(i, s)
            return
    secs.append(s)


# --------------------------------------------------------------------------- #
# Reading a CV file
# --------------------------------------------------------------------------- #
class ImportError_(Exception):
    pass


EMAIL_RE = re.compile(r"[\w.+-]+@[\w-]+(?:\.[\w-]+)+")
ORCID_RE = re.compile(r"\b(\d{4}-\d{4}-\d{4}-\d{3}[\dX])\b")
URL_RE = re.compile(r"(?:https?://|www\.)[^\s,;)>\]]+", re.I)
PHONE_RE = re.compile(r"(?:(?:tel|phone|mobile|cell|cellulare|telefono)\.?:?\s*)?(\+?\d[\d ()./-]{7,}\d)", re.I)
_MON = (r"(?:jan(?:uary)?|feb(?:ruary)?|mar(?:ch)?|apr(?:il)?|may|jun(?:e)?|jul(?:y)?|aug(?:ust)?|sep(?:t(?:ember)?)?|oct(?:ober)?|nov(?:ember)?|dec(?:ember)?|"
        r"gen(?:naio)?|febbraio|marzo|aprile|maggio|giu(?:gno)?|lug(?:lio)?|ago(?:sto)?|set(?:tembre)?|ott(?:obre)?|dic(?:embre)?|"
        r"janv(?:ier)?|f[ée]vr(?:ier)?|mars|avr(?:il)?|mai|juin|juil(?:let)?|ao[ûu]t|sept|d[ée]c|januar|februar|m[äa]rz|juni|juli|oktober|dezember|"
        r"ene(?:ro)?|abr(?:il)?|mayo|ago|dic)\.?")
_DATE = rf"(?:(?:\d{{1,2}}[./-])?\d{{1,2}}[./-](?:19|20)\d\d|(?:19|20)\d\d[./-]\d{{1,2}}(?:[./-]\d{{1,2}})?|(?:\d{{1,2}}\s+)?{_MON}\s*(?:19|20)\d\d|(?:19|20)\d\d)"
_NOW = r"(?:present|current|now|today|ongoing|date|oggi|presente|attuale|in corso|ad oggi|aujourd'hui|heute|actualidad|presente|atual)"
DATE_RANGE_RE = re.compile(rf"^\s*(?:(?:from|since|dal|dall'|da|depuis|seit|desde)\s+)?({_DATE})(?:\s*(?:[-–—]|to|until|till|al|a|à|bis|hasta|→)\s*({_DATE}|{_NOW}))?\b\.?\s*[:,|·–-]?\s*", re.I)
TRAIL_RANGE_RE = re.compile(rf"[\s,(;–-]+(?:(?:from|since)\s+)?({_DATE})(?:\s*(?:[-–—]|to|until|al|a|bis)\s*({_DATE}|{_NOW}))?\)?\.?\s*$", re.I)
BULLET_RE = re.compile(r"^\s*(?:[•●▪◦■□\-–*·>✓]|\(?\d{1,3}[.)\]]|\[\d{1,3}\])\s+")


GDPR_RE = re.compile(r"(?i)(authori[sz]e|autorizzo|consent).{0,80}(personal data|dati personali)|\bGDPR\b|D\.\s?Lgs\.?\s?(n\.\s?)?196|regolamento (ue|europeo) 2016/679")


def _clean(s: str) -> str:
    s = s.replace("\u00a0", " ").replace("\u200b", "").replace("\ufb01", "fi").replace("\ufb02", "fl")
    return re.sub(r"[ \t]+", " ", s).strip()


def heading_type(line: str):
    t = re.sub(r"[\s:·|_*#=-]+$", "", re.sub(r"^[#\s\d.)]+", "", line.strip())).strip()
    if not t or len(t) > 60:
        return None
    for typ, rx in _HEAD_RES:
        if rx.match(t):
            return typ
    return None


def _looks_heading(line: str) -> bool:
    t = line.strip().rstrip(":")
    if not t or len(t) > 45 or re.search(r"\d|@|https?:", t) or len(t.split()) > 6:
        return False
    letters = re.sub(r"[^A-Za-zÀ-ÿ]", "", t)
    return len(letters) >= 4 and letters.isupper()


def _norm_date(s: str) -> str:
    """'09/2019' -> '2019-09', 'Sept. 2019' -> '2019-09', '2019' -> '2019', 'present' -> 'present'."""
    s = (s or "").strip().strip(".")
    if not s:
        return ""
    if re.fullmatch(_NOW, s, re.I):
        return "present"
    m = re.fullmatch(r"(?:(\d{1,2})[./-])?(\d{1,2})[./-]((?:19|20)\d\d)", s)
    if m:
        mo = int(m.group(2))
        return f"{m.group(3)}-{mo:02d}" if 1 <= mo <= 12 else m.group(3)
    m = re.fullmatch(r"((?:19|20)\d\d)[./-](\d{1,2})(?:[./-]\d{1,2})?", s)
    if m:
        return f"{m.group(1)}-{int(m.group(2)):02d}"
    m = re.search(rf"({_MON})\s*((?:19|20)\d\d)", s, re.I)
    if m:
        mon = _ascii(m.group(1))[:3]
        idx = {"jan": 1, "gen": 1, "ene": 1, "feb": 2, "fev": 2, "mar": 3, "apr": 4, "avr": 4, "abr": 4, "may": 5, "mag": 5, "mai": 5,
               "jun": 6, "giu": 6, "jui": 6 if "juin" in _ascii(m.group(1)) else 7, "jul": 7, "lug": 7, "aug": 8, "ago": 8, "aou": 8,
               "sep": 9, "set": 9, "oct": 10, "ott": 10, "okt": 10, "nov": 11, "dec": 12, "dic": 12, "dez": 12}.get(mon)
        return f"{m.group(2)}-{idx:02d}" if idx else m.group(2)
    y = _year(s)
    return y or s


# ----- text extraction: a list of (text, flag) where flag is '' | 'h' (heading) | 'b' (bullet) | 't' (table row)
_ACC = {"´": "\u0301", "`": "\u0300", "¨": "\u0308", "ˆ": "\u0302", "˜": "\u0303", "ˇ": "\u030c", "¸": "\u0327"}


def _fix_text(s: str) -> str:
    """Accents written as two characters by LaTeX PDFs ('Universit´e' -> 'Université'), missing spaces after commas."""
    s = re.sub(r"(?<=[A-Za-z]) (?=[´`¨ˆ˜ˇ¸]\s?[a-zı])", "", s)
    s = re.sub(r"([´`¨ˆ˜ˇ¸])\s?([A-Za-zı])", lambda m: unicodedata.normalize("NFC", ("i" if m.group(2) == "ı" else m.group(2)) + _ACC[m.group(1)]), s)
    s = re.sub(r"([A-Za-zı])\s?([´`¨])(?=\s|$)", lambda m: unicodedata.normalize("NFC", m.group(1) + _ACC[m.group(2)]), s)
    s = re.sub(r",(?=[A-Za-zÀ-ÿ])", ", ", s)
    s = re.sub(r"(?<=[a-z]):(?=[A-Za-z0-9“\"”])", ": ", s)
    s = re.sub(r"(?<=[a-z0-9)])\.(?=[A-Z][a-z])", ". ", s)
    s = re.sub(r"(\S)—(?=\s)", r"\1 —", s)
    return s


def _is_date_col(c: str) -> bool:
    c = c.strip().strip("[]()").strip()
    m = DATE_RANGE_RE.match(c)
    return bool(m) and not c[m.end():].strip()


def _lines_pdf(raw: bytes):
    try:
        from pypdf import PdfReader
    except ImportError as exc:
        raise ImportError_("The pypdf package is missing (pip install -r requirements.txt).") from exc
    try:
        rd = PdfReader(io.BytesIO(raw))
    except Exception as exc:  # noqa: BLE001 - any broken PDF
        raise ImportError_("This PDF could not be read.") from exc
    try:   # Europass PDFs carry their data as an attached XML file
        for name, blobs in (rd.attachments or {}).items():
            for b in blobs:
                if name.lower().endswith(".xml") and (b"SkillsPassport" in b[:3000] or b"europass" in b[:3000].lower()):
                    return "europass", b
    except Exception:  # noqa: BLE001
        pass
    out, seen_known = [], False
    for page in rd.pages:
        try:   # the layout mode keeps columns apart (a date on the right stays a separate column) and the indentation
            txt = page.extract_text(extraction_mode="layout", layout_mode_space_vertically=False) or ""
        except Exception:  # noqa: BLE001
            try:
                txt = page.extract_text() or ""
            except Exception:  # noqa: BLE001
                txt = ""
        rows = [ln.rstrip() for ln in txt.split("\n")]
        leads = [len(r) - len(r.lstrip()) for r in rows if r.strip()]
        base = min(leads) if leads else 0
        for r in rows:
            if not r.strip():
                continue
            lead = len(r) - len(r.lstrip()) - base
            cols = [_fix_text(re.sub(r"\s{2,}", " ", c).strip()) for c in re.split(r"\s{3,}", r.strip()) if c.strip()]
            line = " ".join(cols)
            if re.fullmatch(r"(page\s*)?\d+(\s*(/|of|di)\s*\d+)?", line, re.I) or re.match(r"(?i)^(updated|last updated|aggiornato)\b[: ]", line):
                continue
            bullet = bool(re.match(r"^[•●▪◦■□–*·>✓]\s*", cols[0])) and not re.match(r"^\*\s*indicat", cols[0], re.I)
            if bullet:
                cols[0] = re.sub(r"^[•●▪◦■□–*·>✓]\s*", "", cols[0])
            if len(cols) >= 2 and _is_date_col(cols[-1]):
                d = cols[-1].strip("[]() ")
                body = " · ".join(cols[:-1])
                out.append((f"{body}, {d}" if bullet else f"{d}  {body}", "b" if bullet else "t"))
                continue
            place = len(cols) == 2 and len(cols[1]) <= 45 and not cols[1].endswith(".") and (", " in cols[1] or len(cols[1].split()) <= 3) and len(cols[0]) < 90
            text = " | ".join(cols) if place and not bullet else " ".join(cols)
            if bullet:
                out.append((text, "b"))
                continue
            if lead <= 6 and re.match(r"^\d{1,3}[.)]\s*[A-ZÀ-Ý]", text):
                out.append((text, "p"))      # a numbered publication; its wrapped lines follow, indented
                continue
            if lead >= 3:
                if out and out[-1][1] in ("d", "b", "p") and out[-1][0].endswith("-") and text[:1].islower():
                    out[-1] = (out[-1][0][:-1] + text, out[-1][1])
                elif out and out[-1][1] == "p":
                    out[-1] = (out[-1][0] + " " + text, "p")
                else:
                    out.append((text, "d"))
                continue
            if re.match(r"^\d{1,3}[.)]\s*[A-ZÀ-Ý]", text):
                out.append((text, "p"))      # a numbered publication; its wrapped lines follow, indented
                continue
            typ = None
            if len(cols) == 1 and _head_candidate(text):
                typ = heading_type(text) or heading_type_loose(text)
                prev = out[-1][1] if out else ""
                if typ or (seen_known and prev not in ("t",) and _title_case(text)):
                    seen_known = seen_known or bool(typ)
                    out.append((text, "h"))
                    continue
            if out and out[-1][1] == "" and out[-1][0].endswith("-") and text[:1].islower():
                out[-1] = (out[-1][0][:-1] + text, "")
                continue
            out.append((text, ""))
    if sum(len(t) for t, _ in out) < 40:
        raise ImportError_("This PDF has no readable text (probably a scan). Export it again from Word or LaTeX as PDF, or import the .docx / .tex file.")
    return "pdf", out


def _head_candidate(t: str) -> bool:
    t = t.strip()
    return 2 < len(t) <= 60 and len(t.split()) <= 7 and not re.search(r"\d|@|https?:|www\.", t) and not t.endswith((".", ";", ","))


def _title_case(t: str) -> bool:
    words = [w for w in re.findall(r"[A-Za-zÀ-ÿ]+", t) if len(w) >= 4]
    return bool(words) and all(w[0].isupper() for w in words)


_LOOSE = [(t, re.compile(rf"\b(?:{rx})\b", re.I)) for t, rx in HEADINGS] + [
    ("outreach", re.compile(r"\b(divulga\w*|societal|engagement|science communication)\b", re.I)),
    ("talks", re.compile(r"\b(talks?|presentations?|seminars?)\b", re.I)),
    ("service", re.compile(r"\b(peer[- ]review\w*|editorial|reviewing)\b", re.I))]


def heading_type_loose(t: str):
    """'Presentations, Talks & Conference Organization' -> talks; only for short heading-like lines."""
    if not _head_candidate(t):
        return None
    for typ, rx in _LOOSE:
        if typ in ("summary", "metrics", "interests") and len(t.split()) > 3:
            continue
        if rx.search(t):
            return typ
    return None


W = "{http://schemas.openxmlformats.org/wordprocessingml/2006/main}"


def _lines_docx(raw: bytes):
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
        root = ET.fromstring(z.read("word/document.xml"))
    except (zipfile.BadZipFile, KeyError, ET.ParseError) as exc:
        raise ImportError_("This Word file could not be read (only .docx is supported: save .doc files as .docx).") from exc
    out = []

    def para(p):
        st = p.find(f"{W}pPr/{W}pStyle")
        sty = (st.get(f"{W}val") if st is not None else "") or ""
        texts, bold_all = [], True
        for r in p.iter(f"{W}r"):
            t = "".join((x.text or "") if x.tag == f"{W}t" else "\t" if x.tag == f"{W}tab" else "\n" if x.tag in (f"{W}br", f"{W}cr") else "" for x in r)
            if t.strip():
                texts.append(t)
                rp = r.find(f"{W}rPr")
                if rp is None or rp.find(f"{W}b") is None:
                    bold_all = False
        txt = "\n".join(_clean(x.replace("\t", "  ·  ")).strip(" ·") for x in "".join(texts).split("\n")).strip()
        if not txt:
            return None
        flag = ""
        if re.match(r"(heading|titolo|berschrift|titre|t[ií]tulo)\s*\d", sty, re.I) or sty.lower() in ("title", "sectiontitle"):
            flag = "h"
        elif p.find(f"{W}pPr/{W}numPr") is not None or re.search(r"list", sty, re.I):
            flag = "b"
        elif bold_all and len(txt) < 50 and heading_type(txt):
            flag = "h"
        return txt, flag
    body = root.find(f"{W}body")
    for el in list(body) if body is not None else []:
        if el.tag == f"{W}p":
            r = para(el)
            if r:
                out.append(r)
        elif el.tag == f"{W}tbl":
            for tr in el.iter(f"{W}tr"):
                cells = []
                for tc in tr.findall(f"{W}tc"):
                    parts = [para(p) for p in tc.iter(f"{W}p")]
                    cells.append([x for x in parts if x])
                flat = [c for c in cells if c]
                if not flat:
                    continue
                first = " ".join(t for t, _ in flat[0])
                if len(flat) >= 2 and (heading_type(first) or IGNORE_HEADINGS.match(first.strip())):
                    out.append((first, "h"))
                    rest = flat[1:]
                elif len(flat) >= 2 and DATE_RANGE_RE.match(first) and len(first) < 40:
                    body_lines = [t for c in flat[1:] for t, _ in c]
                    out.append((first + "  " + (body_lines[0] if body_lines else ""), "t"))
                    out.extend((t, "") for t in body_lines[1:])
                    continue
                else:
                    rest = flat
                for c in rest:
                    out.extend(c)
    lines = []
    for txt, flag in out:   # line breaks inside a paragraph: the first line keeps the paragraph's kind, the rest are details
        parts = [x for x in txt.split("\n") if x.strip()]
        lines.extend([(parts[0], flag)] + [(x, "d") for x in parts[1:]] if parts else [])
    if not lines:
        raise ImportError_("This Word file contains no text.")
    return "docx", lines


def _lines_odt(raw: bytes):
    try:
        root = ET.fromstring(zipfile.ZipFile(io.BytesIO(raw)).read("content.xml"))
    except (zipfile.BadZipFile, KeyError, ET.ParseError) as exc:
        raise ImportError_("This OpenDocument file could not be read.") from exc
    T = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
    out = []
    for el in root.iter():
        if el.tag in (f"{T}h", f"{T}p"):
            txt = _clean("".join(el.itertext()))
            if txt:
                out.append((txt, "h" if el.tag == f"{T}h" else ""))
    return "odt", out


def _tex_strip(s: str) -> str:
    s = re.sub(r"(?<!\\)%.*", "", s)
    s = re.sub(r"\\\\\s*\[[^\]]*\]", lambda m: "\\\\", s)                      # \\[1mm] -> \\
    s = re.sub(r"\\(?:begin|end)\{[^{}]*\}(?:\[[^\]]*\])?(?:\{[^{}]*\})?", "\n", s)
    s = re.sub(r"\\(?:color|vspace|hspace|includegraphics|textcolor|pagecolor)\*?(?:\[[^\]]*\])?\{[^{}]*\}", " ", s)
    s = re.sub(r"\\(?:fontsize|setlength|rule)\*?\{[^{}]*\}\{[^{}]*\}", " ", s)
    s = re.sub(r"\\(?:hfill|quad|qquad|hspace\*?)\b", "   ", s)
    s = s.replace("~", " ").replace("\\\\", "\n").replace("--", "–").replace("\\&", "&").replace("\\%", "%").replace("\\_", "_").replace("\\#", "#")
    s = re.sub(r"\\(?:textbf|textit|emph|underline|textsc|textrm|textsf|mbox|small|footnotesize|large|Large|hfill|noindent)\b\s*", "", s)
    s = re.sub(r"\\href\{[^}]*\}\{([^}]*)\}", r"\1", s)
    s = re.sub(r"\\url\{([^}]*)\}", r"\1", s)
    s = re.sub(r"\\[a-zA-Z@]+\*?(\[[^\]]*\])?", "", s)
    s = re.sub(r"\\['`^\"~=.]\{?([a-zA-Z])\}?", r"\1", s)
    return _clean(s.replace("{", "").replace("}", ""))


def _tex_args(s: str, start: int, n: int):
    args, i = [], start
    while len(args) < n:
        while i < len(s) and s[i] in " \t\n":
            i += 1
        if i < len(s) and s[i] == "[":
            j = s.find("]", i)
            i = j + 1 if j > 0 else i + 1
            continue
        if i >= len(s) or s[i] != "{":
            break
        depth, j = 0, i
        while j < len(s):
            if s[j] == "{" and s[j - 1] != "\\":
                depth += 1
            elif s[j] == "}" and s[j - 1] != "\\":
                depth -= 1
                if depth == 0:
                    break
            j += 1
        args.append(s[i + 1:j])
        i = j + 1
    return args, i


def _lines_tex(raw: bytes):
    src = raw.decode("utf-8", "replace")
    src = re.sub(r"(?<!\\)%.*", "", src)
    out, head = [], {}
    for cmd, key in (("name", "name"), ("firstname", "first"), ("familyname", "family"), ("title", "title"), ("email", "email"),
                     ("phone", "phone"), ("mobile", "phone"), ("homepage", "website"), ("address", "address"), ("photo", "")):
        m = re.search(rf"\\{cmd}\s*(?:\[[^\]]*\])?\{{", src)
        if m and key:
            args, _ = _tex_args(src, m.end() - 1, 2 if cmd in ("name", "address") else 1)
            head[key] = " ".join(_tex_strip(a) for a in args if a.strip())
    for m in re.finditer(r"\\social\s*\[(\w+)\]\{([^}]*)\}", src):
        head.setdefault(m.group(1).lower(), m.group(2))
    if head.get("first") or head.get("family"):
        head["name"] = f"{head.get('first', '')} {head.get('family', '')}".strip()
    doc = src.split("\\begin{document}", 1)[-1].split("\\end{document}", 1)[0]
    i = 0
    known = {"section", "subsection", "cventry", "cvitem", "cvitemwithcomment", "cvlistitem", "cvdoubleitem", "item", "cvevent", "cvpub",
             "resumeSubheading", "resumeItem", "textbf", "entry"}
    croles: dict = {}
    custom = {}   # your own entry commands: \newcommand{\job}[5]{...}
    for m in re.finditer(r"\\(?:re)?newcommand\*?\s*\{?\\([A-Za-z@]+)\}?\s*\[(\d)\]", src.split("\\begin{document}", 1)[0]):
        if int(m.group(2)) >= 3 and m.group(1) not in known:
            custom[m.group(1)] = int(m.group(2))
    tok = re.compile(r"\\(" + "|".join(sorted(known | set(custom), key=len, reverse=True)) + r")\b\*?|\n\s*\n")
    while True:
        m = tok.search(doc, i)
        seg = doc[i:m.start() if m else len(doc)]
        if seg.strip() and _tex_strip(seg):
            for ln in _tex_strip(seg).split("\n"):
                if ln.strip():
                    out.append((ln.strip(), ""))
        if not m:
            break
        cmd = m.group(1)
        if cmd is None:
            i = m.end()
            continue
        nargs = custom.get(cmd) or {"section": 1, "subsection": 1, "cventry": 6, "cvitem": 2, "cvitemwithcomment": 3, "cvlistitem": 1, "cvdoubleitem": 4,
                                    "item": 0, "cvevent": 4, "cvpub": 1, "resumeSubheading": 4, "resumeItem": 1, "textbf": 1, "entry": 4}[cmd]
        args, j = _tex_args(doc, m.end(), nargs)
        a = [_tex_strip(x) for x in args]
        if cmd in custom and a:
            if cmd not in croles:
                croles[cmd] = _roles_from([c[3][:custom[cmd]] for c in _tex_calls(doc, {cmd})], cmd) or ["title", "org", "extra", "extra", "extra"][:custom[cmd]]
            roles = croles[cmd]
            dates = next((x for x, r in zip(a, roles) if r == "dates"), "")
            texts = [x for x, r in zip(a, roles) if r in ("title", "org", "extra") and x]
            loc = next((x for x, r in zip(a, roles) if r == "loc"), "")
            desc = [x for x, r in zip(a, roles) if r == "desc" and x]
            if texts or dates:
                out.append((f"{dates}  {texts[0] if texts else ''}".strip() if dates else (texts[0] if texts else ""), "t" if dates else "b"))
                rest = ", ".join(texts[1:]) + (f" | {loc}" if loc else "")
                if rest:
                    out.append((rest, ""))
                out.extend((x, "d") for x in desc)
            i = j
            continue
        if cmd in ("section",) and a:
            out.append((a[0], "h"))
        elif cmd == "subsection" and a:
            out.append((a[0], "b"))
        elif cmd == "cventry" and len(a) >= 2:   # moderncv: {dates}{title}{employer}{city}{grade}{description}
            out.append((f"{a[0]}  {a[1]}", "t"))
            org = ", ".join(x for x in (a[2:3] + a[4:5]) if x)
            if org or (len(a) > 3 and a[3]):
                out.append((org + (f" | {a[3]}" if len(a) > 3 and a[3] else ""), ""))
            out.extend((x, "d") for x in a[5:] if x)
        elif cmd == "entry" and len(a) >= 2:      # PaperShelf's own LaTeX export
            out.append((f"{a[0]}  {a[1]}" if a[0] else a[1], "t" if a[0] else "b"))
            out.extend((x, "d" if k else "") for k, x in enumerate(a[2:]) if x)
        elif cmd == "cvevent" and a:
            out.append((f"{a[1] if len(a) > 1 else ''}  {a[0]}", "t"))
            out.extend((x, "") for x in a[2:] if x)
        elif cmd == "resumeSubheading" and a:
            out.append((f"{a[2] if len(a) > 2 else ''}  {a[0]}", "t"))
            out.extend((x, "") for x in (a[1], a[3] if len(a) > 3 else "") if x)
        elif cmd in ("cvitem", "cvitemwithcomment", "cvdoubleitem") and a:
            out.append((f"{a[0]}: {' '.join(a[1:])}".strip(": "), "t" if DATE_RANGE_RE.match(a[0] or "") else "b"))
        elif cmd in ("cvlistitem", "cvpub", "resumeItem") and a:
            out.append((a[0], "b"))
        elif cmd == "textbf" and a:
            out.append((a[0], "b"))
        elif cmd == "item":
            k = doc.find("\\item", j)
            stop = min([x for x in (k, doc.find("\\end{", j), doc.find("\\section", j)) if x != -1] or [len(doc)])
            txt = _tex_strip(doc[j:stop]).replace("\n", " ")
            if txt:
                out.append((txt, "b"))
            j = stop
        i = j
    return "tex", out, head


def _lines_text(raw: bytes):
    txt = raw.decode("utf-8", "replace")
    out = []
    for ln in txt.split("\n"):
        s = ln.rstrip()
        if not s.strip():
            out.append(("", ""))
            continue
        if re.match(r"^#{1,3}\s", s):
            out.append((_clean(s.lstrip("#")), "h"))
        elif re.match(r"^\s*[-*+]\s+\*\*.+?\*\*(?:,\s*\*.+?\*)?\s*\(([^()]*\d{4}[^()]*)\)\s*$", s):   # PaperShelf's own Markdown
            m = re.match(r"^\s*[-*+]\s+\*\*(.+?)\*\*(?:,\s*\*(.+?)\*)?\s*\(([^()]*)\)\s*$", s)
            out.append((f"{m.group(3)}  {m.group(1)}" + (f" · {m.group(2)}" if m.group(2) else ""), "t"))
        elif re.match(r"^\s{2,}\S", s) and out and out[-1][1] in ("t", "d"):
            out.append((_clean(s), "d"))
        elif re.match(r"^\s*[-*+]\s", s):
            out.append((_clean(re.sub(r"^\s*[-*+]\s", "", s)), "b"))
        elif re.fullmatch(r"\s*[=\-]{3,}\s*", s) and out and out[-1][0]:
            out[-1] = (out[-1][0], "h")
        else:
            out.append((_clean(s.replace("**", "")), ""))
    return "text", [x for x in out if x[0]]


def _split_entry_line(line: str):
    """'2015 – 2019  PhD in X, Univ' -> ('2015', '2019', 'PhD in X, Univ')"""
    m = DATE_RANGE_RE.match(line)
    if m and (m.group(2) or len(m.group(1)) >= 4) and m.end() < len(line) + 1:
        rest = line[m.end():].strip(" ·|–-:,")
        return _norm_date(m.group(1)), _norm_date(m.group(2) or ""), rest
    m = TRAIL_RANGE_RE.search(line)
    if m and m.start() > 3:
        return _norm_date(m.group(1)), _norm_date(m.group(2) or ""), line[:m.start()].strip(" ,;(–-")
    return None


def _entries_from(lines: list, typ: str) -> list:
    """Lines of one section -> dated entries (title, organisation, place, description)."""
    items, cur = [], None
    kind_label = typ in ("skills", "languages")
    for text, flag in lines:
        text = (text or "").strip()
        if not text or re.match(r"^\*?\s*(indicates|selection of)\b", text, re.I) and flag != "t":
            if cur is not None and text:
                cur["description"] = (cur["description"] + "\n" + text).strip()
            continue
        if flag == "d" and cur is not None:
            last = cur["description"].rsplit("\n", 1)[-1]
            if not cur["description"] and re.search(r"\b(of|and|the|for|in|at|di|del|della|e|&|de)$|,$", cur.get("title") or ""):
                cur["title"] = (cur["title"] + " " + text).strip()
                continue
            sep = "\n" if last.startswith("•") else " "
            if cur["description"].endswith("-") and text[:1].islower():
                cur["description"] = cur["description"][:-1] + text
            else:
                cur["description"] = (cur["description"] + sep + text).strip()
            continue
        if flag == "b" and cur is not None and (cur.get("start") or cur.get("org")) and not kind_label:
            cur["description"] = (cur["description"] + "\n• " + BULLET_RE.sub("", text)).strip()
            continue
        sp = _split_entry_line(text) if not kind_label or flag == "t" else None
        if sp and (sp[2] or flag == "t" or not cur):
            st, en, rest = sp
            title, org, loc = rest, "", ""
            if " · " in rest:
                title, _, org = rest.partition(" · ")
            cur = item(start=st, end=en, title=title.strip(" ·|"), org=org.strip(" ·|"), location=loc)
            items.append(cur)
            continue
        if sp and cur and not sp[2] and not cur.get("start"):
            cur["start"], cur["end"] = sp[0], sp[1]
            continue
        if cur is not None and flag in ("", "t") and not kind_label and cur.get("start") and not cur.get("org") and not cur.get("description") and len(text) < 160:
            org, _, loc = text.partition(" | ")
            cur["org"], cur["location"] = org.strip(), loc.strip()
            continue
        body = BULLET_RE.sub("", text).replace(" | ", ", ")
        m = re.match(r"^([^:]{2,40}):\s*(.+)$", body)
        if kind_label and m:
            cur = item(title=m.group(1).strip(), description=m.group(2).strip().rstrip("."))
        elif cur is not None and flag == "" and not cur.get("start") and (cur.get("title") and not cur.get("org")) and len(body) < 120 and not kind_label:
            cur["org"] = body
            continue
        else:
            cur = item(title=body)
        items.append(cur)
    return items


def _pubs_from(lines: list) -> list:
    items, cur = [], ""
    for text, flag in lines:
        text = (text or "").strip()
        if not text or re.match(r"^\*?\s*(indicates|selection of|\* ?=)", text, re.I):
            continue
        starts = flag in ("b", "p") or BULLET_RE.match(text) or re.match(r"^\d{1,3}[.)]\s*[A-ZÀ-Ý]", text) or \
            (flag == "" and re.match(r"^[A-ZÀ-Ý][\w'’\-]+(?: [A-Z][\w'’\-]+)?,?\s+(?:[A-Z]\.\s?){1,3}[,&]", text))
        if cur and starts:
            items.append(cur)
            cur = ""
        body = re.sub(r"^(?:\d{1,3}[.)]|\[\d{1,3}\])\s*", "", BULLET_RE.sub("", text)) if starts else text
        body = body.replace(" | ", " ")
        if cur.endswith("-") and body[:1].islower():
            cur = cur[:-1] + body
        else:
            cur = (cur + " " + body).strip()
    if cur:
        items.append(cur)
    return [item(title=re.sub(r"\s+", " ", t), start=_year(t)) for t in items if len(t) > 15]


def _header_from(lines: list, head: dict) -> dict:
    h = blank()["header"]
    h.update({k: v for k, v in head.items() if k in h and v})
    alltext = "\n".join(t for t, _ in lines)
    if not h["email"]:
        m = EMAIL_RE.search(alltext)
        h["email"] = m.group(0) if m else ""
    m = ORCID_RE.search(alltext)
    h["orcid"] = h["orcid"] or (m.group(1) if m else "")
    top = "\n".join(t for t, _ in lines[:25])
    urls = [u if u.startswith("http") else "https://" + u for u in URL_RE.findall(top)]
    urls += ["https://" + u for u in re.findall(r"(?<![/\w.])((?:github\.com|gitlab\.com|linkedin\.com/in|scholar\.google\.[a-z.]+|researchgate\.net/profile)/[^\s|,;)]+)", top, re.I)]
    for m in re.finditer(r"(?i)\b(bluesky|twitter|x|mastodon|skype)\s*:\s*(@?[\w.@-]+)", top):
        h["extra"] = h["extra"] or f"{m.group(1).capitalize()}: {m.group(2)}"
    for u in urls:
        lu = u.lower()
        if "orcid.org" in lu:
            continue
        if "linkedin" in lu:
            h["linkedin"] = h["linkedin"] or u
        elif "github.com" in lu:
            h["github"] = h["github"] or u.rstrip("/").rsplit("/", 1)[-1]
        elif "scholar.google" in lu:
            h["scholar"] = h["scholar"] or u
        elif not h["website"]:
            h["website"] = u
    if not h["phone"]:
        for t, _ in lines[:25]:
            m = PHONE_RE.search(t)
            if m and not ORCID_RE.search(t) and not DATE_RANGE_RE.match(t) and sum(c.isdigit() for c in m.group(1)) >= 8:
                h["phone"] = m.group(1).strip()
                break
    if not h["name"]:
        for t, _ in lines[:6]:
            s = re.sub(r"(?i)^(curriculum vitae( et studiorum)?|cv|resume)\s*[-–:]?\s*", "", t).strip()
            if s and not EMAIL_RE.search(s) and not URL_RE.search(s) and not re.search(r"\d{3}", s) and 1 < len(s.split()) <= 5 and not heading_type(s):
                h["name"] = s.title() if s.isupper() else s
                break
    return h


def _structure(lines: list, head: dict | None = None, fmt: str = "") -> dict:
    """Lines -> header + sections, keeping the file's headings and order."""
    head = head or {}
    first_h = next((i for i, (t, f) in enumerate(lines) if (f == "h" or heading_type(t) or IGNORE_HEADINGS.match(t.strip())) and (i > 0 or head.get("name"))), len(lines))
    top = lines[:max(first_h, 1)] if first_h < len(lines) else lines[:8]
    h = _header_from(top if first_h < len(lines) else lines[:12], head)
    rest_top = []
    for t, _ in top:
        if (t == h["name"] or t.lower() == h["name"].lower() or EMAIL_RE.search(t) or ORCID_RE.search(t) or URL_RE.search(t)
                or (h["phone"] and h["phone"] in t) or IGNORE_HEADINGS.match(t)):
            continue
        rest_top.append(t)
    rest_top = [t for t in rest_top if not (h["extra"] and h["extra"] in t)]
    if rest_top and not h["title"]:
        h["title"] = rest_top[0][:120]
        if len(rest_top) > 1 and not h["affiliation"] and len(rest_top[1]) < 140:
            h["affiliation"] = rest_top[1]
    secs, cur, buf, foot = [], None, [], []

    def close():
        if cur is None:
            return
        meta = SECTION_TYPES[cur["type"]]
        if meta["kind"] in ("text", "tags"):
            cur["text"] = re.sub(r"\s+", " ", " ".join(BULLET_RE.sub("", t).replace(" | ", " ") for t, _ in buf)).strip()
            if meta["kind"] == "tags":
                cur["text"] = re.sub(r"\s*[;•·|]\s*", ", ", cur["text"])
        elif meta["kind"] == "pubs":
            cur["pubs"]["source"] = "manual"
            cur["items"] = _pubs_from(buf)
        elif meta["kind"] == "metrics":
            cur["type"], cur["items"] = "custom", _entries_from(buf, "custom")
        else:
            cur["items"] = _entries_from(buf, cur["type"])
        if cur["items"] or cur["text"]:
            secs.append(cur)
    for t, f in lines[first_h if first_h < len(lines) else len(top):]:
        if GDPR_RE.search(t):
            foot.append(t)
            continue
        typ = heading_type(t) or (heading_type_loose(t) if f == "h" or _looks_heading(t) else None)
        is_head = (f == "h" and len(t) < 70) or typ or (_looks_heading(t) and f != "t")
        if is_head and IGNORE_HEADINGS.match(t.strip().rstrip(":")):
            close()
            cur, buf = section("custom", "Personal information"), []
            cur["_personal"] = True
            continue
        if is_head:
            close()
            title = t.strip().rstrip(":").strip()
            title = title.title() if title.isupper() and len(title) > 3 else title
            cur, buf = section(typ or "custom", title), []
            continue
        if cur is None:
            cur, buf = section("custom", "Other"), []
        buf.append((t, f))
    close()
    for s in secs:
        if s.pop("_personal", None):
            for it in s["items"]:
                txt = " ".join(str(it.get(k) or "") for k in ("title", "org", "description"))
                if not h["email"] and EMAIL_RE.search(txt):
                    h["email"] = EMAIL_RE.search(txt).group(0)
            s["hidden"] = True
    return {"header": h, "sections": secs, "format": fmt, "footnote": " ".join(foot)}


# ----- Europass XML (SkillsPassport, 2004-2020) and JSON Resume
def _xt(el, path, default=""):
    x = el.find(path) if el is not None else None
    return (x.text or "").strip() if x is not None and x.text else default


def _strip_ns(root):
    for el in root.iter():
        if isinstance(el.tag, str) and "}" in el.tag:
            el.tag = el.tag.split("}", 1)[1]
        for k in list(el.attrib):
            if "}" in k:
                el.attrib[k.split("}", 1)[1]] = el.attrib.pop(k)
    return root


def _eu_date(el) -> str:
    if el is None:
        return ""
    y, m = el.get("year", "").strip("-"), el.get("month", "").strip("-")
    return f"{y}-{int(m):02d}" if y and m.isdigit() else y


def _html_text(s: str) -> str:
    s = re.sub(r"<\s*(br|/p|/li)\s*/?>", "\n", s or "", flags=re.I)
    s = re.sub(r"<li[^>]*>", "• ", s, flags=re.I)
    return H.unescape(re.sub(r"<[^>]+>", "", s)).strip()


def parse_europass_xml(raw: bytes) -> dict:
    try:
        root = _strip_ns(ET.fromstring(raw))
    except ET.ParseError as exc:
        raise ImportError_("This Europass XML file could not be read.") from exc
    lp = root.find(".//LearnerInfo")
    if lp is None:
        raise ImportError_("This XML file is not a Europass CV.")
    h = blank()["header"]
    ident = lp.find("Identification")
    pn = ident.find("PersonName") if ident is not None else None
    h["name"] = " ".join(x for x in (_xt(pn, "FirstName"), _xt(pn, "Surname")) if x)
    ci = ident.find("ContactInfo") if ident is not None else None
    h["email"] = _xt(ci, "Email/Contact")
    h["phone"] = _xt(ci, "TelephoneList/Telephone/Contact")
    h["website"] = _xt(ci, "WebsiteList/Website/Contact")
    adr = ci.find("Address/Contact") if ci is not None else None
    h["address"] = ", ".join(x for x in (_xt(adr, "AddressLine"), _xt(adr, "PostalCode"), _xt(adr, "Municipality"), _xt(adr, "Country/Label")) if x)
    h["title"] = _xt(lp, "Headline/Description/Label")
    photo = ""
    ph = ident.find("Photo") if ident is not None else None
    if ph is not None and _xt(ph, "Data"):
        photo = f"data:{_xt(ph, 'MimeType', 'image/jpeg')};base64,{_xt(ph, 'Data')}"
    secs = []
    exps = []
    for w in lp.findall("WorkExperienceList/WorkExperience"):
        exps.append(item(start=_eu_date(w.find("Period/From")), end="present" if (w.find("Period/Current") is not None and _xt(w, "Period/Current") == "true") else _eu_date(w.find("Period/To")),
                         title=_xt(w, "Position/Label"), org=_xt(w, "Employer/Name"),
                         location=", ".join(x for x in (_xt(w, "Employer/ContactInfo/Address/Contact/Municipality"), _xt(w, "Employer/ContactInfo/Address/Contact/Country/Label")) if x),
                         description=_html_text(_xt(w, "Activities"))))
    if exps:
        secs.append(section("positions", "Work experience", items=exps))
    eds = []
    for e in lp.findall("EducationList/Education"):
        eds.append(item(start=_eu_date(e.find("Period/From")), end=_eu_date(e.find("Period/To")), title=_xt(e, "Title"),
                        org=_xt(e, "Organisation/Name"), description=_html_text(_xt(e, "Activities"))))
    if eds:
        secs.append(section("education", "Education and training", items=eds))
    langs = []
    for m in lp.findall("Skills/Linguistic/MotherTongueList/MotherTongue"):
        langs.append(item(title=_xt(m, "Description/Label"), description="Mother tongue"))
    for f in lp.findall("Skills/Linguistic/ForeignLanguageList/ForeignLanguage"):
        lv = f.find("ProficiencyLevel")
        lev = ", ".join(f"{k}: {_xt(lv, k)}" for k in ("Listening", "Reading", "SpokenInteraction", "SpokenProduction", "Writing") if _xt(lv, k))
        langs.append(item(title=_xt(f, "Description/Label"), description=lev))
    if langs:
        secs.append(section("languages", "Language skills", items=langs))
    sk = []
    for k, label in (("Communication", "Communication skills"), ("Organisational", "Organisational skills"), ("JobRelated", "Job-related skills"),
                     ("Computer", "Digital skills"), ("Other", "Other skills")):
        d = _html_text(_xt(lp, f"Skills/{k}/Description"))
        if d:
            sk.append(item(title=label, description=d))
    if sk:
        secs.append(section("skills", "Personal skills", items=sk))
    other = []
    for a in lp.findall("AchievementList/Achievement"):
        lab = _xt(a, "Title/Label") or _xt(a, "Title/Code")
        other.append((lab, _html_text(_xt(a, "Description"))))
    pubs = [d for lab, d in other if re.search(r"publi", lab, re.I)]
    for lab, d in other:
        if re.search(r"publi", lab, re.I):
            continue
        typ = heading_type(lab) or "custom"
        lines = [(x, "b") for x in d.split("\n") if x.strip()]
        s = section(typ, lab)
        if SECTION_TYPES[typ]["kind"] in ("text", "tags"):
            s["text"] = d
        else:
            s["items"] = _entries_from(lines, typ)
        secs.append(s)
    if pubs:
        s = section("publications", "Publications")
        s["pubs"]["source"] = "manual"
        s["items"] = _pubs_from([(x, "b") for d in pubs for x in d.split("\n") if x.strip()])
        secs.append(s)
    return {"header": h, "sections": secs, "format": "europass", "photo": photo}


def parse_json(raw: bytes) -> dict:
    try:
        d = json.loads(raw.decode("utf-8", "replace"))
    except ValueError as exc:
        raise ImportError_("This JSON file could not be read.") from exc
    if isinstance(d, dict) and d.get("papershelf_cv"):
        cv = d["papershelf_cv"]
        return {"header": cv.get("header") or {}, "sections": cv.get("sections") or [], "format": "papershelf", "cv": cv,
                "photo": (cv.get("photo") or {}).get("data", "")}
    if not isinstance(d, dict) or "basics" not in d:
        raise ImportError_("This JSON file is not a CV (PaperShelf CV or JSON Resume).")
    b = d.get("basics") or {}
    h = blank()["header"]
    h.update(name=b.get("name") or "", title=b.get("label") or "", email=b.get("email") or "", phone=b.get("phone") or "",
             website=b.get("url") or "")
    loc = b.get("location") or {}
    h["address"] = ", ".join(x for x in (loc.get("city"), loc.get("countryCode")) if x)
    for p in b.get("profiles") or []:
        net = (p.get("network") or "").lower()
        if "orcid" in net:
            h["orcid"] = p.get("username") or ""
        elif "github" in net:
            h["github"] = p.get("username") or ""
        elif "linkedin" in net:
            h["linkedin"] = p.get("url") or ""
        elif "scholar" in net:
            h["scholar"] = p.get("url") or ""
    secs = []
    if b.get("summary"):
        secs.append(section("summary", text=b["summary"]))
    hl = lambda x: "\n".join("• " + y for y in x.get("highlights") or [])  # noqa: E731
    conv = [("work", "positions", lambda x: item(start=x.get("startDate", "")[:7], end=x.get("endDate", "")[:7] or "present", title=x.get("position", ""), org=x.get("name", ""), location=x.get("location", ""), description=((x.get("summary") or "") + "\n" + hl(x)).strip(), url=x.get("url", ""))),
            ("education", "education", lambda x: item(start=x.get("startDate", "")[:7], end=x.get("endDate", "")[:7], title=" ".join(y for y in (x.get("studyType"), x.get("area")) if y), org=x.get("institution", ""), description=x.get("score", ""))),
            ("awards", "awards", lambda x: item(start=x.get("date", "")[:7], title=x.get("title", ""), org=x.get("awarder", ""), description=x.get("summary", ""))),
            ("volunteer", "service", lambda x: item(start=x.get("startDate", "")[:7], end=x.get("endDate", "")[:7], title=x.get("position", ""), org=x.get("organization", ""), description=x.get("summary", ""))),
            ("skills", "skills", lambda x: item(title=x.get("name", ""), description=", ".join(x.get("keywords") or []))),
            ("languages", "languages", lambda x: item(title=x.get("language", ""), description=x.get("fluency", ""))),
            ("references", "references", lambda x: item(title=x.get("name", ""), description=x.get("reference", ""))),
            ("projects", "grants", lambda x: item(start=x.get("startDate", "")[:7], end=x.get("endDate", "")[:7], title=x.get("name", ""), description=x.get("description", "")))]
    for key, typ, fn in conv:
        if d.get(key):
            secs.append(section(typ, items=[fn(x) for x in d[key]]))
    if d.get("interests"):
        secs.append(section("interests", text=", ".join(i.get("name", "") for i in d["interests"])))
    if d.get("publications"):
        s = section("publications")
        s["pubs"]["source"] = "manual"
        s["items"] = [item(start=x.get("releaseDate", "")[:4], title=". ".join(y for y in (x.get("name"), x.get("publisher")) if y), url=x.get("url", "")) for x in d["publications"]]
        secs.append(s)
    return {"header": h, "sections": secs, "format": "jsonresume"}


def _europass_like(lines) -> bool:
    marks = set()
    for t, _ in lines:
        m = re.match(r"(?i)\s*(mother tongue|personal skills|education and training|job-related skills|digital (competence|skills)|"
                     r"communication skills|organisational( / managerial)? skills|other language\(s\)|madrelingua|competenze personali|istruzione e formazione)\b", t)
        if m:
            marks.add(m.group(1).lower())
    return len(marks) >= 2 or any("europass" in t.lower() for t, _ in lines[:80])


FORMAT_NAMES = {"pdf": "PDF", "docx": "Word (.docx)", "odt": "OpenDocument (.odt)", "tex": "LaTeX", "europass": "Europass",
                "jsonresume": "JSON Resume", "papershelf": "PaperShelf CV", "text": "plain text / Markdown"}


# --------------------------------------------------------------------------- #
# The look of an imported file (fonts, sizes, colours, where the dates go): used by the "Like the original" style.
FONT_MAP = [
    (r"lmroman|cmr\d|cmu ?serif|latinmodern.*roman|computermodern", '"Latin Modern Roman","CMU Serif","Computer Modern Serif","Charter","Palatino",Georgia,serif'),
    (r"lmsans|cmss|cmu ?sans|latinmodern.*sans", '"Latin Modern Sans","CMU Sans Serif","Helvetica Neue",Arial,sans-serif'),
    (r"times|nimbusrom|termes|liberationserif|tinos", '"Times New Roman",Times,"TeX Gyre Termes",serif'),
    (r"helvetica|arial|nimbussan|liberationsans|arimo|heros", '"Helvetica Neue",Helvetica,Arial,sans-serif'),
    (r"calibri|carlito", 'Calibri,Carlito,"Segoe UI","Helvetica Neue",Arial,sans-serif'),
    (r"cambria|caladea", 'Cambria,Caladea,Georgia,serif'),
    (r"garamond", '"EB Garamond",Garamond,"Adobe Garamond Pro",Georgia,serif'),
    (r"palatino|pagella|palladio|bookantiqua", '"Palatino Linotype",Palatino,"TeX Gyre Pagella",Georgia,serif'),
    (r"charter", '"Charter","Bitstream Charter",Georgia,serif'),
    (r"georgia", 'Georgia,serif'),
    (r"sourcesans", '"Source Sans 3","Source Sans Pro","Helvetica Neue",Arial,sans-serif'),
    (r"sourceserif", '"Source Serif 4","Source Serif Pro",Georgia,serif'),
    (r"roboto", 'Roboto,"Helvetica Neue",Arial,sans-serif'),
    (r"opensans", '"Open Sans","Helvetica Neue",Arial,sans-serif'),
    (r"lato", 'Lato,"Helvetica Neue",Arial,sans-serif'),
    (r"fira", '"Fira Sans","Helvetica Neue",Arial,sans-serif'),
    (r"inter", 'Inter,"Helvetica Neue",Arial,sans-serif'),
    (r"aptos", 'Aptos,Calibri,"Helvetica Neue",Arial,sans-serif'),
    (r"segoe", '"Segoe UI","Helvetica Neue",Arial,sans-serif'),
    (r"verdana", 'Verdana,sans-serif'),
    (r"tahoma", 'Tahoma,Verdana,sans-serif'),
    (r"baskerville", 'Baskerville,"Libre Baskerville",Georgia,serif'),
    (r"didot", 'Didot,"Bodoni 72",Georgia,serif'),
]
SERIF_HINT = re.compile(r"(?i)roman|serif(?!.*sans)|times|garamond|georgia|palatino|cambria|charter|minion|book|baskerville|didot|caslon|bodoni|pagella|termes")


def font_css(name: str) -> str:
    """'ABCDEF+LMRoman10-Bold' -> a CSS font-family list that looks as close as possible."""
    fam = re.sub(r"^[A-Z]{6}\+", "", name or "").split(",")[0]
    fam = re.split(r"[-_](?=(bold|italic|regular|light|medium|semibold|black|oblique|roman$|it$|bd|bi))", fam, flags=re.I)[0] if "-" in fam or "_" in fam else fam
    key = re.sub(r"[^a-z0-9]", "", fam.lower())
    for rx, css in FONT_MAP:
        if re.search(rx, key):
            return css
    nice = re.sub(r"(?<=[a-z])(?=[A-Z])", " ", re.sub(r"(MT|PS|Std|Pro)$", "", fam)).strip()
    generic = "serif" if SERIF_HINT.search(fam) else "sans-serif"
    return (f'"{nice}",' if nice and re.fullmatch(r"[\w .]+", nice) else "") + ('Georgia,serif' if generic == "serif" else '"Helvetica Neue",Arial,sans-serif')


def _hex(rgb) -> str:
    return "#" + "".join(f"{max(0, min(255, round(c * 255))):02x}" for c in rgb)


def _col(op: bytes, args) -> str:
    try:
        v = [float(a) for a in args if isinstance(a, (int, float)) or hasattr(a, "as_numeric")]
    except (TypeError, ValueError):
        return ""
    if op in (b"rg", b"RG") and len(v) >= 3:
        return _hex(v[:3])
    if op in (b"g", b"G") and v:
        return _hex([v[0]] * 3)
    if op in (b"k", b"K") and len(v) >= 4:
        c, m, y, k = v[:4]
        return _hex([(1 - c) * (1 - k), (1 - m) * (1 - k), (1 - y) * (1 - k)])
    if op in (b"sc", b"scn") and len(v) in (1, 3):
        return _hex(v * 3 if len(v) == 1 else v)
    return ""


def _dark(c: str) -> bool:
    r, g, b = (int(c[i:i + 2], 16) for i in (1, 3, 5))
    return r + g + b < 60


def _look_finish(spans: list, lines: list, margin_pt: float | None, rules: int) -> dict:
    """spans: (text, font, size, colour, bold, italic, caps) -> look."""
    if not spans:
        return {}
    from collections import Counter
    wsize, wfont, wcol = Counter(), Counter(), Counter()
    for t, f, sz, c, b, it, cp in spans:
        wsize[round(sz * 2) / 2] += len(t)
    body = wsize.most_common(1)[0][0]
    bolds = Counter(round(x[2] * 2) / 2 for x in spans if x[4] and abs(x[2] - body) < 2.2 and not heading_type(x[0]))
    small = None
    if bolds and bolds.most_common(1)[0][0] > body + .4:   # descriptions smaller than the entries: the entries give the size
        small, body = body, bolds.most_common(1)[0][0]
    for t, f, sz, c, b, it, cp in spans:
        if abs(sz - body) < .6 and not b and not it:
            wfont[f] += len(t)
            wcol[c] += len(t)
    if not wfont:
        for t, f, sz, c, b, it, cp in spans:
            if abs(sz - (small or body)) < .6 and not b and not it:
                wfont[f] += len(t)
                wcol[c] += len(t)
    look = {"font": font_css(wfont.most_common(1)[0][0] if wfont else ""), "size": body,
            "text": (wcol.most_common(1)[0][0] if wcol else "#000000")}
    if small:
        dcol = Counter(x[3] for x in spans if abs(x[2] - small) < .3 and not x[4])
        look["desc"] = {"size": small, "color": dcol.most_common(1)[0][0] if dcol else look["text"]}
    top = max(spans[:12], key=lambda x: x[2])
    look["name"] = {"font": font_css(top[1]), "size": round(top[2], 1), "color": top[3], "bold": top[4], "caps": top[6]}
    heads = [x for x in spans if heading_type(x[0]) and x[2] >= body - .2 and (x[4] or x[2] > body + .5 or x[3] != look["text"] or x[0].isupper())]
    if heads:
        hs = Counter((h[1], round(h[2], 1), h[3], h[4], h[0].isupper() and any(ch.isalpha() for ch in h[0]), h[6]) for h in heads).most_common(1)[0][0]
        look["heading"] = {"font": font_css(hs[0]), "size": hs[1], "color": hs[2], "bold": hs[3], "upper": hs[4], "caps": hs[5],
                           "rule": rules >= max(2, len(heads) * .6)}
    after = [x for x in spans[spans.index(top) + 1:spans.index(top) + 4] if x[2] > body + .4 and not heading_type(x[0])]
    if after:
        look["title"] = {"size": round(after[0][2], 1), "color": after[0][3], "bold": after[0][4]}
    ital = Counter()
    for x in spans:
        if x[5] and abs(x[2] - body) < .4:
            ital[x[3]] += len(x[0])
    if ital:
        look["org"] = {"italic": True, "color": ital.most_common(1)[0][0]}
    if "desc" not in look:
        sm = Counter((round(x[2] * 2) / 2, x[3]) for x in spans if body - 1.6 < x[2] < body - .4 and not x[4])
        if sm and sum(sm.values()) > 30:
            (dsz, dcol), _ = sm.most_common(1)[0]
            look["desc"] = {"size": dsz, "color": dcol}
    links = Counter(x[3] for x in spans if re.search(r"@|https?://|www\.|github|orcid|doi\.org", x[0]) and x[3] != look["text"])
    accent = look.get("heading", {}).get("color") or (links.most_common(1)[0][0] if links else "")
    if accent and not _dark(accent):
        look["accent"] = accent
    if links:
        look["link"] = links.most_common(1)[0][0]
    left = right = 0
    for txt in lines:
        txt = txt[0] if isinstance(txt, tuple) else txt
        if re.match(rf"^\s*{_DATE}(?:\s*[-–—]+\s*(?:{_DATE}|{_NOW}))?\s{{3,}}\S", txt or "", re.I):
            left += 1
        elif re.search(rf"\S\s{{3,}}{_DATE}(?:\s*[-–—]+\s*(?:{_DATE}|{_NOW}))?\s*$", txt or "", re.I):
            right += 1
    look["dates"] = "right" if right > left else "left"
    if margin_pt:
        look["margin"] = round(max(10, min(32, margin_pt / 72 * 25.4)), 1)
    return look


def look_pdf(raw: bytes, lines: list) -> dict:
    try:
        from pypdf import PdfReader
        rd = PdfReader(io.BytesIO(raw))
        spans, state, xs, xpos = [], {"c": "#000000", "rules": 0}, [], []
        for pg in rd.pages[:2]:
            def before(op, args, cm, tm):
                if op in (b"rg", b"g", b"k", b"sc", b"scn"):
                    c = _col(op, args)
                    if c:
                        state["c"] = c
                elif op == b"re" and len(args) == 4:
                    try:
                        if 0 < abs(float(args[3])) < 2 and abs(float(args[2])) > 150:
                            state["rules"] += 1
                    except (TypeError, ValueError):
                        pass
                elif op == b"l":
                    state["rules"] += 0.5

            def vt(text, cm, tm, fd, fs):
                t = (text or "").strip()
                if not t or not fd:
                    return
                sc = abs(tm[0] * cm[0]) or abs(tm[3] * cm[3]) or 1
                f = str(fd.get("/BaseFont") or "")
                low = f.lower()
                spans.append((t, f, fs * sc, state["c"], bool(re.search(r"bold|black|heavy|semibold|bd\b|-b$", low)),
                              bool(re.search(r"italic|oblique|-it\b|-i$|ti\d", low)), bool(re.search(r"caps|-sc\b|smallcap", low))))
                x = tm[4] * cm[0] + cm[4]
                if x > 5:
                    xs.append(x)
                    xpos.append((x, len(t), round(fs * sc * 2) / 2, state["c"], spans[-1][4]))
            pg.extract_text(visitor_operand_before=before, visitor_text=vt)
        margin = sorted(xs)[len(xs) // 20] if len(xs) > 20 else None
        try:
            lay = "\n".join(pg.extract_text(extraction_mode="layout", layout_mode_space_vertically=False) for pg in rd.pages[:3]).split("\n")
        except Exception:  # noqa: BLE001
            lay = []
        look = _look_finish(spans, lay or lines, margin, int(state["rules"]))
        if margin and look:   # descriptions indented under the entries (a common LaTeX look)
            from collections import Counter
            ind = [p for p in xpos if margin + 6 < p[0] < margin + 45 and not p[4]]
            if sum(p[1] for p in ind) > .2 * sum(p[1] for p in xpos):
                cx, cs, cc = Counter(), Counter(), Counter()
                for x, n, sz, c, _ in ind:
                    cx[round(x)] += n
                    cs[sz] += n
                    cc[c] += n
                look["desc"] = {"size": cs.most_common(1)[0][0], "color": cc.most_common(1)[0][0],
                                "indent": round((cx.most_common(1)[0][0] - margin) / 72 * 25.4, 1)}
                rest = Counter()
                for x, n, sz, c, _ in xpos:
                    if x <= margin + 6 and abs(sz - look["size"]) < 1.6:
                        rest[sz] += n
                if rest:
                    look["size"] = rest.most_common(1)[0][0]
        return look
    except Exception:  # noqa: BLE001 - the look is a bonus, never a reason to fail the import
        return {}


def look_docx(raw: bytes, lines: list) -> dict:
    try:
        z = zipfile.ZipFile(io.BytesIO(raw))
        doc = ET.fromstring(z.read("word/document.xml"))
        try:
            sty = ET.fromstring(z.read("word/styles.xml"))
        except KeyError:
            sty = None
        theme = {}
        try:
            th = z.read("word/theme/theme1.xml").decode("utf-8", "replace")
            m1, m2 = re.search(r'<a:majorFont>\s*<a:latin typeface="([^"]+)"', th), re.search(r'<a:minorFont>\s*<a:latin typeface="([^"]+)"', th)
            theme = {"major": m1.group(1) if m1 else "", "minor": m2.group(1) if m2 else ""}
        except KeyError:
            pass

        def props(rpr, base=None):
            d = dict(base or {})
            if rpr is None:
                return d
            f = rpr.find(f"{W}rFonts")
            if f is not None:
                fn = f.get(f"{W}ascii") or f.get(f"{W}hAnsi")
                if not fn and f.get(f"{W}asciiTheme"):
                    fn = theme.get("major" if "major" in f.get(f"{W}asciiTheme") else "minor")
                if fn:
                    d["font"] = fn
            for tag, key in (("sz", "size"),):
                e = rpr.find(f"{W}{tag}")
                if e is not None and (e.get(f"{W}val") or "").isdigit():
                    d[key] = int(e.get(f"{W}val")) / 2
            c = rpr.find(f"{W}color")
            if c is not None and re.fullmatch(r"[0-9A-Fa-f]{6}", c.get(f"{W}val") or ""):
                d["color"] = "#" + c.get(f"{W}val").lower()
            for tag in ("b", "i", "caps", "smallCaps"):
                e = rpr.find(f"{W}{tag}")
                if e is not None:
                    d[tag] = (e.get(f"{W}val") or "true") not in ("0", "false")
            return d
        base = {"font": theme.get("minor") or "Calibri", "size": 11, "color": "#000000"}
        styles = {}
        if sty is not None:
            dd = sty.find(f"{W}docDefaults/{W}rPrDefault/{W}rPr")
            base = props(dd, base)
            for st in sty.iter(f"{W}style"):
                sid = st.get(f"{W}styleId")
                styles[sid] = (st.find(f"{W}basedOn").get(f"{W}val") if st.find(f"{W}basedOn") is not None else None, st.find(f"{W}rPr"))

        def style_props(sid, depth=0):
            if not sid or sid not in styles or depth > 6:
                return dict(base)
            parent, rpr = styles[sid]
            return props(rpr, style_props(parent, depth + 1))
        spans = []
        for p in doc.iter(f"{W}p"):
            ps = p.find(f"{W}pPr/{W}pStyle")
            pp = style_props(ps.get(f"{W}val") if ps is not None else "Normal" if "Normal" in styles else None)
            for r in p.iter(f"{W}r"):
                t = "".join(x.text or "" for x in r.iter(f"{W}t")).strip()
                if not t:
                    continue
                d = props(r.find(f"{W}rPr"), pp)
                spans.append((t, d.get("font", ""), float(d.get("size", 11)), d.get("color", "#000000"), bool(d.get("b")), bool(d.get("i")),
                              bool(d.get("smallCaps"))))
        # paragraph text decides headings better than single runs
        look = _look_finish(spans, lines, None, 0)
        try:
            sect = doc.find(f".//{W}sectPr/{W}pgMar")
            if sect is not None and (sect.get(f"{W}left") or "").isdigit():
                look["margin"] = round(max(10, min(32, int(sect.get(f"{W}left")) / 1440 * 25.4)), 1)
        except (TypeError, ValueError):
            pass
        return look
    except Exception:  # noqa: BLE001
        return {}


def look_from_file(filename: str, raw: bytes) -> dict:
    """For CVs imported before the look was kept: read it again from the saved original."""
    ext = Path(filename or "").suffix.lower()
    if raw[:5] == b"%PDF-":
        return look_pdf(raw, [])
    if ext in (".docx", ".dotx"):
        try:
            return look_docx(raw, _lines_docx(raw)[1])
        except ImportError_:
            return {}
    return {}


def parse_file(filename: str, raw: bytes) -> dict:
    ext = Path(filename or "").suffix.lower()
    if not raw:
        raise ImportError_("The file is empty.")
    head = {}
    tex_raw = None
    if ext == ".pdf" or raw[:5] == b"%PDF-":
        kind, data = _lines_pdf(raw)
        if kind == "europass":
            r = parse_europass_xml(data)
            r["format_note"] = "Europass PDF: the data saved inside the file was used, so nothing was guessed."
            return r
        lines = data
        fmt = "pdf"
    elif ext in (".docx", ".dotx"):
        fmt, lines = _lines_docx(raw)
        if _europass_like(lines):
            fmt = "europass"
    elif ext == ".odt":
        fmt, lines = _lines_odt(raw)
    elif ext in (".tex", ".latex"):
        fmt, lines, head = _lines_tex(raw)
        tex_raw = raw
    elif ext == ".xml":
        return parse_europass_xml(raw)
    elif ext == ".json":
        return parse_json(raw)
    elif ext in (".txt", ".md", ".markdown", ".text", ""):
        fmt, lines = _lines_text(raw)
    elif ext == ".doc":
        raise ImportError_("Old Word files (.doc) can't be read: open it in Word and save it as .docx, or as PDF.")
    elif ext == ".rtf":
        raise ImportError_("RTF can't be read: save it as .docx or PDF.")
    else:
        raise ImportError_(f"PaperShelf can't read {ext} files. Use PDF, Word (.docx), OpenDocument (.odt), LaTeX (.tex), Europass (.xml or PDF), JSON Resume or text.")
    if fmt == "pdf" and _europass_like(lines):
        fmt = "europass"
    r = _structure(lines, head, fmt)
    if not r["sections"] and not r["header"]["name"]:
        raise ImportError_("No CV structure was recognised in this file.")
    look = look_pdf(raw, lines) if fmt in ("pdf", "europass") and raw[:5] == b"%PDF-" else \
        look_docx(raw, lines) if ext in (".docx", ".dotx") else {}
    if look:
        r["look"] = look
    if tex_raw is not None and len(tex_raw) <= TEX_MAX and b"\\begin{document}" in tex_raw:
        r["tex_src"] = tex_raw.decode("utf-8", "replace")
    return r


def from_parsed(parsed: dict, mode: str, filename: str, prof: dict | None = None, works: list | None = None,
                use_profile_pubs: bool = False, fill_from_profile: bool = False) -> dict:
    """mode 'faithful': keep the file's headings, order and wording; 'papershelf': standard sections, order and style."""
    if parsed.get("cv"):
        cv = parsed["cv"]
        cv.setdefault("sections", [])
        cv["name"] = (cv.get("name") or "Imported CV")
        cv["created"] = cv["updated"] = _now()
        return cv
    stem = Path(filename or "CV").stem
    cv = blank(stem if mode == "faithful" else f"{stem} (PaperShelf style)")
    cv["header"].update({k: v for k, v in (parsed.get("header") or {}).items() if v})
    if parsed.get("photo"):
        cv["photo"] = {"source": "file", "data": parsed["photo"]}
    secs = [dict(s) for s in parsed.get("sections") or []]
    fmt = parsed.get("format") or ""
    cv["footnote"] = parsed.get("footnote") or ""
    cv["look"] = parsed.get("look") or {}
    if mode == "faithful":
        cv["style"] = "europass" if fmt == "europass" else "original" if cv["look"] else "classic"
        cv["accent"] = "#1f4e9a" if fmt == "europass" else cv["look"].get("accent") or "#3a3f47"
        cv["sections"] = secs
    else:
        merged: dict = {}
        out = []
        for s in list(secs):   # "Languages: Italian (native), English (C1)" written inside the skills -> its own section
            if s["type"] == "skills":
                for it in list(s.get("items") or []):
                    if re.match(r"(?i)(foreign )?languages?|lingue", it.get("title") or "") and it.get("description"):
                        s["items"].remove(it)
                        secs.append(section("languages", items=[item(title=re.split(r"\s*[(:–-]\s*", x.strip(), 1)[0].strip(),
                                                                     description=x.strip()[len(re.split(r"\s*[(:–-]\s*", x.strip(), 1)[0]):].strip(" ():–-"))
                                                                for x in re.split(r"[,;]\s*(?![^()]*\))", it["description"]) if x.strip()]))
        for s in secs:
            t = s["type"]
            if s.get("hidden"):
                continue
            if t != "custom" and t in merged:
                tgt = merged[t]
                tgt["items"].extend(s.get("items") or [])
                tgt["text"] = ", ".join(x for x in (tgt.get("text"), s.get("text")) if x) if SECTION_TYPES[t]["kind"] == "tags" else \
                    "\n\n".join(x for x in (tgt.get("text"), s.get("text")) if x)
                continue
            if t != "custom":
                s["title"] = SECTION_TYPES[t]["title"]
                merged[t] = s
            out.append(s)
        rank = {t: i for i, t in enumerate(ORDER)}
        out.sort(key=lambda s: rank.get(s["type"], 99))
        cv["sections"] = out
    for s in cv["sections"]:
        if s["type"] == "publications":
            base = section("publications")["pubs"]
            base.update(s.get("pubs") or {})
            s["pubs"] = base
            if use_profile_pubs and works:
                s["pubs"]["source"] = "curated"
                s["items"] = []
    if use_profile_pubs and works and not any(s["type"] == "publications" for s in cv["sections"]):
        _insert_ordered(cv["sections"], section("publications"))
    if fill_from_profile and prof:
        for sug in suggestions(cv, prof, None)["updates"]:
            if sug["op"]["op"] in ("add_item", "set_text") or (sug["op"]["op"] == "header" and not any(cv["header"].get(k) for k in sug["op"]["set"])):
                apply(cv, sug["op"], prof)
    cv["pubs_known"] = [w["key"] for w in works or [] if w.get("key")]
    if works:
        curate_init(cv, works)
    cv["origin"] = {"format": fmt, "file": filename, "mode": mode, "at": _now(), "note": parsed.get("format_note", "")}
    if parsed.get("tex_src"):
        cv["tex"] = {"file": Path(filename or "cv.tex").name, "source": parsed["tex_src"], "at": _now(),
                     "head": {k: v for k, v in (parsed.get("header") or {}).items() if isinstance(v, str) and v},
                     **_tex_memory(parsed["tex_src"], parsed.get("sections") or [])}
    return cv


def summary_of(parsed: dict) -> dict:
    return {"format": parsed.get("format"), "format_name": FORMAT_NAMES.get(parsed.get("format"), parsed.get("format")),
            "note": parsed.get("format_note", ""), "name": (parsed.get("header") or {}).get("name", ""),
            "photo": bool(parsed.get("photo")), "look": bool(parsed.get("look")), "tex": bool(parsed.get("tex_src")),
            "sections": [{"title": s.get("title"), "type": s.get("type"), "standard": SECTION_TYPES.get(s.get("type"), {}).get("title"),
                          "n": len(s.get("items") or []) or (1 if s.get("text") else 0), "hidden": s.get("hidden", False)}
                         for s in parsed.get("sections") or []]}


# --------------------------------------------------------------------------- #
# Publications chosen one by one (the default): the CV keeps its own list
#   cv["pubs_list"]    {key: {"cat": type in the CV, "snap": copy of the reference, "added": date}}
#   cv["pubs_skipped"] [keys you decided not to list]
# Anything else the profile brings is "to review": nothing enters the CV by itself, and a paper that
# disappears from the profile (or changes its key) stays in the CV thanks to its copy.
# --------------------------------------------------------------------------- #
SNAP_FIELDS = ("title", "authors", "year", "venue", "volume", "issue", "pages", "doi", "url", "category", "source_type", "role")
CAT_RANK = {"article": 6, "conference": 5, "book": 4, "thesis": 3, "preprint": 2, "abstract": 1, "data": 0, "other": 0}


def _nt(t) -> str:
    return " ".join(re.sub(r"[^a-z0-9]+", " ", _ascii(t)).split())


def _same_title(a: str, b: str) -> bool:
    if not a or not b:
        return False
    if a == b:
        return True
    if min(len(a), len(b)) < 25:
        return False
    import difflib
    return difflib.SequenceMatcher(None, a, b).ratio() >= 0.9


def _quality(w) -> tuple:
    return (CAT_RANK.get(w.get("category"), 0), bool(w.get("doi")), bool(w.get("venue")), bool(w.get("volume") or w.get("pages")), len(w.get("authors") or []))


def snapshot(w: dict) -> dict:
    return {k: w.get(k) for k in SNAP_FIELDS if w.get(k) not in (None, "", [])}


def review_info(cv: dict, works: list) -> list:
    """Every profile work with its state for this CV (in / skipped / new), the type used in the CV,
    a recommendation and why (duplicate, repository file, preprint of a published paper…)."""
    lst, skipped = cv.get("pubs_list") or {}, set(cv.get("pubs_skipped") or [])
    nts = {w["key"]: _nt(w.get("title")) for w in works if w.get("key")}
    in_nt = {(_nt((v.get("snap") or {}).get("title")), k) for k, v in lst.items()}
    keyset = {w["key"] for w in works if w.get("key")}
    out = []
    for w in works:
        k = w.get("key")
        if not k:
            continue
        cat = (lst.get(k) or {}).get("cat") or w.get("category") or "other"
        rec, why, dup = True, "", ""
        if w.get("category") in ("data", "other"):
            rec, why = False, w.get("cat_note") or ("dataset / repository file" if w.get("category") == "data" else "not a paper")
        elif w.get("category") == "abstract":
            rec, why = False, "abstract / poster (add it if your CV lists them)"
        elif w.get("category") == "preprint" and w.get("published_as") and w["published_as"] in keyset:
            rec, why, dup = False, "preprint of a paper that is now published", w["published_as"]
        if rec:   # the same work twice (different DOIs, ORCID + OpenAlex copies…)
            for o in works:
                ok = o.get("key")
                if not ok or ok == k or not _same_title(nts.get(k), nts.get(ok)):
                    continue
                if abs((o.get("year") or 0) - (w.get("year") or 0)) > 2:
                    continue
                qo, qw = _quality(o), _quality(w)
                if ok in lst or (ok not in skipped and k not in lst and (qo > qw or (qo == qw and ok < k))):
                    rec, why, dup = False, "duplicate of another entry", ok
                    break
            if rec and k not in lst:
                for t, lk in in_nt:
                    if lk != k and lk not in keyset and _same_title(nts.get(k), t):
                        rec, why, dup = False, "already in the CV (earlier copy)", lk
                        break
        state = "in" if k in lst else "skipped" if k in skipped else "new"
        out.append({"key": k, "state": state, "cat": cat, "profile_cat": w.get("category"), "rec": rec, "why": why, "dup_of": dup,
                    "title": w.get("title"), "year": w.get("year"), "venue": w.get("venue"), "doi": w.get("doi"),
                    "authors": (w.get("authors") or [])[:4], "n_authors": len(w.get("authors") or []), "role": w.get("role"),
                    "note": w.get("cat_note") or ""})
    # entries kept from earlier profiles that are no longer there
    hidden = set(cv.get("_hidden") or [])
    for k, v in lst.items():
        if k not in keyset and k not in hidden:
            sn = v.get("snap") or {}
            out.append({"key": k, "state": "in", "cat": v.get("cat") or sn.get("category") or "other", "profile_cat": None, "rec": True,
                        "why": "no longer in your profile: kept from the copy saved in the CV", "dup_of": "", "title": sn.get("title"),
                        "year": sn.get("year"), "venue": sn.get("venue"), "doi": sn.get("doi"), "authors": (sn.get("authors") or [])[:4],
                        "n_authors": len(sn.get("authors") or []), "role": sn.get("role"), "note": "", "orphan": True})
    return out


def needs_init(cv: dict) -> bool:
    return any(x["type"] == "publications" and (x.get("pubs") or {}).get("source") == "curated" for x in cv.get("sections") or []) \
        and not cv.get("pubs_list") and not cv.get("pubs_skipped")


def curate_init(cv: dict, works: list):
    """First selection: the recommended works go in, the rest is marked as skipped (nothing waits for review)."""
    cv["pubs_list"], cv["pubs_skipped"] = {}, []
    info = review_info(cv, works)
    byk = {w["key"]: w for w in works if w.get("key")}
    for r in sorted(info, key=lambda r: not r["rec"]):
        if r["rec"]:
            cv["pubs_list"][r["key"]] = {"cat": r["cat"], "snap": snapshot(byk[r["key"]]), "added": _now()[:10]}
        else:
            cv["pubs_skipped"].append(r["key"])
    cv["pubs_known"] = list(byk)


def pubs_update(cv: dict, works: list, include=(), skip=(), remove=(), cats=None):
    byk = {w["key"]: w for w in works if w.get("key")}
    lst = cv.setdefault("pubs_list", {})
    sk = list(cv.get("pubs_skipped") or [])
    for k in include:
        if k in byk:
            lst[k] = {"cat": (cats or {}).get(k) or (lst.get(k) or {}).get("cat") or byk[k].get("category") or "other",
                      "snap": snapshot(byk[k]), "added": (lst.get(k) or {}).get("added") or _now()[:10]}
        sk = [x for x in sk if x != k]
    for k in list(skip) + list(remove):
        lst.pop(k, None)
        if k in skip and k not in sk:
            sk.append(k)
        if k in remove:
            sk = [x for x in sk if x != k]
    for k, c in (cats or {}).items():
        if k in lst and c in PUB_CATS:
            lst[k]["cat"] = c
    cv["pubs_skipped"] = sk
    cv["pubs_known"] = list(dict.fromkeys((cv.get("pubs_known") or []) + list(byk)))


def curated_works(cv: dict, works: list) -> list:
    """The works chosen for the CV: fresh from the profile when they are still there, else from the saved copy."""
    byk = {w["key"]: w for w in works or [] if w.get("key")}
    by_doi = {(w.get("doi") or "").lower(): w for w in works or [] if w.get("doi")}
    hidden = set(cv.get("_hidden") or [])   # hidden in your profile (Researchers tab): out of the CV too
    out = []
    for k, v in (cv.get("pubs_list") or {}).items():
        if k in hidden:
            continue
        sn = v.get("snap") or {}
        w = byk.get(k) or (by_doi.get((sn.get("doi") or "").lower()) if sn.get("doi") else None)
        w = dict(w) if w else dict(sn, key=k)
        w["category"] = v.get("cat") or w.get("category") or "other"
        out.append(w)
    out.sort(key=lambda w: (-(w.get("year") or 0), (w.get("title") or "").lower()))
    return out


def _html_md(ref_h: str) -> str:
    """A reference rendered as HTML -> the typed form (_italic_, **bold**), to be edited by hand."""
    t = re.sub(r"</?(i|em)>", "_", ref_h or "")
    t = re.sub(r"</?(b|strong)[^>]*>", "**", t)
    t = re.sub(r"<[^>]+>", "", t)
    return re.sub(r"\s+", " ", H.unescape(t)).strip()


def _typed_has(texts: list, w: dict) -> bool:
    """Is this profile work already in a hand-typed list? (DOI, or the title inside a line)"""
    doi = (w.get("doi") or "").lower()
    nt = _nt(w.get("title"))[:70]
    for t in texts:
        low = t.lower()
        if doi and doi in low:
            return True
        if len(nt) >= 18 and nt in _nt(t):
            return True
    return False


def pubs_info(cv: dict, works: list) -> dict:
    """For the editor: each publications section as the PDF numbers it (by type), and for a hand-typed list the
    profile works it doesn't have yet, ready to insert as text."""
    import citations
    import people
    out = {}
    rinfo = {r["key"]: r for r in review_info(cv, works)} if works else {}
    for sec in cv.get("sections") or []:
        if sec.get("type") != "publications":
            continue
        p = sec.get("pubs") or {}
        groups = _pub_groups(sec, works or [], cv)
        total = sum(len(g) for _, g in groups)
        n = total
        extras = [it for it in sec.get("items") or [] if (it.get("title") or "").strip()]
        ei = 0
        gout = []
        for label, rows in groups:
            rr = []
            for ref_h, ref_t, w in rows:
                row = {"n": n if p.get("numbered", True) else None, "text": _html_md(ref_h)}
                if w:
                    row.update(key=w.get("key"), cat=(cv.get("pubs_list") or {}).get(w.get("key"), {}).get("cat") or w.get("category"))
                elif ei < len(extras):
                    row["item"] = extras[ei]["id"]
                    ei += 1
                rr.append(row)
                n -= 1
            gout.append({"label": label, "rows": rr, "cat": {v: k for k, v in PUB_LABELS.items()}.get(label)})
        info = {"groups": gout, "total": total}
        if p.get("source") == "manual" and works:
            texts = [it.get("title") or "" for it in sec.get("items") or []]
            miss = []
            for w in works:
                if not w.get("key") or _typed_has(texts, w):
                    continue
                r = rinfo.get(w["key"]) or {}
                paper = people.item_to_paper(w)
                miss.append({"key": w["key"], "ref": _html_md(citations.cite_html(paper, p.get("style") or "apa")), "year": w.get("year"),
                             "cat": w.get("category"), "rec": bool(r.get("rec", True)), "why": r.get("why") or ""})
            miss.sort(key=lambda x: (not x["rec"], -(x["year"] or 0)))
            info["missing"] = miss
        out[sec["id"]] = info
    return out


def pending_pubs(cv: dict, works: list) -> list:
    lst, sk = cv.get("pubs_list") or {}, set(cv.get("pubs_skipped") or [])
    return [w for w in works if w.get("key") and w["key"] not in lst and w["key"] not in sk]


# --------------------------------------------------------------------------- #
# Rendering
# --------------------------------------------------------------------------- #
def fmt_date(s: str) -> str:
    s = (s or "").strip()
    if not s:
        return ""
    if s.lower() == "present":
        return "present"
    m = re.fullmatch(r"((?:19|20)\d\d)-(\d\d)(?:-\d\d)?", s)
    if m and 1 <= int(m.group(2)) <= 12:
        return f"{MONTHS[int(m.group(2)) - 1]} {m.group(1)}"
    return s


def date_range(it: dict) -> str:
    a, b = fmt_date(it.get("start")), fmt_date(it.get("end"))
    if a and b and a != b:
        return f"{a} – {b}"
    return a or b


def _bold_me(html_ref: str, names: list) -> str:
    for fam, giv in names:
        if not fam:
            continue
        f = re.escape(fam)
        pats = [rf"{f},?\s+(?:{giv.upper()}[\w.\-]*\.?\s?)(?:[A-Z]\.?\s?-?)*" if giv else rf"{f},?\s+(?:[A-Z]\.?\s?-?)+",
                rf"(?:{giv.upper()}[\w.\-]*\.?\s?)(?:[A-Z]\.?\s?)*{f}" if giv else rf"(?:[A-Z]\.\s?)+{f}"]
        for p in pats:
            new = re.sub(rf"(?<![\w>])({p})(?![\w<])", r"<b class='me'>\1</b>", html_ref, flags=re.I)
            if new != html_ref:
                return new
    return html_ref


def _plain_name(n: str) -> str:
    n = re.sub(r"(?i)[,\s]+(ph\.?\s?d\.?|m\.?sc\.?|m\.?d\.?|dr\.?|prof\.?|mba|b\.?sc\.?)\s*$", "", n or "")
    return re.sub(r"(?i)^(dr|prof|dott|dott\.ssa|ing)\.?\s+", "", n).strip()


def _by_date(ws: list, p: dict) -> list:
    """Newest first (the default) or oldest first."""
    old = p.get("sort") == "oldest"
    return sorted(ws, key=lambda w: ((w.get("year") or 0) if old else -(w.get("year") or 0), (w.get("title") or "").lower()))


def _in_order(ws: list, order: list, p: dict | None = None) -> list:
    """Your own order (dragged) where you set one; papers not placed yet come by date: at the top, newest first,
    or at the bottom when the list goes oldest first."""
    if not order:
        return ws
    pos = {k: i for i, k in enumerate(order)}
    miss = len(order) if (p or {}).get("sort") == "oldest" else -1
    return sorted(ws, key=lambda w: pos.get(w.get("key"), miss))


def _cat_order(cats: list, p: dict) -> list:
    """The groups in your order (Preprints before Journal articles, if you dragged them so), the rest as usual."""
    go = [c for c in (p.get("group_order") or []) if c in cats]
    return go + [c for c in PUB_CATS if c in cats and c not in go]


def _pub_groups(sec: dict, works: list, cv: dict | None = None) -> list:
    """[(label, [(html, text, work-or-None)])]"""
    import citations
    import people
    p = sec.get("pubs") or {}
    style = p.get("style") or "apa"
    out = []
    if p.get("source") == "curated":
        chosen = curated_works(cv or {}, works)
        if p.get("papers_only"):
            chosen = [w for w in chosen if w.get("category") in PAPER_CATS]
        by_cat: dict = {}
        for w in chosen:
            by_cat.setdefault(w["category"], []).append(w)
        order = _cat_order(list(by_cat), p)
        if p.get("max"):
            keep = {id(w) for w in sorted(chosen, key=lambda w: -(w.get("year") or 0))[:int(p["max"])]}
            by_cat = {c: [w for w in v if id(w) in keep] for c, v in by_cat.items()}
        groups = [(PUB_LABELS.get(c, c), _in_order(_by_date(by_cat[c], p), p.get("order"), p)) for c in order] if p.get("group", True) else \
            [("", _in_order(_by_date(chosen, p), p.get("order"), p))]
        for label, g in groups:
            if g:
                out.append((label, [(citations.cite_html(people.item_to_paper(w), style), citations.cite_text(people.item_to_paper(w), style), w) for w in g]))
    elif p.get("source", "profile") == "profile" and works:
        cats = p.get("cats") if isinstance(p.get("cats"), list) else PUB_CATS
        if p.get("papers_only"):
            cats = [c for c in cats if c in PAPER_CATS]
        sel = set(p.get("selected") or [])
        excl = set(p.get("excluded") or [])     # works you unticked: they stay out, new ones still come in
        ws = [w for w in works if w.get("category") in cats and w.get("key") not in excl and (not p.get("only_selected") or w.get("key") in sel)]
        ws.sort(key=lambda w: (-(w.get("year") or 0), (w.get("title") or "").lower()))
        if p.get("max"):
            ws = ws[:int(p["max"])]
        ws = _in_order(_by_date(ws, p), p.get("order"), p)
        groups = [(PUB_LABELS.get(c, c), [w for w in ws if w.get("category") == c]) for c in _cat_order(cats, p)] if p.get("group", True) else [("", ws)]
        for label, g in groups:
            if not g:
                continue
            rows = []
            for w in g:
                paper = people.item_to_paper(w)
                ref_h, ref_t = citations.cite_html(paper, style), citations.cite_text(paper, style)
                rows.append((ref_h, ref_t, w))
            out.append((label, rows))
    extra = [it for it in sec.get("items") or [] if (it.get("title") or "").strip()]
    if extra:
        out.append(("" if not out else "Other / in press", [(_md_inline(it["title"]), it["title"], None) for it in extra]))
    return out


def _md_inline(t: str) -> str:
    """A typed reference: *italic* and **bold** are kept, the rest escaped."""
    t = esc(t or "")
    t = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", t)
    return re.sub(r"(?<![\w*])_(?!\s)(.+?)(?<!\s)_(?![\w*])", r"<i>\1</i>", t)


ROLE_MARK = {"first": "*", "co-first": "*", "sole": "*", "last": "†", "co-last": "†"}


def _role_mark(w, mode) -> str:
    if mode is True:
        mode = "first"
    r = (w or {}).get("role") or ""
    if mode in ("first", "both") and r in ("first", "co-first", "sole"):
        return "*"
    if mode == "both" and r in ("last", "co-last"):
        return "†"
    return ""


def _contacts(h: dict, links: bool = True) -> list:
    """[(label, text, href)]"""
    out = []
    if h.get("email"):
        out.append(("E-mail", h["email"], f"mailto:{h['email']}"))
    if h.get("phone"):
        out.append(("Phone", h["phone"], f"tel:{re.sub(r'[^+0-9]', '', h['phone'])}"))
    if h.get("website"):
        u = h["website"] if h["website"].startswith("http") else "https://" + h["website"]
        out.append(("Web", re.sub(r"^https?://(www\.)?", "", h["website"]).rstrip("/"), u))
    if h.get("orcid"):
        o = ORCID_RE.search(h["orcid"])
        o = o.group(1) if o else h["orcid"]
        out.append(("ORCID", o, f"https://orcid.org/{o}"))
    if h.get("github"):
        g = h["github"].rstrip("/").rsplit("/", 1)[-1]
        out.append(("GitHub", g, f"https://github.com/{g}"))
    if h.get("scholar"):
        out.append(("Scholar", "Google Scholar", h["scholar"]))
    if h.get("linkedin"):
        out.append(("LinkedIn", "LinkedIn", h["linkedin"]))
    if h.get("address"):
        out.append(("Address", h["address"], ""))
    if h.get("extra"):
        out.append(("", h["extra"], ""))
    return out


_ICONS = {
    "E-mail": '<path d="M3 6h18v12H3z" fill="none"/><path d="M3 7l9 6 9-6" fill="none"/>',
    "Phone": '<path d="M6 3h4l2 5-2.5 1.5a11 11 0 0 0 5 5L16 12l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 4 5a2 2 0 0 1 2-2z" fill="none"/>',
    "Web": '<circle cx="12" cy="12" r="9" fill="none"/><path d="M3 12h18M12 3c3 3.5 3 14.5 0 18M12 3c-3 3.5-3 14.5 0 18" fill="none"/>',
    "ORCID": '<circle cx="12" cy="12" r="9" fill="none"/><path d="M9 9v7M12 9v7h2a3.5 3.5 0 0 0 0-7h-2z" fill="none"/>',
    "GitHub": '<path d="M9 19c-4 1.5-4-2-6-2.5m12 4.5v-3.5a3 3 0 0 0-1-2.5c3-.3 6-1.5 6-6.5a5 5 0 0 0-1.3-3.5 4.6 4.6 0 0 0-.1-3.5s-1.1-.3-3.6 1.3a12 12 0 0 0-6.4 0C6.1 2.2 5 2.5 5 2.5a4.6 4.6 0 0 0-.1 3.5A5 5 0 0 0 3.6 9.5c0 5 3 6.2 6 6.5a3 3 0 0 0-1 2.5V22" fill="none"/>',
    "Scholar": '<path d="M2 9l10-5 10 5-10 5z" fill="none"/><path d="M6 11v5c3 2 9 2 12 0v-5" fill="none"/>',
    "LinkedIn": '<rect x="3" y="3" width="18" height="18" rx="2" fill="none"/><path d="M8 10v7M8 7v.01M12 17v-4a2 2 0 0 1 4 0v4M12 10v7" fill="none"/>',
    "Address": '<path d="M12 21s-7-6.5-7-12a7 7 0 0 1 14 0c0 5.5-7 12-7 12z" fill="none"/><circle cx="12" cy="9" r="2.5" fill="none"/>',
}


def _icon(label):
    p = _ICONS.get(label)
    return f'<svg class="ic" viewBox="0 0 24 24" aria-hidden="true" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round">{p}</svg>' if p else ""


def _para_html(s: str) -> str:
    s = esc(s or "").strip()
    s = re.sub(r"\*\*(.+?)\*\*", r"<b>\1</b>", s)
    s = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"<i>\1</i>", s)
    s = re.sub(r"(https?://[^\s<]+)", r'<a href="\1">\1</a>', s)
    lines = s.split("\n")
    if any(ln.strip().startswith(("• ", "- ")) for ln in lines):
        out, ul = [], []
        for ln in lines:
            if ln.strip().startswith(("• ", "- ")):
                ul.append(f"<li>{ln.strip()[2:]}</li>")
            elif ul and ln.strip():
                ul[-1] = ul[-1][:-5] + f'<br><span class="sub">{ln.strip()}</span></li>'
            else:
                if ul:
                    out.append("<ul>" + "".join(ul) + "</ul>")
                    ul = []
                if ln.strip():
                    out.append(f"<p>{ln}</p>")
        if ul:
            out.append("<ul>" + "".join(ul) + "</ul>")
        return "".join(out)
    return "".join(f"<p>{x}</p>" for x in s.split("\n\n") if x.strip()).replace("\n", "<br>")


def _metrics_values(sec, prof):
    m = (prof or {}).get("metrics") or {}
    labels = {"works_count": "Publications", "cited_by_count": "Citations", "h_index": "h-index", "i10_index": "i10-index"}
    return [(labels[k], f"{m[k]:,}") for k in sec.get("metrics") or labels if k in labels and m.get(k) is not None]


def _visible_sections(cv):
    out = []
    for s in cv.get("sections") or []:
        if s.get("hidden"):
            continue
        k = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
        if k in ("entries",) and not any((it.get("title") or it.get("org") or it.get("description")) for it in s.get("items") or []):
            continue
        if k in ("text", "tags") and not (s.get("text") or "").strip():
            continue
        out.append(s)
    return out


def _sec_html(s: dict, cv: dict, prof, works, names) -> str:
    k = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
    title = f'<h2><span>{esc(s.get("title") or "")}</span></h2>'
    if k == "text":
        body = f'<div class="cv-text">{_para_html(s.get("text"))}</div>'
    elif k == "tags":
        tags = [t.strip() for t in re.split(r"[,;]\s*", s.get("text") or "") if t.strip()]
        body = '<div class="cv-tags">' + "".join(f"<span>{esc(t)}</span>" for t in tags) + "</div>"
    elif k == "metrics":
        vals = _metrics_values(s, prof)
        if not vals:
            return ""
        body = '<div class="cv-metrics">' + "".join(f"<div><b>{v}</b><span>{esc(lab)}</span></div>" for lab, v in vals) + \
               f'<div class="cv-src">Source: OpenAlex, {esc(((prof or {}).get("fetched_at") or _now())[:10])}</div></div>'
    elif k == "pubs":
        groups = _pub_groups(s, works, cv)
        if not groups:
            return ""
        p = s.get("pubs") or {}
        total = sum(len(g) for _, g in groups)
        n = total
        parts = []
        any_mark = False
        for label, rows in groups:
            lis = []
            for ref_h, _, w in rows:
                r = _bold_me(ref_h, names) if p.get("highlight", True) else ref_h
                mark = ""
                rm = _role_mark(w, p.get("roles", "first"))
                if rm:
                    any_mark = any_mark or rm
                    if "</b>" in r and "class='me'" in r:   # the mark goes right after your name
                        r = r.replace("</b>", f"</b><sup class=\"role\">{rm}</sup>", 1)
                    else:
                        mark = f'<sup class="role">{rm}</sup>'

                link = ""
                if w and (cv.get("options") or {}).get("links", True):
                    u = f"https://doi.org/{w['doi']}" if w.get("doi") else w.get("url")
                    if u and u not in r:
                        link = f' <a class="doi" href="{esc(u)}">{esc(("doi:" + w["doi"]) if w.get("doi") else "link")}</a>'
                num = f'<span class="n">{n}.</span>' if p.get("numbered", True) else ""
                lis.append(f'<li>{num}<div>{r}{mark}{link}</div></li>')
                n -= 1
            parts.append((f'<h3>{esc(label)} <small>({len(rows)})</small></h3>' if label and len(groups) > 1 else "") + f'<ol class="cv-pubs">{"".join(lis)}</ol>')
        note = []
        if any_mark:
            note.append("* first or co-first author" + ("; † last or co-last author" if p.get("roles") == "both" else ""))
        if p.get("highlight", True):
            note.append("own name in bold")
        body = "".join(parts) + (f'<div class="cv-src">{esc("; ".join(note).capitalize())}.</div>' if note else "")
    else:
        rows = []
        for it in s.get("items") or []:
            if not (it.get("title") or it.get("org") or it.get("description")):
                continue
            d = date_range(it)
            org = ", ".join(x for x in (it.get("org"), it.get("location")) if x)
            t = esc(it.get("title") or "")
            if it.get("url") and (cv.get("options") or {}).get("links", True):
                t = f'<a href="{esc(it["url"])}">{t}</a>'
            if s["type"] in ("skills", "languages") and not d:
                rows.append(f'<div class="cv-kv"><b>{t}</b><span>{esc(it.get("description") or org)}</span></div>')
                continue
            rows.append(f'<div class="cv-e{" nodate" if not d else ""}"><div class="cv-d">{esc(d)}</div><div class="cv-b">'
                        + (f'<div class="cv-t">{t}</div>' if t else "") + (f'<div class="cv-o">{esc(org)}</div>' if org else "")
                        + (f'<div class="cv-x">{_para_html(it.get("description"))}</div>' if it.get("description") else "") + "</div></div>")
        body = "".join(rows)
    return f'<section class="cv-sec t-{esc(s["type"])}">{title}<div class="cv-body">{body}</div></section>'


CSS = r"""
@page{size:A4;margin:14mm 15mm 15mm}
@page{@bottom-left{content:var(--foot-l);font:7.5pt var(--sans);color:#8a9099}@bottom-right{content:var(--foot-r);font:7.5pt var(--sans);color:#8a9099}}
*{box-sizing:border-box}
:root{--sans:"Inter","Helvetica Neue","Segoe UI",Helvetica,Arial,sans-serif;--serif:"Charter","Iowan Old Style","Palatino Linotype",Palatino,Georgia,"Times New Roman",serif}
html{-webkit-print-color-adjust:exact;print-color-adjust:exact}
body{margin:0;background:#dfe2e6;color:#1d2127}
.sheet{width:210mm;min-height:297mm;margin:18px auto;background:#fff;padding:14mm 15mm 15mm;box-shadow:0 2px 14px rgba(0,0,0,.18)}
@media print{body{background:#fff}.sheet{margin:0;padding:0;width:auto;min-height:0;box-shadow:none}}
.cv{font-family:var(--font);font-size:9.6pt;line-height:1.42;color:#1d2127}
.cv a{color:inherit;text-decoration:none}
.cv p{margin:0 0 .35em}
.cv ul{margin:.15em 0 .3em;padding-left:1.1em}.cv li{margin:.08em 0}.cv li .sub{color:#6b7280;font-size:.95em}
.cv-head{display:flex;gap:7mm;align-items:center;margin-bottom:5mm}
.cv-head .who{flex:1;min-width:0}
.cv-name{font-size:23pt;font-weight:700;letter-spacing:-.015em;line-height:1.08;margin:0}
.cv-title{font-size:11.5pt;font-weight:600;color:var(--accent);margin-top:1.6mm}
.cv-aff{font-size:9.8pt;color:#3c434d;margin-top:.6mm}
.cv-contacts{display:flex;flex-wrap:wrap;gap:1.2mm 4.5mm;margin-top:3mm;font-size:8.4pt;color:#4a515b}
.cv-contacts span{display:inline-flex;align-items:center;gap:1.3mm;white-space:nowrap}
.cv-contacts .ic{width:3.2mm;height:3.2mm;color:var(--accent);flex:none}
.cv-photo{width:30mm;height:30mm;object-fit:cover;flex:none;border-radius:50%;box-shadow:0 0 0 .6mm #fff,0 0 0 1mm var(--accent-soft)}
.cv-photo.square{border-radius:2mm}
.cv-sec{margin-top:5.2mm}
.cv-sec h2{font-size:8.6pt;text-transform:uppercase;letter-spacing:.13em;font-weight:700;color:var(--accent);margin:0 0 2.4mm;
  padding-bottom:1.3mm;border-bottom:.25mm solid #e1e4e8;break-after:avoid;page-break-after:avoid}
.cv-sec h3{font-size:9pt;font-weight:600;color:#3c434d;margin:3mm 0 1.2mm;break-after:avoid}
.cv-sec h3 small{font-weight:400;color:#8a9099}
.cv-e{display:grid;grid-template-columns:31mm 1fr;gap:3.5mm;margin-bottom:2.3mm;break-inside:avoid;page-break-inside:avoid}
.cv-d{font-size:8.3pt;color:#6b7280;font-variant-numeric:tabular-nums;padding-top:.25mm;white-space:nowrap}
.cv-t{font-weight:600;color:#14181d}
.cv-o{font-style:italic;color:#3c434d}
.cv-x{color:#4a515b;font-size:9.1pt;margin-top:.5mm}
.cv-text{color:#2a3038;text-align:justify;hyphens:auto}
.cv-tags{display:flex;flex-wrap:wrap;gap:1.4mm}
.cv-tags span{background:var(--accent-tint);color:var(--accent-dark);border-radius:1mm;padding:.5mm 2mm;font-size:8.6pt}
.cv-kv{display:grid;grid-template-columns:31mm 1fr;gap:3.5mm;margin-bottom:1.3mm;break-inside:avoid}
.cv-kv b{font-weight:600;font-size:9pt}
.cv-metrics{display:flex;gap:7mm;align-items:baseline;flex-wrap:wrap}
.cv-metrics div{display:flex;flex-direction:column}.cv-metrics b{font-size:14pt;color:var(--accent);font-weight:700;line-height:1.1}
.cv-metrics span{font-size:8pt;color:#6b7280}
.cv-metrics .cv-src{flex-direction:row;margin:0}
.cv-pubs{list-style:none;margin:0;padding:0}
.cv-pubs li{display:grid;grid-template-columns:8mm 1fr;margin:0 0 1.7mm;break-inside:avoid;font-size:9.1pt;color:#2a3038}
.cv-pubs .n{color:var(--accent);font-weight:600;font-variant-numeric:tabular-nums;font-size:8.4pt;padding-top:.2mm}
.cv-pubs b.me{color:#000;font-weight:700}
.cv-pubs .doi{color:#6b7280;font-size:8.2pt;word-break:break-all}
.cv-pubs sup.role{color:var(--accent)}
.cv-note{margin-top:7mm;font-size:7.6pt;color:#6b7280;break-inside:avoid}
.cv-src{font-size:7.6pt;color:#8a9099;margin-top:1.2mm}
.cv-foot{margin-top:8mm;font-size:7.5pt;color:#8a9099;border-top:.25mm solid #e1e4e8;padding-top:1.5mm}
@media print{.cv-foot.screen{display:none}}
/* Classic */
.s-classic .cv{font-size:10pt}
.s-classic .cv-head{flex-direction:row-reverse;border-bottom:.35mm solid #222;padding-bottom:3.5mm}
.s-classic .cv-name{font-variant:small-caps;font-weight:600;letter-spacing:.02em;font-size:22pt}
.s-classic .cv-title{color:#222;font-weight:400;font-style:italic}
.s-classic .cv-contacts .ic{color:#555}
.s-classic .cv-sec h2{font-variant:small-caps;text-transform:none;letter-spacing:.06em;font-size:12.5pt;font-weight:600;color:var(--accent);border-bottom:.2mm solid #999}
.s-classic .cv-tags span{background:none;padding:0;color:inherit;font-size:inherit}.s-classic .cv-tags span:not(:last-child)::after{content:" · "}
.s-classic .cv-photo{border-radius:1mm;box-shadow:none;width:27mm;height:33mm}
.s-classic .cv-pubs .n{color:#444}
/* Two columns */
.s-sidebar .sheet{padding:0}
.s-sidebar .cv{display:grid;grid-template-columns:60mm 1fr;min-height:inherit}
.s-sidebar aside{background:var(--accent-tint);padding:14mm 6mm 10mm 8mm}
.s-sidebar main{padding:14mm 13mm 10mm 9mm;min-width:0}
.s-sidebar .cv-photo{width:36mm;height:36mm;display:block;margin:0 auto 6mm}
.s-sidebar .cv-contacts{flex-direction:column;gap:2mm;margin:0 0 4mm}
.s-sidebar .cv-contacts span{white-space:normal;word-break:break-word}
.s-sidebar aside .cv-sec h2{border-color:rgba(0,0,0,.08)}
.s-sidebar aside .cv-kv{grid-template-columns:1fr;gap:0;margin-bottom:2mm}
.s-sidebar aside .cv-kv span{font-size:8.6pt;color:#4a515b}
.s-sidebar aside .cv-tags span{background:#fff}
.s-sidebar aside .cv-e{grid-template-columns:1fr;gap:0}
.s-sidebar aside .cv-metrics{gap:4mm}
.s-sidebar main .cv-head{margin-bottom:2mm}
@media print{.s-sidebar .cv{min-height:0}.s-sidebar aside{padding:0 5mm 0 0;background:none;border-right:.3mm solid var(--accent-soft)}.s-sidebar main{padding:0 0 0 6mm}}
/* Europass layout */
.s-europass .cv{font-family:var(--font);font-size:9.4pt}
.s-europass .cv-head{flex-direction:row;align-items:flex-start}
.s-europass .cv-head .who{display:grid;grid-template-columns:44mm 1fr;column-gap:6mm}
.s-europass .cv-name{grid-column:2;color:var(--accent);font-weight:600;font-size:20pt}
.s-europass .cv-title,.s-europass .cv-aff,.s-europass .cv-contacts{grid-column:2}
.s-europass .cv-photo{order:-1;border-radius:0;box-shadow:none;width:30mm;height:38mm;margin-right:-30mm;position:relative;z-index:1}
.s-europass .cv-head .who::before{content:"";grid-column:1;grid-row:1/span 4}
.s-europass .cv-sec{display:grid;grid-template-columns:44mm 1fr;column-gap:6mm;margin-top:4.5mm}
.s-europass .cv-sec h2{border:0;text-align:right;font-size:8.2pt;letter-spacing:.06em;padding-top:.3mm}
.s-europass .cv-body{border-left:.3mm solid var(--accent-soft);padding-left:5mm}
.s-europass .cv-e{grid-template-columns:1fr;gap:0}
.s-europass .cv-d{color:var(--accent);font-size:8.3pt}
.s-europass .cv-kv{grid-template-columns:38mm 1fr}
/* Compact */
.s-compact .cv{font-size:8.6pt;line-height:1.32}
.s-compact .cv-name{font-size:18pt}.s-compact .cv-title{font-size:10pt;margin-top:1mm}
.s-compact .cv-head{margin-bottom:3mm}.s-compact .cv-photo{width:22mm;height:22mm}
.s-compact .cv-sec{margin-top:3.6mm}.s-compact .cv-sec h2{font-size:8pt;margin-bottom:1.6mm}
.s-compact .cv-e{grid-template-columns:27mm 1fr;gap:3mm;margin-bottom:1.3mm}
.s-compact .cv-e .cv-b{display:block}.s-compact .cv-t,.s-compact .cv-o{display:inline}.s-compact .cv-o::before{content:" — ";font-style:normal}
.s-compact .cv-pubs li{grid-template-columns:7mm 1fr;margin-bottom:1mm;font-size:8.4pt}
.s-compact .cv-kv{grid-template-columns:27mm 1fr}
"""


def _hex_rgb(h):
    h = (h or "#2e7d55").lstrip("#")
    if not re.fullmatch(r"[0-9a-fA-F]{6}", h):
        h = "2e7d55"
    return tuple(int(h[i:i + 2], 16) for i in (0, 2, 4))


def render_html(cv: dict, prof: dict | None = None, works: list | None = None, for_print: bool = False, base: str = "") -> str:
    prof = prof or {}
    works = works or []
    h = cv.get("header") or {}
    opts = cv.get("options") or {}
    style = cv.get("style") if cv.get("style") in STYLE_IDS else "papershelf"
    if style == "original" and not cv.get("look"):
        style = "papershelf"
    r, g, b = _hex_rgb(cv.get("accent"))
    accent = f"rgb({r},{g},{b})"
    font = cv.get("font") or ("serif" if style == "classic" else "sans")
    names = []
    try:
        import people
        names = people.researcher_names({"name": _plain_name(h.get("name")), "family": prof.get("family"), "given": prof.get("given"),
                                         "other_names": prof.get("other_names") or []})
    except Exception:  # noqa: BLE001
        pass
    photo = (cv.get("photo") or {}).get("data") if opts.get("photo", True) else ""
    img = f'<img class="cv-photo {"square" if opts.get("photo_shape") == "square" else ""}" src="{esc(photo)}" alt="">' if photo and photo.startswith("data:image/") else ""
    contacts = "".join(f'<span>{_icon(lab)}{f"<a href={chr(34)}{esc(href)}{chr(34)}>{esc(txt)}</a>" if href and opts.get("links", True) else esc(txt)}</span>'
                       for lab, txt, href in _contacts(h))
    who = (f'<div class="who"><h1 class="cv-name">{esc(h.get("name") or "Your name")}</h1>'
           + (f'<div class="cv-title">{esc(h["title"])}</div>' if h.get("title") else "")
           + (f'<div class="cv-aff">{esc(h["affiliation"])}</div>' if h.get("affiliation") else "")
           + (f'<div class="cv-contacts">{contacts}</div>' if contacts and style != "sidebar" else "") + "</div>")
    secs = _visible_sections(cv)
    fn_html = f'<div class="cv-note">{esc(cv.get("footnote") or "")}</div>' if (cv.get("footnote") or "").strip() else ""
    upd = datetime.now().strftime("%B %Y")
    foot_l = f"{h.get('name') or ''} – Curriculum vitae" + (f" – updated {upd}" if opts.get("updated", True) else "")
    foot_r = 'counter(page) " / " counter(pages)' if opts.get("page_numbers", True) else '""'
    page_css = ':root{--foot-l:"' + foot_l.replace('"', "") + '";--foot-r:' + foot_r + "}"
    if not opts.get("page_numbers", True) and not opts.get("updated", True):
        page_css = ':root{--foot-l:"";--foot-r:""}'
    if style == "sidebar":
        side = [s for s in secs if s["type"] in SIDEBAR_TYPES]
        main = [s for s in secs if s["type"] not in SIDEBAR_TYPES]
        body = ('<div class="cv"><aside>' + img + (f'<div class="cv-contacts">{contacts}</div>' if contacts else "")
                + "".join(_sec_html(s, cv, prof, works, names) for s in side) + '</aside><main>'
                + f'<header class="cv-head">{who}</header>' + "".join(_sec_html(s, cv, prof, works, names) for s in main) + fn_html + "</main></div>")
    else:
        head = f'<header class="cv-head">{who}{img}</header>'
        body = '<div class="cv">' + head + "".join(_sec_html(s, cv, prof, works, names) for s in secs) + fn_html + "</div>"
    vars_ = (f'.sheet,.cv{{--accent:{accent};--accent-dark:rgb({int(r * .6)},{int(g * .6)},{int(b * .6)});--accent-soft:rgba({r},{g},{b},.35);'
             f'--accent-tint:rgba({r},{g},{b},.09);--font:var(--{font})}}')
    note = "" if for_print else ""
    return (f'<!doctype html><html lang="{esc(cv.get("lang") or "en")}"><head><meta charset="utf-8">{f"<base href={chr(34)}{esc(base)}{chr(34)}>" if base else ""}'
            f'<title>{esc(h.get("name") or "CV")} – CV</title><style>{CSS}{vars_}{page_css}{look_css(cv) if style == "original" else ""}</style></head>'
            f'<body class="s-{style}"><div class="sheet">{body}</div>{note}</body></html>')


def _cssc(c, dflt=""):
    return c if isinstance(c, str) and re.fullmatch(r"#[0-9a-fA-F]{6}", c) else dflt


def _cssf(f):
    return f if isinstance(f, str) and re.fullmatch(r'[\w ",.-]+', f) else ""


def _pt(v, lo, hi, dflt):
    try:
        return max(lo, min(hi, float(v)))
    except (TypeError, ValueError):
        return dflt


def look_css(cv: dict) -> str:
    """The "Like the original" style: the imported file's fonts, sizes, colours and date position over the PaperShelf layout."""
    L = cv.get("look") or {}
    out = []
    size = _pt(L.get("size"), 7, 14, 10)
    font = "" if cv.get("font") else _cssf(L.get("font"))
    out.append(f'.s-original .cv{{{f"font-family:{font};" if font else ""}font-size:{size}pt;line-height:1.3;color:{_cssc(L.get("text"), "#111111")}}}')
    n = L.get("name") or {}
    nf = "" if cv.get("font") or not _cssf(n.get("font")) else "font-family:" + _cssf(n.get("font")) + ";"
    out.append(f'.s-original .cv-name{{{nf}'
               f'font-size:{_pt(n.get("size"), 12, 40, 23)}pt;font-weight:{700 if n.get("bold", True) else 400};letter-spacing:0;'
               f'color:{_cssc(n.get("color"), "#111111")};{"font-variant:small-caps;" if n.get("caps") else ""}}}')
    t = L.get("title") or {}
    if t:
        out.append(f'.s-original .cv-title{{font-size:{_pt(t.get("size"), 8, 20, 11.5)}pt;font-weight:{700 if t.get("bold") else 400};color:{_cssc(t.get("color"), "#333333")}}}')
    hd = L.get("heading") or {}
    if hd:
        hf = "" if cv.get("font") or not _cssf(hd.get("font")) else "font-family:" + _cssf(hd.get("font")) + ";"
        out.append(f'.s-original .cv-sec h2{{{hf}'
                   f'font-size:{_pt(hd.get("size"), 8, 24, 12)}pt;font-weight:{700 if hd.get("bold") else 400};color:{_cssc(hd.get("color"), "#111111")};'
                   f'text-transform:{"uppercase" if hd.get("upper") else "none"};letter-spacing:{".06em" if hd.get("upper") else "0"};'
                   f'{"font-variant:small-caps;" if hd.get("caps") else ""}'
                   f'border-bottom:{".3mm solid " + _cssc(hd.get("color"), "#999999") if hd.get("rule") else "0"};padding-bottom:{"1mm" if hd.get("rule") else "0"};margin-bottom:2mm}}')
    o = L.get("org") or {}
    out.append(f'.s-original .cv-o{{font-style:{"italic" if o.get("italic") else "normal"};color:{_cssc(o.get("color"), "inherit")}}}')
    out.append('.s-original .cv-t{color:inherit;font-weight:700}')
    d = L.get("desc") or {}
    out.append(f'.s-original .cv-x,.s-original .cv-pubs li{{font-size:{_pt(d.get("size"), 6, 14, size * .95)}pt;color:{_cssc(d.get("color"), "inherit")}}}')
    if d.get("indent"):
        out.append(f'.s-original .cv-x{{padding-left:{_pt(d.get("indent"), 0, 15, 0)}mm;text-align:justify;hyphens:auto}}')
    out.append(f'.s-original .cv-d{{font-size:{size}pt;color:inherit}}')
    if L.get("link"):
        out.append(f'.s-original .cv-contacts a,.s-original .cv a.doi{{color:{_cssc(L.get("link"), "inherit")}}}')
    if L.get("dates") == "right":
        out.append('.s-original .cv-e{display:block}.s-original .cv-e .cv-d{float:right;margin-left:4mm;text-align:right;padding-top:0}'
                   '.s-original .cv-e::after{content:"";display:block;clear:both}')
    m = L.get("margin")
    if m:
        m = _pt(m, 10, 32, 15)
        out.append(f'@page{{margin-left:{m}mm;margin-right:{m}mm}}@media screen{{.s-original .sheet{{padding-left:{m}mm;padding-right:{m}mm}}}}')
    return "".join(out)


# Screen preview only: split the sheet into A4 pages the way the PDF will (approximately), with the footer of each page.
PAGINATE_JS = r"""<style>
.sheet{position:relative}
.pg-gap{position:absolute;left:-1px;right:-1px;background:#dfe2e6;z-index:5;pointer-events:none}
.pg-foot{position:absolute;left:15mm;right:15mm;display:flex;justify-content:space-between;font:7.5pt "Inter","Helvetica Neue","Segoe UI",Arial,sans-serif;color:#8a9099;z-index:5;pointer-events:none}
.pg-sp{display:block;width:100%;pointer-events:none}
@media print{.pg-gap,.pg-foot,.pg-sp{display:none!important}}
</style><script>
(function () {
  function run() {
    var sheet = document.querySelector('.sheet'); if (!sheet) return;
    var MM = 96 / 25.4, TOP = 14 * MM, BOT = 15 * MM, GAP = 10 * MM, H = 297 * MM - TOP - BOT, P = 297 * MM + GAP;
    var cs = getComputedStyle(document.documentElement);
    var unq = function (v) { v = (v || '').trim(); return v.replace(/^["']|["']$/g, ''); };
    var footL = unq(cs.getPropertyValue('--foot-l')), wantNum = cs.getPropertyValue('--foot-r').indexOf('counter') >= 0;
    sheet.style.minHeight = '0';
    var cols = document.querySelectorAll('.s-sidebar .cv > aside, .s-sidebar .cv > main');
    if (!cols.length) cols = [sheet];
    var SEL = '.cv-head, .cv-sec > h2, .cv-sec h3, .cv-e, .cv-kv, .cv-pubs > li, .cv-metrics, .cv-tags, .cv-text > *, .cv-body > ul > li, .cv-body > p, .cv-src, .cv-x, .cv-note';
    var y0 = function () { return sheet.getBoundingClientRect().top; };
    var maxY = 0;
    Array.prototype.forEach.call(cols, function (col) {
      var atoms = Array.prototype.filter.call(col.querySelectorAll(SEL), function (a) {
        for (var p = a.parentElement; p && p !== col; p = p.parentElement) if (p.matches && p.matches(SEL)) return false;
        return a.offsetHeight > 0;
      });
      var prev = null;
      atoms.forEach(function (a) {
        var r = a.getBoundingClientRect(), top = r.top - y0(), bot = r.bottom - y0();
        var page = Math.floor((top - TOP + 0.5) / P); if (page < 0) page = 0;
        var end = page * P + TOP + H;
        if (bot > end + 1 && r.height < H * 0.6) {
          // keep a heading with what follows it
          var target = a, tTop = top;
          if (prev && /^H[23]$/.test(prev.tagName) && prev.getBoundingClientRect().top - y0() > page * P + TOP + 2) { target = prev; tTop = prev.getBoundingClientRect().top - y0(); }
          var sp = document.createElement(target.tagName === 'LI' ? 'li' : 'div');
          sp.className = 'pg-sp'; sp.setAttribute('aria-hidden', 'true');
          if (sp.tagName === 'LI') sp.style.listStyle = 'none';
          sp.style.height = ((page + 1) * P + TOP - tTop) + 'px'; sp.style.margin = '0';
          target.parentNode.insertBefore(sp, target);
        }
        prev = a;
        var b2 = a.getBoundingClientRect().bottom - y0(); if (b2 > maxY) maxY = b2;
      });
    });
    var n = Math.max(1, Math.ceil((maxY - TOP) / P + 0.0001));
    if ((maxY - TOP) - (n - 1) * P <= 0) n = Math.max(1, n - 1);
    sheet.style.height = (n * P - GAP) + 'px'; sheet.style.overflow = 'hidden';
    for (var k = 0; k < n; k++) {
      if (footL || wantNum) {
        var f = document.createElement('div'); f.className = 'pg-foot';
        f.style.top = (k * P + 297 * MM - BOT + 4 * MM) + 'px';
        f.innerHTML = '<span></span><span></span>';
        f.firstChild.textContent = footL; f.lastChild.textContent = wantNum ? (k + 1) + ' / ' + n : '';
        sheet.appendChild(f);
      }
      if (k < n - 1) { var g = document.createElement('div'); g.className = 'pg-gap'; g.style.top = (k * P + 297 * MM) + 'px'; g.style.height = GAP + 'px'; sheet.appendChild(g); }
    }
    document.documentElement.setAttribute('data-pages', n);
  }
  if (document.readyState === 'complete') run(); else window.addEventListener('load', run);
})();
</script>"""


# ----- plain text, Markdown, LaTeX
def _wrap(s: str, width: int, indent: int) -> list:
    import textwrap
    out = []
    for para in (s or "").split("\n"):
        out.extend(textwrap.wrap(para, width - indent) or [""])
    return out


def render_text(cv: dict, prof=None, works=None, width: int = 84) -> str:
    h = cv.get("header") or {}
    L = [h.get("name") or "", "=" * len(h.get("name") or "")]
    for x in (h.get("title"), h.get("affiliation")):
        if x:
            L.append(x)
    c = _contacts(h)
    if c:
        L.append("")
        L.extend(f"{lab + ':' if lab else '':<10}{txt}" for lab, txt, _ in c)
    for s in _visible_sections(cv):
        k = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
        t = (s.get("title") or "").upper()
        block = []
        if k in ("text", "tags"):
            block = _wrap(s.get("text") or "", width, 0)
        elif k == "metrics":
            vals = _metrics_values(s, prof)
            block = [" · ".join(f"{lab}: {v}" for lab, v in vals) + " (OpenAlex)"] if vals else []
        elif k == "pubs":
            groups = _pub_groups(s, works or [], cv)
            n = sum(len(g) for _, g in groups)
            for label, rows in groups:
                if label and len(groups) > 1:
                    block += ["", label, "-" * len(label)]
                for _, txt, w in rows:
                    lines = _wrap(txt + (f" https://doi.org/{w['doi']}" if w and w.get("doi") and w["doi"] not in txt else ""), width, 6)
                    block.append(f"{str(n) + '.':<6}{lines[0]}")
                    block += [" " * 6 + x for x in lines[1:]]
                    n -= 1
        else:
            for it in s.get("items") or []:
                if not (it.get("title") or it.get("org") or it.get("description")):
                    continue
                d = date_range(it)
                org = ", ".join(x for x in (it.get("org"), it.get("location")) if x)
                if s["type"] in ("skills", "languages") and not d:
                    block += [f"{it.get('title', '')}: {it.get('description') or org}"]
                    continue
                first = it.get("title") or org
                lines = [first] + ([org] if org and first != org else []) + [x for x in _wrap(it.get("description") or "", width, 22) if x]
                block.append(f"{d:<22}{lines[0]}")
                block += [" " * 22 + x for x in lines[1:]]
                block.append("")
        if block:
            L += ["", "", t, "-" * len(t)] + block
    while L and not L[-1]:
        L.pop()
    if (cv.get("footnote") or "").strip():
        L += ["", ""] + _wrap(cv["footnote"], width, 0)
    L += ["", "", f"Updated {datetime.now().strftime('%B %Y')}"]
    return "\n".join(L).replace("\n\n\n\n", "\n\n\n") + "\n"


def render_markdown(cv: dict, prof=None, works=None) -> str:
    h = cv.get("header") or {}
    L = [f"# {h.get('name') or ''}", ""]
    if h.get("title") or h.get("affiliation"):
        L += [f"**{h.get('title') or ''}**" + (f"  \n{h['affiliation']}" if h.get("affiliation") else ""), ""]
    c = _contacts(h)
    if c:
        L += [" · ".join(f"[{txt}]({href})" if href and not href.startswith("tel:") else txt for _, txt, href in c), ""]
    for s in _visible_sections(cv):
        k = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
        L += [f"## {s.get('title') or ''}", ""]
        if k in ("text", "tags"):
            L += [s.get("text") or "", ""]
        elif k == "metrics":
            L += [" · ".join(f"**{v}** {lab}" for lab, v in _metrics_values(s, prof)) + " (OpenAlex)", ""]
        elif k == "pubs":
            groups = _pub_groups(s, works or [], cv)
            for label, rows in groups:
                if label and len(groups) > 1:
                    L += [f"### {label}", ""]
                for ref_h, _, w in rows:
                    md = re.sub(r"</?i>", "*", re.sub(r"</?b>", "**", ref_h))
                    md = H.unescape(re.sub(r"<[^>]+>", "", md))
                    L.append(f"1. {md}" + (f" [doi:{w['doi']}](https://doi.org/{w['doi']})" if w and w.get("doi") and w["doi"] not in md else ""))
                L.append("")
        else:
            for it in s.get("items") or []:
                if not (it.get("title") or it.get("org") or it.get("description")):
                    continue
                d = date_range(it)
                org = ", ".join(x for x in (it.get("org"), it.get("location")) if x)
                line = f"- **{it.get('title') or org}**" + (f", *{org}*" if org and it.get("title") else "") + (f" ({d})" if d else "")
                if s["type"] in ("skills", "languages") and not d:
                    line = f"- **{it.get('title')}**: {it.get('description') or org}"
                    L.append(line)
                    continue
                L.append(line)
                if it.get("description"):
                    L += ["  " + x for x in it["description"].split("\n")]
            L.append("")
    if (cv.get("footnote") or "").strip():
        L += ["---", "", f"<small>{cv['footnote']}</small>"]
    return "\n".join(L).strip() + "\n"


def _tex(s: str) -> str:
    s = str(s or "").replace("\\", "\x00")
    for a, b in (("&", r"\&"), ("%", r"\%"), ("$", r"\$"), ("#", r"\#"), ("_", r"\_"),
                 ("{", r"\{"), ("}", r"\}"), ("~", r"\textasciitilde{}"), ("^", r"\textasciicircum{}")):
        s = s.replace(a, b)
    return s.replace("\x00", r"\textbackslash{}")


def render_latex(cv: dict, prof=None, works=None) -> str:
    h = cv.get("header") or {}
    r, g, b = _hex_rgb(cv.get("accent"))
    L = [r"\documentclass[10pt,a4paper]{article}", r"\usepackage[utf8]{inputenc}", r"\usepackage[T1]{fontenc}",
         r"\usepackage[margin=16mm]{geometry}", r"\usepackage{xcolor,titlesec,enumitem,tabularx}", r"\usepackage[hidelinks]{hyperref}",
         rf"\definecolor{{accent}}{{RGB}}{{{r},{g},{b}}}", r"\titleformat{\section}{\color{accent}\bfseries\scshape\large}{}{0pt}{}[\vspace{-1ex}\rule{\linewidth}{0.3pt}]",
         r"\titlespacing*{\section}{0pt}{2.2ex}{1.2ex}", r"\setlength{\parindent}{0pt}", r"\pagestyle{plain}",
         r"\newcommand{\entry}[4]{\begin{tabularx}{\linewidth}{@{}p{26mm}X@{}}{\small\color{gray}#1} & \textbf{#2}\ifx&#3&\else\\ & \textit{#3}\fi\ifx&#4&\else\\ & {\small #4}\fi\end{tabularx}\par\vspace{0.6ex}}",
         r"\begin{document}", rf"{{\Huge\bfseries {_tex(h.get('name'))}}}\\[1ex]"]
    if h.get("title"):
        L.append(rf"{{\large\color{{accent}} {_tex(h['title'])}}}\\")
    if h.get("affiliation"):
        L.append(rf"{_tex(h['affiliation'])}\\")
    c = _contacts(h)
    if c:
        L.append(r"\smallskip{\small " + r" \textperiodcentered{} ".join(
            rf"\href{{{_tex(href)}}}{{{_tex(txt)}}}" if href else _tex(txt) for _, txt, href in c) + "}")
    for s in _visible_sections(cv):
        k = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
        L.append(rf"\section*{{{_tex(s.get('title'))}}}")
        if k in ("text", "tags"):
            L.append(_tex(s.get("text")))
        elif k == "metrics":
            L.append(" \\quad ".join(rf"\textbf{{{_tex(v)}}} {_tex(lab)}" for lab, v in _metrics_values(s, prof)))
        elif k == "pubs":
            groups = _pub_groups(s, works or [], cv)
            n = sum(len(gr) for _, gr in groups)
            for label, rows in groups:
                if label and len(groups) > 1:
                    L.append(rf"\subsection*{{{_tex(label)}}}")
                L.append(rf"\begin{{enumerate}}[label=\arabic*.,leftmargin=8mm,itemsep=0.4ex,start={n},label={{\arabic*.}}]".replace(",label=\\arabic*.", "")
                         if False else r"\begin{itemize}[leftmargin=8mm,itemsep=0.4ex]")
                for ref_h, _, w in rows:
                    t = _tex(H.unescape(re.sub(r"<[^>]+>", "", ref_h)))
                    L.append(rf"\item[{n}.] {t}" + (rf" \href{{https://doi.org/{_tex(w['doi'])}}}{{doi:{_tex(w['doi'])}}}" if w and w.get("doi") else ""))
                    n -= 1
                L.append(r"\end{itemize}")
        else:
            for it in s.get("items") or []:
                if not (it.get("title") or it.get("org") or it.get("description")):
                    continue
                org = ", ".join(x for x in (it.get("org"), it.get("location")) if x)
                L.append(rf"\entry{{{_tex(date_range(it))}}}{{{_tex(it.get('title') or org)}}}{{{_tex(org if it.get('title') else '')}}}{{{_tex((it.get('description') or '').replace(chr(10), ' '))}}}")
    if (cv.get("footnote") or "").strip():
        L.append(r"\vfill{\footnotesize\color{gray} " + _tex(cv["footnote"]) + "}")
    L.append(r"\end{document}")
    return "\n".join(L) + "\n"


# ----- Your own LaTeX template
# The .tex you imported (or attached) is kept. Exporting fills it with the CV as it is now: the preamble, the header
# and every section you didn't change stay exactly as you wrote them; changed or new sections are written with the
# commands your file uses for them (learnt from the file itself), and new publications go into your list environment.
TEX_MAX = 400_000
TEX_KNOWN_ENTRY = {"cventry", "resumeSubheading", "cvevent", "entry", "cvitem", "cvitemwithcomment", "cvdoubleitem", "datedsubsection",
                   "cvline", "experience", "education", "job", "position"}
TEX_NOT_ENTRY = {"textbf", "textit", "emph", "textsc", "underline", "href", "url", "textcolor", "color", "colorbox", "hspace", "vspace",
                 "section", "subsection", "subsubsection", "item", "begin", "end", "includegraphics", "fontsize", "selectfont", "makebox",
                 "parbox", "raisebox", "setlength", "newcommand", "renewcommand", "definecolor", "rule", "mbox", "fbox", "textrm", "textsf",
                 "texttt", "footnote", "cite", "multicolumn", "label", "ref", "input", "include", "phantom", "fa", "faIcon", "small",
                 "footnotesize", "large", "Large", "LARGE", "huge", "Huge", "normalsize", "scriptsize", "tiny", "hfill", "par", "newline",
                 "noindent", "smallskip", "medskip", "bigskip", "titleformat", "titlespacing", "setlist", "pagestyle", "thispagestyle"}
LIST_ENVS = ("enumerate", "itemize", "etaremune", "description", "enumerate*", "itemize*", "compactitem", "compactenum", "pubs", "publist")


def _tex_calls(src: str, names=None):
    """[(name, start, end, args)] of macro calls, args = the brace groups that follow."""
    out = []
    for m in re.finditer(r"\\([A-Za-z@]+)\*?", src):
        nm = m.group(1)
        if names is not None and nm not in names:
            continue
        args, end = _tex_args(src, m.end(), 9)
        while end > m.end() and end <= len(src) and src[end - 1] in " \t\r\n":   # not the spaces after the last argument
            end -= 1
        out.append((nm, m.start(), end, args))
    return out


def _tex_role(a: str) -> str:
    t = _tex_strip(a)
    if not t:
        return ""
    if len(t) <= 45 and (DATE_RANGE_RE.fullmatch(t.strip() + " ") or re.fullmatch(rf"\s*{_DATE}(?:\s*[-–—]+\s*(?:{_DATE}|{_NOW}))?\.?\s*", t, re.I)):
        return "dates"
    if len(t) > 90 or "\\item" in a or "\\begin" in a:
        return "desc"
    if len(t) <= 45 and re.fullmatch(r"[A-ZÀ-Ý][\w .'’-]+,\s*[A-ZÀ-Ý][\w .'’-]+", t):
        return "loc"
    return "text"


def _roles_from(arglists: list, nm: str = "") -> list:
    """Positions of an entry command -> roles (title, org, loc, dates, desc), learnt from all its uses."""
    from collections import Counter
    if not arglists:
        return []
    n = max(len(a) for a in arglists)
    by_pos = [Counter() for _ in range(n)]
    length = [0] * n
    for args in arglists:
        for i, a in enumerate(args):
            by_pos[i][_tex_role(a)] += 1
            length[i] += len(_tex_strip(a))
    roles = [r.most_common(1)[0][0] if r else "" for r in by_pos]
    if "" in roles:   # an empty slot in one use: take the role of the others
        roles = [(r if r else next((x for x, _ in by_pos[i].most_common() if x), "")) for i, r in enumerate(roles)]
    locs = [i for i, r in enumerate(roles) if r == "loc"]
    for i in locs[:-1]:
        roles[i] = "text"
    if locs and not any(r == "text" for r in roles[:locs[-1]]):
        roles[locs[-1]] = "text"
    texts = [i for i, r in enumerate(roles) if r == "text"]
    if "desc" not in roles and len(texts) >= 2 and length[texts[-1]] / len(arglists) > 45 and texts[-1] == n - 1:
        roles[texts[-1]] = "desc"
    if nm not in TEX_KNOWN_ENTRY and "dates" not in roles:
        return []
    out, k = [], 0
    for r in roles:
        if r == "text":
            out.append(("title", "org", "extra", "extra")[min(k, 3)])
            k += 1
        else:
            out.append(r)
    if nm == "cventry" and len(out) >= 6:          # moderncv: {dates}{title}{employer}{city}{grade}{description}
        out = ["dates", "title", "org", "loc", "", "desc"] + [""] * (len(out) - 6)
    elif nm == "resumeSubheading" and len(out) >= 4:
        out = ["title", "loc", "org", "dates"] + [""] * (len(out) - 4)
    elif nm == "entry" and len(out) == 4:        # PaperShelf's own export
        out = ["dates", "title", "org", "desc"]
    return out


def _tex_learn(seg: str):
    """How a section is written: ('entry', macro, roles) / ('list', begin, end) / ('text',)."""
    calls = [c for c in _tex_calls(seg) if c[0] not in TEX_NOT_ENTRY and len(c[3]) >= 2]
    from collections import Counter
    cnt = Counter(c[0] for c in calls)
    for nm, _ in cnt.most_common():
        inst = [c for c in calls if c[0] == nm]
        out = _roles_from([c[3] for c in inst], nm)
        if out:
            sep = ""
            if len(inst) > 1:
                between = seg[inst[0][2]:inst[1][1]]
                if re.fullmatch(r"(\s|\\(vspace|medskip|smallskip|bigskip|par|hfill)\b\*?(\{[^}]*\})?)*", between):
                    sep = between
            return ("entry", nm, out, len(out), sep or "\n")
    m = re.search(r"\\begin\{(" + "|".join(re.escape(e) for e in LIST_ENVS) + r")\}(\[[^\]]*\])?(\{[^}]*\})?", seg)
    if m and "\\item" in seg:
        return ("list", m.group(0), "\\end{" + m.group(1) + "}")
    return ("text",)


def _tex_dates(it: dict) -> str:
    return _tex(date_range(it)).replace("–", "--")


def _tex_entry(it: dict, how) -> str:
    _, nm, roles, n, _sep = how
    vals = {"title": _tex(it.get("title")), "org": _tex(it.get("org")), "loc": _tex(it.get("location")), "dates": _tex_dates(it),
            "desc": _tex((it.get("description") or "").replace("\n", " ")), "extra": "", "": ""}
    if "loc" not in roles and it.get("location"):
        vals["org"] = ", ".join(x for x in (vals["org"], vals["loc"]) if x)
    if "desc" not in roles and it.get("description"):
        tail = vals["desc"]
    else:
        tail = ""
    return f"\\{nm}" + "".join("{" + vals.get(r, "") + "}" for r in roles[:n]) + (f"\n{tail}\n" if tail else "")


def _tex_generic_entry(it: dict) -> str:
    org = ", ".join(_tex(x) for x in (it.get("org"), it.get("location")) if x)
    d = _tex_dates(it)
    out = "\\noindent\\textbf{" + _tex(it.get("title") or org) + "}" + (f" \\hfill {d}" if d else "")
    if it.get("title") and org:
        out += "\\\\\n\\textit{" + org + "}"
    if it.get("description"):
        out += "\\\\\n{\\small " + _tex(it["description"].replace("\n", " ")) + "}"
    return out + "\\par\\medskip"


def _htex(ref_h: str) -> str:
    """A reference rendered as HTML -> LaTeX (bold, italic, superscripts kept)."""
    out = []
    for part in re.split(r"(<[^>]+>)", ref_h or ""):
        if not part:
            continue
        if part.startswith("<"):
            tag = re.match(r"</?\s*(\w+)", part)
            t = tag.group(1).lower() if tag else ""
            closing = part.startswith("</")
            if t in ("b", "strong"):
                out.append("}" if closing else "\\textbf{")
            elif t in ("i", "em"):
                out.append("}" if closing else "\\textit{")
            elif t == "sup":
                out.append("}" if closing else "\\textsuperscript{")
            continue
        out.append(_tex(H.unescape(part)))
    return "".join(out)


def tex_template_info(src: str) -> dict:
    """What PaperShelf understood of a LaTeX CV: heading command and how each section is written."""
    body = src.split("\\begin{document}", 1)[-1]
    from collections import Counter
    heads = Counter()
    for nm, st, en, args in _tex_calls(body):
        if args and nm not in ("textbf", "textit", "emph", "item", "href", "textcolor") and heading_type(_tex_strip(args[-1] if nm == "textcolor" else args[0]) or ""):
            heads[nm] += 1
    head = heads.most_common(1)[0][0] if heads else "section"
    star = bool(re.search(rf"\\{head}\*", body))
    return {"head": head, "star": star, "engine": "xelatex" if re.search(r"\\usepackage(\[[^\]]*\])?\{(fontspec|unicode-math|xltxtra|polyglossia)\}", src) else "pdflatex"}


def _tex_segments(src: str, head: str):
    """(before_first_heading, [(title, call_text, segment_body)], after) of the document body."""
    a = src.find("\\begin{document}")
    pre, body = (src[:a + len("\\begin{document}")], src[a + len("\\begin{document}"):]) if a >= 0 else ("", src)
    e = body.rfind("\\end{document}")
    body, post = (body[:e], body[e:]) if e >= 0 else (body, "")
    calls = [c for c in _tex_calls(body, {head}) if c[3]]
    if not calls:
        return pre, body, [], post
    segs = []
    for k, (nm, st, en, args) in enumerate(calls):
        nxt = calls[k + 1][1] if k + 1 < len(calls) else len(body)
        segs.append((_tex_strip(args[0]), body[st:en], body[en:nxt]))
    return pre, body[:calls[0][1]], segs, post


def _item_key(it: dict) -> str:
    return "|".join(str(it.get(k) or "") for k in ("start", "end", "title", "org", "location", "description"))


def _tex_memory(src: str, sections: list) -> dict:
    """What the file contained, to tell later what you changed: section contents and the LaTeX of each entry."""
    mem = {"sections": {(x.get("title") or "").strip().lower(): _sec_key(x) for x in sections or []}, "items": {}}
    try:
        info = tex_template_info(src)
        _, _, segs, _ = _tex_segments(src, info["head"])
        byt = {(x.get("title") or "").strip().lower(): x for x in sections or []}
        for t, _, body in segs:
            sec = byt.get(t.strip().lower())
            how = _tex_learn(body)
            if not sec or how[0] != "entry":
                continue
            inst = [c for c in _tex_calls(body, {how[1]})]
            items = [it for it in sec.get("items") or [] if it.get("title") or it.get("org") or it.get("description")]
            if len(inst) == len(items):
                for c, it in zip(inst, items):
                    mem["items"][_item_key(it)] = body[c[1]:c[2]]
    except Exception:  # noqa: BLE001
        pass
    return mem


def _sec_key(sec: dict) -> str:
    return json.dumps({"t": sec.get("text") or "", "i": [{k: it.get(k) or "" for k in ("start", "end", "title", "org", "location", "description")}
                                                         for it in sec.get("items") or []]}, sort_keys=True, ensure_ascii=False)


def tex_attach(cv: dict, filename: str, raw: bytes) -> None:
    """Keep a LaTeX CV as this CV's template (with what it contained, to know later what you changed)."""
    if len(raw) > TEX_MAX:
        raise ImportError_("This LaTeX file is too large to keep as a template.")
    src = raw.decode("utf-8", "replace")
    if "\\begin{document}" not in src:
        raise ImportError_("This is not a complete LaTeX document (\\begin{document} is missing).")
    try:
        _, tlines, thead = _lines_tex(raw)
        parsed = _structure(tlines, thead, "tex")
    except Exception:  # noqa: BLE001
        parsed = {"sections": [], "header": {}}
    cv["tex"] = {"file": Path(filename or "cv.tex").name, "source": src, "at": _now(),
                 "head": {k: v for k, v in (parsed.get("header") or {}).items() if isinstance(v, str) and v},
                 **_tex_memory(src, parsed.get("sections") or [])}


def render_tex_template(cv: dict, prof=None, works=None) -> str:
    T = cv.get("tex") or {}
    src = T.get("source") or ""
    if not src:
        return render_latex(cv, prof, works)
    info = tex_template_info(src)
    head = info["head"]
    pre, top, segs, post = _tex_segments(src, head)
    h = cv.get("header") or {}
    old = T.get("head") or {}
    for k, v in old.items():           # header values you changed in PaperShelf
        new = h.get(k) or ""
        if k in h and new and len(v) >= 3 and re.search(r"\w", v) and new != v:
            for cand in (v, _tex(v), _tex(v).replace("–", "--")):
                if cand in top:
                    top = top.replace(cand, _tex(new).replace("–", "--"))
                    break
    top = re.sub(r"(?i)((?:last\s+)?updated?:?\s*)(%s)\s+(?:19|20)\d\d" % "|".join(
        ["January", "February", "March", "April", "May", "June", "July", "August", "September", "October", "November", "December"] + MONTHS),
        lambda m: m.group(1) + datetime.now().strftime("%B %Y"), top)
    by_title = {}
    for t, call, body in segs:
        by_title.setdefault(t.strip().lower(), (call, body))
    by_type = {}
    for t, call, body in segs:
        ty = heading_type(t)
        if ty:
            by_type.setdefault(ty, (call, body))
    any_entry = next((x for x in (_tex_learn(b) for _, _, b in segs) if x[0] == "entry"), None)
    any_list = next((x for x in (_tex_learn(b) for _, _, b in segs) if x[0] == "list"), None)
    names = []
    try:
        import people
        names = people.researcher_names({"name": _plain_name(h.get("name")), "family": (prof or {}).get("family"),
                                         "given": (prof or {}).get("given"), "other_names": (prof or {}).get("other_names") or []})
    except Exception:  # noqa: BLE001
        pass
    star = "*" if info["star"] else ""
    out = [pre, top]
    for s in _visible_sections(cv):
        title = (s.get("title") or "").strip()
        orig = by_title.get(title.lower()) or by_type.get(s["type"])
        kind = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
        call = orig[0] if orig else f"\\{head}{star}{{{_tex(title)}}}"
        if orig and _tex_strip(_tex_args(orig[0], orig[0].find("{"), 1)[0][0] if "{" in orig[0] else "") != title:
            call = f"\\{head}{star}{{{_tex(title)}}}"
        unchanged = orig and kind != "pubs" and T.get("sections", {}).get(title.lower()) == _sec_key(s)
        if unchanged:
            out.append(call + orig[1])
            continue
        if kind == "pubs" and orig and (s.get("pubs") or {}).get("source") == "manual" and \
                T.get("sections", {}).get(title.lower()) == _sec_key(s):
            out.append(call + orig[1])
            continue
        body = orig[1] if orig else "\n"
        how = _tex_learn(body) if orig else ("text",)
        lead_m = re.match(r"(\s*(?:\\(?:vspace|medskip|smallskip|bigskip|noindent)\*?(?:\{[^}]*\})?\s*)*)", body)
        lead = lead_m.group(1) if lead_m else "\n"
        tail_m = re.search(r"((?:\s*\\(?:vspace|medskip|smallskip|bigskip|bigbreak|par)\*?(?:\{[^}]*\})?)*\s*)$", body)
        tail = tail_m.group(1) if tail_m and tail_m.group(1).strip() else "\n\n"
        # whatever surrounds the entries or the list in your file (spacing, a note, the GDPR line...) stays
        if orig and how[0] == "entry":
            cs = _tex_calls(body, {how[1]})
            if cs:
                lead, tail = body[:cs[0][1]], body[cs[-1][2]:]
        elif orig and how[0] == "list":
            a = body.find(how[1])
            b = body.rfind(how[2])
            if a >= 0 and b >= a:
                lead, tail = body[:a], body[b + len(how[2]):]
        gen = []
        if kind == "pubs":
            lh = how if how[0] == "list" else any_list or ("list", "\\begin{enumerate}", "\\end{enumerate}")
            groups = _pub_groups(s, works or [], cv)
            p = s.get("pubs") or {}
            for label, rows in groups:
                if label and len(groups) > 1:
                    gen.append("\\par\\noindent\\textbf{" + _tex(label) + "}")
                gen.append(lh[1])
                for ref_h, _, w in rows:
                    r = _bold_me(ref_h, names) if p.get("highlight", True) else ref_h
                    rm = _role_mark(w, p.get("roles", "first"))
                    if rm and "</b>" in r and "class='me'" in r:
                        r, rm = r.replace("</b>", f"</b><sup>{rm}</sup>", 1), ""
                    t = re.sub(r"(?<!\\)\s+\}", "} ", _htex(r)) + (f"\\textsuperscript{{{_tex(rm)}}}" if rm else "")
                    gen.append("  \\item " + t.strip())
                gen.append(lh[2])
        elif kind in ("text", "tags"):
            gen.append(_tex(s.get("text")).replace("\n\n", "\n\n").strip())
        elif kind == "metrics":
            gen.append(" \\quad ".join(f"\\textbf{{{_tex(v)}}} {_tex(lab)}" for lab, v in _metrics_values(s, prof)))
        else:
            eh = how if how[0] == "entry" else (any_entry if not orig or how[0] != "list" else None)
            rows = [it for it in s.get("items") or [] if it.get("title") or it.get("org") or it.get("description")]
            if how[0] == "list" and orig:
                gen.append(how[1])
                gen.extend("  \\item " + _tex(" – ".join(x for x in (date_range(it), it.get("title"), it.get("org"), it.get("location"), it.get("description")) if x)).replace("–", "--") for it in rows)
                gen.append(how[2])
            elif eh:
                mem = T.get("items") or {}
                gen.append(eh[4].join((mem.get(_item_key(it)) or _tex_entry(it, eh)).rstrip("\n") for it in rows))
            else:
                gen.extend(_tex_generic_entry(it) for it in rows)
        out.append(call + lead + "\n".join(gen) + tail)
    if (cv.get("footnote") or "").strip() and _tex(cv["footnote"])[:40] not in "".join(out) and _tex_strip(cv["footnote"])[:40] not in _tex_strip(src):
        out.append("\n\\vfill{\\footnotesize " + _tex(cv["footnote"]) + "}\n")
    return "".join(out) + (post or "\\end{document}\n")


TEX_ENGINES = ("latexmk", "xelatex", "lualatex", "pdflatex", "tectonic")


def tex_engines() -> dict:
    import shutil
    import glob
    extra = ["/Library/TeX/texbin", "/usr/texbin", "/opt/homebrew/bin", "/usr/local/bin"] + sorted(glob.glob("/usr/local/texlive/*/bin/*"))[-1:] + \
        sorted(glob.glob(os.path.expandvars(r"%LOCALAPPDATA%\Programs\MiKTeX\miktex\bin\x64")))[:1] + \
        sorted(glob.glob(r"C:\texlive\*\bin\windows"))[-1:] + sorted(glob.glob(r"C:\texlive\*\bin\win64"))[-1:] + \
        sorted(glob.glob(r"C:\Program Files\MiKTeX*\miktex\bin\x64"))[:1]
    path = os.pathsep.join([os.environ.get("PATH", "")] + extra)
    return {e: p for e in TEX_ENGINES for p in [shutil.which(e, path=path)] if p}


def tex_pdf(cv: dict, prof=None, works=None) -> bytes:
    """Compile your LaTeX template with the TeX installed on this computer."""
    eng = tex_engines()
    if not eng:
        raise RuntimeError("No LaTeX installation was found on this computer (MacTeX, MiKTeX or TeX Live). "
                           "Export the .tex instead and compile it where you usually do (e.g. Overleaf).")
    src = render_tex_template(cv, prof, works)
    want = tex_template_info(src)["engine"]
    with tempfile.TemporaryDirectory() as d:
        Path(d, "cv.tex").write_text(src, encoding="utf-8")
        ph = (cv.get("photo") or {}).get("data") or ""
        m = re.match(r"data:image/(png|jpe?g);base64,(.+)", ph)
        if m:   # the picture your template includes, if it isn't there
            for g in re.findall(r"\\includegraphics\s*(?:\[[^\]]*\])?\{([^}]+)\}", src):
                fn = Path(d, g if Path(g).suffix else g + "." + ("png" if m.group(1) == "png" else "jpg"))
                if not fn.exists() and ".." not in g:
                    fn.parent.mkdir(parents=True, exist_ok=True)
                    fn.write_bytes(base64.b64decode(m.group(2)))
        if "tectonic" in eng and not any(e in eng for e in ("xelatex", "pdflatex", "lualatex")):
            cmds = [[eng["tectonic"], "cv.tex"]]
        else:
            e = eng.get(want) or eng.get("xelatex") or eng.get("pdflatex") or eng.get("lualatex")
            if not e:
                cmds = [[eng["latexmk"], "-pdfxe" if want == "xelatex" else "-pdf", "-interaction=nonstopmode", "cv.tex"]]
            else:
                cmds = [[e, "-interaction=nonstopmode", "-halt-on-error", "cv.tex"]] * 2
        log = ""
        for c in cmds:
            try:
                r = subprocess.run(c, cwd=d, capture_output=True, timeout=120)
            except subprocess.TimeoutExpired as exc:
                raise RuntimeError("LaTeX took too long (over 2 minutes).") from exc
            log = (r.stdout or b"").decode("utf-8", "replace")
            if r.returncode != 0:
                errs = [ln for ln in log.splitlines() if ln.startswith("!") or "Error" in ln][:4]
                raise RuntimeError("LaTeX stopped with an error: " + (" / ".join(errs) or log[-400:]))
        pdf = Path(d, "cv.pdf")
        if not pdf.is_file():
            raise RuntimeError("LaTeX produced no PDF: " + log[-300:])
        return pdf.read_bytes()


# ----- Word
def docx_bytes(cv: dict, prof=None, works=None) -> bytes:
    import docexport
    h = cv.get("header") or {}
    r, g, b = _hex_rgb(cv.get("accent"))
    acc = f"{r:02X}{g:02X}{b:02X}"
    serif = (cv.get("font") or ("serif" if cv.get("style") == "classic" else "sans")) == "serif"
    font = "Georgia" if serif else "Calibri"
    X = lambda s: (str(s or "")).replace("&", "&amp;").replace("<", "&lt;").replace(">", "&gt;")  # noqa: E731

    def run(t, bold=False, ital=False, color="", size=0):
        rp = ("<w:b/>" if bold else "") + ("<w:i/>" if ital else "") + (f'<w:color w:val="{color}"/>' if color else "") + (f'<w:sz w:val="{size}"/>' if size else "")
        parts = str(t or "").split("\n")
        return "".join(f'<w:r>{f"<w:rPr>{rp}</w:rPr>" if rp else ""}{"<w:br/>" if i else ""}<w:t xml:space="preserve">{X(p)}</w:t></w:r>' for i, p in enumerate(parts))

    def para(runs, style="", ind=0, hanging=0, after=60, keep=False, tab=0, border=False, before=0):
        pp = (f'<w:pStyle w:val="{style}"/>' if style else "") + ("<w:keepNext/>" if keep else "") + \
             (f'<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="{acc}"/></w:pBdr>' if border else "") + \
             (f'<w:tabs><w:tab w:val="left" w:pos="{tab}"/></w:tabs>' if tab else "") + f'<w:spacing w:before="{before}" w:after="{after}"/>' + \
             (f'<w:ind w:left="{ind}" w:hanging="{hanging}"/>' if ind else "")
        return f"<w:p><w:pPr>{pp}</w:pPr>{runs}</w:p>"
    TAB = '<w:r><w:tab/></w:r>'
    body = []
    media = []
    head = [para(run(h.get("name"), bold=True, size=44), after=40)]
    if h.get("title"):
        head.append(para(run(h["title"], bold=True, color=acc, size=24), after=20))
    if h.get("affiliation"):
        head.append(para(run(h["affiliation"]), after=40))
    c = _contacts(h)
    if c:
        head.append(para(run("  ·  ".join(f"{lab}: {txt}" if lab in ("ORCID", "GitHub") else txt for lab, txt, _ in c), color="555555", size=18), after=120))
    pic = ""
    photo = (cv.get("photo") or {}).get("data") if (cv.get("options") or {}).get("photo", True) else ""
    if photo and photo.startswith("data:image/"):
        try:
            mt, b64 = photo[5:].split(";base64,", 1)
            raw = base64.b64decode(b64)
            if mt in ("image/jpeg", "image/png", "image/gif"):
                media.append((mt, raw))
                pic = re.sub(r'cx="(\d+)" cy="(\d+)"', lambda m: _fit(m, 1150000), docexport._picture(1, "rIdImg1", "photo", raw))
                pic = re.sub(r"<w:p>(<w:pPr>.*?</w:pPr>)?", '<w:p><w:pPr><w:jc w:val="right"/><w:spacing w:after="0"/></w:pPr>', pic, count=1)
        except (ValueError, IndexError):
            pic = ""
    if pic:   # name on the left, photo on the right, in a table without borders
        nob = "".join(f'<w:{x} w:val="nil"/>' for x in ("top", "left", "bottom", "right", "insideH", "insideV"))
        body.append(f'<w:tbl><w:tblPr><w:tblW w:w="9900" w:type="dxa"/><w:tblBorders>{nob}</w:tblBorders><w:tblLayout w:type="fixed"/>'
                    '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>'
                    '<w:tblGrid><w:gridCol w:w="7900"/><w:gridCol w:w="2000"/></w:tblGrid><w:tr>'
                    f'<w:tc><w:tcPr><w:tcW w:w="7900" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>{"".join(head)}</w:tc>'
                    f'<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>{pic}</w:tc></w:tr></w:tbl>'
                    + para("", after=60))
    else:
        body.extend(head)
    for s in _visible_sections(cv):
        k = SECTION_TYPES.get(s["type"], SECTION_TYPES["custom"])["kind"]
        body.append(para(run((s.get("title") or "").upper(), bold=True, color=acc, size=20), after=100, keep=True, border=True, before=220))
        if k in ("text", "tags"):
            body.append(para(run(s.get("text")), after=120))
        elif k == "metrics":
            body.append(para(run("   ".join(f"{lab}: {v}" for lab, v in _metrics_values(s, prof)) + "  (OpenAlex)"), after=120))
        elif k == "pubs":
            groups = _pub_groups(s, works or [], cv)
            n = sum(len(gr) for _, gr in groups)
            for label, rows in groups:
                if label and len(groups) > 1:
                    body.append(para(run(label, bold=True, color="444444"), after=60, keep=True))
                for ref_h, _, w in rows:
                    segs = re.split(r"(<b[^>]*>.*?</b>|<i>.*?</i>)", _bold_me(ref_h, []) if False else ref_h)
                    runs = run(f"{n}.", color=acc) + TAB
                    for sg in segs:
                        if not sg:
                            continue
                        txt = H.unescape(re.sub(r"<[^>]+>", "", sg))
                        runs += run(txt, bold=sg.startswith("<b"), ital=sg.startswith("<i>"))
                    if w and w.get("doi") and w["doi"] not in ref_h:
                        runs += run(f" doi:{w['doi']}", color="777777", size=18)
                    body.append(para(runs, ind=454, hanging=454, after=60, tab=454))
                    n -= 1
        else:
            for it in s.get("items") or []:
                if not (it.get("title") or it.get("org") or it.get("description")):
                    continue
                d = date_range(it)
                org = ", ".join(x for x in (it.get("org"), it.get("location")) if x)
                if s["type"] in ("skills", "languages") and not d:
                    body.append(para(run(it.get("title"), bold=True) + TAB + run(it.get("description") or org), ind=1700, hanging=1700, tab=1700))
                    continue
                runs = run(d, color="6B7280", size=18) + TAB + run(it.get("title") or org, bold=True)
                if org and it.get("title"):
                    runs += run("\n" + org, ital=True)
                if it.get("description"):
                    runs += run("\n" + it["description"], color="4A515B", size=19)
                body.append(para(runs, ind=1700, hanging=1700, after=100, tab=1700))
    if (cv.get("footnote") or "").strip():
        body.append(para(run(cv["footnote"], color="6B7280", size=15), after=0))
    ns = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
          'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing"')
    foot = '<w:footerReference w:type="default" r:id="rIdFtr"/>' if (cv.get("options") or {}).get("page_numbers", True) else ""
    sect = (f'<w:sectPr>{foot}<w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1000" w:right="1000" w:bottom="1000" w:left="1000" w:header="500" w:footer="500" w:gutter="0"/></w:sectPr>')
    doc = f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {ns}><w:body>{"".join(body)}{sect}</w:body></w:document>'
    wns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'
    styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {wns}><w:docDefaults><w:rPrDefault><w:rPr>'
              f'<w:rFonts w:ascii="{font}" w:hAnsi="{font}" w:cs="{font}"/><w:sz w:val="20"/><w:color w:val="1D2127"/></w:rPr></w:rPrDefault>'
              '<w:pPrDefault><w:pPr><w:spacing w:after="60" w:line="264" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style></w:styles>')
    ct = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
          '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Default Extension="gif" ContentType="image/gif"/>'
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
          '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
          '<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/></Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    drels = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
             '<Relationship Id="rIdFtr" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>'
             + "".join(f'<Relationship Id="rIdImg{k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img{k}.{mt.split("/")[1]}"/>'
                       for k, (mt, _) in enumerate(media, 1)) + '</Relationships>')
    footer = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:ftr {wns}><w:p><w:pPr><w:jc w:val="right"/></w:pPr>'
              f'{run(((h.get("name") or "") + " – CV – page "), color="8A9099", size=15)}'
              '<w:r><w:rPr><w:color w:val="8A9099"/><w:sz w:val="15"/></w:rPr><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:rPr><w:color w:val="8A9099"/><w:sz w:val="15"/></w:rPr><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r>'
              '<w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:rPr><w:color w:val="8A9099"/><w:sz w:val="15"/></w:rPr><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ct)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", doc)
        z.writestr("word/styles.xml", styles)
        z.writestr("word/footer1.xml", footer)
        z.writestr("word/_rels/document.xml.rels", drels)
        for k, (mt, raw) in enumerate(media, 1):
            z.writestr(f"word/media/img{k}.{mt.split('/')[1]}", raw)
    return buf.getvalue()


def _fit(m, maxw):
    cx, cy = int(m.group(1)), int(m.group(2))
    if cx > maxw:
        cy, cx = int(cy * maxw / cx), maxw
    return f'cx="{cx}" cy="{cy}"'


# ----- PDF through the Chromium browser already installed
def _chromium() -> str | None:
    try:
        import launcher
        b = launcher.app_browser()
    except Exception:  # noqa: BLE001
        b = None
    if b and sys.platform == "darwin":
        if b in ("Arc", "Vivaldi"):
            b = next((n for n in ("Google Chrome", "Microsoft Edge", "Brave Browser", "Chromium")
                      for base in (Path("/Applications"), Path.home() / "Applications") if (base / f"{n}.app").exists()), None)
            if not b:
                return None
        for base in (Path("/Applications"), Path.home() / "Applications"):
            p = base / f"{b}.app" / "Contents" / "MacOS" / b
            if p.exists():
                return str(p)
        return None
    return b


class PdfError(Exception):
    pass


def pdf_bytes(html_doc: str, more: tuple = ()) -> bytes:
    exe = _chromium()
    if not exe:
        raise PdfError("No Chrome, Edge or Brave found to make the PDF.")
    with tempfile.TemporaryDirectory(prefix="papershelf-cv-") as td:
        src, out = Path(td) / "cv.html", Path(td) / "cv.pdf"
        src.write_text(html_doc, "utf-8")
        cmd = [exe, "--headless=new", "--disable-gpu", "--no-first-run", "--no-default-browser-check", "--disable-extensions",
               f"--user-data-dir={Path(td) / 'profile'}", "--no-pdf-header-footer", "--print-to-pdf-no-header",
               f"--print-to-pdf={out}", "--virtual-time-budget=4000", *more, src.as_uri()]
        if os.name != "nt" and hasattr(os, "geteuid") and os.geteuid() == 0:
            cmd.insert(1, "--no-sandbox")
        try:
            subprocess.run(cmd, stdout=subprocess.DEVNULL, stderr=subprocess.DEVNULL, timeout=90,
                           creationflags=getattr(subprocess, "CREATE_NO_WINDOW", 0))
        except (OSError, subprocess.TimeoutExpired) as exc:
            raise PdfError(f"The browser could not make the PDF ({exc.__class__.__name__}).") from exc
        if not out.exists() or out.stat().st_size < 500:
            raise PdfError("The browser did not produce a PDF.")
        return out.read_bytes()


def pdf_pages(raw: bytes) -> int:
    try:
        from pypdf import PdfReader
        return len(PdfReader(io.BytesIO(raw)).pages)
    except Exception:  # noqa: BLE001
        return 0


def export_json(cv: dict) -> str:
    return json.dumps({"papershelf_cv": cv}, ensure_ascii=False, indent=1)


def safe_name(s: str) -> str:
    s = unicodedata.normalize("NFKD", s or "CV").encode("ascii", "ignore").decode()
    return re.sub(r"[^A-Za-z0-9._ -]+", "", s).strip().replace(" ", "_")[:80] or "CV"


def clean_cv(d: dict) -> dict:
    """What the page sends back: known keys only, sensible types."""
    base = blank()
    out = {k: d.get(k, v) for k, v in base.items()}
    out["style"] = out["style"] if out["style"] in STYLE_IDS else "papershelf"
    if not re.fullmatch(r"#[0-9a-fA-F]{6}", str(out.get("accent") or "")):
        out["accent"] = ACCENTS[0]
    out["font"] = out["font"] if out["font"] in ("", "sans", "serif") else ""
    out["header"] = {k: str((d.get("header") or {}).get(k) or "")[:500] for k in base["header"]}
    out["options"] = {**base["options"], **{k: v for k, v in (d.get("options") or {}).items() if k in base["options"]}}
    ph = d.get("photo") or {}
    out["photo"] = {"source": str(ph.get("source") or "none"), "data": ph.get("data") if str(ph.get("data") or "").startswith("data:image/") else ""}
    secs = []
    for s in d.get("sections") or []:
        if not isinstance(s, dict):
            continue
        t = s.get("type") if s.get("type") in SECTION_TYPES else "custom"
        ns = section(t, str(s.get("title") or "")[:120])
        ns["id"] = str(s.get("id") or ns["id"])[:20]
        ns["hidden"] = bool(s.get("hidden"))
        ns["text"] = str(s.get("text") or "")[:20000]
        ns["items"] = [{**item(), **{k: str(v)[:8000] for k, v in it.items() if isinstance(v, (str, int, float))}}
                       for it in s.get("items") or [] if isinstance(it, dict)][:600]
        if t == "publications":
            ns["pubs"].update({k: v for k, v in (s.get("pubs") or {}).items() if k in ns["pubs"]})
        if t == "metrics" and isinstance(s.get("metrics"), list):
            ns["metrics"] = [str(x) for x in s["metrics"]]
        secs.append(ns)
    out["sections"] = secs
    out["name"] = str(out.get("name") or "My CV")[:120]
    out["dismissed"] = [str(x) for x in out.get("dismissed") or []][:1000]
    out["pubs_known"] = [str(x) for x in out.get("pubs_known") or []][:20000]
    pl = d.get("pubs_list") if isinstance(d.get("pubs_list"), dict) else {}
    out["pubs_list"] = {str(k): {"cat": v.get("cat") if v.get("cat") in PUB_CATS else "other", "snap": v.get("snap") if isinstance(v.get("snap"), dict) else {},
                                 "added": str(v.get("added") or "")} for k, v in pl.items() if isinstance(v, dict)}
    out["pubs_skipped"] = [str(x) for x in d.get("pubs_skipped") or []][:20000]
    out["origin"] = d.get("origin") if isinstance(d.get("origin"), dict) else {"format": "manual"}
    lk = d.get("look")
    out["look"] = lk if isinstance(lk, dict) and len(json.dumps(lk)) < 20000 else {}
    tx = d.get("tex")
    out["tex"] = tx if isinstance(tx, dict) and isinstance(tx.get("source"), str) and len(tx["source"]) <= TEX_MAX else {}
    out["created"] = str(d.get("created") or _now())
    out["updated"] = _now()
    return out
