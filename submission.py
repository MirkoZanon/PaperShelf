"""
submission.py - get a manuscript ready for a journal.

A document can carry an ordered author list (with affiliations, who corresponds, equal contribution, ORCID, CRediT roles)
and a target journal (its reference style). From these this module:
  * checks which sections the journal usually asks for are there, and in which order,
  * writes the title-page block (authors, affiliations, markers) and the author-contributions statement,
  * adds the missing sections as empty headings, in the journal's order.

The section lists are the usual requirements of each journal family, not a copy of its instructions:
the person is told to check the current author guidelines. Nothing here is sent anywhere; no e-mail address is stored
(the corresponding author's address is left as a placeholder to fill in when submitting).
"""
from __future__ import annotations

import re

CREDIT = [
    "Conceptualization", "Data curation", "Formal analysis", "Funding acquisition", "Investigation", "Methodology",
    "Project administration", "Resources", "Software", "Supervision", "Validation", "Visualization",
    "Writing – original draft", "Writing – review & editing",
]


def _S(sid, title, req="required", syn=None, where="body", words=None, note=""):
    return {"id": sid, "title": title, "req": req, "syn": syn or [title.lower()], "where": where, "words": words, "note": note}


_ABSTRACT = lambda w, t="Abstract", req="required": _S("abstract", t, req, ["abstract", "summary"], "front", w)
_KEYWORDS = lambda req="recommended": _S("keywords", "Keywords", req, ["keywords", "key words"], "front")
_INTRO = lambda t="Introduction": _S("intro", t, "required", ["introduction", "background"])
_RESULTS = lambda: _S("results", "Results", "required", ["results", "results and discussion", "findings"])
_DISC = lambda t="Discussion": _S("discussion", t, "required", ["discussion", "conclusions", "conclusion", "general discussion"])
_METHODS = lambda t="Methods": _S("methods", t, "required", ["methods", "materials and methods", "method", "star methods", "online methods", "experimental procedures"])
_ACK = lambda t="Acknowledgements": _S("ack", t, "recommended", ["acknowledgements", "acknowledgments", "acknowledgement", "acknowledgment"], "end")
_CONTRIB = lambda t="Author contributions": _S("contrib", t, "required", ["author contributions", "authors' contributions", "authors contributions", "credit author statement", "contributions"], "end")
_COMPETE = lambda t="Competing interests": _S("compete", t, "required", ["competing interests", "declaration of interests", "conflict of interest", "conflicts of interest", "competing financial interests", "declaration of competing interest"], "end")
_FUND = lambda req="required": _S("funding", "Funding", req, ["funding", "financial support", "funding sources", "funding statement"], "end")
_DATA = lambda t="Data availability", req="required": _S("data", t, req, ["data availability", "data accessibility", "data and materials availability", "availability of data", "data availability statement", "data and code availability"], "end")
_REFS = lambda: _S("refs", "References", "required", ["references", "bibliography", "literature cited"], "end")
_ETHICS = lambda req="required": _S("ethics", "Ethics", req, ["ethics", "ethics statement", "ethics approval", "animal ethics"], "end",
                                    note="Animal or human studies: the approval (committee and number).")

_GENERIC = {
    "name": "Generic research article",
    "sections": [_ABSTRACT(250), _KEYWORDS(), _INTRO(), _METHODS(), _RESULTS(), _DISC(), _ACK(), _FUND("recommended"), _CONTRIB(), _COMPETE(), _DATA(), _REFS()],
    "contrib_title": "Author contributions",
    "rules": ["Check the author guidelines of the journal: sections, word limits and the order of the front matter differ from journal to journal."],
}

