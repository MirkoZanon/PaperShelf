"""PaperShelf - the links inside a document, for the Word and Markdown exports: the same rules as static/links.js (Preview and PDF).

A caption is a paragraph that begins with "Figure 1.", "Table S2 -", "Supplementary Fig. 3:"... or that is next to its picture or table. "Fig. 1" in the text goes
to it, "Section 2.1" to the heading with that number; [words](#fig-1) is a link made by hand. A line with only <!-- contents -->, <!-- list of figures --> or
<!-- list of tables --> is that list, made each time from the headings and the captions; "without: Methods | Notes" at its end: the tabs that are left out
("%2atab names" among them: the names of the tabs, when they are written as headings); then "size: 80", the size of its text in %, and "width: 60 center", how much of the page it takes, in %, and where.
"""
from __future__ import annotations

import re
import unicodedata
from urllib.parse import unquote

IX_RE = re.compile(r"^<!-- (contents|list of figures|list of tables|list of abbreviations)(?: ([1-4]))?(?: without: ([^\n>]+?))?(?: size: (\d{2,3}))?(?: width: (\d{2,3})(?: (center|right))?)? -->[ \t]*$")
IN_TAB = "\ue030"          # before the text of a tab, between two of these: its name (docexport.tabs_text), when a list leaves some tabs out
TAB_HEAD = "\ue031"          # before that name: the text begins with the name of the tab, written as a heading by tabs_text
REFS_HEAD = "\ue032"          # the same, and that heading is the title of the bibliography: it stays in a list without the names of the tabs
NO_NAMES = "*tab names"          # among the tabs left out of a list: those headings


class TabHead(str):
    """The name of a tab, for the line that is that name written as a heading. refs: it is the title of the bibliography."""
    refs = False


IX_NAME = {"contents": "Contents", "list of figures": "List of figures", "list of tables": "List of tables", "list of abbreviations": "Abbreviations"}
S = "[ \u00a0]"
SUPP = rf"(?:Supplementary|Supplemental|Supplementare|Suppl\.?|Supp\.?|Extended{S}Data|Online|Appendix)"
KIND = {"fig": r"Figures|Figure|Figura|Figs?\.?|Figg\.?", "tab": r"Tables?|Tabelle|Tabella|Tabs?\.", "box": r"Box(?:es)?", "scheme": r"Schemes?", "video": r"Videos?|Movies?",
        "audio": r"Audios?", "data": rf"Datasets?|Data(?:{S}Files?)?", "note": r"Notes?", "text": r"Texts?", "eq": r"Equations?|Eqs?\.", "app": r"Appendix|Appendices"}