PROFILES = {
    "nature": {
        "name": "Nature family",
        "sections": [_ABSTRACT(150, "Abstract"), _INTRO(), _RESULTS(), _DISC(), _METHODS("Methods"), _DATA(), _S("code", "Code availability", "recommended", ["code availability"], "end"), _REFS(),
                     _ACK(), _CONTRIB(), _COMPETE(), _S("addinfo", "Additional information", "recommended", ["additional information", "correspondence"], "end")],
        "contrib_title": "Author contributions",
        "rules": ["The abstract (often called the summary paragraph) is unreferenced and short; the Methods follow the main text.",
                  "Affiliations are numbered; mark the corresponding author with * and give the address under Correspondence.",
                  "Author contributions are one short statement (initials), competing interests are always declared, data availability is required."],
    },
    "science": {
        "name": "Science family",
        "sections": [_ABSTRACT(125), _S("oneline", "One-sentence summary", "recommended", ["one-sentence summary", "one sentence summary"], "front", 30), _INTRO(), _RESULTS(), _DISC(), _REFS(), _ACK()],
        "contrib_title": "Author contributions",
        "rules": ["The Acknowledgments carry the funding, the author contributions, the competing interests and the data and materials availability statements.",
                  "Methods and supporting material usually go in the Supplementary Materials."],
    },
    "cell": {
        "name": "Cell Press",
        "sections": [_ABSTRACT(150, "Summary"), _S("highlights", "Highlights", "required", ["highlights"], "front", None, "Three to four bullet points, each short."), _KEYWORDS("required"), _INTRO(), _RESULTS(), _DISC(),
                     _S("limits", "Limitations of the study", "required", ["limitations of the study", "limitations"], "body"), _METHODS("STAR Methods"), _ACK(), _CONTRIB(), _COMPETE("Declaration of interests"), _REFS()],
        "contrib_title": "Author contributions",
        "rules": ["Cell Press asks for one author named as the Lead contact (with address) in addition to any corresponding authors.",
                  "The Methods are written as STAR Methods (key resources table, then the detailed procedures).",
                  "A Declaration of interests and an Author contributions section are required."],
    },
    "pnas": {
        "name": "PNAS",
        "sections": [_S("significance", "Significance Statement", "required", ["significance statement", "significance"], "front", 120), _ABSTRACT(250), _KEYWORDS("required"), _INTRO(), _RESULTS(), _DISC(),
                     _METHODS("Materials and Methods"), _ACK(), _CONTRIB(), _COMPETE(), _DATA(), _REFS()],
        "contrib_title": "Author contributions",
        "rules": ["A Significance Statement for non-specialists (up to 120 words) is required, before the abstract.", "Authors' contributions are a single statement; competing interests are always declared."],
    },
    "royalsociety": {
        "name": "Royal Society journals",
        "sections": [_ABSTRACT(200), _KEYWORDS("required"), _INTRO(), _METHODS(), _RESULTS(), _DISC(), _ETHICS(), _DATA("Data accessibility"), _CONTRIB("Authors' contributions"), _COMPETE(), _FUND(), _ACK(), _REFS()],
        "contrib_title": "Authors' contributions",
        "rules": ["Ethics, Data accessibility, Authors' contributions, Competing interests and Funding statements are all asked for, usually before the References."],
    },
    "jneurosci": {
        "name": "The Journal of Neuroscience / eNeuro",
        "sections": [_ABSTRACT(250), _S("significance", "Significance Statement", "required", ["significance statement"], "front", 120), _INTRO(), _METHODS("Materials and Methods"), _RESULTS(), _DISC(), _REFS(), _ACK(), _CONTRIB(), _COMPETE("Conflict of interest")],
        "contrib_title": "Author contributions",
        "rules": ["Abstract up to 250 words and a Significance Statement up to 120 words; the Methods come before the Results."],
    },
    "elife": {
        "name": "eLife",
        "sections": [_ABSTRACT(150), _INTRO(), _RESULTS(), _DISC(), _METHODS(), _DATA(), _ACK(), _FUND(), _CONTRIB(), _COMPETE(), _ETHICS(), _REFS()],
        "contrib_title": "Author contributions",
        "rules": ["Author contributions are given with the CRediT roles.", "A Data availability statement and the Funding are asked for; animal or human work needs an ethics statement."],
    },
    "vancouver": {
        "name": "PLOS / BMC / medical journals",
        "sections": [_ABSTRACT(300), _S("authorsummary", "Author summary", "recommended", ["author summary"], "front", 200), _INTRO(), _RESULTS(), _DISC(), _METHODS("Materials and Methods"), _ACK(), _CONTRIB("Author Contributions"), _FUND(), _COMPETE(), _DATA(), _ETHICS("recommended"), _REFS()],
        "contrib_title": "Author Contributions",
        "rules": ["PLOS asks for the CRediT roles of every author, a Funding statement, a Competing interests statement and a Data availability statement."],
    },
    "apa": {
        "name": "APA style (psychology journals)",
        "sections": [_ABSTRACT(250), _KEYWORDS("required"), _INTRO(), _METHODS("Method"), _RESULTS(), _DISC(), _REFS(), _S("authornote", "Author note", "recommended", ["author note"], "end"), _FUND(), _COMPETE("Conflict of interest"), _DATA("Open practices", "recommended")],
        "contrib_title": "Author contributions",
        "rules": ["The title page carries the authors, their affiliations and an Author note (funding, conflicts of interest, acknowledgments, correspondence)."],
    },
}


TYPES = [("article", "Research article"), ("short", "Short report / letter"), ("methods", "Methods / tools paper"), ("review", "Review"), ("minireview", "Short review / mini-review"),
         ("case", "Case report"), ("perspective", "Perspective / opinion"), ("editorial", "Editorial / commentary")]
TYPE_NAMES = {
    "nature": {"article": "Article", "short": "Letter / brief communication", "review": "Review article", "methods": "Technical report / resource"},
    "science": {"article": "Research article", "short": "Report", "review": "Review", "methods": "Resource / technical comment"},
    "cell": {"article": "Article", "short": "Report", "review": "Review", "methods": "Resource / tools"},
    "pnas": {"article": "Research article", "short": "Brief report", "review": "Review"},
    "jneurosci": {"article": "Research article", "short": "Brief communication", "review": "Review", "methods": "Tools and resources"},
    "elife": {"article": "Research article", "short": "Short report", "review": "Review article", "methods": "Tools and resources"},
    "vancouver": {"article": "Research article", "short": "Short report", "review": "Review", "methods": "Software / methods", "case": "Case report"},
    "apa": {"article": "Empirical article", "short": "Brief report", "review": "Review / meta-analysis", "methods": "Methodological article"},
}
_TYPE_RULES = {
    "minireview": "A short review is much shorter than a full review (often 3,000–5,000 words, 1–3 figures and fewer references): check the limits of the journal and type them in Length below.",
    "perspective": "Perspectives and opinion pieces are short, argued texts without Results or Methods; many journals ask for a short or no abstract and cap the references.",
    "editorial": "Editorials and commentaries are very short (often 1,000–2,000 words) and usually need no abstract; check whether the journal accepts uninvited ones.",
    "short": "Short reports are limited in length (often 2,500–4,000 words and 3–4 figures); Methods may be brief or go to the supplement.",
    "review": "Reviews are organised in thematic sections of your choice, with no Results or Methods; many journals only accept reviews they commission, so check first.",
    "methods": "Methods or tools papers put the Methods first and ask for code, software or data availability.",
    "case": "Case reports need the patient's written consent and a statement about it; remove anything that identifies the person.",
}


# Official instruction pages (the journal's own site). "*" = the general page; a type id = the page for that kind of paper.
# Typed in by hand: a page can move, so the app says so and tells the person to search the journal's site if it does.
LINKS = {
    "nature": {"*": [("Nature: formatting guide", "https://www.nature.com/nature/authors/gta")],
               "review": [("Nature Reviews: preparing your submission", "https://www.nature.com/nrm/for-authors/preparing-your-submission")],
               "methods": [("Nature Communications: content types", "https://www.nature.com/ncomms/submit/content-types")],
               "article": [("Nature: formatting guide", "https://www.nature.com/nature/authors/gta"), ("Nature Communications: Article", "https://www.nature.com/ncomms/submit/article")]},
    "science": {"*": [("Science: information for authors", "https://www.science.org/content/page/science-information-authors")]},
    "cell": {"*": [("Cell Press: information for authors", "https://www.cell.com/cell/authors")]},
    "pnas": {"*": [("PNAS: submitting your manuscript", "https://www.pnas.org/author-center/submitting-your-manuscript")]},
    "royalsociety": {"*": [("Royal Society: author guidelines", "https://royalsociety.org/journals/authors/author-guidelines")]},
    "jneurosci": {"*": [("J Neurosci: information for authors", "https://www.jneurosci.org/content/information-authors")]},
    "elife": {"*": [("eLife: author guide", "https://reviewer.elifesciences.org/author-guide/types")],
              "short": [("eLife: Short Reports", "https://elifesciences.org/inside-elife/c168699e/elife-short-reports-high-impact-small-size")]},
    "vancouver": {"*": [("PLOS: submission guidelines", "https://journals.plos.org/plosone/s/submission-guidelines"), ("BMC: how to publish", "https://www.biomedcentral.com/getpublished")]},
    "apa": {"*": [("APA Style: journal article reporting standards", "https://apastyle.apa.org/jars")]},
}
FREE_FIRST = {
    "nature": "Nature Communications, and other Springer Nature journals, let you upload the first submission as a single file in any format; the journal format is needed later. Check the journal you choose.",
    "vancouver": "Many PLOS and BMC journals accept a first submission in any format and ask for the journal format only at revision. Check the journal you choose.",
}


def links_for(style: str, atype: str = "", journal: str = "") -> list:
    if style in CUSTOM:
        u = CUSTOM[style]["url"]
        return [{"label": "Article types of this journal (page you used)", "url": u}] if u else []
    if style == "frontiers":
        return frontiers_links(journal, atype)
    L = LINKS.get(style) or {}
    return [{"label": a, "url": b} for a, b in (L.get(atype) or L.get("*") or [])]


def free_first(style: str) -> str:
    if style in CUSTOM:
        return ""
    return FREE_FIRST.get(style, "")


def template(title: str, style: str, atype: str, required_only: bool = True) -> str:
    """A new manuscript: the title and an empty heading (with a note) for each section the journal and article type ask for."""
    t = " ".join((title or "").split()) or "Title"
    return add_missing(f"# {t}\n", style, required_only, atype)


def types_for(style: str) -> list:
    if style in CUSTOM:
        return [{"id": t["id"], "name": t["name"]} for t in CUSTOM[style]["types"]]
    if style == "frontiers":
        return [{"id": t["id"], "name": t["name"]} for t in FRONTIERS_TYPES]
    names = TYPE_NAMES.get(style, {})
    return [{"id": i, "name": names.get(i, n)} for i, n in TYPES if i != "case" or style in ("vancouver", "")]


CUSTOM = {}          # key -> {"style", "name", "url", "types"}: article types the person found online (or typed) for a journal
_BASES = {"article", "short", "methods", "review", "minireview", "case", "perspective", "editorial"}


def clean_custom(raw) -> dict:
    """Article types of a journal as stored: a name, a layout (one of ours) and optional limits, all bounded."""
    raw = raw if isinstance(raw, dict) else {}
    types = []
    for t in (raw.get("types") or [])[:40]:
        if not isinstance(t, dict):
            continue
        name = " ".join(str(t.get("name") or "").split())[:70]
        if not name:
            continue
        d = {"id": f"c{len(types) + 1}", "name": name, "base": t.get("base") if t.get("base") in _BASES else "article"}
        for k, hi in (("words", 10_000_000), ("figs", 500), ("tabs", 500), ("refs", 5000), ("abs", 5000)):
            try:
                v = int(t.get(k) or 0)
            except (TypeError, ValueError):
                v = 0
            if 0 < v <= hi:
                d[k] = v
        types.append(d)
    if not types:
        return {}
    url = str(raw.get("url") or "").strip()
    return {"name": " ".join(str(raw.get("name") or "").split())[:120], "url": url[:500] if re.match(r"^https?://", url) else "", "types": types}


def use_custom(sub, style: str = ""):
    """The key of the person's own article types for this manuscript's journal, if there are any (they come before built-in families)."""
    c = (sub or {}).get("custom") if isinstance(sub, dict) else None
    if not c or not c.get("types"):
        return None
    import hashlib, json
    key = "custom-" + hashlib.sha1(json.dumps([style, c], sort_keys=True).encode()).hexdigest()[:10]
    CUSTOM[key] = {**c, "style": style}
    if len(CUSTOM) > 200:
        CUSTOM.pop(next(iter(CUSTOM)))
    return key


def _ctype(key: str, atype: str):
    c = CUSTOM[key]
    return c, next((t for t in c["types"] if t["id"] == atype), c["types"][0])