NAMES = "|".join(KIND.values())
NUM = r"(?:[A-Z]{1,2}[.\-]?)?\d{1,3}(?:\.\d{1,3})?"
PAN = r"(?:[a-zA-Z](?:[\-\u2013][a-zA-Z])?(?!\w))?"
CAP = re.compile(rf"^\s*(?:({SUPP}){S}+)?({NAMES}){S}*({NUM})([a-zA-Z]?)(?!\w){S}*((?:[.:|)\u2013\u2014\-]+(?=[\s\u00a0]|$))?){S}*", re.I)
REF = re.compile(rf"(?<![\w\u2010-])(?:({SUPP}){S}+)?({NAMES}){S}*({NUM}){PAN}((?:{S}*(?:,{S}*(?:and|e){S}|,|and{S}|&|e{S}|to{S}|a{S}|\u2013|-){S}*(?:{NUM}){PAN})*)(?!\w)", re.I)
TAG = re.compile(r"\\tag\*?\s*\{([^{}]*)\}")          # the number of a formula
_EQLINE = re.compile("^\\s*(?:\u2067\\d+\u2068([^\u2067\u2068]+)\u2067|\\$\\$.*" + TAG.pattern + ".*\\$\\$)\\s*$")          # a numbered formula on its line: put aside by docexport.py, or as it is written
_MATH = re.compile("\u2067\\d+\u2068[^\u2067\u2068]*\u2067")
EQN = r"\([A-Za-z]{0,2}[.\-]?\d{1,3}(?:[.\-]\d{1,3})?[a-z]?\)"
EQ = re.compile(rf"(?<![\w\u2010-])(?:Equations?|Equazion[ei]|Eqn?s?\.?){S}*{EQN}(?:{S}*(?:,{S}*(?:and|e){S}|,|and{S}|&|e{S}|to{S}|a{S}|\u2013|-){S}*{EQN})*", re.I)
MORE = re.compile(rf"({NUM}){PAN}", re.I)
SEC = re.compile(rf"(?<![\w\u2010-])(?:Sections?|Sect?s?\.|Sezione|Sezioni|Chapters?|\u00a7{{1,2}}){S}*(\d{{1,2}}(?:\.\d{{1,2}}){{0,4}})(?!\w)", re.I)
SUPSEC = re.compile(rf"(?<!\w)(?:Supplementary|Supplemental|Supporting){S}(?:Materials?|Methods|Information|Results|Discussion|References)(?:{S}and{S}Methods)?(?!\w)", re.I)
OTHERS = re.compile("^\\s*(?:of|in|from|by|di|da)\\s+(?:[(\\[]?\u2063|[^\\W\\d_a-z]\\w+(?:\\s+(?:et|and|&)\\s|,?\\s*\\())")          # "Fig. 2 of Smith (2020)": another paper's
LINK = re.compile(r"(?<!!)\[([^\]\n]+)\]\(((?:https?://|mailto:|doi:|#)[^)\s]+)\)", re.I)
URL = re.compile(r"(?<![\w\"'=/])https?://[^\s<>\u2063-\u2069\ue014\ue040-\ue05f]+[^\s<>.,;:)\]\u2063-\u2069\ue014\ue040-\ue05f]")
DOI = re.compile(r"(?<![\w/])doi:\s?(10\.\d{4,9}/[^\s<>\u2063-\u2069\ue014\ue040-\ue05f]+[^\s<>.,;:)\]\u2063-\u2069\ue014\ue040-\ue05f])", re.I)
_TOKENS = re.compile("\u2063\\d+\u2063|\u2064\\d+\u2064|\u2065[BE]\u2065|\u2066\\d+\u2066|\u2069|\ue044[^\ue045]*\ue045|[\ue040-\ue05f]")          # the last ones: a document saved for review (review.py), without what was removed
_AL = re.compile(r"^\s*\{(?:left|center|right|justify)\}\s?")
_IMG = re.compile(r"(?:!\[[^\]\n]*\]\((?:img:[0-9a-f]{16}|data:[^)\n]*)\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?|<img [^>\n]*>|\[picture: [^\]\n]*\])")
_MARK = re.compile(r"\{panels:[^{}\n]*\}|</?(?:u|su[bp])>|==(?:\{(?:green|blue|pink|orange|yellow)\})?|\{(?:red|orange|green|blue|purple|grey|gray)\}|\{/\}|\{[\d.]+pt\}|\{(?:font|box):[\w ]+\}|\{/(?:pt|font|box)\}|\*\*|~~|`|\u2060")
_SEP = re.compile(r"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")
_ABBR = re.compile(r"^\(?(?:vs|e\.g|i\.e|cf|etc|figs?|tabs?|no|nr|dr|prof|ca|approx|spp?|al|eq|ref|vol)$", re.I)


def slug(t: str) -> str:
    t = "".join(c for c in unicodedata.normalize("NFD", t) if not unicodedata.category(c).startswith("M")).lower()
    return re.sub(r"[\W_]+", "-", t).strip("-")[:60].rstrip("-") or "x"


def key_of(supp, word: str, num: str) -> str:
    k = next((k for k, p in KIND.items() if re.fullmatch(p, word, re.I)), "")
    n = re.sub(r"^([a-z]+)[.\-]", r"\1", num.lower())
    if supp and n[0].isdigit():
        s = supp.lower()
        n = ("ed" if s.startswith("ext") else "a" if s.startswith("app") else "" if s.startswith("online") else "s") + n
    return f"{k}-{n.replace('.', '-')}" if k else ""


def eq_id(tag: str) -> str:
    n = re.sub(r"[^a-z0-9]+", "-", tag.lower()).strip("-")
    return "eq-" + n if n else ""


def plain(t: str, groups: list | None = None) -> str:
    """The words of a piece of text, without its marks; groups: the citations of the Word export (docexport.py)."""
    t = re.sub("\u2063(\\d+)\u2063", lambda m: groups[int(m.group(1))]["text"] if groups else "", _IMG.sub("", re.sub("\ue013[^\ue014]*\ue014", "", t)))
    t = LINK.sub(r"\1", _TOKENS.sub("", _AL.sub("", t)))
    t = _MARK.sub("", t).replace("<br>", " ")
    return re.sub(r"(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?![\w*])", r"\1\2", t)


def first_sentence(t: str) -> str:
    """The title of a figure for the lists: the first sentence of its caption."""
    t = re.sub(r"\s+", " ", t).strip()
    for m in re.finditer(r"[.?!](?=\s+(?:[^\W\d_a-z]|[(\d]))", t):
        w = re.search(r"(\S*)$", t[:m.start()]).group(1)
        if not t[m.end():].lstrip()[0].islower() and not (m.group(0) == "." and (_ABBR.match(w) or re.fullmatch(r"\(?[^\W\d_a-z]", w))):
            return t[:m.start()]
    return re.sub(r"\.$", "", t)


def _cut(t: str, n: int = 180) -> str:
    return re.sub(r"\s+\S*$", "", t[:n]) + "\u2026" if len(t) > n else t


def untab(lines: list) -> tuple:
    """The lines without the names of the tabs that tabs_text put there -> (lines, the tab of each line; None: after the last tab)."""
    out, tabs, tab, skip, head = [], [], None, False, ""
    for l in lines:
        if len(l) > 1 and l[0] == l[-1] == IN_TAB:
            head = l[1] if l[1] in (TAB_HEAD, REFS_HEAD) else ""
            tab, skip = None if l[1:-1] == IN_TAB else l[1:-1].lstrip(TAB_HEAD + REFS_HEAD), True
        elif not (skip and not l.strip()):
            out.append(l)
            own = head and l.startswith("# ")
            tabs.append(TabHead(tab) if own else tab)
            if own:
                tabs[-1].refs, head = head == REFS_HEAD, ""
            skip = False
        else:
            skip = False
    return out, tabs