def family(style: str, journal: str = "", sub=None) -> str:
    """The section profile to use: the reference style, except for journal families that have their own article types."""
    k = use_custom(sub, style)
    if k:
        return k
    if re.match(r"^\s*frontiers\b", journal or "", re.I):
        return "frontiers"
    return style


# limits that these journals state for the type (main text words, figures, references); other families have no fixed number here
_LIMITS = {("nature", "article"): {"words": 3000, "refs": 50}, ("science", "article"): {"words": 4500}, ("science", "short"): {"words": 2500, "figures": 4, "refs": 30}}


def no_limit(journal: str) -> bool:
    """Journals that state they have no length limit (PLOS ONE: 'no length limit' in its guidelines)."""
    return bool(re.match(r"^\s*plos\s*one\b", journal or "", re.I))


def limits_for(style: str, atype: str = "") -> dict:
    """The typical limits of the article type, where a journal family states them (the person can overwrite them)."""
    if style in CUSTOM:
        t = _ctype(style, atype)[1]
        return {k: t[a] for k, a in (("words", "words"), ("figures", "figs"), ("tables", "tabs"), ("refs", "refs")) if t.get(a)}
    if style == "frontiers":
        t = next((x for x in FRONTIERS_TYPES if x["id"] == atype), FRONTIERS_TYPES[0])
        return {k: v for k, v in (("words", t["words"]), ("figures", t["figs"])) if v}
    return dict(_LIMITS.get((style, atype or "article")) or {})


def _set(secs, sid, **kw):
    for s in secs:
        if s["id"] == sid:
            s.update(kw)




# ---- Frontiers journals: the article types and their limits, as stated on the "Article types" page of a Frontiers journal
# (frontiersin.org/journals/<journal>/for-authors/article-types; the limits can differ between journals, so the page is linked).
FRONTIERS_TYPES = [
    {"id": "original", "name": "Original Research", "body": ["intro", "methods", "results", "discussion"], "abs": True, "words": 12000, "figs": 0},
    {"id": "brief", "name": "Brief Research Report", "body": ["intro", "methods", "results", "discussion"], "abs": True, "words": 4000, "figs": 4},
    {"id": "review", "name": "Review", "body": ["intro", "discussion"], "abs": True, "words": 12000, "figs": 0},
    {"id": "minireview", "name": "Mini Review", "body": ["intro", "discussion"], "abs": True, "words": 3000, "figs": 2},
    {"id": "systematic", "name": "Systematic Review", "body": ["intro", "methods", "results", "discussion"], "abs": True, "words": 12000, "figs": 0},
    {"id": "policy", "name": "Policy and Practice Review", "body": ["intro", "recs", "discussion"], "abs": True, "words": 12000, "figs": 0},
    {"id": "hypothesis", "name": "Hypothesis and Theory", "body": ["intro", "discussion"], "abs": True, "words": 12000, "figs": 0},
    {"id": "concept", "name": "Conceptual Analysis", "body": ["intro", "discussion"], "abs": True, "words": 8000, "figs": 10},
    {"id": "perspective", "name": "Perspective", "body": ["intro", "discussion"], "abs": True, "words": 3000, "figs": 2},
    {"id": "opinion", "name": "Opinion", "body": ["intro", "discussion"], "abs": False, "words": 2000, "figs": 1},
    {"id": "commentary", "name": "General Commentary", "body": ["intro", "discussion"], "abs": False, "words": 1000, "figs": 1, "short": True,
     "note": "The title must begin with “Commentary:”."},
    {"id": "editorial", "name": "Editorial", "body": [], "abs": False, "words": 1000, "figs": 1, "short": True,
     "note": "The title must be “Editorial: ” followed by the Research Topic title; the limit grows with the number of articles in the topic."},
    {"id": "clinical", "name": "Clinical Trial", "body": ["intro", "methods", "results", "discussion"], "abs": True, "words": 12000, "figs": 0,
     "note": "The abstract must include the trial registry number."},
    {"id": "case", "name": "Case Report", "body": ["intro", "casedesc", "discussion", "patient"], "abs": True, "words": 3000, "figs": 4},
    {"id": "data", "name": "Data Report", "body": ["intro", "methods"], "abs": False, "words": 3000, "figs": 2, "short": True,
     "note": "No Results or Discussion section."},
    {"id": "protocol", "name": "Study Protocol", "body": ["intro", "methods", "discussion", "ethicsdiss"], "abs": True, "words": 12000, "figs": 0,
     "note": "Clinical studies: the abstract must include the registry number."},
    {"id": "regreport1", "name": "Registered Report, Stage 1", "body": ["intro", "methods"], "abs": True, "words": 3000, "figs": 2},
    {"id": "regreport2", "name": "Registered Report, Stage 2", "body": ["intro", "methods", "results", "discussion"], "abs": True, "words": 12000, "figs": 15},
]
_FR_BODY = {
    "intro": lambda: _INTRO(),
    "methods": lambda: _METHODS("Materials and Methods"),
    "results": lambda: _RESULTS(),
    "discussion": lambda: _DISC(),
    "recs": lambda: _S("recs", "Actionable recommendations", "required", ["actionable recommendations", "recommendations"], "body"),
    "casedesc": lambda: _S("casedesc", "Case description", "required", ["case description", "case presentation", "case report"], "body", None,
                           "With a timeline (figure or table), the diagnostic assessment, treatment, follow-up and outcomes."),
    "patient": lambda: _S("patient", "Patient perspective", "required", ["patient perspective", "patient consent", "informed consent"], "end", None,
                          "The patient's view of the care, and the statement of written consent to publish."),
    "ethicsdiss": lambda: _S("ethicsdiss", "Ethics and dissemination", "required", ["ethics and dissemination", "ethics", "dissemination"], "end"),
}