def index(lines: list, groups: list | None = None, title: bool = True, tabs: list | None = None) -> dict:
    """What the lines have: {toc: [(id, level, text)], fig: [(id, label, text)], tab, other, at: {line: id}, ids, own: the headings right above a list, num, name}.
    title: the first "# " line is the title of the document. tabs: the tab of each line (untab) -> tabs: {id: name}."""
    out = {"toc": [], "fig": [], "tab": [], "other": [], "at": {}, "ids": set(), "own": set(), "num": {}, "name": {}, "code": set()}
    n, code = len(lines), False
    lines = [re.sub("\ue044[^\ue045]*\ue045", "", l) if "\ue044" in l else l for l in lines]          # what was removed is not a heading or a caption (review.py)
    table = set()
    for i, l in enumerate(lines):
        if re.match(r"^\s*```", l):
            code = not code
            out["code"].add(i)
        elif code:
            out["code"].add(i)
        elif "|" in l and i + 1 < n and "|" in lines[i + 1] and _SEP.match(lines[i + 1]):
            j = i
            while j < n and lines[j].strip() and "|" in lines[j]:
                table.add(j)
                j += 1
    blank = lambda i: not lines[i].strip() or bool(re.match(r"^<!--.*-->\s*$", lines[i]))
    picture = lambda i: bool(_IMG.search(lines[i])) and not plain(lines[i], groups).strip()

    def near(i, d):
        i += d
        while 0 <= i < n and (not lines[i].strip() or re.match(r"^</?div\b[^>]*>\s*$", lines[i])):
            i += d
        return i if 0 <= i < n else None
    for i, l in enumerate(lines):
        if IX_RE.match(l):
            k = near(i, -1)
            if k is not None and re.match(r"^#{1,6}\s", lines[k]) and not (title and k == 0):
                out["own"].add(k)

    def give(i, k):
        x, c = k, 2
        while x in out["ids"]:
            x, c = f"{k}-{c}", c + 1
        out["ids"].add(x)
        out["at"][i] = x
        return x
    seen = set()
    for i, l in enumerate(lines):
        if i in out["code"] or i in table or not l.strip() or (title and i == 0 and l.startswith("# ")) or l in ("\x0c", "\x0c\x0c"):
            continue
        eq = _EQLINE.match(re.sub("[\ue040-\ue05f]", "", l))
        if eq:
            tag = (eq.group(1) or eq.group(2) or "").strip()
            k = eq_id(tag)
            if k and k not in seen:
                seen.add(k)
                out["other"].append((give(i, k), f"Equation {tag}", ""))
            continue
        h = re.match(r"^(#{1,6})\s+(.*)$", l)
        starts = h or i == 0 or blank(i - 1) or (i - 1) in table or picture(i - 1) or re.match(r"^#{1,6}\s", lines[i - 1]) or _AL.match(l) or lines[i - 1] in ("\x0c", "\x0c\x0c") or any(x is not None and (x in table or picture(x)) for x in (near(i, -1), near(i, 1)))
        if not starts or (not h and re.match(r"^\s*(?:[-*+]|\d+[.)])\s|^<!--", l)):
            continue
        im = None if h else re.match(rf"^\s*(?:{_AL.pattern[1:]})?{_IMG.pattern}", l)
        text = plain(re.sub(r"^>\s?", "", h.group(2) if h else l), groups)
        m = CAP.match(text)
        if m:
            rest, k = text[m.end():], key_of(m.group(1), m.group(2), m.group(3))
            a, b = near(i, -1), near(i, 1)
            sure = h or m.group(5) or not rest.strip()
            by = im or any(x is not None and (x in table or picture(x)) for x in (a, b))
            if k and k not in seen and (sure or (by and not rest[:1].islower())):
                seen.add(k)
                kind = k.split("-")[0]
                out[kind if kind in ("fig", "tab") else "other"].append((give(i, k), re.sub("[\\s.:|)\u2013\u2014\\-]+$", "", text[:m.end()]).strip(), _cut(first_sentence(rest))))
        if not h or i in out["own"]:
            continue
        t = _cut(re.sub(r"\s+", " ", re.sub(r"\s+#+\s*$", "", text)).strip())
        if not t:
            continue
        x = out["at"].get(i) or give(i, "sec-" + slug(_cut(re.sub(r"\s+", " ", _MATH.sub("", t)).strip())))
        out["toc"].append((x, len(h.group(1)), t))
        m = re.match(r"^(\d{1,2}(?:\.\d{1,2})*)[.)]?\s", t)
        if m:
            out["num"].setdefault(m.group(1), x)
        out["name"].setdefault(re.sub(r"^[\d.]+\s+", "", t).lower(), x)
    if out["toc"]:          # a document may begin with "##"
        lo = min(x[1] for x in out["toc"])
        out["toc"] = [(a, b - lo, c) for a, b, c in out["toc"]]
    out["tabs"] = {x: tabs[i] for i, x in out["at"].items() if tabs[i] is not None} if tabs else {}
    out["heads"] = {x for i, x in out["at"].items() if isinstance(tabs[i], TabHead)} if tabs else set()
    out["refs"] = {x for i, x in out["at"].items() if isinstance(tabs[i], TabHead) and tabs[i].refs} if tabs else set()
    return out


_is_abbr = lambda w: 1 < len(w) < 12 and bool(re.fullmatch(r"[^\W_][\w\-/&]*", w)) and "_" not in w and sum(c.isupper() for c in w) > 1
_one_of = lambda w: w[:-1] if len(w) > 2 and w[-1] == "s" and all(c.isupper() or c.isdigit() or c == "-" for c in w[:-1]) else w


def _long_of(t: str, w: str) -> int:
    """Where the shortest words, up to the end of t, that have the letters of w in their order begin; -1: there are none (the same in links.js: longOf)."""
    low, p = t.lower(), len(t) - 1
    if len(low) != len(t):
        return -1
    L = [c for c in w.lower() if c.isalnum()]
    for i in range(len(L) - 1, -1, -1):
        while p >= 0 and (low[p] != L[i] or (not i and p > 0 and low[p - 1].isalnum())):
            p -= 1
        if p < 0:
            return -1
        p -= 1
    return max(t.rfind(" ", 0, p + 2), t.rfind("\u00a0", 0, p + 2)) + 1


def abbreviations(lines: list, groups: list | None = None, code=()) -> list:
    """[(abbreviation, its words)] that the text explains, "event-related potentials (ERPs)" or "ERP (event-related potential)", in alphabetical order. The same rules are in links.js (abbrIn)."""
    out = {}
    for i, l in enumerate(lines):
        if i in code or "(" not in l or "\u2064" in l or l.startswith("<!--"):
            continue
        s = plain(re.sub(r"^#{1,6}\s+", "", re.sub("\ue044[^\ue045]*\ue045", "", _MATH.sub("", l))), groups)
        for m in re.finditer(r"\(([^()\n]{2,160})\)", s):
            head = re.split(r"[;,]", m.group(1))[0].strip()
            if _is_abbr(head):
                ab = _one_of(head)
                b = re.split(r"[|\n()]|[.;:!?](?=\s)", s[:m.start()])[-1].rstrip()
                t = " ".join(re.split(r"[ \u00a0]+", b)[-min(len(ab) + 5, len(ab) * 2):]).strip()
                k = _long_of(t, ab)
                if k < 0:
                    continue
                long = t[k:]
            else:
                p = re.search(r"([^\W_][\w\-/&]*)[ \u00a0]$", s[max(0, m.start() - 14):m.start()])
                if not p or not _is_abbr(p.group(1)) or _long_of(head, _one_of(p.group(1))) != 0 or " " not in head or len(head.split(" ")) > len(p.group(1)) * 2:
                    continue
                ab, long = _one_of(p.group(1)), head
            if len(long) > len(ab) + 1 and ab not in re.split(r"[ \u00a0]", long):
                long = re.sub(r"[ \u00a0]+", " ", long)
                out.setdefault(ab, long if long[0].islower() and long[1:2].isupper() else long[0].upper() + long[1:])
    return sorted(out.items(), key=lambda x: x[0].lower())


def entries(ix: dict, m) -> list:
    """[(id, level, label, text)] of the list that an IX_RE match asks for."""
    off = {unquote(x.strip()).strip() for x in (m.group(3) or "").split("|")} if m.group(3) else set()
    keep = lambda x: x[0] not in ix["tabs"] or ix["tabs"][x[0]] not in off
    if m.group(1) == "list of abbreviations":
        return []
    if m.group(1) == "contents":
        toc = [x for x in ix["toc"] if keep(x) and not (NO_NAMES in off and x[0] in ix["heads"] - ix["refs"])]
        lo = min([x[1] for x in toc if not (NO_NAMES in off and x[0] in ix["refs"])] or [x[1] for x in toc] or [0])          # the first level is that of the headings that are in it
        return [(a, max(0, b - lo), "", c) for a, b, c in toc if b - lo < int(m.group(2) or 3)]
    return [(a, 0, b, c) for a, b, c in ix["fig" if m.group(1) == "list of figures" else "tab"] if keep((a,))]


def mentions(s: str, ix: dict, frm: int = 0) -> list:
    """[(from, to, id)] of what a piece of text names: Fig. 1A, Tables 2 and 3, Section 2.1, Supplementary Methods."""
    hits = []

    def put(a, b, x):
        if x and x in ix["ids"] and a >= frm and not any(a < q and b > p for p, q, _x in hits):
            hits.append((a, b, x))
    for m in REF.finditer(s):
        if OTHERS.match(s[m.end():]):
            continue
        end = m.start(4)
        put(m.start(), end, key_of(m.group(1), m.group(2), m.group(3)))
        for k in MORE.finditer(m.group(4)):
            put(end + k.start(), end + k.end(), key_of(m.group(1), m.group(2), k.group(1)))
    for m in EQ.finditer(s):          # Eq. (1), Eqs. (2) and (3)
        for j, k in enumerate(re.finditer(EQN, m.group(0), re.I)):
            put(m.start() + (k.start() if j else 0), m.start() + k.end(), eq_id(k.group(0)[1:-1]))
    for m in SEC.finditer(s):
        put(m.start(), m.end(), ix["num"].get(m.group(1)))
    for m in SUPSEC.finditer(s):
        put(m.start(), m.end(), ix["name"].get(m.group(0).lower().replace("\u00a0", " ")))
    return sorted(hits)