def _frontiers(atype: str) -> dict:
    t = next((x for x in FRONTIERS_TYPES if x["id"] == atype), FRONTIERS_TYPES[0])
    secs = []
    if t["abs"]:
        secs += [_ABSTRACT(None), _KEYWORDS("recommended")]
    secs += [_FR_BODY[b]() for b in t["body"]]
    if not t.get("short"):
        secs += [_DATA("Data availability statement"), _ETHICS("recommended")]
    secs += [_CONTRIB(), _FUND(), _COMPETE("Conflict of interest")]
    if not t.get("short"):
        secs += [_ACK()]
    secs += [_REFS()]
    rules = [f"{t['name']}: up to {t['words']:,} words" + (f" and {t['figs']} figure{'s' if t['figs'] != 1 else ''}/display items" if t["figs"] else "") +
             ", as stated on a Frontiers journal's Article types page. The limits and the types offered can differ between Frontiers journals: check yours (the link is above).",
             "Frontiers asks for the Data availability, Author contributions, Funding and Conflict of interest statements; human or animal studies need an Ethics statement."]
    if t.get("note"):
        rules.append(t["note"])
    return {"name": "Frontiers journals", "sections": secs, "contrib_title": "Author contributions", "rules": rules}


def frontiers_links(journal: str, atype: str = "") -> list:
    """The journal's own Article types page, built from its name (Frontiers in Psychology -> /journals/psychology/...)."""
    m = re.match(r"^\s*frontiers in\s+(.+)$", journal or "", re.I)
    out = []
    if m:
        slug = re.sub(r"[^a-z0-9]+", "-", m.group(1).lower()).strip("-")
        if slug:
            out.append({"label": f"Frontiers in {m.group(1).strip()}: article types", "url": f"https://www.frontiersin.org/journals/{slug}/for-authors/article-types"})
    out.append({"label": "Frontiers: author guidelines", "url": "https://www.frontiersin.org/guidelines/author-guidelines"})
    return out


def profile(style: str, atype: str = "") -> dict:
    """The sections a journal family asks for, adapted to the type of article."""
    if style in CUSTOM:
        c, t = _ctype(style, atype)
        P = profile(c["style"], t["base"])
        secs = [dict(x) for x in P["sections"]]
        if t.get("abs"):
            for x in secs:
                if x["id"] == "abstract":
                    x["words"] = t["abs"]
        return {**P, "name": (c["name"] + ": " if c["name"] else "") + t["name"], "sections": secs}
    base = PROFILES.get(style) or _GENERIC
    if style == "frontiers":
        return _frontiers(atype)
    if atype not in dict(TYPES) or atype == "article" or (atype == "case" and style not in ("vancouver", "")):
        return base
    secs = [dict(s) for s in base["sections"]]
    rules = list(base["rules"]) + [_TYPE_RULES[atype]]
    drop = lambda *ids: [s for s in secs if s["id"] not in ids]
    if atype == "short":
        for s in secs:
            if s["id"] == "abstract" and s["words"]:
                s["words"] = min(s["words"], 150)
        _set(secs, "keywords", req="recommended")
        _set(secs, "methods", req="recommended", note="Brief, or in the supplement.")
        secs = [s for s in secs if s["id"] not in ("limits", "authorsummary")]
    elif atype in ("perspective", "editorial"):
        keep = ("abstract", "intro", "discussion", "ack", "contrib", "funding", "compete", "refs")
        secs = [s for s in secs if s["id"] in keep]
        _set(secs, "abstract", req="recommended" if atype == "perspective" else "optional", note="Short, or none: check the journal.")
        _set(secs, "intro", req="required" if atype == "perspective" else "recommended")
        _set(secs, "discussion", title="Conclusions", syn=["conclusions", "conclusion", "outlook", "discussion", "perspectives"])
        if atype == "editorial":
            secs = [s for s in secs if s["id"] != "abstract"]
    elif atype in ("review", "minireview"):
        secs = drop("results", "methods", "limits", "highlights", "ethics", "code")
        _set(secs, "discussion", title="Conclusions and outlook", syn=["conclusions and outlook", "conclusions", "conclusion", "outlook", "perspectives", "future directions", "discussion"])
        _set(secs, "data", req="recommended")
        _set(secs, "abstract", note="Summarise the scope and the main message of the review.")
    elif atype == "methods":
        m = next((s for s in secs if s["id"] == "methods"), None)
        if m:
            secs.remove(m)
            m.update(req="required", note="Describe the method in enough detail to be reproduced.")
            i = next((k for k, s in enumerate(secs) if s["id"] == "intro"), -1) + 1
            secs.insert(i, m)
        _set(secs, "data", req="required")
        if not any(s["id"] == "code" for s in secs):
            k = next((k for k, s in enumerate(secs) if s["id"] == "data"), len(secs) - 1) + 1
            secs.insert(k, _S("code", "Code availability", "required", ["code availability", "software availability", "availability and implementation"], "end"))
        else:
            _set(secs, "code", req="required")
    elif atype == "case":
        secs = [s for s in secs if s["id"] in ("abstract", "keywords", "intro", "discussion", "ack", "contrib", "funding", "compete", "refs")]
        k = next((k for k, s in enumerate(secs) if s["id"] == "intro"), 0) + 1
        secs.insert(k, _S("case", "Case presentation", "required", ["case presentation", "case report", "case description", "case"], "body", None, "Course of the case, findings and outcome, without identifying details."))
        j = next((k for k, s in enumerate(secs) if s["id"] == "discussion"), k) + 1
        secs.insert(j, _S("consent", "Patient consent", "required", ["patient consent", "consent", "informed consent", "consent for publication"], "end", None, "State that the person gave written consent to publish this report."))
    return {**base, "sections": secs, "rules": rules}