def link_lines(lines: list, ix: dict, wrap, auto: bool = True) -> list:
    """The lines with their links put in by wrap(target, words), where target is "#id" or a web address. A link to a place that is not there leaves only its words."""
    out = []
    for i, l in enumerate(lines):
        if i in ix["code"] or not l.strip() or IX_RE.match(l):
            out.append(l)
            continue
        keep = []

        def hold(t):
            keep.append(t)
            return f"\ue020{len(keep) - 1}\ue021"
        s = re.sub(r"`[^`\n]+`|" + _IMG.pattern, lambda m: hold(m.group(0)), l)

        def made(m):
            u = m.group(2)
            if u.startswith("#"):
                return hold(wrap(u, m.group(1))) if u[1:] in ix["ids"] else m.group(1)
            return hold(wrap("https://doi.org/" + u[4:] if u.lower().startswith("doi:") else u, m.group(1)))
        s = LINK.sub(made, s)
        s = URL.sub(lambda m: hold(wrap(m.group(0), m.group(0))), s)
        if "\u2064" in l:          # a reference
            s = DOI.sub(lambda m: hold(wrap("https://doi.org/" + m.group(1), m.group(0))), s)
        if auto and not l.startswith("#") and "\u2064" not in l:
            frm = 0
            if i in ix["at"]:          # not the name of a figure in its own caption
                m = re.match(rf"^(?:{_AL.pattern[1:]}|\ue020\d+\ue021|>|[*_\s\ue040-\ue05f]|<(?:u|su[bp])>|\{{[^}}\n]*\}}|==)*", s)
                c = CAP.match(s[m.end():])
                frm = m.end() + (c.end() if c else 0)
            for a, b, x in reversed(mentions(s, ix, frm)):
                s = s[:a] + hold(wrap("#" + x, s[a:b])) + s[b:]
        while "\ue020" in s:
            s = re.sub("\ue020(\\d+)\ue021", lambda m: keep[int(m.group(1))], s)
        out.append(s)
    return out


def markdown(text: str, title: bool = True, links: bool = True) -> str:
    """The lists written out, for the formats that have no lists of their own; links: also the links inside the document, with their anchors (not in plain text)."""
    lines = (text or "").split("\n")
    if not any(IX_RE.match(l) for l in lines) and "](#" not in text:
        return text
    lines, tabs = untab(lines)
    ix = index(lines, title=title, tabs=tabs)
    used, out = set(), []
    lines = link_lines(lines, ix, lambda to, w: (used.add(to[1:]) or f"[{w}]({to})" if links else w) if to[0] == "#" else w if w == to else f"[{w}]({to})", auto=False)
    lists = [(i, IX_RE.match(l)) for i, l in enumerate(lines) if IX_RE.match(l)]
    for i, m in lists:
        E = entries(ix, m)
        if m.group(1) == "list of abbreviations":
            A = abbreviations(lines, code=ix["code"])
            head = [] if any(k < i and not "".join(lines[k + 1:i]).strip() for k in ix["own"]) else [f"**{IX_NAME[m.group(1)]}**", ""]
            lines[i] = "\n".join(head + [f"- **{a}**: {b}" for a, b in A]) if A else ""
            continue
        name = [] if any(k < i and not "".join(lines[k + 1:i]).strip() for k in ix["own"]) else [f"**{IX_NAME[m.group(1)]}**", ""]
        used |= {x[0] for x in E}
        row = lambda x: (x[2] + ". " if x[2] else "") + x[3]
        lines[i] = "\n".join(name + [("  " * x[1]) + (f"- [{row(x).strip()}](#{x[0]})" if links else f"- {row(x).strip()}") for x in E]) if E else ""
    for i, l in enumerate(lines):
        x = ix["at"].get(i)
        h = re.match(r"^#{1,6}\s+|^", l).group(0)
        out.append(f'{h}<a id="{x}"></a>{l[len(h):]}' if links and x in used else l)
    return "\n".join(out)


_CSP = "default-src 'none'; img-src data: http://127.0.0.1:* http://localhost:*; style-src 'unsafe-inline'; font-src data:"