def _norm(t: str) -> str:
    t = re.sub(r"</?u>|~~|==(?:\{[a-z]+\})?|\{/?[a-z]*\}|\{[\d.]+pt\}|\{(?:font|box|panels):[\w %]+\}", "", t or "")      # underline, strikethrough, colors, size
    return re.sub(r"[^a-z0-9' ]+", " ", (t or "").lower().replace("’", "'").replace("**", "")).strip()


_ALIGN = re.compile(r"^((?:#{1,6}[ \t]+|[ \t]*(?:[-*+]|\d+[.)])[ \t]+|>[ \t]?)?)[ \t]*(?:\{list:\w+\}[ \t]*(?:\{(?:left|center|right|justify)\}[ \t]*)?|\{(?:left|center|right|justify)\}[ \t]*)", re.M)      # the layout marks (docexport.py)


def headings(text: str) -> list:
    """[(line_index, level, title)] of the Markdown headings (and of a line that is only **Bold**)."""
    out = []
    for i, line in enumerate((text or "").split("\n")):
        line = _ALIGN.sub(r"\1", line)
        m = re.match(r"^(#{1,4})\s+(.+?)\s*#*\s*$", line) or re.match(r"^()\*\*([^*]{2,60})\*\*\s*$", line)
        if m:
            out.append((i, len(m.group(1)), m.group(2).strip()))
    return out


def _find(heads, sec):
    for i, _lv, t in heads:
        n = _norm(t)
        if any(n == s or n.startswith(s + " ") for s in sec["syn"]):
            return i
    return None


def _ordered(found) -> set:
    """Indexes of the largest group of found sections that already follow the journal's order (the others are 'out of order')."""
    pos = [(k, ln) for k, (_s, ln) in enumerate(found) if ln is not None]
    best = []
    for i in range(len(pos)):
        best.append(max(([pos[j] for j in range(i)] and [best[j] for j in range(i) if best[j][-1][1] < pos[i][1]] or [[]]), key=len) + [pos[i]])
    top = max(best, key=len) if best else []
    return {k for k, _ln in top}


_IMG = re.compile(r"!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)")
_CITE = re.compile(r"\[([^\]\n]{0,60}?-?@[^\]\n]{1,2000})\](?!\()")
_BAREC = re.compile(r"(?<![\w@.\-/])@[A-Za-z][A-Za-z0-9]*(?![\w@])")
_FRONT_END = {"abstract", "keywords", "summary", "significance", "oneline", "highlights", "authorsummary"}
_AFTER = {"refs", "ack", "contrib", "compete", "funding", "data", "code", "ethics", "addinfo", "authornote", "consent"}


def words_of(t: str) -> int:
    """Words as a journal counts them: the text itself, without the markup, the citations, the picture links, the notes in [brackets]."""
    import docexport
    t = docexport.math_out(t, lambda _x: " x ")[0]          # a formula is one word
    t = re.sub(r"<!--.*?-->", " ", _ALIGN.sub(r"\1", t or ""), flags=re.S)
    t = re.sub(r"\{(?:box|panels):[\w %]+\}|\{/box\}", "", t).replace("^[", " (").replace("  (", " (")
    t = re.sub(_IMG.pattern + r"(?:\{\d{1,3}%[^{}\n]{0,60}\})?", " ", t.replace("\u2060", "").replace("<br>", " "))
    t = _BAREC.sub(" x", _CITE.sub(" ", t))        # a narrative @Smith2020 reads as one word (Smith (2020))
    t = re.sub(r"^\[[^\]\n]*\]\s*$", " ", t, flags=re.M)         # a placeholder note on its own line
    t = re.sub(r"\{/?[a-z]*[^}\n]{0,12}\}", " ", t)                  # colour marks
    t = re.sub(r"^[#>\-\*\d\.\s|]+(?=\S)", "", t, flags=re.M)
    t = re.sub(r"[*_`|]+", " ", re.sub(r"</?(?:u|su[bp])>", "", t))
    return len(re.findall(r"[^\s]+", t))


_TAB = re.compile(r"^<!-- tab: .*? -->$")      # the first line of a tab (docs.js): a section never goes on into the next tab


def _tab_end(lines, ln, end):
    return next((i for i in range(ln + 1, end) if _TAB.match(lines[i])), end)


def _span(lines, heads, ln):
    """The lines of the section whose heading is on line ln: up to the next heading of the same or a higher level."""
    lv = next(l for i, l, _t in heads if i == ln)
    end = len(lines)
    for i, l, _t in heads:
        if i > ln and l <= lv:
            end = i
            break
    return ln + 1, _tab_end(lines, ln, end)


def counts(text: str, style: str, atype: str = "") -> dict:
    """What the limits of a journal are about: words (main text, abstract…), characters, pictures, tables, references."""
    P = profile(style, atype)
    lines = (text or "").split("\n")
    heads = headings(text)
    per, main = {}, 0
    ids = {}
    for s in P["sections"]:
        ln = _find(heads, s)
        if ln is not None:
            ids[ln] = s["id"]
            a, b = _span(lines, heads, ln)
            per[s["id"]] = words_of("\n".join(lines[a:b]))
    # the main text: every section between the front matter and the back matter (also the ones the profile does not know)
    skip = _FRONT_END | _AFTER
    body = []
    for i, lv, t in heads:
        if lv != 2 and lv != 1:
            continue
        sid = ids.get(i)
        if lv == 1 or sid in skip:
            continue
        a, b = _span(lines, heads, i)
        body.append("\n".join(lines[a:b]))
    main_text = re.sub(r"<!-- (?:page break|page numbers: [1iI](?: from \d{1,5})?|references|(?:contents(?: [1-4])?|list of (?:figures|tables|abbreviations))(?: (?:without|size|width): [^\n>]+)?|box: [\w ]+|/box|/?landscape) -->", "", _ALIGN.sub(r"\1", re.sub(r"\{(?:box|panels):[\w %]+\}|\{/box\}", "", "\n".join(body))))
    if not any(lv == 2 for _i, lv, _t in heads):      # no sections at all: the whole text
        main_text = "\n".join(x for x in lines if not x.startswith("# "))
    tables = len([1 for i, l in enumerate(lines) if l.lstrip().startswith("|") and (i == 0 or not lines[i - 1].lstrip().startswith("|")) and i + 1 < len(lines) and re.match(r"^\s*\|?[\s:\-|]+\|?\s*$", lines[i + 1])])
    import docexport
    refs = {k for g in _CITE.findall(text or "") for _p, _n, k, _l in docexport._segments(g) if k} | {x[1:] for x in _BAREC.findall(text or "")}
    return {"main_words": words_of(main_text), "main_chars": len(re.sub(r"\s+", " ", re.sub(r"[#*_`|]|</?(?:u|su[bp])>", "", main_text)).strip()), "total_words": words_of(text),
            "figures": len(re.findall(_IMG.pattern + r"(?!\{\d{1,3}% in)", text or "")), "tables": tables, "refs": len(refs), "sections": per}


def check_sections(text: str, style: str, atype: str = "") -> list:
    """[{id, title, req, state, words, note}]: state 'ok' | 'missing' | 'order' (found, but not where the journal has it)."""
    P = profile(style, atype)
    heads = headings(text)
    found = [(s, _find(heads, s)) for s in P["sections"]]
    keep = _ordered(found)
    n = counts(text, style, atype)["sections"]
    out = []
    for k, (s, ln) in enumerate(found):
        state = "missing" if ln is None else ("ok" if k in keep else "order")
        out.append({"id": s["id"], "title": s["title"], "req": s["req"], "state": state, "words": s["words"], "note": s["note"], "where": s["where"], "n": n.get(s["id"])})
    return out


def add_missing(text: str, style: str, only_required: bool = False, atype: str = "", only: str = "") -> str:
    """The text with an empty heading for each missing section, put after the section that precedes it in the journal's order."""
    P = profile(style, atype)
    text = text or ""
    todo = [s for s in P["sections"] if (s["id"] == only if only else (s["req"] == "required" or not only_required))]
    for k, s in enumerate(P["sections"]):
        if s not in todo or _find(headings(text), s) is not None:
            continue
        lines = text.split("\n")
        heads = headings(text)
        # the nearest earlier section of the profile that exists
        at = None
        keep = _ordered([(x, _find(heads, x)) for x in P["sections"]])
        for kk in range(k - 1, -1, -1):
            prev = P["sections"][kk]
            ln = _find(heads, prev)
            if ln is not None and kk in keep:
                at = ln
                break
        block = ["", f"## {s['title']}", "", ("[" + (s["note"] or (f"up to {s['words']} words" if s["words"] else "to write")) + "]"), ""]
        if at is None:     # before everything but the title
            first = next((i for i, lv, _t in heads if lv == 1), None)
            idx = (first + 1) if first is not None else 0
            while idx < len(lines) and _TAB.match(lines[idx]):      # never above the line that starts a tab
                idx += 1
            for j in range(idx, len(lines)):       # after the authors block, if there is one
                if lines[j].strip() == "<!-- /authors -->":
                    idx = j + 1
                    break
                if lines[j].startswith("#") or (lines[j].strip() and j > idx and "<!-- authors -->" not in "\n".join(lines[idx:j + 1]) and lines[j].strip()):
                    break
        else:
            nxt = [i for i, _lv, _t in heads if i > at]
            idx = nxt[0] if nxt else len(lines)
        lines[idx:idx] = block
        text = "\n".join(lines)
    return re.sub(r"\n{3,}", "\n\n", text)


_SUP = str.maketrans("0123456789,", "⁰¹²³⁴⁵⁶⁷⁸⁹˒")


def _sup(nums) -> str:
    return ",".join(str(n) for n in nums).translate(_SUP) if nums else ""


def _inits(a) -> str:
    """M.R. for Marco Rossi."""
    g = [p for p in re.split(r"[\s.-]+", (a.get("given") or "").strip()) if p]
    f = [p for p in re.split(r"[\s.-]+", (a.get("family") or "").strip()) if p]
    return "".join(p[0].upper() + "." for p in g + f[-1:])