def page_no(n: int, fmt: str = "1") -> str:
    """A page number, as it is written: 4, iv or IV."""
    if fmt not in ("i", "I") or n < 1:
        return str(n)
    out = ""
    for v, t in ((1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")):
        out += t * (n // v)
        n %= v
    return out.upper() if fmt == "I" else out


def pdfs(files: list) -> list:
    """The PDFs of some pages of docs.js, with their headings as bookmarks. files: [(html, runs)]; runs: for each part of the file with its own page numbers, (which numbering
    it belongs to (the same one in two files: the numbers go on from one to the other), how they are written (1, i, I), the number before the first one of that numbering, the id of its first page when it isn't dxg1, dxg2…). The numbers that a page carries are the ones it had measured: if this browser breaks the
    pages elsewhere, they are corrected and the PDF is made again."""
    import cv
    csp = lambda h: h.replace('<meta charset="utf-8">', f'<meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="{_CSP}">', 1)
    make = lambda h: cv.pdf_bytes(h, ("--generate-pdf-document-outline",))
    docs = [csp(h) for h, _r in files]
    raws = [make(h) for h in docs]
    spots = re.compile(r'(<span class="n" data-p="([^"]*)">)([\divxlcdmIVXLCDM]+)(?=</span>)')
    mark = re.compile(r"/\*([ft])(\d+)\*/(.*?)/\*-\*/")          # how many pages come before a part in its numbering, and the total
    if not any(spots.search(h) or mark.search(h) for h in docs):
        return [_turned(x, h) for x, h in zip(raws, docs)]
    done, total = [], {}
    for raw, (_h, runs) in zip(raws, files):
        at, n = _dest_pages(raw), cv.pdf_pages(raw)
        starts = [1] + [at.get(runs[k][3] or f"dxg{k}") for k in range(1, len(runs))]
        if not n or None in starts:          # they can't be read: every number stays as it was measured
            return [_turned(x, h) for x, h in zip(raws, docs)]
        part = []
        for k, (r, fmt, base, _at) in enumerate(runs):
            part.append((starts[k], total.get(r, base), r, fmt))
            total[r] = total.get(r, base) + (starts[k + 1] if k + 1 < len(runs) else n + 1) - starts[k]
        done.append((at, part))
    for i, (h, (at, part)) in enumerate(zip(docs, done)):
        def label(m):
            p = at.get("dxl-" + m.group(2).replace("&amp;", "&"))
            if not p:
                return m.group(0)
            start, before, _r, fmt = [x for x in part if x[0] <= p][-1]
            return m.group(1) + page_no(p - start + 1 + before, fmt)

        def count(m):
            _s, before, r, fmt = part[int(m.group(2))]
            return f"/*{m.group(1)}{m.group(2)}*/" + (str(before) if m.group(1) == "f" else f'" / {page_no(total[r], fmt)}"') + "/*-*/"
        fixed = mark.sub(count, spots.sub(label, h))
        if fixed != h:
            raws[i] = make(fixed)
    return [_turned(x, h) for x, h in zip(raws, docs)]


def _turned(raw: bytes, html: str) -> bytes:
    """The landscape pages of docs.js (.dx-lp) have their text on its side, on a page like the others: here the PDF is told to show them turned."""
    if 'id="dxld0"' not in html:
        return raw
    pages = {p for k, p in _dest_pages(raw).items() if re.fullmatch(r"dxld\d+", k)}
    if not pages:
        return raw
    try:
        import io

        from pypdf import PdfWriter
        w = PdfWriter(clone_from=io.BytesIO(raw))
        for p in pages:
            w.pages[p - 1].rotate(90)
        out = io.BytesIO()
        w.write(out)
        return out.getvalue()
    except Exception:  # noqa: BLE001 - they stay on their side
        return raw


def _dest_pages(raw: bytes) -> dict:
    """{id: page} of the places that the links of a PDF go to."""
    try:
        import io
        from urllib.parse import unquote

        from pypdf import PdfReader
        r = PdfReader(io.BytesIO(raw))
        return {unquote(str(k).lstrip("/")): r.get_destination_page_number(d) + 1 for k, d in r.named_destinations.items()}
    except Exception:  # noqa: BLE001 - without it the numbers stay as they were measured
        return {}