def author_block(sub: dict, style: str) -> str:
    """The title-page block: authors with markers, then the affiliations and the notes (corresponding, equal contribution)."""
    A = [a for a in (sub.get("authors") or []) if a.get("family")]
    if not A:
        return ""
    aff = [x for x in (sub.get("affils") or []) if x]
    names = []
    for a in A:
        mark = _sup(a.get("aff") or []) + ("*" if a.get("corr") else "") + ("†" if a.get("equal") else "") + ("‡" if a.get("lead") else "")
        names.append(f"{(a.get('given') or '').strip()} {a['family'].strip()}".strip() + mark)
    out = [", ".join(names), ""]
    for i, t in enumerate(aff, 1):
        out.append(f"{_sup([i])} {t}  ")
    if aff:
        out.append("")
    if any(a.get("equal") for a in A):
        out.append("† These authors contributed equally.  ")
    if any(a.get("lead") for a in A) or style == "cell":
        lead = [f"{a['given']} {a['family']}".strip() for a in A if a.get("lead")]
        out.append("‡ Lead contact" + (f": {', '.join(lead)}" if lead else " (to be named)") + " [address]  ")
    cor = [f"{a['given']} {a['family']}".strip() for a in A if a.get("corr")]
    if cor:
        out.append("* Corresponding author" + ("s" if len(cor) > 1 else "") + f": {', '.join(cor)} [e-mail address]  ")
    orc = [f"{a['given']} {a['family']}".strip() + f" {a['orcid']}" for a in A if a.get("orcid")]
    if orc:
        out.append("ORCID: " + "; ".join(orc) + "  ")
    return "\n".join(out).rstrip() + "\n"


def contributions(sub: dict, style: str) -> str:
    """The author-contributions statement: the CRediT roles of each author, by initials."""
    A = [a for a in (sub.get("authors") or []) if a.get("family") and a.get("roles")]
    if not A:
        return ""
    P = profile(style)
    lines = [f"## {P['contrib_title']}", ""]
    if style in ("nature", "science", "pnas", "jneurosci", "royalsociety"):
        for a in A:
            lines.append(f"{_inits(a)}: " + ", ".join(a["roles"]) + ".")
        return "\n".join(lines) + "\n"
    lines.append("; ".join(f"{_inits(a)}: " + ", ".join(a["roles"]) for a in A) + ".")
    return "\n".join(lines) + "\n"


def insert_authors(text: str, sub: dict, style: str) -> str:
    """The authors block right under the title (replacing an earlier one that this function wrote)."""
    block = author_block(sub, style)
    if not block:
        return text
    marked = f"<!-- authors -->\n{block}<!-- /authors -->\n"
    text = re.sub(r"<!-- authors -->.*?<!-- /authors -->\n?", "", text or "", flags=re.S)
    lines = text.split("\n")
    first = next((i for i, l in enumerate(lines) if re.match(r"^#\s+\S", l)), None)
    idx = first + 1 if first is not None else 0
    lines[idx:idx] = ["", *marked.rstrip("\n").split("\n"), ""]
    return re.sub(r"\n{3,}", "\n\n", "\n".join(lines))


def insert_contributions(text: str, sub: dict, style: str) -> str:
    stmt = contributions(sub, style)
    if not stmt:
        return text
    P = profile(style)
    sec = next((s for s in P["sections"] if s["id"] == "contrib"), None)
    body = stmt.split("\n", 2)[2].strip()
    lines = (text or "").split("\n")
    ln = _find(headings(text), sec) if sec else None
    if ln is not None:      # fill the empty section (or replace its first paragraph)
        j = ln + 1
        while j < len(lines) and not re.match(r"^#{1,4}\s", lines[j]):
            j += 1
        lines[ln + 1:j] = ["", body, ""]
        return re.sub(r"\n{3,}", "\n\n", "\n".join(lines))
    return re.sub(r"\n{3,}", "\n\n", (text or "").rstrip("\n") + "\n\n" + stmt)


def clean_sub(raw) -> dict:
    """The author list as it is stored: every field bounded, nothing but names, affiliations, flags, ORCID and CRediT roles."""
    raw = raw if isinstance(raw, dict) else {}
    authors = []
    for a in (raw.get("authors") or [])[:60]:
        if not isinstance(a, dict) or not str(a.get("family") or "").strip():
            continue
        aff = []
        for n in (a.get("aff") or [])[:10]:
            try:
                n = int(n)
            except (TypeError, ValueError):
                continue
            if 1 <= n <= 30 and n not in aff:
                aff.append(n)
        orcid = str(a.get("orcid") or "").strip()
        authors.append({"given": " ".join(str(a.get("given") or "").split())[:120], "family": " ".join(str(a["family"]).split())[:120], "aff": aff,
                        "corr": bool(a.get("corr")), "equal": bool(a.get("equal")), "lead": bool(a.get("lead")),
                        "orcid": orcid if re.fullmatch(r"\d{4}-\d{4}-\d{4}-\d{3}[\dX]", orcid) else "",
                        "roles": [r for r in (a.get("roles") or []) if r in CREDIT][:14]})
    at = str(raw.get("atype") or "")
    lim = {}
    for k in ("words", "chars", "figures", "tables", "refs"):
        try:
            v = int((raw.get("limits") or {}).get(k) or 0)
        except (TypeError, ValueError):
            v = 0
        if 0 < v <= 10_000_000:
            lim[k] = v
    cu = clean_custom(raw.get("custom"))
    ok = {i for i, _n in TYPES} | {t["id"] for t in FRONTIERS_TYPES} | {t["id"] for t in cu.get("types", [])}
    jn = " ".join(str(raw.get("journal") or "").split())[:120]
    import grants
    gr = grants.clean(raw.get("grant"))
    return {"atype": at if at in ok else "", "journal": jn, "limits": lim, "nolimit": bool(raw.get("nolimit")), "custom": cu, **({"grant": gr} if gr else {}), "authors": authors, "affils": [" ".join(str(x).split())[:300] for x in (raw.get("affils") or [])[:30]]}
