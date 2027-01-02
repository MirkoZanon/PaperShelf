"""Shared documents: citations and export (Markdown, plain text, Word). Pure Python, no extra libraries."""
from __future__ import annotations

import base64
import hashlib
import html
import io
import json
import re
import struct
import zipfile
from xml.sax.saxutils import escape
import citations
import doclinks
import mathml

CITE_RE = re.compile(r"\[([^\]\n]{0,60}?-?@[^\]\n]{1,2000})\](?!\()")


# formulas: $E = mc^2$ in the text, $$...$$ on a line of its own, with \tag{1} for its number. The same rules are in static/maths.js
_C = r"(?:\\[^\n]|[^$\\\n])"
MATH_RE = re.compile(r"\$\$(?!\s*\$)(" + _C + r"+?)\$\$|(?<![\w\\$])\$(?![\s$])(?![^$\\\n]*?[^\W\d_]{3,}\s+[^\W\d_]{2,}[^$\\\n]*\$)(" + _C + r"+?)(?<!\s)\$(?![\d$])")
_MATH_OR_CODE = re.compile(r"`[^`\n]+`|" + MATH_RE.pattern)
MATH_TOK = re.compile("\u2067(\\d+)\u2068([^\u2067\u2068\n]*)\u2067")          # a formula put aside: its place in the list, its number


def math_out(text: str, keep=None, base: int = 0) -> tuple:
    """The text with a token for each formula (not in code) -> (text, [(as written, the formula without its number, on its own line, its number)]). keep: a function of these four that gives what to write instead; base: the place of the first one."""
    if "$" not in (text or ""):
        return text or "", []
    out, L, code = [], [], False
    for line in text.split("\n"):
        if re.match(r"^\s*```", line):
            code = not code
        elif not code and "$" in line:
            row = line.lstrip().startswith("|")

            def one(m):
                if m.group(0)[0] == "`":
                    return m.group(0)
                tex = (m.group(1) or m.group(2)).strip()
                if row:          # a bar in the cell of a table
                    tex = tex.replace("\\|", "|")
                tag = doclinks.TAG.search(tex)
                x = (m.group(0), doclinks.TAG.sub("", tex, count=1).strip(), m.group(1) is not None, tag.group(1).strip() if tag and m.group(1) else "")
                if keep:
                    return keep(x)
                L.append(x)
                return f"\u2067{base + len(L) - 1}\u2068{x[3]}\u2067"
            line = _MATH_OR_CODE.sub(one, line)
        out.append(line)
    return "\n".join(out), L


def math_back(text: str, L: list) -> str:
    return MATH_TOK.sub(lambda m: L[int(m.group(1))][0], text) if L else text


def _family(a) -> str:
    return (a.get("family") if isinstance(a, dict) else str(a or "")).strip()


def labels(items: dict) -> dict:
    """{item_key: 'Smith2020'} for the papers of a group; clashes get a, b, c… so every label is unique."""
    out, used = {}, {}
    for key in sorted(items):
        m = items[key].get("meta") or {}
        au = (m.get("authors") or [None])[0]
        fam = re.sub(r"[^A-Za-z0-9]", "", re.sub(r"\s+", "", _family(au))) or "Anon"
        base = f"{fam}{m.get('year') or ''}"
        n = used.get(base, 0)
        used[base] = n + 1
        out[key] = base + (chr(96 + n) if n else "")
    return out


def short_cite(meta: dict) -> str:
    au = meta.get("authors") or []
    f = [_family(a) for a in au if _family(a)]
    who = "Anon." if not f else (f[0] if len(f) == 1 else f"{f[0]} & {f[1]}" if len(f) == 2 else f"{f[0]} et al.")
    return f"{who}, {meta.get('year') or 'n.d.'}"


def reference(meta: dict, style: str = "") -> str:
    """A full reference, with all its authors in every style: only the citations in the text say "et al."."""
    if style and style in citations.STYLES:
        return citations.cite_text({**citations.paper_of_meta(meta), "all_authors": True}, style)
    au = meta.get("authors") or []
    names = []
    for a in au:
        fam = _family(a)
        giv = (a.get("given") or "").strip() if isinstance(a, dict) else ""
        ini = "".join(p[0] + "." for p in re.split(r"[\s.-]+", giv) if p)
        names.append(f"{fam} {ini}".strip())
    who = ", ".join(names)
    bits = [who or "Anon.", f"({meta.get('year') or 'n.d.'})", (meta.get("title") or "").rstrip(".") + "."]
    if meta.get("journal"):
        bits.append(meta["journal"].rstrip(".") + ".")
    elif meta.get("publisher"):
        bits.append(meta["publisher"].rstrip(".") + ".")      # a book: who published it
    if meta.get("doi"):
        bits.append(f"https://doi.org/{meta['doi']}")
    return " ".join(b for b in bits if b)


def _ranges(nums):
    """[1, 2, 3, 5] -> '1-3, 5' (how numbered styles write a group)."""
    out, i = [], 0
    nums = sorted(set(nums))
    while i < len(nums):
        j = i
        while j + 1 < len(nums) and nums[j + 1] == nums[j] + 1:
            j += 1
        out.append(str(nums[i]) if j == i else (f"{nums[i]}, {nums[j]}" if j == i + 1 else f"{nums[i]}\u2013{nums[j]}"))
        i = j + 1
    return ", ".join(out)


_SEG = re.compile(r"^(?P<pre>[^@]*?)(?P<neg>-?)@(?P<key>[A-Za-z0-9]+)(?:[ \t]*,?[ \t]*(?P<loc>[^@]*))?$")
_BARE = re.compile(r"(?<![\w@.\-/])@([A-Za-z][A-Za-z0-9]*)(?![\w@])")


def _segments(g: str):
    """'@a; see @b, p. 4; @c' -> [(prefix, suppress_author, key, locator)]; text that is not a citation comes back as (text, False, None, '')."""
    out = []
    for seg in re.split(r";|,(?=\s*-?@)", g):
        seg = seg.strip()
        if not seg:
            continue
        m = _SEG.match(seg)
        out.append((m.group("pre").strip(), bool(m.group("neg")), m.group("key"), (m.group("loc") or "").strip().strip(",;")) if m else (seg, False, None, ""))
    return out


def _author_part(meta: dict) -> str:
    return short_cite(meta).rsplit(", ", 1)[0]


def _mark(groups, text, parts, open_="", close="", sep="", runs=None):
    """For Word: the citation is kept as a token \u2063n\u2063 whose pieces (which reference each part points to) wait in `groups`."""
    groups.append({"text": text, "parts": parts, "open": open_, "close": close, "sep": sep, "runs": runs})
    return f"\u2063{len(groups) - 1}\u2063"


NOTE_RE = re.compile(r"\^\[((?:[^\[\]\n]|\[[^\[\]\n]*\])+)\]")          # a footnote (notes.js)
NOTE_TOK = re.compile("\ue013([^\ue013\ue014]*)\ue014")


def note_marks(text: str) -> str:
    """Footnotes, ^[words], with marks of their own instead of the brackets, so that what reads the citations and the links doesn't mix them up."""
    if "^[" not in text:
        return text
    out, code = [], False
    for l in text.split("\n"):
        if re.match(r"^\s*```", l):
            code = not code
        elif not code and "^[" in l:
            l = re.sub(r"`[^`\n]+`|" + NOTE_RE.pattern, lambda m: m.group(0) if m.group(1) is None else f"\ue013{m.group(1)}\ue014", l)
        out.append(l)
    return "\n".join(out)


def _notes_out(text: str, md: bool) -> str:
    """The footnotes for the formats without pages: Markdown's own ([^1]) or, in plain text, a list at the end."""
    notes = []

    def one(m):
        notes.append(m.group(1).strip())
        return f"[^{len(notes)}]" if md else f"[{len(notes)}]"
    text = NOTE_TOK.sub(one, text)
    if not notes:
        return text
    if md:
        return text.rstrip() + "\n\n" + "\n".join(f"[^{k}]: {t}" for k, t in enumerate(notes, 1)) + "\n"
    return text.rstrip() + "\n\n# Notes\n\n" + "\n".join(f"[{k}] {t}" for k, t in enumerate(notes, 1)) + "\n"


def resolve(text: str, items: dict, style: str = "", groups: list | None = None):
    """Replace [@Smith2020; @Lee2019, p. 4] with (Smith, 2020; Lee et al., 2019, p. 4) – or, for a numbered style, with [1, 2] in order of
    first appearance; a bare @Smith2020 becomes Smith (2020) (or Smith [1]). Returns (text, ordered list of cited item keys)."""
    text = re.sub(r"<!-- /?authors -->[ \t]*\n?", "", note_marks(text or ""))      # the markers around the author block (submission.py)
    by_label = {v: k for k, v in labels(items).items()}
    cited = []
    numbered = bool(style and citations.STYLES.get(style, {}).get("numbered"))
    br = citations.INLINE_BRACKETS.get(style, ("[", "]"))

    def num_of(k):
        if k not in cited:
            cited.append(k)
        return cited.index(k) + 1

    def known(m):
        g = m.group(1)
        return g.lstrip().startswith(("@", "-@")) or any(key in by_label for _p, _n, key, _l in _segments(g) if key)

    def sub_num(m):
        if not known(m):
            return m.group(0)
        nums, other, plain, ks = [], [], True, []
        for pre, _neg, key, loc in _segments(m.group(1)):
            k = by_label.get(key) if key else None
            if not k:
                other.append(f"{pre or key}?" if key else pre)
                continue
            n = num_of(k)
            ks.append(k)
            if pre or loc:
                plain = False
            nums.append((n, pre, loc))
        if plain:
            body = ([_ranges([n for n, _p, _l in nums])] if nums else []) + other
        else:
            body = [" ".join(x for x in (p, str(n) + (", " + l if l else "")) if x) for n, p, l in nums] + other
        res = br[0] + ", ".join(body) + br[1]
        if groups is None or not ks:
            return res
        by, runs = {str(num_of(k)): k for k in ks}, []          # each number goes to its own reference
        for t in re.split(r"(\d+)", res[len(br[0]):len(res) - len(br[1])]) if plain and not other else []:
            runs.append((by.get(t), t))
        return _mark(groups, res, [(k, None) for k in ks], runs=[(None, br[0]), *runs, (None, br[1])] if runs else None)

    def sub(m):
        if not known(m):
            return m.group(0)
        out, parts = [], []
        for pre, neg, key, loc in _segments(m.group(1)):
            k = by_label.get(key) if key else None
            if not k:
                out.append(f"{pre or key}?" if key else pre)
                continue
            if k not in cited:
                cited.append(k)
            meta = items[k].get("meta") or {}
            t = (short_cite(meta).rsplit(", ", 1)[1] if neg else short_cite(meta)) + (", " + loc if loc else "")
            out.append((pre + " " if pre else "") + t)
            parts.append((k, out[-1]))
        return _mark(groups, "(" + "; ".join(out) + ")", parts, "(", ")", "; ") if groups is not None and parts else "(" + "; ".join(out) + ")"

    def bare(m):
        k = by_label.get(m.group(1))
        if not k:
            return m.group(0)
        meta = items[k].get("meta") or {}
        if numbered:
            res = f"{_author_part(meta)} {br[0]}{num_of(k)}{br[1]}"
        else:
            if k not in cited:
                cited.append(k)
            res = f"{_author_part(meta)} ({meta.get('year') or 'n.d.'})"
        return _mark(groups, res, [(k, None)]) if groups is not None else res
    text = re.sub(r"\][ \t]*[;,]?[ \t]*\[@", "; @", text)      # [@a] [@b] and [@a], [@b] are one group: (A, 2020; B, 2019)
    text = CITE_RE.sub(sub_num if numbered else sub, text)
    return _BARE.sub(bare, text), cited


IMG_RE = re.compile(r"!\[([^\]\n]*)\]\(img:([0-9a-f]{16})\)")
SEP_RE = re.compile(r"^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$")


# ---- layout: {center} (left, right, justify) at the start of a paragraph, heading, list item or quote aligns it; ![name](img:id){50%} is the
# width of a picture; a line with only <!-- page break --> starts a new page (see docs.js). The layout of the whole document is d["lay"].
ALIGN_RE = re.compile(r"^((?:#{1,6}\s+|\s*(?:[-*+]|\d+[.)])\s+(?:\{list:\w+\}[ \t]*)?|>\s?)?)\s*\{(left|center|right|justify)\}(?: (?![ \t]))?")
PAN_MARK = re.compile(r"[ \t]*\{panels:(A|a|none)(?: ([1-6]|[hv][hvpoew\d]{1,600}))?(?: (\d{2,3})%)?(?: c([0-9a-f]{6}))?\}")          # a figure with panels: some pictures in one line, then this mark (notes.js)
WIDTH_RE = re.compile(r"(!\[[^\]\n]*\]\(img:[0-9a-f]{16}\))\{(\d{1,3})%([^{}\n]{0,60})\}")
_PIC_OPT = re.compile(r"(?: (left|right|in))?(?: crop:([\d.]+),([\d.]+),([\d.]+),([\d.]+))?")
_PIC = re.compile(IMG_RE.pattern + r"(?:\{(\d{1,3})%([^{}\n]{0,60})\})?")


def pic_opt(more: str) -> tuple:
    """What follows the width of a picture: where it goes ("left", "right": with the text around it; "in": in a line of the text; "": by itself) and the part that is shown,
    (x, y, width, height) in % of the whole, or None. The same is in static/notes.js (picOpt)."""
    m = _PIC_OPT.fullmatch(more or "")
    if not m:
        return "", None
    try:
        c = tuple(float(x) for x in m.groups()[1:]) if m.group(2) else None
    except ValueError:
        c = None
    if c and not (c[2] >= 1 and c[3] >= 1 and c[0] + c[2] <= 100.2 and c[1] + c[3] <= 100.2 and (c[2] < 99.9 or c[3] < 99.9)):
        c = None
    return m.group(1) or "", c


def _data_uri(mime: str, raw: bytes, crop=None) -> str:
    """A picture written in a file of text; with only a part shown, a drawing (SVG) with the picture in it."""
    uri = f"data:{mime};base64,{base64.b64encode(raw).decode()}"
    if not crop:
        return uri
    w, h = img_size(raw)
    x, y, cw, ch = (round(v, 1) for v in (w * crop[0] / 100, h * crop[1] / 100, w * crop[2] / 100, h * crop[3] / 100))
    svg = f'<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="{cw}" height="{ch}" viewBox="{x} {y} {cw} {ch}"><image width="{w}" height="{h}" xlink:href="{uri}"/></svg>'
    return "data:image/svg+xml;base64," + base64.b64encode(svg.encode()).decode()
# a line with only <!-- page numbers: i from 1 --> also starts a new page, and from there the numbers are 1 (1, 2), i (i, ii) or I, beginning from that number; without "from" they go on (notes.js: PN_SRC)
PN_RE = re.compile(r"^<!-- page numbers: ([1iI])(?: from (\d{1,5}))? -->[ \t]*$")
BREAK_RE = re.compile(r"^<!-- (?:page break|page numbers: [1iI](?: from \d{1,5})?) -->[ \t]*$")
REFS_RE = re.compile(r"^<!-- references -->[ \t]*$", re.M)          # where the bibliography goes (the first one counts); without it, at the end
# ---- boxes: a contour around some text. Around whole lines: <!-- box: round blue fill --> on the line before and <!-- /box --> on the line after;
# around some words: {box:round blue fill}words{/box}. The same marks are read in notes.js (Preview) and rich.js (the editor).
BOX = r"(?:rect|round|oval|bar) (?:grey|blue|green|orange|red|purple) (?:fill|line)"
BOX_OPEN = re.compile(r"^<!-- box: (" + BOX + r") -->[ \t]*$")
BOX_CLOSE = re.compile(r"^<!-- /box -->[ \t]*$")
LAND_RE = re.compile(r"^<!-- (/?)landscape -->[ \t]*$")          # what is between the two goes on pages turned on their side
BOX_RE = re.compile(r"\{box:(" + BOX + r")\}(.+?)\{/box\}")
LIST_RE = re.compile(r"^(\s*)([-*+]|\d+[.)])(\s+)\{list:(\w+)\}[ \t]*", re.M)          # the type of a list: "1. {list:i} text" is shown as "i. text" (the same names as in notes.js)
BULLETS = {"circle": "○", "square": "▪", "dash": "–", "arrow": "→", "check": "✓"}
LINK_COLOR = "1F4E9E"          # the links of a document (docs.js: LINK_COLOR)
LAY_FONTS = ("Arial", "Calibri", "Cambria", "Courier New", "Georgia", "Helvetica", "Times New Roman", "Verdana")          # the same as Notes.FONTS (notes.js)
_BLOCK = re.compile(r"^(#{1,6}\s|\s*([-*+]|\d+[.)])\s|>)")          # a line that is a block of its own (heading, list item, quote)


def clean_layout(raw) -> dict:
    """The layout of a whole document as it is stored: only known fields and values (nothing = PaperShelf's usual look)."""
    raw = raw if isinstance(raw, dict) else {}
    out = {}
    if raw.get("align") == "justify":
        out["align"] = "justify"
    if raw.get("indent") is True:
        out["indent"] = True
    if raw.get("font") in LAY_FONTS:
        out["font"] = raw["font"]
    for k, ok in (("paper", ("A4", "letter")), ("pnum", ("br", "tc", "tr", "none")), ("lnum", ("all", "all5", "page", "page5")), ("lnk", ("plain", "off")), ("cap", ("band", "text")), ("gap", ("no", "l", "xl")), ("hd", ("sm", "blue", "line")), ("tbl", ("grid", "zebra")), ("psp", ("no", "s", "l")), ("ttl", ("center",)), ("ren", ("off",))):      # the look of headings and tables, the space between paragraphs, the title; paper, where the page numbers go (nothing: bottom centre), line numbers, the links (nothing: blue; plain: as the text; off: only the ones made by hand)
        if raw.get(k) in ok:
            out[k] = raw[k]
    if raw.get("ptot") is True:      # the total next to the page number
        out["ptot"] = True
    if raw.get("ptab") is True:      # page numbers from 1 in each tab
        out["ptab"] = True
    for k, ok in (("pt", (9, 10, 11, 12, 13, 14)), ("spacing", (1, 1.15, 1.5, 2)), ("margin", (15, 20, 25, 30))):
        try:
            v = float(raw.get(k) or 0)
        except (TypeError, ValueError):
            continue
        if v in ok:
            out[k] = int(v) if v == int(v) else v
    return out


JOIN = "\u2060"     # next to the star of italics inside a word (*N*s): never shown, not written in the exports
LINE = "\u2028"     # a line break inside a table cell (<br> in the text)


def list_label(mark: str, sty: str = "") -> str:
    """What is shown for "-" or "3." in a list of this type: an arrow, "iii."."""
    if not mark[0].isdigit():
        return BULLETS.get(sty, "•")
    n = k = int(mark[:-1])
    s = ""
    if sty in ("i", "I") and 0 < n < 4000:
        for v, r in ((1000, "m"), (900, "cm"), (500, "d"), (400, "cd"), (100, "c"), (90, "xc"), (50, "l"), (40, "xl"), (10, "x"), (9, "ix"), (5, "v"), (4, "iv"), (1, "i")):
            s += r * (k // v)
            k %= v
    elif sty in ("a", "A") and n > 0:
        while k:
            k, r = divmod(k - 1, 26)
            s = chr(97 + r) + s
    return ((s.upper() if sty in ("I", "A") else s) or str(n)) + mark[-1]


def box_lines(lines: list) -> dict:
    """{line index: 'round blue fill' where a box begins, '' where it ends}. A line without its other half is not a box (nor is a box in another one, or in code)."""
    out, start, code = {}, None, False
    for i, l in enumerate(lines):
        if re.match(r"^\s*```", l):
            code = not code
        elif code:
            continue
        elif l in (PAGE_BREAK, NEW_NUMBERS) or TAB_LINE.match(l):
            start = None
        elif BOX_OPEN.match(l):
            start = i
        elif BOX_CLOSE.match(l) and start is not None:
            out[start], out[i], start = BOX_OPEN.match(lines[start]).group(1), "", None
    return out


def land_lines(lines: list) -> dict:
    """{line index: 0 where a landscape page begins, 1 where it ends} (as landLines in notes.js: in the same tab, not in a box)."""
    out, start, code, inside = {}, None, False, False
    boxes = box_lines(lines)
    for i, l in enumerate(lines):
        if re.match(r"^\s*```", l):
            code = not code
        elif code:
            continue
        elif l in (PAGE_BREAK, NEW_NUMBERS) or TAB_LINE.match(l):
            start = None
        elif i in boxes:
            inside = bool(boxes[i])
        elif LAND_RE.match(l) and not inside:
            if "/" not in l:
                start = i
            elif start is not None:
                out[start], out[i], start = 0, 1, None
    return out


def cont_lines(lines: list) -> dict:
    """{line index: (index of its item, its level, how many characters are only the place)} for the other lines of the items of a list: "- one", then "  two" (as contLines in notes.js)."""
    out, st, code = {}, [], False
    for i, l in enumerate(lines):
        if re.match(r"^\s*```", l):
            code, st = not code, []
            continue
        if code:
            continue
        m = re.match(r"^(\s*)(?:[-*+]|\d+[.)])\s", l)
        if m:
            lvl = len(m.group(1).replace("\t", "  ")) // 2
            st = [x for x in st if x[1] < lvl] + [(i, lvl)]
            continue
        ws = re.match(r"^[ \t]*", l).group(0)
        st = [x for x in st if x[1] < len(ws.replace("\t", "  ")) // 2]
        nxt = lines[i + 1] if i + 1 < len(lines) else ""
        if not st or re.match(r"^\s*(?:>|\||(?:-{3,}|\*{3,})\s*$)", l) or ("|" in l and "|" in nxt and SEP_RE.match(nxt)):
            st = []
            continue
        n = w = 0
        while w < 2 * (st[-1][1] + 1):
            w += 2 if ws[n] == "\t" else 1
            n += 1
        out[i] = (*st[-1], n)
    return out


def _tint(color: str) -> str:
    """The light background of a box: its color, mostly white."""
    return "".join(f"{round(int(color[k:k + 2], 16) * .1 + 255 * .9):02X}" for k in (0, 2, 4))


def box_css(spec: str, inline: bool = False) -> str:
    shape, color, fill = spec.split()
    c = TEXT_COLORS[color]
    pad, rad = ("0 .3em", {"round": ".35em", "oval": "1em"}) if inline else ({"oval": "1.4em 1.4em", "bar": ".4em 1em"}.get(shape, ".7em 1em"), {"round": "10px", "oval": "50%/1.5em"})
    return (f"border{'-left' if shape == 'bar' and not inline else ''}:{'4' if shape == 'bar' and not inline else '1.5'}px solid #{c};padding:{pad}"
            + (f";border-radius:{rad[shape]}" if shape in rad else "") + (f";background:#{_tint(c)}" if fill == "fill" else ""))


def no_layout(text: str, labels: bool = False) -> str:
    """The text without its layout marks; labels: the items of a list with a type as they are shown (i., a), an arrow)."""
    text = "\n".join(ALIGN_RE.sub(r"\1", l) for l in (text or "").split("\n") if not (BREAK_RE.match(l) or BOX_OPEN.match(l) or BOX_CLOSE.match(l) or LAND_RE.match(l) or doclinks.IX_RE.match(l)))
    text = BOX_RE.sub(r"\2", text)
    text = LIST_RE.sub((lambda m: m.group(1) + list_label(m.group(2), m.group(4)) + m.group(3)) if labels else r"\1\2\3", text)
    return WIDTH_RE.sub(r"\1", PAN_MARK.sub("", _MERGED.sub(" ", text)))


def layout_md(text: str) -> str:
    """The layout marks as other Markdown programs understand them: <div align> around the block, a page-break div."""
    out, run, al = [], [], ""

    def flush():
        nonlocal run, al
        if run:
            out.extend([f'<div align="{al}">', "", *run, "", "</div>"] if al and al != "left" else run)
        run, al = [], ""
    lines = (text or "").split("\n")
    boxes = box_lines(lines)
    for i, line in enumerate(lines):
        if BOX_OPEN.match(line) or BOX_CLOSE.match(line):
            flush()
            if i in boxes:
                out.extend([f'<div style="{box_css(boxes[i])}">', ""] if boxes[i] else ["", "</div>"])
            continue
        if PN_RE.match(line) and _at_top(lines, i):
            continue
        if BREAK_RE.match(line) or LAND_RE.match(line):          # Markdown has no pages on their side: only the page break
            flush()
            out.append('<div style="page-break-after: always"></div>')
            continue
        m = ALIGN_RE.match(line)
        rest = ALIGN_RE.sub(r"\1", line)
        if not line.strip() or _BLOCK.match(rest):
            flush()
            if m and rest.startswith("#"):
                run, al = [rest], m.group(2)
                flush()
            else:
                out.append(rest)
            continue
        if m:
            flush()
            al = m.group(2)
        if rest.strip() or not m:
            run.append(rest)
    flush()
    return "\n".join(out)


TEXT_COLORS = {"red": "D64545", "orange": "D9822B", "green": "2F9E44", "blue": "2F6FD6", "purple": "8B5CF6", "grey": "808A96", "gray": "808A96"}
COLOR_RE = re.compile(r"(?<!==(?=\{(?:green|blue|orange)\}))\{(red|orange|green|blue|purple|grey|gray)\}([\s\S]+?)\{/\}")
SIZE_RE = re.compile(r"\{((?:[5-9]|[1-9]\d)(?:\.5)?)pt\}(.+?)\{/pt\}")          # {14pt}text{/pt}: the size of a piece of text (docs.js)
FONT_RE = re.compile(r"\{font:(" + "|".join(LAY_FONTS) + r")\}(.+?)\{/font\}")          # {font:Arial}text{/font}: its font


# ---- tabs: a document can have several tabs (pages), each starting with a line "<!-- tab: Name -->" (see docs.js)
TAB_LINE = re.compile(r"^<!-- tab: (.*?) -->$")
LAND = ("<!-- land -->", "<!-- upright -->")          # in docx_bytes: here the pages are turned, and here they are upright again
SECTION = "<!-- section %s %s -->"      # in docx_bytes: here other page numbers begin: how they are written (1, i, I) and the first one ("": they go on)
_SEC = re.compile(r"<!-- section ([1iI]) (\d*) -->")
_PN_FMT = {"1": "decimal", "i": "lowerRoman", "I": "upperRoman"}
NEW_NUMBERS = "\x0c\x0c"          # the same, and the page numbers begin again from 1
PAGE_BREAK = "\x0c"          # a line with only this is a page break in the Word export (typed text never has it: sharing.clean_text)


def split_tabs(text: str) -> list:
    """[(name, body)]: the text before the first tab line is the first tab (name '')."""
    out = []
    for line in (text or "").split("\n"):
        m = TAB_LINE.match(line)
        if m:
            out.append([m.group(1).strip(), []])
        else:
            if not out:
                out.append(["", []])
            out[-1][1].append(line)
    return [(n, "\n".join(b)) for n, b in out] or [("", "")]


# the same rules as in static/docs.js (sameTitle, autoRefs, ownHead): a title is never written twice
_REFS_WORDS = re.compile(r"(?:list of |cited )?references?(?: list| cited)?|bibliograph(?:y|ies)|works cited|cited (?:works|literature)|literature(?: cited)?|riferimenti(?: bibliografici)?|bibliografia|referenze")


def _title_key(t: str) -> str:
    t = re.sub(r"\{[^{}\n]*\}|<[^<>\n]*>", "", review.final(t or "")).lower()
    return re.sub(r"^\d+(?: \d+)* (?=\D)", "", re.sub(r"[\W_]+", " ", t).strip())


def _refs_title(t: str) -> bool:
    return bool(_REFS_WORDS.fullmatch(_title_key(t)))


def same_title(a: str, b: str) -> bool:
    return bool(_title_key(a)) and (_title_key(a) == _title_key(b) or (_refs_title(a) and _refs_title(b)))


def _place_refs(bodies: list) -> list:
    """[(name, body)]: without a place for the bibliography, a tab called References with nothing in it (or only its title) is the place."""
    if any(REFS_RE.search(b) for _n, b in bodies):
        return bodies
    for i, (name, body) in enumerate(bodies):
        t = "\n".join(l for l in body.split("\n") if not PN_RE.match(l)).strip()
        if _refs_title(name) and (not t or ("\n" not in t and _refs_title(t))):
            return bodies[:i] + [(name, body.rstrip() + "\n\n<!-- references -->")] + bodies[i + 1:]
    return bodies


def tabs_text(text: str, only=None, heads: bool = False, breaks: bool = False, restart=()) -> str:
    """The text to export: every tab (or only one, or a list of them), with the tab names as headings if asked, a page break between tabs if asked.
    restart: the tabs where the page numbers begin again from 1 (always on a new page)."""
    parts = split_tabs(text)
    if len(parts) == 1 and not TAB_LINE.match((text or "").split("\n", 1)[0]):
        return text or ""
    pick = range(len(parts)) if only is None else [k for k in ([only] if isinstance(only, int) else only) if 0 <= k < len(parts)] or range(len(parts))
    named = any((m := doclinks.IX_RE.match(l)) and m.group(3) for l in text.split("\n"))          # a list leaves some tabs out: it has to know which text is of which tab
    out, again = "", False
    for k, (name, body) in zip(pick, _place_refs([parts[k] for k in pick])):
        again = again or k in restart          # an empty tab is left out: the next one begins again in its place
        body, head = body.strip("\n"), ""
        if heads and name and not same_title(name, next((l for l in body.split("\n") if l.strip() and not PN_RE.match(l)), "")):          # not over the same title
            top, rest = body.split("\n", 1) if "\n" in body else (body, "")
            head = doclinks.REFS_HEAD if _refs_title(name) else doclinks.TAB_HEAD
            body = f"{top}\n\n# {name}\n\n{rest.lstrip()}" if PN_RE.match(top) else f"# {name}\n\n{body}"
        if body.strip():
            sep = NEW_NUMBERS if again else PAGE_BREAK if breaks else ""
            if named:
                body = f"{doclinks.IN_TAB}{head}{name}{doclinks.IN_TAB}\n\n{body}"
            out += (f"\n\n{sep}\n\n" if sep else "\n\n") + body if out else body
            again = False
    if named and out:
        out += f"\n\n{doclinks.IN_TAB * 3}\n"
    return out + "\n"


def export_plan(raw: str) -> list:
    """Which tabs go in which file: "0,1r;2@7" is a file with the tabs 0 and 1 (r: page numbers from 1 again) and one with the tab 2, whose first page is number 7 (7i: vii). [] = not a plan."""
    out = []
    for f in (raw or "").split(";")[:200]:
        m = re.fullmatch(r"(\d{1,3}r?(?:,\d{1,3}r?)*)(?:@(\d{1,5})([iI]?))?", f)
        if not m:
            return []
        tabs = m.group(1).split(",")
        out.append({"tabs": [int(t.rstrip("r")) for t in tabs], "restart": [int(t[:-1]) for t in tabs[1:] if t.endswith("r")], "start": max(1, int(m.group(2) or 1)), "pn": m.group(3) or "1"})
    return out


def markdown(title: str, text: str, items: dict, by: str = "", date: str = "", images: dict | None = None, inline_images: bool = False, style: str = "", word: dict | None = None) -> str:
    """word: a dict that is filled for the Word export (citation tokens, the cited keys); the text then carries tokens that docx_bytes turns into links or fields."""
    groups = [] if word is not None else None
    text, maths = math_out(tbl_sums(text))          # nothing here reads inside a formula
    body, cited = resolve(text, items, style, groups)
    if word is not None:
        word.update(groups=groups, cited=cited, items=items, maths=maths)
    side = lambda fl: f' align="{fl}"' if fl in ("left", "right") else ""
    if inline_images:
        body = _MERGED.sub(" ", PAN_MARK.sub("", body))
        body = LIST_RE.sub(r"\1\2\3", layout_md(body))          # Markdown has only one type of numbers and of bullets
        body = WIDTH_RE.sub(lambda m: (lambda i: f'<img src="{_data_uri(*images[i.group(2)], pic_opt(m.group(3))[1])}" alt="{escape(i.group(1), {chr(34): "&quot;"})}" width="{m.group(2)}%"{side(pic_opt(m.group(3))[0])}>'
                                       if images and i.group(2) in images else i.group(0))(IMG_RE.match(m.group(1))), body)
    if inline_images:     # a stand-alone Markdown file carries its pictures inside
        body = IMG_RE.sub(lambda m: (f"![{m.group(1)}](data:{images[m.group(2)][0]};base64,{base64.b64encode(images[m.group(2)][1]).decode()})"
                                     if images and m.group(2) in images else f"[picture: {m.group(1)}]"), body)
    if inline_images:     # Word and plain text read the {red} marks themselves
        body = COLOR_RE.sub(lambda m: f'<span style="color:#{TEXT_COLORS[m.group(1)]}">{m.group(2)}</span>', body)
        body = BOX_RE.sub(lambda m: f'<span style="{box_css(m.group(1), True)}">{m.group(2)}</span>', body)
        body = SIZE_RE.sub(lambda m: f'<span style="font-size:{m.group(1)}pt">{m.group(2)}</span>', body)
        body = FONT_RE.sub(lambda m: f'<span style="font-family:{m.group(1)}">{m.group(2)}</span>', body)
    L = [f"# {title}", ""]
    if by or date:
        L += [f"_{' · '.join(x for x in (by, date) if x)}_", ""]
    place = REFS_RE.search(body)
    if place:
        before, after = body[:place.start()], REFS_RE.sub("", body[place.end():])
        body = before
    L += [body.rstrip(), ""]
    if cited:
        tok = (lambda k: f"\u2064{cited.index(k)}\u2064") if word is not None else (lambda k: "")
        if style and citations.STYLES.get(style, {}).get("numbered"):          # in order of appearance, numbered like the citations
            lines = [f"{i}. {tok(k)}{reference(items[k].get('meta') or {}, style)}" for i, k in enumerate(cited, 1)]
        else:
            refs = sorted(cited, key=lambda k: reference(items[k].get("meta") or {}, style).lower())
            lines = [f"- {tok(k)}{reference(items[k].get('meta') or {}, style)}" for k in refs]
        if word is not None and lines:
            lines[0] = re.sub(r"^(\d+\. |- )", lambda m: m.group(1) + "\u2065B\u2065", lines[0], count=1)
            lines[-1] += "\u2065E\u2065"
        last = next((x for x in reversed(body.split("\n")) if x.strip() and not x.startswith(doclinks.IN_TAB)), "")
        lv = [len(m) for m in re.findall(r"^(#{1,6})\s", body, re.M)]          # a title as the main ones
        own = _refs_title(last) or bool(place and re.match(r"#{1,6}\s", last))
        T, RH, TH = doclinks.IN_TAB, doclinks.IN_TAB + doclinks.REFS_HEAD, doclinks.IN_TAB + doclinks.TAB_HEAD          # which name of a tab is the title of the bibliography (doclinks.py)
        if own:
            L[-2] = re.sub(rf"{TH}([^{T}\n]*{T}\n\s*(?:<!--[^\n]*-->\s*)?# [^\n]*\s*)\Z", lambda m: RH + m.group(1), L[-2])
        else:
            L[-2] = L[-2].replace(RH, TH)
        L += ([] if own else ["#" * min(lv or [2]) + " References", ""]) + lines + [""]          # under a title of the writer's own, no other title
    if place and after.strip():
        L += [after.strip("\n"), ""]
    if word is None:
        L = [math_back(doclinks.markdown(_notes_out("\n".join(L), inline_images), links=inline_images), maths)]
    else:          # in the title of a reference
        s, more = math_out("\n".join(L), base=len(maths))
        maths.extend(more)
        L = [s]
    return "\n".join(L).replace(JOIN, "") if inline_images else "\n".join(L)


_SCRIPT = re.compile(r"<(su[bp])>(.+?)</\1>")
_UP = str.maketrans("0123456789+-−=()n", "⁰¹²³⁴⁵⁶⁷⁸⁹⁺⁻⁻⁼⁽⁾ⁿ")
_DOWN = str.maketrans("0123456789+-−=()", "₀₁₂₃₄₅₆₇₈₉₊₋₋₌₍₎")


def _script(m) -> str:
    """Superscript and subscript in plain text: cm², H₂O; what has no small letters of its own stays as it is."""
    t = m.group(2)
    return t.translate(_UP if m.group(1) == "sup" else _DOWN) if re.fullmatch(r"[0-9+\-−=()n]+" if m.group(1) == "sup" else r"[0-9+\-−=()]+", t) else t


def plain(md: str) -> str:
    md, maths = math_out(md)
    md = no_layout("\n".join(l for l in md.split("\n") if l not in (PAGE_BREAK, NEW_NUMBERS)), labels=True)
    s = re.sub(r"^\s*\|.*\|\s*$", lambda m: m.group(0).replace("<br>", " "), md, flags=re.M)
    s = IMG_RE.sub(lambda m: f"[picture: {m.group(1)}]" if m.group(1) else "[picture]", s)
    s = FONT_RE.sub(lambda m: m.group(2), s)
    s = SIZE_RE.sub(lambda m: m.group(2), COLOR_RE.sub(lambda m: m.group(2), s))
    s = _SCRIPT.sub(_script, re.sub(r"</?u>", "", s))
    s = re.sub(r"~~(.+?)~~", r"\1", s)
    s = re.sub(r"==(?:\{(?:yellow|green|blue|pink|orange)\})?([^\n=][^\n]*?)==", r"\1", s)
    s = re.sub(r"^#{1,6}\s*", "", s, flags=re.M)
    s = re.sub(r"(\*\*|__)(.+?)\1", r"\2", s)
    s = re.sub(r"(?<![\w*])\*(?!\s)(.+?)(?<!\s)\*(?![\w*])", r"\1", s)
    return math_back(re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", s).replace(JOIN, ""), maths)


# ---- Word (.docx) written by hand: a zip of a few XML files
_W: dict = {}          # the Word export being built: groups, mode ("link" | "zotero" | "text"), items, cited
_TOK = re.compile("\u2063(\\d+)\u2063|\u2064(\\d+)\u2064|\u2065([BE])\u2065|\u2066(\\d+)\u2066|(\u2069)|\u2067(\\d+)\u2068[^\u2067\u2068]*\u2067|([\ue040-\ue047])([\ue050-\ue059]*)")          # the last ones: review.py


def _fld(instr: str, result_xml: str) -> str:
    return ('<w:r><w:fldChar w:fldCharType="begin"/></w:r>' f'<w:r><w:instrText xml:space="preserve"> {escape(instr)} </w:instrText></w:r>'
            '<w:r><w:fldChar w:fldCharType="separate"/></w:r>' + result_xml + '<w:r><w:fldChar w:fldCharType="end"/></w:r>')


def _csl_item(k: str):
    m = (_W.get("items") or {}).get(k, {}).get("meta") or {}
    it = json.loads(citations.csl_json([citations.paper_of_meta(m)]))[0]
    it["id"] = k
    return it


def _uri(k: str) -> str:
    return "http://zotero.org/users/local/papershelf/items/" + hashlib.sha1(k.encode()).hexdigest()[:8].upper()


def _cite_xml(g: dict) -> str:
    mode, cited = _W.get("mode", "link"), _W.get("cited") or []
    run = lambda t: f'<w:r><w:t xml:space="preserve">{escape(t)}</w:t></w:r>'
    if mode == "zotero":
        data = {"citationID": hashlib.sha1(g["text"].encode()).hexdigest()[:8], "properties": {"formattedCitation": g["text"], "plainCitation": g["text"], "noteIndex": 0},
                "citationItems": [{"id": k, "uris": [_uri(k)], "itemData": _csl_item(k)} for k, _t in g["parts"]],
                "schema": "https://github.com/citation-style-language/schema/raw/master/csl-citation.json"}
        return _fld("ADDIN ZOTERO_ITEM CSL_CITATION " + json.dumps(data, ensure_ascii=False, separators=(",", ":")), run(g["text"]))
    if mode == "link":
        link = lambda k, t: f'<w:hyperlink w:anchor="ref{cited.index(k)}" w:history="1">{run(t)}</w:hyperlink>' if k in cited else run(t)
        if g.get("runs"):
            return "".join(link(k, t) for k, t in g["runs"] if t)
        if all(t is None for _k, t in g["parts"]):
            return link(g["parts"][0][0], g["text"])
        return run(g["open"]) + run(g["sep"]).join(link(k, t) for k, t in g["parts"]).replace("</w:r><w:r>", "</w:r><w:r>") + run(g["close"])
    return run(g["text"])


# italics that begin with a bold piece: ***bold** and more*
_IT_BOLD = r"(?<![\w*])\*(?=\*\*[^\s*])(?:\*\*[^*]+\*\*(?!\*)|\*\*[^*]+\*\*(?=\*(?!\*))|[^*])+(?<!\s)\*(?![\w*])"
# the inline marks, the ones that can hold others first
_INLINE = re.compile("(\ue013[^\ue013\ue014]*\ue014|" r"`[^`]+`|\{box:" + BOX + r"\}.+?\{/box\}|\{(?:red|orange|green|blue|purple|grey|gray)\}.+?\{/\}|\{(?:[5-9]|[1-9]\d)(?:\.5)?pt\}.+?\{/pt\}|\{font:(?:" + "|".join(LAY_FONTS) + r")\}.+?\{/font\}|==(?:\{\w+\})?.+?==|<u>.+?</u>|<sup>.+?</sup>|<sub>.+?</sub>|~~.+?~~|" + _IT_BOLD + r"|\*\*\*(?!\s)[^*]+\*\*\*"
                     r"|\*\*(?!\s)(?:\*[^*]+\*|[^*])+?\*\*(?!\*)|\*\*.+?\*\*|(?<![\w*])\*(?!\s)(?:\*\*.+?\*\*|[^*])+?(?<!\s)\*(?![\w*]))")
_FILL = {"yellow": "FFF59D", "green": "BFF0C2", "blue": "BFE0FF", "pink": "FFC9E3", "orange": "FFD3A1"}


def _runs(s: str, fmt: dict | None = None) -> str:
    """The Word runs of a piece of text; fmt: the formatting around it (a mark inside another one adds to it)."""
    fmt, out = fmt or {}, []
    own = _own_line(s) if "\u2067" in s else None
    if own is not None and not _W["maths"][own][3]:
        x = _math(own, fmt)
        pre, post = s.split("\u2067")[0], s.split("\u2067")[-1]
        side = lambda t: _leaf(t.strip(), {}) if t.strip() else ""          # the tokens of review.py
        return side(pre) + (f"<m:oMathPara>{x}</m:oMathPara>" if x.startswith("<m:") else x) + side(post)
    for part in _INLINE.split(s):
        if not part:
            continue
        cm = re.match(r"^\{(red|orange|green|blue|purple|grey|gray)\}(.+?)\{/\}$", part)
        sm = SIZE_RE.fullmatch(part)
        fm = FONT_RE.fullmatch(part)
        bm = BOX_RE.fullmatch(part)
        hm = re.match(r"^==(?:\{(yellow|green|blue|pink|orange)\})?(.+?)==$", part)
        if part[0] == "\ue013":          # a footnote: its number here, its words in footnotes.xml
            _W.setdefault("notes", []).append(_runs(part[1:-1].strip()))
            out.append(f'<w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteReference w:id="{len(_W["notes"])}"/></w:r>')
        elif part.startswith("`") and part.endswith("`") and len(part) > 2:
            out.append(_leaf(part[1:-1], {**fmt, "rFonts": 'w:ascii="Courier New" w:hAnsi="Courier New"'}))
        elif cm:
            out.append(_runs(cm.group(2), {**fmt, "color": f'w:val="{TEXT_COLORS[cm.group(1)]}"'}))
        elif sm:
            out.append(_runs(sm.group(2), {**fmt, "sz": f'w:val="{round(float(sm.group(1)) * 2)}"'}))
        elif bm:
            _shape, bc, bf = bm.group(1).split()          # Word draws only rectangles around some words
            out.append(_runs(bm.group(2), {**fmt, "bdr": f'w:val="single" w:sz="8" w:space="0" w:color="{TEXT_COLORS[bc]}"',
                                           **({"shd": f'w:val="clear" w:color="auto" w:fill="{_tint(TEXT_COLORS[bc])}"'} if bf == "fill" else {})}))
        elif fm:
            out.append(_runs(fm.group(2), {**fmt, "rFonts": f'w:ascii="{fm.group(1)}" w:hAnsi="{fm.group(1)}" w:cs="{fm.group(1)}"'}))
        elif hm:
            out.append(_runs(hm.group(2), {**fmt, "shd": f'w:val="clear" w:color="auto" w:fill="{_FILL[hm.group(1) or "yellow"]}"'}))
        elif part.startswith("<u>") and part.endswith("</u>") and len(part) > 7:
            out.append(_runs(part[3:-4], {**fmt, "u": 'w:val="single"'}))
        elif re.fullmatch(r"<(su[bp])>.+</\1>", part):
            out.append(_runs(part[5:-6], {**fmt, "vertAlign": f'w:val="{"superscript" if part[3] == "p" else "subscript"}"'}))
        elif part.startswith("~~") and part.endswith("~~") and len(part) > 4:
            out.append(_runs(part[2:-2], {**fmt, "strike": ""}))
        elif part.startswith("***") and not re.fullmatch(r"\*{3}[^*]+\*{3}", part) and re.fullmatch(_IT_BOLD, part):
            out.append(_runs(part[1:-1], {**fmt, "i": ""}))
        elif part.startswith("***") and part.endswith("***") and len(part) > 6:
            out.append(_runs(part[3:-3], {**fmt, "b": "", "i": ""}))
        elif part.startswith("**") and part.endswith("**") and len(part) > 4:
            out.append(_runs(part[2:-2], {**fmt, "b": ""}))
        elif _INLINE.fullmatch(part) and len(part) > 2:
            out.append(_runs(part[1:-1], {**fmt, "i": ""}))
        else:
            out.append(_leaf(part, fmt))
    return "".join(out)


def _leaf(s: str, fmt: dict) -> str:
    """Text without marks: the citations and the bookmarks of the references are put in here."""
    if not _TOK.search(s):
        return _run(s, fmt)
    out, pos = [], 0
    for m in _TOK.finditer(s):
        if m.start() > pos:
            out.append(_run(s[pos:m.start()], fmt))
        pos = m.end()
        if m.group(1) is not None:
            out.append(_cite_xml(_W["groups"][int(m.group(1))]).replace("<w:r><w:t ", f"<w:r>{_rpr(fmt)}<w:t "))
        elif m.group(2) is not None:
            n = int(m.group(2))
            out.append(f'<w:bookmarkStart w:id="{n + 1}" w:name="ref{n}"/><w:bookmarkEnd w:id="{n + 1}"/>' if _W.get("mode") != "text" else "")
        elif m.group(4) is not None:          # a link (doclinks.py): the runs up to the next \u2069 are inside it
            to = _W["links"][int(m.group(4))]
            out.append(f'<w:hyperlink w:anchor="{_W["marks"][to[1:]]}" w:history="1">' if to[0] == "#" else f'<w:hyperlink r:id="rIdLnk{m.group(4)}" w:history="1">')
        elif m.group(5) is not None:
            out.append("</w:hyperlink>")
        elif m.group(6) is not None:
            out.append(_math(int(m.group(6)), fmt))
        elif m.group(7) is not None:
            out.append(review.leaf(m.group(7), review.val(m.group(8))))
        elif _W.get("mode") == "zotero":
            if m.group(3) == "B":
                out.append('<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> ADDIN ZOTERO_BIBL {"uncited":[],"omitted":[],"custom":[]} CSL_BIBLIOGRAPHY </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>')
            else:
                out.append('<w:r><w:fldChar w:fldCharType="end"/></w:r>')
    if pos < len(s):
        out.append(_run(s[pos:], fmt))
    return "".join(out)


def _math(n: int, fmt: dict, tag: bool = True) -> str:
    """A formula in a line of text; tag: with its number after it, when it has one."""
    raw, tex, dsp, no = _W["maths"][n]
    val = lambda k: (re.search(r'w:val="(\w+)"', fmt.get(k) or "") or [None, ""])[1]
    x = mathml.omml(str((_W.get("mathml") or {}).get(("$$" if dsp else "$") + tex) or ""), val("color"), val("sz"))
    return (x or _run(tex, {**fmt, "rFonts": 'w:ascii="Cambria Math" w:hAnsi="Cambria Math"'})) + (_run(f"  ({no})", fmt) if no and tag else "")


def _own_line(s: str):
    """A line with only a formula of the $$ kind: its place in the list, or None."""
    m = MATH_TOK.fullmatch(review.strip(s).strip())
    return int(m.group(1)) if m and _W["maths"][int(m.group(1))][2] else None


def _equation(n: int, width: int, mark: str, k: int) -> str:
    """A numbered formula: in the middle of the line, with its number on the right (a table without borders, as everybody does in Word). mark, k: the bookmark for its links."""
    side = 850
    cell = lambda w, x: f'<w:tc><w:tcPr><w:tcW w:w="{w}" w:type="dxa"/><w:vAlign w:val="center"/></w:tcPr>{x}</w:tc>'
    par = lambda al, x: f'<w:p><w:pPr><w:spacing w:before="60" w:after="60"/><w:ind w:firstLine="0"/><w:jc w:val="{al}"/></w:pPr>{x}</w:p>'
    no = _run(f'({_W["maths"][n][3]})', {})
    if mark:
        no = f'<w:bookmarkStart w:id="{k}" w:name="{mark}"/>{no}<w:bookmarkEnd w:id="{k}"/>'
    f = _math(n, {}, False)
    return (f'<w:tbl ><w:tblPr><w:tblW w:w="{width}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>'
            f'<w:tblGrid><w:gridCol w:w="{side}"/><w:gridCol w:w="{width - 2 * side}"/><w:gridCol w:w="{side}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>'
            + cell(side, "<w:p/>") + cell(width - 2 * side, par("center", f"<m:oMathPara>{f}</m:oMathPara>" if f.startswith("<m:") else f)) + cell(side, par("right", no))
            + '</w:tr></w:tbl><w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>')


def _rpr(fmt: dict) -> str:
    """The run properties, in the order Word wants them."""
    rp = "".join(f"<w:{k}{' ' + fmt[k] if fmt[k] else ''}/>" for k in ("rFonts", "b", "i", "strike", "color", "sz", "u", "bdr", "shd", "vertAlign") if k in fmt)
    return f"<w:rPr>{rp}</w:rPr>" if rp else ""


def _run(s: str, fmt: dict) -> str:
    s = re.sub(r"\[([^\]]+)\]\((https?://[^)]+)\)", r"\1 (\2)", s)
    t = escape(s.replace(JOIN, "")).replace(LINE, '</w:t><w:br/><w:t xml:space="preserve">').replace("\t", '</w:t><w:tab/><w:t xml:space="preserve">')
    return f'<w:r>{_rpr(fmt)}<w:t xml:space="preserve">{t}</w:t></w:r>'


RULE_RE = re.compile(r"^\s*(-{3,}|\*{3,})\s*$")


def _after(xml: str, n: int) -> str:
    """The same paragraph with n twentieths of a point after it, if it doesn't say its own."""
    m = re.match(r"^<w:p>(?:<w:pPr>(.*?)</w:pPr>)?", xml)
    if not m or "<w:spacing" in (m.group(1) or ""):
        return xml
    ppr = m.group(1) or ""
    k = re.search(r"<w:(?:ind|jc)\b", ppr)
    at = k.start() if k else len(ppr)
    return f'<w:p><w:pPr>{ppr[:at]}<w:spacing w:after="{n}"/>{ppr[at:]}</w:pPr>{xml[m.end():]}'


def _code(lines: list) -> str:
    """A block of code: one paragraph on a light grey ground, its lines as they were typed."""
    f = {"rFonts": 'w:ascii="Courier New" w:hAnsi="Courier New" w:cs="Courier New"'}
    return '<w:p><w:pPr><w:pStyle w:val="Code"/></w:pPr>' + "<w:r><w:br/></w:r>".join(_leaf(l, f) for l in lines) + "</w:p>"


def _para(line: str, al: str = "", first: bool = False):
    """al: the alignment of this line ('' = as the document); first: indent its first line."""
    jc = f'<w:jc w:val="{"both" if al == "justify" else al}"/>' if al else ""
    m = re.match(r"^(#{1,6})\s+(.*)$", line)
    if m:
        lvl, runs = min(4, len(m.group(1))), _runs(m.group(2))
        if lvl == 4:          # the style is in italics: what is in italics inside it stands upright
            runs = runs.replace("<w:i/>", '<w:i w:val="0"/>')
        return f'<w:p><w:pPr><w:pStyle w:val="Heading{lvl}"/>{jc}</w:pPr>{runs}</w:p>'
    m = re.match(r"^(\s*)([-*+]|\d+[.)])\s+(.*)$", line)
    if m:
        if m.group(2) == "-" and re.match("(\u2065B\u2065)?\u2064\\d", m.group(3)):          # a reference in a list ordered by name: a hanging indent, no bullet
            return f'<w:p><w:pPr><w:ind w:left="567" w:hanging="567"/>{jc}</w:pPr>{_runs(m.group(3))}</w:p>'
        tm = LIST_RE.match(line)
        sty = tm.group(4) if tm else ""
        text = line[tm.end():] if tm else m.group(3)
        box = None if tm else re.match(r"^\[([ xX])\]\s+", text)          # a checklist
        lead = (("☐" if box.group(1) == " " else "☑") if box else list_label(m.group(2), sty)) + "\t"
        wide = 227 if sty in ("i", "I") and m.group(2)[0].isdigit() else 0          # room for "viii."
        lvl = min(6, len(m.group(1).replace("\t", "  ")) // 2)          # the level in the list, as in the editor (rich.js)
        return (f'<w:p><w:pPr><w:ind w:left="{567 + 425 * lvl + wide}" w:hanging="{283 + wide}"/>{jc}</w:pPr><w:r><w:t xml:space="preserve">{escape(lead)}</w:t></w:r>'
                f'{_runs(text[box.end():] if box else text)}</w:p>')
    m = re.match(r"^>\s?(.*)$", line)
    if m:
        return f'<w:p><w:pPr><w:pStyle w:val="Quote"/>{jc}</w:pPr>{_runs(m.group(1))}</w:p>'
    if RULE_RE.match(line):          # a line across the page
        return '<w:p><w:pPr><w:pBdr><w:bottom w:val="single" w:sz="6" w:space="1" w:color="BBBBBB"/></w:pBdr><w:spacing w:before="0" w:after="240" w:line="120" w:lineRule="exact"/></w:pPr></w:p>'
    if not line.strip():
        return "<w:p/>"
    pr = ('<w:ind w:firstLine="425"/>' if first and al not in ("center", "right") else "") + jc
    return f'<w:p>{"<w:pPr>" + pr + "</w:pPr>" if pr else ""}{_runs(line)}</w:p>'


def _cont(text: str, item: str, lvl: int, al: str = "") -> str:
    """One more line in an item of a list, lined up with the text of the item."""
    tm = LIST_RE.match(item)
    wide = 227 if tm and tm.group(4) in ("i", "I") and tm.group(2)[0].isdigit() else 0
    jc = f'<w:jc w:val="{"both" if al == "justify" else al}"/>' if al else ""
    return f'<w:p><w:pPr><w:ind w:left="{567 + 425 * min(6, lvl) + wide}"/>{jc}</w:pPr>{_runs(text)}</w:p>'


def img_size(raw: bytes):
    """(width, height) in pixels of a JPEG, PNG, GIF or WebP; (480, 320) when it cannot be read."""
    try:
        if raw[:8] == b"\x89PNG\r\n\x1a\n":
            return struct.unpack(">II", raw[16:24])
        if raw[:3] == b"GIF":
            return struct.unpack("<HH", raw[6:10])
        if raw[:4] == b"RIFF":
            if raw[12:16] == b"VP8X":
                return 1 + int.from_bytes(raw[24:27], "little"), 1 + int.from_bytes(raw[27:30], "little")
            if raw[12:16] == b"VP8 ":
                return struct.unpack("<HH", raw[26:30])[0] & 0x3FFF, struct.unpack("<HH", raw[26:30])[1] & 0x3FFF
            if raw[12:16] == b"VP8L":
                v = int.from_bytes(raw[21:25], "little")
                return (v & 0x3FFF) + 1, ((v >> 14) & 0x3FFF) + 1
        if raw[:2] == b"\xff\xd8":
            i = 2
            while i < len(raw) - 9:
                if raw[i] != 0xFF:
                    i += 1
                    continue
                m = raw[i + 1]
                if m in (0xD8, 0x01) or 0xD0 <= m <= 0xD7:
                    i += 2
                    continue
                if 0xC0 <= m <= 0xCF and m not in (0xC4, 0xC8, 0xCC):
                    h, w = struct.unpack(">HH", raw[i + 5:i + 9])
                    return w, h
                i += 2 + struct.unpack(">H", raw[i + 2:i + 4])[0]
    except Exception:
        pass
    return 480, 320


def _cell(c: str) -> str:
    return c.strip().replace("\\|", "|").replace("<br>", LINE)


def _cells(line: str) -> list:
    t = line.strip()
    t = t[1:] if t.startswith("|") else t
    t = t[:-1] if t.endswith("|") and not t.endswith("\\|") else t
    return [_cell(c) for c in re.split(r"(?<!\\)\|", t)]


_MID_RE = re.compile(r"^\s*\|(\s*:?-{3,}:?\s*\|?)+\s*$")


def _spans(line: str, merge: bool = True) -> list:
    """[(text, colspan)]. In header rows a cell followed by an empty cell ('Monday||') is merged with it; elsewhere empty cells stay empty."""
    t = line.strip()
    t = t[1:] if t.startswith("|") else t
    t = t[:-1] if t.endswith("|") and not t.endswith("\\|") else t
    out = []
    for k, c in enumerate(re.split(r"(?<!\\)\|", t)):
        if k and out and (c.strip() == "{<}" or (merge and c == "")):
            out[-1][1] += 1
        else:
            out.append([_cell(c), 1])
    return out


_NOTED = re.compile(r"^\s*(?:Notes?|Nota|Note alla tabella)\s*[.:](?=\s|$)", re.I)          # links.js: NOTED
_MERGED = re.compile(r"(?<=\|) *\{[<^]\} *(?=\|)")          # a cell that is one with the one on its left or above it: empty where a table cannot do it
_FORM = re.compile(r"\{=(sum|row|\d{1,2}(?:\.\d{1,2})?%)\}")
_IN = re.compile(r"\*\*|~~|==(?:\{\w+\})?|</?[a-z]+>|\{[^{}\n]*\}|\^\[[^\]\n]*\]|[\ue040-\ue05f\u2060]|(?<!\w)\*|\*(?!\w)")
_THIN = "'\u2019\u00a0\u202f "


def _num(c: str):
    """"€ 1,200.50" -> (what is before, the number, what is after), or None (the same in notes.js: tblNum)."""
    s = _IN.sub("", c).strip()
    m = re.match(rf"^([^\d+\-\u2212]{{0,5}}?)\s*([+\-\u2212]?\d(?:[\d.,{_THIN}]*\d)?)(\s*[^\d]{{0,8}})$", s)
    return m and (s[:m.start(2)] if m.group(1) else "", m.group(2), m.group(3))


def tbl_sum(cells: list, by: str = "1") -> str:
    """The sum of some cells, written as their numbers are (notes.js: tblSum)."""
    L = [x for x in map(_num, cells) if x]
    if not L:
        return "0"
    N = [x[1] for x in L]
    dots, commas = [n for n in N if "." in n and "," not in n], [n for n in N if "," in n and "." not in n]
    both = next((n for n in N if "," in n and "." in n), "")
    thou = lambda A, c: bool(A) and all(re.match(rf"^[+\-\u2212]?[1-9]\d{{0,2}}(?:\{c}\d{{3}})+$", n) for n in A)
    if both:
        dec = "." if both.rfind(".") > both.rfind(",") else ","
    elif dots and commas:
        dec = "," if thou(dots, ".") and not thou(commas, ",") else "."
    else:
        dec = ("." if thou(commas, ",") else ",") if commas else "," if thou(dots, ".") else "."
    if both or (dec == "." and commas) or (dec == "," and dots):
        sep = "," if dec == "." else "."
    else:
        m = re.search(rf"\d([{_THIN}])\d", "|".join(N))
        sep = m.group(1) if m else ""
    from decimal import ROUND_HALF_UP, Decimal, InvalidOperation
    places, t = 0, Decimal(0)
    for n in N:
        s = re.sub(f"[{_THIN}]", "", n).replace("," if dec == "." else ".", "").replace(dec, ".", 1).replace("\u2212", "-")
        places = max(places, len(s.partition(".")[2]))
        try:
            t += Decimal(s)
        except InvalidOperation:
            pass
    t *= Decimal(by)
    if by != "1":
        t = t.quantize(Decimal(1).scaleb(-places), rounding=ROUND_HALF_UP)
    a, _p, b = f"{abs(t):.{places}f}".partition(".")
    g = re.sub(r"\B(?=(?:\d{3})+$)", lambda _m: sep, a) if sep and len(a) > 3 else a

    def one(k):
        v = [x[k] for x in L if x[k].strip()]
        return v[0] if v and all(x == v[0] for x in v) else ""
    return one(0) + ("\u2212" if t < 0 else "") + g + (dec + b if b else "") + one(2)


def tbl_sums(text: str) -> str:
    """The totals of the tables in their place: {=sum} is the sum of the numbers over a cell, {=row} of those on its left, not the first column, {=25%} that part of the numbers over it (notes.js: tblSums)."""
    if "{=" not in (text or ""):
        return text
    L, i, code = text.split("\n"), 0, False
    while i < len(L):
        if re.match(r"^\s*```", L[i]):
            code = not code
        if code or "|" not in L[i] or i + 1 >= len(L) or "|" not in L[i + 1] or not SEP_RE.match(L[i + 1]):
            i += 1
            continue
        at, j = [i], i + 2
        while j < len(L) and L[j].strip() and "|" in L[j]:
            at.append(j)
            j += 1
        mids = [k for k in at[1:] if _MID_RE.match(L[k])]
        at = [k for k in at if k not in mids]
        head = 1 + sum(1 for k in at[1:] if mids and k < mids[-1])
        if any(_FORM.search(L[k]) for k in at):
            src = [re.split(r"(?<!\\)\|", re.sub(r"(?<!\\)\|\s*$", "", re.sub(r"^\s*\|", "", L[k]))) for k in at]
            R = [r[:] for r in src]
            has = lambda c, k: bool((m := _FORM.search(c)) and (m.group(1) == k or (k == "%" and m.group(1).endswith("%"))))

            def row(n):
                for c, x in enumerate(src[n]):
                    if has(x, "row"):
                        v = tbl_sum([R[n][q] for q in range(1, c) if not has(src[n][q], "row")])
                        R[n][c] = _FORM.sub(lambda _m: v, x, count=1)
            kind = [2 if any(has(c, "sum") for c in r) else 1 if any(has(c, "%") for c in r) else 0 for r in src]
            for n in range(len(src)):
                if kind[n] == 0:
                    row(n)
            for n, r in enumerate(src):
                for c, x in enumerate(r):
                    if has(x, "%"):
                        v = tbl_sum([R[q][c] for q in range(head, n) if c < len(src[q]) and not has(src[q][c], "sum") and not has(src[q][c], "%")], f"{float(_FORM.search(x).group(1)[:-1]) / 100:.4f}")
                        R[n][c] = _FORM.sub(lambda _m: v, x, count=1)
            for n in range(len(src)):
                if kind[n] == 1:
                    row(n)
            for n, r in enumerate(src):
                for c, x in enumerate(r):
                    if has(x, "sum"):
                        v = tbl_sum([R[q][c] for q in range(head, n) if c < len(src[q]) and not has(src[q][c], "sum")])
                        R[n][c] = _FORM.sub(lambda _m: v, x, count=1)
            for n in range(len(src)):
                if kind[n] == 2:
                    row(n)
            for k, r in zip(at, R):
                if _FORM.search(L[k]):
                    end = re.search(r"\|\s*$", L[k])
                    L[k] = "|" + "|".join(r) + (end.group(0) if end else "")
        i = j
    return "\n".join(L)


def tbl_pads(cells: list) -> list:
    """What each number lacks after its units to be as long as the longest one of its column (notes.js: tblPads)."""
    def tail(t):
        m = re.search(r"\d[\d.,]*", t)
        if not m:
            return ""
        n = m.group(0).rstrip(".,")
        d, c = n.rfind("."), n.rfind(",")
        k = d if d >= 0 and d > c else c if c >= 0 and not re.match(r"^[1-9]\d{0,2}(?:,\d{3})+$", n) else len(n)
        return t[m.start() + k:]
    T = [tail(t) for t in cells]
    top = max(T, key=len, default="")
    return [top[len(x):] for x in T]


def _table_cols(line: str):
    """The widths of the columns, in hundredths of the width of the text, or None (automatic). Written in the line of dashes: see tblCols in static/notes.js."""
    if not re.match(r"^\|(?:(?: {3})?:?-{2,}:? {2}\|)+\s*$", line):
        return None
    w = [len(c.strip()) for c in line.strip()[1:-1].split("|")]
    return None if min(w) < 4 or sum(w) > 100 else w


def _table_side(line: str) -> str:
    """Where a table with its own sizes stays: one space after the last bar of the line of dashes is the left, two the right, three the middle. See tblSide in static/notes.js."""
    n = len(re.search(r"\| *$", line).group(0)) - 1 if _table_cols(line) and re.search(r"\| *$", line) else 0
    return ("", "left", "right", "center")[n] if n < 4 else ""


def _table_row(line: str) -> int:
    """The least height of a row in points, or 0: a space after its last bar is 2 points."""
    m = re.search(r"\|( +)$", line)
    n = 2 * len(m.group(1)) if m else 0
    return min(n, 1000) if n >= 16 else 0


def _fit(rows: list, made: list, n: int, width: int, hs: int) -> list:
    """The widths of the columns of a table without sizes set by hand: as wide as what is in them, in the width of the text. An estimate: Word adjusts them."""
    full, word = [700] * n, [500] * n          # the longest line and the longest word of each column
    for r, xs in zip(rows, made):
        c = 0
        for (_t, sp, _g), x in zip(r, xs):
            if sp == 1 and c < n:
                k = hs * (5.6 if "<w:b/>" in x else 5.1)
                for l in x.split("<w:br/>"):
                    t = html.unescape("".join(re.findall(r"<w:t [^>]*>([^<]*)", l)))
                    full[c] = max(full[c], int(len(t) * k) + 260)
                    word[c] = max(word[c], int(max(map(len, re.split(r"[\s-]", t))) * k) + 260)
            c += sp
    if sum(full) <= width:
        return full
    if sum(word) >= width:
        return [width * w // sum(word) for w in word]
    left, more = width - sum(word), [f - w for f, w in zip(full, word)]
    return [w + left * m // (sum(more) or 1) for w, m in zip(word, more)]


def _table(rows: list, align: list, nhead: int = 1, cols=None, heights=(), width: int = 9298, look: str = "grid", hs: int = 22, side: str = "") -> str:
    """side: "left" or "right", with the text around it, or "center" (at_side in docx_bytes); cols, heights: the sizes set by hand (_table_cols, _table_row); width: of the text, in twentieths of a point;
    look: '' (a line above, under the header and below, thin ones between the rows), 'zebra' (every other row on light grey) or 'grid' (every cell in a box); hs: the size of the text, in half points."""
    n = max(sum(sp for _t, sp in r) for r in rows)
    pads = {}          # numbers on the decimal point: spaces as wide as what a number lacks to be as long as the longest
    for c in range(n):
        if c < len(align) and align[c] == "d":
            L, at = [], []
            for ri, r in enumerate(rows):
                p = 0
                for k, (t, sp) in enumerate(r):
                    if ri >= nhead and p == c and sp == 1 and t.strip() != "{^}":
                        L.append(plain(t).strip())
                        at.append((ri, c))
                    p += sp
            for a, p in zip(at, tbl_pads(L)):
                pads[a] = "".join("\u2008" if x in ".," else "\u2009" if x == " " else "\u2007" for x in p)
    align = ["r" if a == "d" else a for a in align]
    # the main separation lines (the column edges of the first header row) stay visible: a merged cell crossing one is cut there
    edges, c0 = set(), 0
    for _t, sp in rows[0]:
        c0 += sp
        edges.add(c0)
    bounds = edges if any(sp > 1 for _t, sp in rows[0]) else set()
    cut = []
    for ri, r in enumerate(rows):
        out, col = [], 0
        for txt, sp in r:
            if ri >= nhead:          # the merged cells of the body stay whole
                out.append((txt, sp, col + sp in bounds))
                col += sp
                continue
            frm, first = col, True
            while frm < col + sp:
                to = min([x for x in bounds if frm < x < col + sp] or [col + sp]) if first else frm + 1
                out.append((txt if first else "", to - frm, to in bounds))
                first, frm = False, to
            col += sp
        cut.append(out)
    rows = cut
    sized = bool(cols) and len(cols) >= n
    pos = [[sum(x[1] for x in r[:k]) for k in range(len(r))] for r in rows]
    up = [set() for _r in rows]          # the cells that are one with the one above
    for ri, r in enumerate(rows):
        for k, (txt, sp, _g) in enumerate(r):
            if txt.strip() == "{^}" and ri and (pos[ri][k], sp) in [(p, x[1]) for p, x in zip(pos[ri - 1], rows[ri - 1])]:
                up[ri].add(pos[ri][k])
    rows = [[("" if t.strip() == "{^}" else t, sp, g) for t, sp, g in r] for r in rows]
    made = [[_runs(txt, {"b": ""} if ri < nhead else None) + (f'<w:r><w:t xml:space="preserve">{pads[(ri, p)]}</w:t></w:r>' if pads.get((ri, p)) else "") for (txt, _sp, _g), p in zip(r, pos[ri])] for ri, r in enumerate(rows)]
    ws = [width * c // 100 for c in cols[:n]] if sized else _fit(rows, made, n, width, hs)
    jc = {"c": "center", "r": "right"}
    out = ['<w:tbl>' + (f'<!--side:{side}:{width * min(75 if side != "center" else 100, sum(cols[:n])) // 100}:{width * (100 - sum(cols[:n])) // 200}-->' if sized and side else '') + '<w:tblPr><w:tblW ' + (f'w:w="{sum(cols[:n]) * 50}" w:type="pct"' if sized else f'w:w="{sum(ws)}" w:type="dxa"') + '/>' + ('<w:jc w:val="center"/>' if sized and side == "center" else "") + '<w:tblBorders>'
           + "".join(f'<w:{e} w:val="single" w:sz="4" w:space="0" w:color="999999"/>' if look == "grid" else f'<w:{e} w:val="single" w:sz="12" w:space="0" w:color="222222"/>' if e in ("top", "bottom")
                     else f'<w:{e} w:val="single" w:sz="4" w:space="0" w:color="DDDDDD"/>' if e == "insideH" and look != "zebra" else f'<w:{e} w:val="nil"/>' for e in ("top", "left", "bottom", "right", "insideH", "insideV"))
           + '</w:tblBorders>' + ('<w:tblLayout w:type="fixed"/>' if sized else "") + '<w:tblCellMar><w:left w:w="100" w:type="dxa"/><w:right w:w="100" w:type="dxa"/></w:tblCellMar></w:tblPr><w:tblGrid>'
           + "".join(f'<w:gridCol w:w="{w}"/>' for w in ws) + "</w:tblGrid>"]
    for ri, r in enumerate(rows):
        head = ri < nhead
        h = heights[ri] if ri < len(heights) else 0
        pr = (f'<w:trHeight w:val="{h * 20}" w:hRule="atLeast"/>' if h else "") + "<w:cantSplit/>" + ("<w:tblHeader/>" if head else "")
        at = len(out)
        out.append("<w:tr>" + (f"<w:trPr>{pr}</w:trPr>" if pr else ""))
        ci = 0
        for k, (txt, sp, grp) in enumerate(r):
            runs = made[ri][k]
            al = (align[ci] if ci < len(align) else "") or ("c" if head and sp > 1 else "")
            edge = ('<w:bottom w:val="single" w:sz="8" w:space="0" w:color="222222"/>' if head and look != "grid" else "") + (
                ('<w:right w:val="single" w:sz="12" w:space="0" w:color="555555"/>' if look == "grid" else '<w:right w:val="single" w:sz="6" w:space="0" w:color="999999"/>') if grp and (look == "grid" or ci + sp < n) else "")
            fill = "EEEEEE" if head and look == "grid" else "F3F5F7" if look == "zebra" and not head and (ri - nhead) % 2 else ""
            jc_xml = f'<w:jc w:val="{jc[al]}"/>' if al in jc else ""
            out.append(f'<w:tc><w:tcPr><w:tcW w:w="{sum(ws[ci:ci + sp])}" w:type="dxa"/>' + (f'<w:gridSpan w:val="{sp}"/>' if sp > 1 else "")
                       + ("<w:vMerge/>" if ci in up[ri] else '<w:vMerge w:val="restart"/>' if ri + 1 < len(rows) and ci in up[ri + 1] else "")
                       + (f"<w:tcBorders>{edge}</w:tcBorders>" if edge else "")
                       + (f'<w:shd w:val="clear" w:color="auto" w:fill="{fill}"/>' if fill else "") + "</w:tcPr>"
                       f'<w:p><w:pPr><w:spacing w:before="{0 if look == "grid" else 40}" w:after="40"/>{jc_xml}</w:pPr>{runs}</w:p></w:tc>')
            ci += sp
        out.append("</w:tr>")
        if "<!--p" in (x := "".join(out[at:])):
            out[at:] = [review.table_row(x)]
    out.append("</w:tbl><w:p/>")
    return "".join(out)


def _box(spec: str, inner: list, width: int) -> str:
    """A box around some paragraphs: a table with one cell (Word has no round corners for it, so every shape but the side line is a rectangle). width: in twentieths of a point."""
    shape, color, fill = spec.split()
    c = TEXT_COLORS[color]
    line = lambda e: f'<w:{e} w:val="single" w:sz="{32 if shape == "bar" else 12}" w:space="0" w:color="{c}"/>' if shape != "bar" or e == "left" else f'<w:{e} w:val="nil"/>'
    while len(inner) > 1 and inner[-1] == "<w:p/>" and not inner[-2].endswith("</w:tbl>"):
        inner = inner[:-1]
    if inner and inner[-1].startswith("<w:p>"):
        inner = inner[:-1] + [_after(inner[-1], 100)]
    body = "".join(inner) or "<w:p/>"
    if body.endswith("</w:tbl>"):
        body += "<w:p/>"          # a cell ends with a paragraph
    return ('<w:tbl><w:tblPr><w:tblW w:w="5000" w:type="pct"/><w:tblLayout w:type="fixed"/></w:tblPr>' f'<w:tblGrid><w:gridCol w:w="{width}"/></w:tblGrid>'
            f'<w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/><w:tcBorders>{"".join(line(e) for e in ("top", "left", "bottom", "right"))}</w:tcBorders>'
            + (f'<w:shd w:val="clear" w:color="auto" w:fill="{_tint(c)}"/>' if fill == "fill" else "")
            + f'<w:tcMar><w:top w:w="120" w:type="dxa"/><w:left w:w="{BOX_PAD}" w:type="dxa"/><w:bottom w:w="20" w:type="dxa"/><w:right w:w="{BOX_PAD}" w:type="dxa"/></w:tcMar></w:tcPr>{body}</w:tc></w:tr></w:tbl>'
            '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>')


BOX_PAD = 200


def _aside(fl: str, width: int, inner: str) -> str:
    """A table with one cell at the left or at the right of the text, that goes around it. width: in twentieths of a point."""
    return (f'<w:tbl><w:tblPr><w:tblpPr w:leftFromText="{0 if fl == "left" else 227}" w:rightFromText="{227 if fl == "left" else 0}" w:topFromText="60" w:bottomFromText="60" w:vertAnchor="text" w:horzAnchor="margin" w:tblpXSpec="{fl}" w:tblpY="60"/>'
            f'<w:tblOverlap w:val="never"/><w:tblW w:w="{width}" w:type="dxa"/><w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>'
            f'<w:tblGrid><w:gridCol w:w="{width}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="{width}" w:type="dxa"/></w:tcPr>{inner}</w:tc></w:tr></w:tbl>')


def _break_before(xml: str) -> str:
    """The same paragraph, starting on a new page."""
    if xml.startswith("<w:p><w:pPr>"):
        return re.sub(r'^<w:p><w:pPr>(<w:pStyle [^>]*/>)?', lambda m: m.group(0) + "<w:pageBreakBefore/>", xml, count=1)
    if xml.startswith("<w:p>"):
        return "<w:p><w:pPr><w:pageBreakBefore/></w:pPr>" + xml[5:]
    return '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr><w:r><w:br w:type="page"/></w:r></w:p>' + xml      # a table


def _picture(n: int, rid: str, alt: str, raw: bytes, al: str = "", width: int = 0, room: int = 5_400_000, crop=None, fl: str = "", run: bool = False) -> str:
    """width: in % of the text (0 = its own size); room: the width of the text; crop: the part that is shown (Word keeps the whole picture too); run: only the run, for a line
    of the text; fl: "left" or "right", at that side of the text."""
    w, h = img_size(raw)
    if crop:
        w, h = w * crop[2] / 100, h * crop[3] / 100
    w, h = max(1, round(w)), max(1, round(h))
    cx, cy = max(w, 1) * 9525, max(h, 1) * 9525
    if width:
        cy, cx = cy * (room * width // 100) // cx, room * width // 100
    elif cx > room:
        cy, cx = cy * room // cx, room
    jc = f'<w:pPr><w:jc w:val="{"left" if al == "justify" else al}"/></w:pPr>' if al else ""
    a = escape(alt, {'"': "&quot;"})
    src = ""
    if crop:
        src = f'<a:srcRect l="{round(crop[0] * 1000)}" t="{round(crop[1] * 1000)}" r="{max(0, round((100 - crop[0] - crop[2]) * 1000))}" b="{max(0, round((100 - crop[1] - crop[3]) * 1000))}"/>'
    a_, z_ = f'<wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="{cx}" cy="{cy}"/>', "</wp:inline>"
    if fl in ("left", "right"):
        a_ = (f'<wp:anchor distT="45720" distB="45720" distL="{0 if fl == "left" else 144000}" distR="{144000 if fl == "left" else 0}" simplePos="0" relativeHeight="{251658240 + n}" behindDoc="0" locked="0" layoutInCell="1" allowOverlap="0">'
              f'<wp:simplePos x="0" y="0"/><wp:positionH relativeFrom="column"><wp:align>{fl}</wp:align></wp:positionH><wp:positionV relativeFrom="line"><wp:posOffset>0</wp:posOffset></wp:positionV>'
              f'<wp:extent cx="{cx}" cy="{cy}"/><wp:effectExtent l="0" t="0" r="0" b="0"/><wp:wrapSquare wrapText="bothSides"/>')
        z_ = "</wp:anchor>"
    if run:
        jc = ""
    out = (f'<w:p>{jc}<w:r><w:drawing>{a_}'
            f'<wp:docPr id="{n}" name="Picture {n}" descr="{a}"/><a:graphic xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
            '<a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture">'
            f'<pic:nvPicPr><pic:cNvPr id="{n}" name="Picture {n}"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="{rid}"/>{src}<a:stretch><a:fillRect/></a:stretch></pic:blipFill>'
            f'<pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="{cx}" cy="{cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic>'
            f'</a:graphicData></a:graphic>{z_}</w:drawing></w:r></w:p>')
    return re.sub(r"^<w:p>|</w:p>$", "", out) if run else out


def panel_rows(shares: list, n: int = 0) -> list:
    """[[(which picture, its share of the row)]]: the pictures of a row are equally tall; -1: an empty piece at the end of the last row. The same rules are in notes.js (panelRows)."""
    k = len(shares)
    n = n or (k if k < 4 else 2 if k == 4 else 3 if k < 7 else 4 if k < 9 else 3 if k == 9 else 4)
    out = [[(i + j, a) for j, a in enumerate(shares[i:i + n])] for i in range(0, k, n)]
    if len(out) > 1 and len(out[-1]) < n:
        d = sum(a for _i, a in out[-2]) - sum(a for _i, a in out[-1])
        if d > .05:
            out[-1].append((-1, d))
    return out


def _panel_tree(s: str, asp: list, letter: int, gap: int) -> dict:
    """Panels put by hand (static/notes.js, panTree and panFit: the same rules). A piece is A times as tall as it is wide, and B more."""
    root = {"k": "v", "c": []}
    stack = [root]
    for x in re.findall(r"[hve]|[po]\d*w?", s):
        if x == "e":
            if len(stack) > 1:
                stack.pop()
        elif x in "hv":
            y = {"k": x, "c": []}
            stack[-1]["c"].append(y)
            stack.append(y)
        else:
            stack[-1]["c"].append({"k": x[0], "a": int(re.sub(r"\D", "", x) or 0) / 1000, "w": x.endswith("w")})

    def leaves(t):
        return [z for y in t["c"] for z in leaves(y)] if "c" in t else [t]
    P = [x for x in leaves(root) if x["k"] == "p"]
    for i, x in enumerate(P):
        x["i"] = i
        if i >= len(asp):
            x["k"] = "o"
    root["c"] += [{"k": "p", "a": 0, "w": False, "i": i} for i in range(len(P), len(asp))]

    def tidy(t):
        if "c" not in t:
            return t
        c = [y for y in map(tidy, t["c"]) if y.get("c") != []]
        t["c"] = [z for y in c for z in (y["c"] if y["k"] == t["k"] else [y])]
        return t["c"][0] if len(t["c"]) == 1 else t

    def fit(t):
        if "c" not in t:
            t["blank"] = bool(t["k"] == "o" and t["a"] and t["w"])          # only space: no letter, no distance from the others
            t["as"] = t["a"] or (asp[t["i"]] if t["k"] == "p" else t.get("as", 1.4))
            t["A"], t["B"] = 1 / t["as"], 0 if t["blank"] else letter
            return t
        blank = lambda y: y["k"] == "o" and not y["a"]
        near = next((fit(y) for y in t["c"] if not blank(y)), None)
        for y in t["c"]:
            if blank(y):
                y["as"] = min(2.5, max(.5, 1 / near["A"])) if near else 1.4
            fit(y)
        g = gap * max(0, sum(not y.get("blank") for y in t["c"]) - 1)
        if t["k"] == "v":
            t["A"], t["B"] = sum(y["A"] for y in t["c"]), sum(y["B"] for y in t["c"]) + g
        else:
            t["A"] = 1 / sum(1 / y["A"] for y in t["c"])
            t["B"] = t["A"] * (sum(y["B"] / y["A"] for y in t["c"]) - g)
        return t
    return fit(tidy(root))


def _panels_high(pics: list, letters: str, n, wide: float) -> float:
    """How tall a figure with panels is when it is that wide (both in twentieths of a point)."""
    size = [img_size(p[1]) if p else (3, 2) for _a, p, _c in pics]
    size = [(w * c[2], h * c[3]) if c else (w, h) for (w, h), (_a, _p, c) in zip(size, pics)]
    asp = [min(8, max(.15, w / max(h, 1))) for w, h in size]
    if isinstance(n, str):
        t = _panel_tree(n, asp, 0 if letters == "none" else 300, 180)
        return t["A"] * wide + t["B"]
    return sum((wide - 160 * (len(r) - 1)) / sum(a for _i, a in r) + 120 + (0 if letters == "none" else 260) for r in panel_rows(asp, n))


def _keep_rows(tbl: str, after: bool, tall: float, hs: int) -> str:
    """The rows of a table stay on one page, and with what comes after it (after: its caption or its note). tall: the height of the page, in twentieths of a point. A table that is longer
    goes on on the next page: then only its first rows and its last ones stay with what is next to them."""
    keep = lambda x: re.sub(r"<w:p>(?!<w:pPr>(?:<w:pStyle [^>]*/>)?<w:keepNext/>)(?:<w:pPr>(<w:pStyle [^>]*/>)?(.*?)</w:pPr>)?", lambda m: f"<w:p><w:pPr>{m.group(1) or ''}<w:keepNext/>{m.group(2) or ''}</w:pPr>", x.replace("<w:p/>", "<w:p></w:p>"))
    at = [m.start() for m in re.finditer(r"<w:tr>", tbl)]
    end = tbl.rfind("</w:tbl>")
    if not at or end < 0:
        return tbl
    rows = [tbl[a:b] for a, b in zip(at, at[1:] + [end])]
    high = 0
    for r in rows:
        h = [0]
        for c in r.split("<w:tc>")[1:]:
            w = re.search(r'<w:tcW w:w="(\d+)"', c)
            t = sum(len(x) for x in re.findall(r"<w:t(?: [^>]*)?>([^<]*)", c))
            h.append(-(-t * hs * 5 // max(200, int(w.group(1)) - 200 if w else 2000)) * hs * 12 + sum(int(y) for y in re.findall(r'<wp:extent cx="\d+" cy="(\d+)"', c)) / 635)
        m = re.search(r'<w:trHeight w:val="(\d+)"', r)
        high += max(max(h), hs * 12, int(m.group(1)) if m else 0) + 90
    n, whole = len(rows), high < tall * .9
    for k in range(n):
        if (k < n - 1 or after) and (whole or k < 3 or (after and k >= n - 3)):
            rows[k] = keep(rows[k])
    return tbl[:at[0]] + "".join(rows) + "</w:tbl>" + (keep(tbl[end + 8:]) if after else tbl[end + 8:])


def _panels(pics: list, letters: str, n, al: str, width: int, room: int, add, bg: str = "") -> str:
    """A figure with panels: each row is a table without borders. pics: [(name, (type, picture) or None, the part that is shown or None)]; add: keeps a picture in the file and gives its number."""
    size = [img_size(p[1]) if p else (3, 2) for _a, p, _c in pics]
    size = [(w * c[2], h * c[3]) if c else (w, h) for (w, h), (_a, _p, c) in zip(size, pics)]
    total, gap, out = room * (width or 100) // 100 // 635, 160, []
    zero = '<w:keepNext/><w:spacing w:before="0" w:after="0" w:line="240" w:lineRule="auto"/><w:ind w:firstLine="0"/><w:jc w:val="left"/>'
    jc = f'<w:jc w:val="{al}"/>' if al in ("center", "right") else ""
    asp = [min(8, max(.15, w / max(h, 1))) for w, h in size]
    if isinstance(n, str):          # put by hand: tables without borders, one inside the other
        gap, side = 180, '<w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar>'
        fill = f'<w:shd w:val="clear" w:color="auto" w:fill="{bg.upper()}"/>' if bg else ""
        ink = '<w:color w:val="FFFFFF"/>' if bg and sum(int(bg[i:i + 2], 16) * k for i, k in ((0, .299), (2, .587), (4, .114))) < 128 else ""
        name = zero.replace('w:line="240" w:lineRule="auto"', 'w:line="300" w:lineRule="exact"')
        thin = lambda h: f'<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="{max(20, min(31000, int(h)))}" w:lineRule="exact"/><w:ind w:firstLine="0"/></w:pPr></w:p>'

        def table(cells, W, jc=""):
            return (f'<w:tbl><w:tblPr><w:tblW w:w="{sum(W)}" w:type="dxa"/>{jc}<w:tblLayout w:type="fixed"/>{side}</w:tblPr><w:tblGrid>{"".join(f"""<w:gridCol w:w="{x}"/>""" for x in W)}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>'
                    + "".join(f'<w:tc><w:tcPr><w:tcW w:w="{x}" w:type="dxa"/>{fill}</w:tcPr>{c}</w:tc>' for c, x in zip(cells, W)) + "</w:tr></w:tbl>")

        def piece(t, wide):
            high = t["A"] * wide + t["B"]
            full = [k for k, y in enumerate(t.get("c", [])) if not y.get("blank")]          # those with a distance between them
            if t.get("c") and t["k"] == "v":
                return "".join((thin(gap) if k in full[1:] else "") + piece(y, wide) for k, y in enumerate(t["c"]))
            if t.get("c"):
                W = [(high - y["B"]) / y["A"] for y in t["c"]]
                cells = [piece(y, w) for y, w in zip(t["c"], W)]
                return table([c + (thin(20) if c.endswith("</w:tbl>") else "") for c in cells], [int(w) + (gap if k in full[:-1] else 0) for k, w in enumerate(W)]) + thin(20)
            if t["k"] == "o":
                return thin(high)
            alt, p, crop = pics[t["i"]]
            x = "" if letters == "none" else f'<w:p><w:pPr>{name}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:b/>{ink}<w:sz w:val="22"/></w:rPr><w:t>{chr((97 if letters == "a" else 65) + t["i"] % 26)}</w:t></w:r></w:p>'
            if not p:
                return x + f"<w:p>{_runs('[picture: ' + alt + ']')}</w:p>"
            a, b, before, after, put, w = asp[t["i"]], t["a"], 0, 0, zero, wide
            if b and abs(b / a - 1) >= .004:
                if t["w"]:          # all of it, in the middle of its panel
                    w = wide * min(1, a / b)
                    before = after = max(0, int((wide / b - w / a) / 2))
                    put = zero.replace('w:before="0" w:after="0"', f'w:before="{before}" w:after="{after}"').replace('w:val="left"', 'w:val="center"')
                else:          # it fills the panel: what is outside is cut
                    cx, cy, cw, ch = crop or (0, 0, 100, 100)
                    crop = (cx + (cw - cw * b / a) / 2, cy, cw * b / a, ch) if a > b else (cx, cy + (ch - ch * a / b) / 2, cw, ch * a / b)
            m = add(p)
            return x + _picture(m, f"rIdImg{m}", alt, p[1], "", 100, int(w) * 635, crop).replace("<w:p>", f"<w:p><w:pPr>{put}</w:pPr>", 1)
        body = piece(_panel_tree(n, asp, 0 if letters == "none" else 300, gap), total)
        return table([body + (thin(20) if body.endswith("</w:tbl>") else "")], [total], jc) + thin(120)
    for row in panel_rows(asp, n):
        free, s = total - gap * (len(row) - 1), sum(a for _i, a in row)
        W = [int(free * a / s) + (gap if k < len(row) - 1 else 0) for k, (_i, a) in enumerate(row)]
        cells = []
        for k, (i, a) in enumerate(row):
            x = "<w:p/>"
            if i >= 0:
                alt, p, crop = pics[i]
                x = "" if letters == "none" else f'<w:p><w:pPr>{zero}</w:pPr><w:r><w:rPr><w:rFonts w:ascii="Arial" w:hAnsi="Arial" w:cs="Arial"/><w:b/><w:sz w:val="22"/></w:rPr><w:t>{chr((97 if letters == "a" else 65) + i % 26)}</w:t></w:r></w:p>'
                if p:
                    m = add(p)
                    x += _picture(m, f"rIdImg{m}", alt, p[1], "", 100, int(free * a / s) * 635, crop).replace("<w:p>", f"<w:p><w:pPr>{zero}</w:pPr>", 1)
                else:
                    x += f"<w:p>{_runs('[picture: ' + alt + ']')}</w:p>"
            cells.append(f'<w:tc><w:tcPr><w:tcW w:w="{W[k]}" w:type="dxa"/></w:tcPr>{x}</w:tc>')
        out.append(f'<w:tbl><w:tblPr><w:tblW w:w="{sum(W)}" w:type="dxa"/>{jc}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>'
                   f'<w:tblGrid>{"".join(f"""<w:gridCol w:w="{x}"/>""" for x in W)}</w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr>{"".join(cells)}</w:tr></w:tbl>'
                   '<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="120" w:lineRule="exact"/></w:pPr></w:p>')
    if len(out) > 1:          # all its rows in one cell, that stays on one page
        return (f'<w:tbl><w:tblPr><w:tblW w:w="{total}" w:type="dxa"/>{jc}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="0" w:type="dxa"/><w:right w:w="0" w:type="dxa"/></w:tblCellMar></w:tblPr>'
                f'<w:tblGrid><w:gridCol w:w="{total}"/></w:tblGrid><w:tr><w:trPr><w:cantSplit/></w:trPr><w:tc><w:tcPr><w:tcW w:w="{total}" w:type="dxa"/></w:tcPr>{"".join(out)}</w:tc></w:tr></w:tbl>'
                '<w:p><w:pPr><w:keepNext/><w:spacing w:before="0" w:after="0" w:line="40" w:lineRule="exact"/></w:pPr></w:p>')
    return "".join(out)


def _links(xml: str, color: str) -> str:
    """The links of the text in their color; a link inside another one (a citation in some linked words) goes: Word does not have them."""
    out, depth = [], 0
    for part in re.split(r"(<w:hyperlink [^>]*>|</w:hyperlink>)", xml):
        if part.startswith("<w:hyperlink "):
            depth += 1
            if depth == 1:
                out.append(part)
        elif part == "</w:hyperlink>":
            depth -= 1
            if depth == 0:
                out.append(part)
        elif depth and color:
            col = f'<w:color w:val="{color}"/>'

            def tint(m):
                rp = m.group(2) or ""
                if "<w:color " in rp:
                    return m.group(0)
                cut = re.match(r"(?:<w:(?:rFonts|b|i|strike)(?: [^>]*)?/>)*", rp).end()
                return f"<w:r><w:rPr>{rp[:cut]}{col}{rp[cut:]}</w:rPr>"
            out.append(re.sub(r"<w:r>(<w:rPr>(.*?)</w:rPr>)?", tint, part))
        else:
            out.append(part)
    return "".join(out)


def _bookmark(xml: str, name: str, n: int) -> str:
    """A paragraph with a bookmark: where the links to it go."""
    return re.sub(r"^<w:p>(<w:pPr>.*?</w:pPr>)?", lambda m: m.group(0) + f'<w:bookmarkStart w:id="{n}" w:name="{name}"/>', xml, count=1).removesuffix("</w:p>") + f'<w:bookmarkEnd w:id="{n}"/></w:p>'


def _at_top(lines: list, i: int) -> bool:
    """Is there only the title, with the authors and the date, before the line i?"""
    return not any(l.strip() and not (k == 0 and l.startswith("# ")) and not re.fullmatch(r"_.+_", l) for k, l in enumerate(lines[:i]))


def _ix_look(m, width: int) -> tuple:
    """(size of the text in %, space at its left, at its right) of a list; width: that of the text, in twentieths of a point."""
    size, w = min(200, max(50, int(m.group(4) or 100))), min(100, max(20, int(m.group(5) or 100)))
    free = width * (100 - w) // 100
    left = free // 2 if m.group(6) == "center" else free if m.group(6) == "right" else 0
    return size, left, free - left


def _ix_family(m) -> str:
    return "TOC" if m.group(1) == "contents" else "TableofFigures"


def _ix_sized(xml: str, size: int) -> str:
    """The same paragraph with its text in this size (half points)."""
    def put(m):
        rp = m.group(1) or ""
        k = re.search(r"<w:(?:u|bdr|shd|vertAlign)\b", rp)
        at = k.start() if k else len(rp)
        return f'<w:r><w:rPr>{rp[:at]}<w:sz w:val="{size}"/>{rp[at:]}</w:rPr>'
    return re.sub(r"<w:r>(?:<w:rPr>(.*?)</w:rPr>)?", put, xml)


def _index(ix: dict, m, own: bool, pages: dict | None, width: int = 9298, hs: int = 22, looks: dict | None = None) -> list:
    """The contents, or the list of the figures or of the tables. pages: {id: page} as PaperShelf counts them, until Word counts its own; None: no page numbers.
    width: that of the text here; hs: the size of the text; looks: {family: (look, width)} already in the styles of Word."""
    look = size, left, right = _ix_look(m, width)
    side = f'<w:ind w:left="{left}"/>' if left else ""
    if m.group(1) == "list of abbreviations":
        A = ix.get("abbr") or []
        name = [] if own or not A else [f'<w:p><w:pPr><w:pStyle w:val="IndexTitle"/><w:keepNext/>{side}</w:pPr>{_leaf(doclinks.IX_NAME[m.group(1)], {})}</w:p>']
        col = 17 * size
        sized = (lambda x: _ix_sized(x, round(hs * size / 100))) if size != 100 else (lambda x: x)
        ind = f'<w:ind w:left="{left + col}"' + (f' w:right="{right}"' if right else "") + f' w:hanging="{col}"/>'
        return name + [sized(f'<w:p><w:pPr><w:tabs><w:tab w:val="left" w:pos="{left + col}"/></w:tabs><w:spacing w:after="40"/>{ind}<w:jc w:val="left"/></w:pPr>{_leaf(a, {"b": ""})}<w:r><w:tab/></w:r>{_leaf(b, {})}</w:p>') for a, b in A]
    E, toc = doclinks.entries(ix, m), m.group(1) == "contents"
    if not E:
        return []
    run = lambda t, b=False: _leaf(t, {"b": ""} if b else {})
    mark = lambda t: f'<w:r><w:fldChar w:fldCharType="{t}"/></w:r>'
    out = [] if own else [f'<w:p><w:pPr><w:pStyle w:val="IndexTitle"/><w:keepNext/>{side}</w:pPr>{run(doclinks.IX_NAME[m.group(1)])}</w:p>']
    first, field = ix["top"], toc and (not m.group(3) or (doclinks.unquote(m.group(3)).strip() == doclinks.NO_NAMES and not ix["heads"]))          # with some tabs left out it is a list of links: Word would put all the headings again
    no_num = "" if pages is not None else " \\n"          # not inside the f-string: Python 3.10 and 3.11 don't take a backslash there
    base, was = (looks or {}).get(_ix_family(m), ((100, 0, 0), width))
    for k, (x, lvl, label, text) in enumerate(E):
        num = "" if pages is None else "<w:r><w:tab/></w:r>" + _fld(f"PAGEREF {_W['marks'][x]} \\h", run(str(pages.get(x) or "")))
        body = f'<w:hyperlink w:anchor="{_W["marks"][x]}" w:history="1">' + (run(label + ".", True) + run(" " + text if text else "") if label else run(text)) + num + "</w:hyperlink>"
        if field and k == 0:          # a table of contents of Word: it can be updated there
            body = mark("begin") + f'<w:r><w:instrText xml:space="preserve"> TOC \\o "{first}-{min(4, first + int(m.group(2) or 3) - 1)}" \\h \\z{no_num} </w:instrText></w:r>' + mark("separate") + body
        if field and k == len(E) - 1:
            body += mark("end")
        here = ""
        if (look, width) != (base, was):          # not as in the style
            old, new = was - base[2], width - right
            here = ((f'<w:tabs><w:tab w:val="clear" w:pos="{old}"/><w:tab w:val="right" w:leader="dot" w:pos="{new}"/></w:tabs>' if old != new else "")
                    + f'<w:ind w:left="{left + 240 * size // 100 * lvl}" w:right="{567 + right}"/>')
            body = _ix_sized(body, round(hs * size / 100)) if size != base[0] else body
        out.append(f'<w:p><w:pPr><w:pStyle w:val="{f"TOC{lvl + 1}" if toc else "TableofFigures"}"/>{here}</w:pPr>{body}</w:p>')
    return out


def docx_bytes(md: str, title: str = "", images: dict | None = None, word: dict | None = None, opts: dict | None = None) -> bytes:
    """opts: cites 'link' (each citation jumps to its reference) | 'zotero' (Zotero fields) | 'text'; pages (page numbers), lines (line numbers), double (double spacing), lay (the layout of the document),
    fmt (a funder's page format: it wins over the paper, margins, font, size and spacing of lay)."""
    images = images or {}
    opts = opts or {}
    rev = opts.get("review") or {}          # saved for review (review.py): {mode, comments, authors, date}
    review.begin(rev.get("comments") or [])
    notes = review.comment_parts(rev["comments"]) if rev.get("comments") else {}
    _W.clear()
    _W.update(word or {}, mode=opts.get("cites") or "link", mathml=opts.get("math") if isinstance(opts.get("math"), dict) else {})
    if "$" in title:
        title, more = math_out(title, base=len(_W.get("maths") or []))
        _W["maths"] = (_W.get("maths") or []) + more
    lines = md.split("\n")
    if lines and lines[0].startswith("# "):
        lines = lines[1:]
    if opts.get("fmt") and title:          # funder formats: the text's own title line is not written twice
        k = next((j for j, l in enumerate(lines) if l.strip()), None)
        if k is not None and review.final(lines[k]).strip() == f"# {title}".strip():
            lines = lines[k + 1:]
    lines, tabs = doclinks.untab(lines)
    ix = doclinks.index(lines, _W.get("groups"), title=False, tabs=tabs)
    ix["top"] = min([min(4, len(m.group(1))) for i, l in enumerate(lines) if i in ix["at"] and i not in ix["own"] for m in [re.match(r"^(#{1,6})\s", l)] if m] or [1])          # the main headings
    _W.update(links=[], marks={x: f"_PS{k}" for k, x in enumerate(ix["at"].values(), 1)})
    if "<!-- list of abbreviations" in md:
        ix["abbr"] = doclinks.abbreviations(lines, _W.get("groups"), ix["code"])
    lines = doclinks.link_lines(lines, ix, lambda to, words: _W["links"].append(to) or f"\u2066{len(_W['links']) - 1}\u2066{words}\u2069", auto=(opts.get("lay") or {}).get("lnk") != "off")
    has_ix = any(doclinks.IX_RE.match(l) for l in lines)
    G = opts.get("fmt") or {}        # a funder's page format (grant proposals): paper, margins in mm, font, size
    lay = clean_layout(opts.get("lay"))
    mm = {"margins": [lay["margin"]] * 4} if lay.get("margin") and not G else G
    letter = (G or lay).get("paper") == "letter"
    room = int(((215.9 if letter else 210) - sum((mm["margins"][1], mm["margins"][3]))) * 36000) if mm.get("margins") else 5_400_000
    dflt = lay.get("align") or ""
    look = "grid" if G else lay.get("tbl") or ""
    hs = int(round(float((G or lay).get("pt") or 11) * 2))          # the size of the text, in half points
    par = 80 if G else round({"no": 0, "s": 4, "l": 15}.get(lay.get("psp"), 10) * hs)          # the space after a paragraph: as in Preview, 1 em

    def spaced(xml, kind, k):          # line k, written as a paragraph: how close it is to the one after it, as in Preview
        nxt = lines[k + 1] if k + 1 < len(lines) else ""
        if not nxt.strip() or BOX_OPEN.match(nxt) or BOX_CLOSE.match(nxt) or BREAK_RE.match(nxt) or LAND_RE.match(nxt) or nxt in (PAGE_BREAK, NEW_NUMBERS):
            return xml
        item = bool(re.match(r"^\s*([-*+]|\d+[.)])\s", nxt))
        if kind == "li":
            return _after(xml, 40) if item else xml
        if kind == "q":
            return _after(xml, 0) if nxt.startswith(">") else xml
        return xml if item or _BLOCK.match(nxt) or RULE_RE.match(nxt) or nxt.lstrip().startswith("```") or IMG_RE.search(nxt) or (
            "|" in nxt and k + 2 < len(lines) and "|" in lines[k + 2] and SEP_RE.match(lines[k + 2])) else _after(xml, 0)
    body, media, i = [], [], 0
    empty = 0          # how many empty lines in a row
    al, run, brk = dflt, False, False          # the alignment of the paragraph being written, whether we are inside one, a page break to come
    conts = cont_lines(lines)
    boxes, box = box_lines(lines), None          # box: the one being written: (what it looks like, where it begins in body, whether it starts a page)
    twips = 11906 - 2 * 1304 if not mm else room // 635
    if letter and not mm:
        twips = 12240 - 2 * 1304

    first_pn = (opts.get("pn") or "1", int(opts.get("start") or 1))          # the numbers of the first pages: they may go on from another file
    lands, flat = land_lines(lines), False          # flat: we are on a landscape page, where there is more room
    high = 15840 if letter else 16838
    wide = high - (int(round(sum((mm.get("margins") or [25.4, 23, 25.4, 23])[0:3:2]) * 56.693)) if mm else 2880)          # the width of the text there: the height of a page without its margins
    upright, wide = (twips, room), (wide, wide * 635)

    def box_end():
        nonlocal box
        spec, at, new_page = box
        inner, body[at:], box = body[at:], [], None
        xml = _box(spec, inner, twips)
        body.append(_break_before(xml) if new_page is True else xml)
    ix_looks = {}          # the first list of each kind gives its size and its place to the style of Word: they stay when Word makes the list again
    for l in lines:
        im = doclinks.IX_RE.match(l)
        if im and im.group(1) != "list of abbreviations":
            ix_looks.setdefault(_ix_family(im), (_ix_look(im, twips), twips))
    stay = []          # the captions next to a picture or a table: (place in body, whether it is of a table)
    rooms = {}          # and the width of the text there
    pics = {}          # place in body of a picture: its width, in % of the text

    def marked(k, at):          # line k, written as body[at]: a heading or a caption that something can go to
        if k in ix["own"]:
            body[at] = re.sub(r'w:val="Heading\d"', 'w:val="IndexTitle"', body[at], count=1)
        elif k in ix["at"] and body[at].startswith("<w:p>"):
            body[at] = _bookmark(body[at], _W["marks"][ix["at"][k]], 100000 + at)
            if re.match(r"(fig|tab|scheme|box|video|audio|data)-", ix["at"][k]) and "<w:drawing>" not in body[at]:          # a caption stays on the page of its picture or table
                if not box:
                    stay.append((at, ix["at"][k].startswith("tab-")))

    def tab_side(k, t):          # the same for a table, with its caption and its note -> the next place to look at
        fl, wide_, x = t.group(1), int(t.group(2)), body[k].replace(t.group(0), "<w:tbl>", 1)
        cap = lambda j: 0 <= j < len(body) and '<w:pStyle w:val="Caption"' in body[j][:60]
        note = k + 1 < len(body) and '<w:pStyle w:val="TableNote"/>' in body[k + 1][:60]
        if fl == "center":
            body[k] = re.sub(r"<!--side:center:[\d:]+-->", "", body[k])
            return k + 1
        up, down = cap(k - 1) and "<w:keepNext/>" in body[k - 1][:90], not note and cap(k + 1) and "<w:keepNext/>" not in body[k + 1][:90]
        a, b = k - 1 if up else k, k + 2 if note or down else k + 1
        head, tbl = x[:x.index("<w:tbl>")], x[x.index("<w:tbl>"):].removesuffix("<w:p/>")          # head: a page break before it
        tbl = re.sub(r'<w:tblW w:w="\d+" w:type="pct"/>', f'<w:tblW w:w="{wide_}" w:type="dxa"/>', tbl, count=1)
        clean = lambda y: re.sub(r"<w:pageBreakBefore/>|<w:keepNext/>|<w:ind [^>]*/>|<w:jc [^>]*/>", "", y)
        inner = (clean(body[k - 1]) if up else "") + tbl + (clean(body[k + 1]) if note or down else '<w:p><w:pPr><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>')
        new_page = bool(head) or (up and "<w:pageBreakBefore/>" in body[k - 1])
        body[a:b] = [_aside(fl, wide_, inner)]
        k = a + 1
        while k < len(body) and body[k] in ("<w:p/>", "<w:p></w:p>"):          # the empty line after a table is not needed: what follows goes next to it
            del body[k]
        if k >= len(body) or body[k].startswith("<w:tbl>"):
            body.insert(k, "<w:p></w:p>")
        if new_page and body[k].startswith("<w:p>"):
            body[k] = _break_before(body[k])
        return k

    def at_side():          # a picture with the text around it: with its caption, a table at that side; without, it is held by the paragraph after it
        k = 0
        while k < len(body):
            if (t := re.search(r"<w:tbl><!--side:(left|right|center):(\d+):(\d+)-->", body[k])) and body[k].endswith(("</w:tbl>", "</w:tbl><w:p/>")):
                k = tab_side(k, t)
                continue
            m = re.search(r"<!--side:(left|right):(\d+):(\d+)-->", body[k]) if body[k].startswith("<w:p>") else None
            if not m:
                k += 1
                continue
            fl, wide_, no = m.group(1), int(m.group(2)), int(m.group(3))
            cap = lambda j: 0 <= j < len(body) and '<w:pStyle w:val="Caption"' in body[j][:60]
            up, down = cap(k - 1) and "<w:keepNext/>" in body[k - 1][:90], cap(k + 1) and "<w:keepNext/>" not in body[k + 1][:90]
            new_page = "<w:pageBreakBefore/>" in body[k] or (up and "<w:pageBreakBefore/>" in body[k - 1])
            if up or down:
                a, b = (k, k + 2) if down else (k - 1, k + 1)
                clean = lambda x: re.sub(r"<w:pageBreakBefore/>|<w:keepNext/>|<w:ind [^>]*/>|<w:jc [^>]*/>", "", x)
                x = "".join(clean(y) for y in body[a:b])
                x = x.replace("<w:p><w:pPr></w:pPr><w:r><w:drawing>", '<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr><w:r><w:drawing>').replace("<w:p><w:r><w:drawing>", '<w:p><w:pPr><w:spacing w:before="0" w:after="60"/></w:pPr><w:r><w:drawing>')
                body[a:b] = [_aside(fl, wide_, x)]
                k = a + 1
            else:
                j = next((q for q in range(k + 1, len(body)) if body[q] not in ("<w:p/>", "<w:p></w:p>")), None)
                if j is None or not body[j].startswith("<w:p>") or "<w:drawing>" in body[j] or "<w:pageBreakBefore/>" in body[j]:
                    k += 1
                    continue
                body[j] = re.sub(r"^<w:p>(<w:pPr>.*?</w:pPr>)?", lambda y: y.group(0) + f'<w:r><w:t xml:space="preserve">\ue070{no}\ue071</w:t></w:r>', body[j], count=1)
                body[k:j] = []
            if new_page:
                q = k if k < len(body) else len(body) - 1
                if body[q].startswith("<w:p>"):
                    body[q] = _break_before(body[q])

    def tall(at=None):          # the height of a page, in twentieths of a point; at: what is left there for the picture of that line, without its caption
        up_, lo_ = (mm.get("margins") or [25.4, 23, 25.4, 23])[0:3:2]
        h = upright[1] / 635 if flat and at is not None else high - (up_ + lo_) * 56.693
        if at is not None:
            for d in (-1, 1):
                j = at + d
                while 0 <= j < len(lines) and not lines[j].strip():
                    j += d
                if re.match(r"(fig|tab|scheme|box|video|audio|data)-", str(ix["at"].get(j, ""))):
                    h -= (len(lines[j]) * hs * 5 // (twips // 2) + 1) * hs * 11 + 200
                    break
            h -= hs * 14
        return max(h, 3000)

    def together():          # a caption has its own look and is right next to its picture or table, on the same page
        void = lambda x: x.startswith("<w:p") and "<w:t" not in x and "<w:drawing>" not in x and "<w:br" not in x
        shown = lambda j: 0 <= j < len(body) and ((body[j].startswith("<w:tbl>") and "<w:tblpPr" not in body[j][:300] and '<w:bottom w:w="20" w:type="dxa"/>' not in body[j][:1500]) or (body[j].startswith("<w:p>") and "<w:drawing>" in body[j]))

        def look(at, d):
            j = at + d
            while 0 <= j < len(body) and void(body[j]):
                j += d
            return j if shown(j) else None
        for at, tab in reversed(stay):
            up, down = look(at, -1), look(at, 1)
            j = down if down is not None and (tab or up is None) else up
            if j is None:
                continue
            old = re.match(r"^<w:p>(?:<w:pPr>(.*?)</w:pPr>)?", body[at])
            jc = re.search(r"<w:jc [^>]*/>", old.group(1) or "") or re.search(r"^<w:p><w:pPr>.*?(<w:jc [^>]*/>)", body[j]) or re.search(r"<w:tbl><!--side:center:[\d:]+--><w:tblPr><w:tblW [^>]*/>(<w:jc [^>]*/>)", body[j][:900]) or re.search(r"^<w:tbl><w:tblPr><w:tblW [^>]*/>(<w:jc [^>]*/>)<w:tblLayout w:type=\"fixed\"/><w:tblCellMar><w:left w:w=\"0\"", body[j])
            jc = (jc.group(1) if jc.lastindex else jc.group(0)) if jc else ""
            ind, pc = "", pics.get(j)
            if '"center"' in jc:          # under a picture in the middle: as wide as the text, and in the middle too when it is one line
                jc = jc if len(re.sub(r"<[^>]*>", "", body[at])) < 100 else '<w:jc w:val="left"/>'
            elif pc and pc < 100:          # as wide as its picture
                free = (rooms.get(j, room) - (2 * BOX_PAD * 635 if box else 0)) // 635 * (100 - max(45, pc)) // 100
                ind = f'<w:ind w:left="{free}"/>' if '"right"' in jc else f'<w:ind w:right="{free}"/>'
            brk_ = "<w:pageBreakBefore/>" if "<w:pageBreakBefore/>" in (old.group(1) or "") else ""
            body[at] = f'<w:p><w:pPr><w:pStyle w:val="Caption"/>{"<w:keepNext/>" if j > at else ""}{brk_}{ind}{jc}</w:pPr>' + body[at][old.end():]
            if j < at and body[j].startswith("<w:p>"):
                body[j] = re.sub(r"^<w:p>(<w:pPr>)?", lambda m: "<w:p><w:pPr><w:keepNext/>" + ("" if m.group(1) else "</w:pPr>"), body[j], count=1)
            del body[min(at, j) + 1:max(at, j)]
        at_side()
        gap = round({"no": 4 if G else 10, "l": 30, "xl": 45}.get(lay.get("gap"), 9.5 if G else 19) * hs)          # the space before and after them, as in Preview (links.js: --dx-fg), given to the paragraph next to them (a table has none of its own)

        def widen(k, side, has=0):          # has: the space that is already there
            if 0 <= k < len(body) and body[k] == "<w:p/>":
                body[k] = "<w:p></w:p>"
            if not 0 <= k < len(body) or not body[k].startswith("<w:p>") or shown(k) or '<w:pStyle w:val="Caption"' in body[k]:
                return
            p = body[k] if body[k].startswith("<w:p><w:pPr>") else "<w:p><w:pPr></w:pPr>" + body[k][5:]
            ppr, rest = p[12:].split("</w:pPr>", 1)
            if "<w:pStyle" in ppr:
                return
            sp = re.search(r"<w:spacing [^>]*/>", ppr)
            old, tag = sp.group(0) if sp else "", sp.group(0) if sp else "<w:spacing/>"
            v = re.search(rf' w:{side}="(\d+)"', tag)
            n = max(gap - has, 0)
            tag = tag.replace(v.group(0), f' w:{side}="{n}"') if v else tag.replace("<w:spacing", f'<w:spacing w:{side}="{n}"')
            if old:
                ppr = ppr.replace(old, tag, 1)
            else:
                m = re.search(r"<w:(?:ind|contextualSpacing|jc|rPr)\b", ppr)
                ppr = ppr[:m.start()] + tag + ppr[m.start():] if m else ppr + tag
            body[k] = f"<w:p><w:pPr>{ppr}</w:pPr>{rest}"
        capt = lambda k: 0 <= k < len(body) and '<w:pStyle w:val="Caption"' in body[k][:60]
        for j in [k for k in range(len(body)) if shown(k)]:
            widen(j - 2 if capt(j - 1) and "<w:keepNext/>" in body[j - 1][:80] else j - 1, "after")
            widen(j + 2 if capt(j + 1) and "<w:keepNext/>" not in body[j + 1][:80] else j + 1, "before", 60 if capt(j + 1) and "<w:keepNext/>" not in body[j + 1][:80] else hs * 13 if body[j].startswith("<w:tbl>") else par)          # after a table comes an empty line
    if title:
        body.append(f'<w:p><w:pPr><w:pStyle w:val="Title"/></w:pPr>{_runs(title)}</w:p>')
    drawn = {}          # the pictures among the words: their number -> the run that shows them. In the text there is a mark until the end

    def among(m):
        if m.group(2) not in images:
            return f"[picture: {m.group(1)}]"
        (fl, crop), raw = pic_opt(m.group(4)), images[m.group(2)][1]
        media.append((images[m.group(2)][0], raw))
        n = len(media)
        drawn[n] = _picture(n, f"rIdImg{n}", m.group(1), raw, "", min(100, max(1, int(m.group(3)))) if m.group(3) else 0, room, crop, fl, True)
        return f"\ue070{n}\ue071"
    code = False
    for k, l in enumerate(lines):
        code ^= l.lstrip().startswith("```")
        if not code and "](img:" in l and "{panels:" not in l and (_PIC.sub("", ALIGN_RE.sub(r"\1", review.strip(l))).strip() or len(_PIC.findall(l)) > 1 or re.search(r"\{\d{1,3}% in\b", l)):
            lines[k] = _PIC.sub(among, l)
    while i < len(lines):
        ln = lines[i]
        if ln.lstrip().startswith("```"):
            j = next((k for k in range(i + 1, len(lines)) if lines[k].lstrip().startswith("```")), None)
            if j is not None:
                xml = _code(lines[i + 1:j])
                body.append(_break_before(xml) if brk is True else xml)
                i, brk, run, empty = j + 1, False, False, 0
                continue
        if "|" in ln and i + 1 < len(lines) and SEP_RE.match(lines[i + 1]) and "|" in lines[i + 1]:
            cal = ["d" if re.match(r"^ {3}-+:\s*$", raw) else "c" if c.startswith(":") and c.endswith(":") else "r" if c.endswith(":") else "" for c, raw in zip(_cells(lines[i + 1]), lines[i + 1].strip().strip("|").split("|"))]
            cols, side, tl, j = _table_cols(lines[i + 1]), _table_side(lines[i + 1]), [], i + 2
            while j < len(lines) and lines[j].strip() and "|" in lines[j]:
                tl.append(lines[j])
                j += 1
            last_mid = max([k for k, l in enumerate(tl) if _MID_RE.match(l)] or [-1])   # a second dashed line: the rows above it are header rows too
            rows = [_spans(ln)] + [_spans(l, merge=k < last_mid) for k, l in enumerate(tl) if not _MID_RE.match(l)]
            nhead = 1 + sum(1 for k, l in enumerate(tl) if k < last_mid and not _MID_RE.match(l))
            heights = [_table_row(ln)] + [_table_row(l) for l in tl if not _MID_RE.match(l)]
            i, run, empty = j, False, 0
            tbl = _table(rows, cal, nhead, cols, heights, twips - (2 * BOX_PAD if box else 0), look, hs, side if side == "center" or not box else "")
            body.append(_break_before(tbl) if brk is True else tbl)
            brk = False
            continue
        if BOX_OPEN.match(ln) or BOX_CLOSE.match(ln):
            if boxes.get(i):
                box, brk, run, empty = (boxes[i], len(body), brk), False, False, 0
            elif i in boxes:
                box_end()
                brk, run, empty = False, False, 0
                if i + 1 < len(lines) and not lines[i + 1].strip():          # the empty line that separates the box from the text
                    i += 1
            i += 1
            continue
        if LAND_RE.match(ln):
            if i in lands:
                while body and body[-1] == "<w:p/>":
                    body.pop()
                flat = lands[i] == 0
                twips, room = wide if flat else upright
                body.append(LAND[lands[i]])
                brk = "section"
            i, run, empty = i + 1, False, 0
            continue
        if box and BREAK_RE.match(ln):          # a page break in a box: it goes on, as another box, on the next page
            spec = box[0]
            box_end()
            box, run, empty = (spec, len(body), True), False, 0
            i += 2 if i + 1 < len(lines) and not lines[i + 1].strip() else 1
            continue
        im = doclinks.IX_RE.match(ln)
        if im:
            new = _index(ix, im, any(k < i and not "".join(lines[k + 1:i]).strip() for k in ix["own"]), opts.get("ixpages") or {}, twips - (2 * BOX_PAD if box else 0), hs, ix_looks)
            if brk and new:
                new[0], brk = _break_before(new[0]) if brk is True else new[0], False
            body, run, empty, i = body + new + ["<w:p/>"] * bool(new), False, 0, i + 1
            continue
        pn = PN_RE.match(ln) if not flat else None          # on a landscape page it is only a page break
        if pn and brk is False and _at_top(lines, i):
            first_pn, i, run, empty = (pn.group(1), int(pn.group(2) or first_pn[1])), i + 1, False, 1
            continue
        if ln in (PAGE_BREAK, NEW_NUMBERS) or BREAK_RE.match(ln):             # a new tab on a new page, or a page break in the text: the next paragraph starts the page
            brk, run, empty = brk or True, False, 0
            while body and body[-1] == "<w:p/>":      # an empty line at the foot of a full page would make an empty page
                body.pop()
            if (pn or ln == NEW_NUMBERS) and body:      # other page numbers: what comes before ends its section, and the next one begins on a new page
                body.append(SECTION % (pn.group(1), pn.group(2) or "") if pn else SECTION % ("1", 1))
                brk = "section"
            i += 1
            continue
        empty = 0 if ln.strip() else empty + 1
        if empty == 1 and brk:           # after a page break the first empty line only separates; the others move the text down
            i += 1
            continue
        if i in conts and ln.strip() and not IMG_RE.fullmatch(WIDTH_RE.sub(r"\1", ln.strip())):          # one more line in an item: right under the one before
            at, lvl, n = conts[i]
            if i - 1 == at or i - 1 in conts:
                body[-1] = re.sub(r"^(<w:p><w:pPr>(?:<w:pageBreakBefore/>)?)(<w:ind )", r'\1<w:spacing w:after="0"/>\2', re.sub(r'<w:spacing w:after="40"/>(?=<w:ind )', "", body[-1], count=1))
            body.append(spaced(_cont(WIDTH_RE.sub(r"\1", ln[n:]), lines[at], lvl, al), "li", i))
            run, i = False, i + 1
            continue
        by = re.fullmatch(r"_(.+)_", ln) if len(body) <= 1 and not media else None       # the line with the authors and the date, under the title
        if by:
            body.append(_para(f"*{by.group(1)}*", lay.get("ttl") or ""))
            i += 1
            continue
        eq = _own_line(ln) if "\u2067" in ln else None
        if eq is not None and _W["maths"][eq][3]:          # a numbered formula; the paragraph goes on after it
            x = _equation(eq, twips - (2 * BOX_PAD if box else 0), _W["marks"].get(ix["at"].get(i), ""), 200000 + i)
            x = review.equation(x, ln)
            body.append(_break_before(x) if brk is True else x)
            brk, i = False, i + 1
            continue
        am = ALIGN_RE.match(ln)
        ln = ALIGN_RE.sub(r"\1", ln)
        block = bool(_BLOCK.match(ln))
        if am:
            al, first = am.group(2), not block
            if not ln.strip():           # the mark alone on its line: it aligns the lines below
                i, run = i + 1, True
                continue
        else:
            first = not run and not block
            if first or block:
                al = dflt
        run = bool(ln.strip()) and not block
        if ln.strip() and _NOTED.match(doclinks.plain(ln, _W.get("groups"))):          # "Note. ..." right under a table: small, and next to it
            k = len(body)
            while k and body[k - 1] == "<w:p/>":
                k -= 1
            if k and body[k - 1].endswith("</w:tbl><w:p/>"):
                del body[k:]
                body[-1] = body[-1].removesuffix("<w:p/>")
                mid = re.search(r"<w:tbl><!--side:center:\d+:(\d+)-->", body[-1])
                body.append('<w:p><w:pPr><w:pStyle w:val="TableNote"/>' + (f'<w:ind w:left="{mid.group(1)}" w:right="{mid.group(1)}"/>' if mid else "") + f'</w:pPr>{_runs(ln.strip())}</w:p>')
                marked(i, len(body) - 1)
                i, empty = i + 1, 0
                continue
        pm = PAN_MARK.search(ln) if "{panels:" in ln else None
        bare = review.strip(ln).strip()
        if pm and not IMG_RE.sub("", WIDTH_RE.sub(r"\1", PAN_MARK.sub("", bare))).strip():
            L = [(m.group(1), images.get(m.group(2)), pic_opt(m.group(4))[1]) for m in _PIC.finditer(bare)]
            pc = min(100, max(20, int(pm.group(3)))) if pm.group(3) else 0
            if pc:
                pics[len(body)] = pc
                rooms[len(body)] = room
            wide_ = room // 635 * (pc or 100) // 100
            if (hi := _panels_high(L, pm.group(1), int(pm.group(2) or 0) if (pm.group(2) or "0").isdigit() else pm.group(2), wide_)) > (most := tall(i)):          # with its caption it has to be on one page
                pc = pics[len(body)] = max(20, int((pc or 100) * most / hi))
                rooms[len(body)] = room
            xml = _panels(L, pm.group(1), int(pm.group(2) or 0) if (pm.group(2) or "0").isdigit() else pm.group(2), al, pc, room - (2 * BOX_PAD * 635 if box else 0), lambda p: media.append((p[0], p[1])) or len(media), pm.group(4) or "")
            body.append(xml.removesuffix("</w:p>") + "".join(review.leaf(x, review.val(y)) for x, y in review.TOK.findall(ln)) + "</w:p>")
            marked(i, len(body) - 1)
            if brk:
                body[-1:], brk = ([f'<w:p><w:pPr><w:pageBreakBefore/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/></w:pPr></w:p>', body[-1]] if brk is True else [body[-1]]), False
            i += 1
            continue
        ln = PAN_MARK.sub("", ln)
        more = ""          # the comments and the changes of a picture (review.py): the line has to be only the picture
        if "](img:" in ln and IMG_RE.fullmatch(WIDTH_RE.sub(r"\1", review.strip(ln).strip())):
            more, ln = "".join(review.leaf(x, review.val(y)) for x, y in review.TOK.findall(ln)), review.strip(ln)
        wm = WIDTH_RE.fullmatch(ln.strip())
        fl, crop = pic_opt(wm.group(3)) if wm else ("", None)
        ln = WIDTH_RE.sub(r"\1", ln)
        n0 = len(body)
        m = IMG_RE.fullmatch(ln.strip())
        if m and m.group(2) in images:
            raw = images[m.group(2)][1]
            media.append((images[m.group(2)][0], raw))
            if wm:
                pics[len(body)] = min(100, max(5, int(wm.group(2))))
                rooms[len(body)] = room
            pc, n = min(100, max(5, int(wm.group(2)))) if wm else 0, len(media)
            w_, h_ = img_size(raw)
            w_, h_ = (w_ * crop[2] / 100, h_ * crop[3] / 100) if crop else (w_, h_)
            wide_ = room * pc / 100 if pc else min(room, w_ * 9525)
            if (hi := wide_ * h_ / max(w_, 1) / 635) > (most := tall(i)):          # with its caption it has to be on one page
                pc = pics[len(body)] = max(5, int(wide_ * most / hi * 100 / room))
                rooms[len(body)] = room
            body.append(_picture(n, f"rIdImg{n}", m.group(1), raw, fl or al, pc, room - (2 * BOX_PAD * 635 if box else 0), crop))
            if fl and not box:          # see at_side
                drawn[n] = _picture(n, f"rIdImg{n}", m.group(1), raw, "", pc, room, crop, fl, True)
                body[-1] = body[-1].removesuffix("</w:p>") + f"<!--side:{fl}:{room * pc // 100 // 635}:{n}--></w:p>"
        elif m:
            body.append(f"<w:p>{_runs('[picture: ' + m.group(1) + ']')}</w:p>")
        elif empty == 1:
            pass                     # the line between two paragraphs is not one more empty line: the space after a paragraph is enough
        else:
            kind = "li" if re.match(r"^\s*([-*+]|\d+[.)])\s", ln) else "q" if ln.startswith(">") else "" if block else "p"
            xml = _para(ln, "" if ln.startswith("#") and not am else al, bool(lay.get("indent")) and first)
            body.append(spaced(xml, kind, i) if kind and ln.strip() else xml)
        if more and len(body) > n0:
            body[n0] = body[n0].removesuffix("</w:p>") + more + "</w:p>"
        if len(body) > n0:
            marked(i, n0)
        if brk and len(body) > n0:
            body[n0], brk = _break_before(body[n0]) if brk is True else body[n0], False
        i += 1
    together()
    first_ = lambda k: body[k][:160] if 0 <= k < len(body) else ""
    body = [re.sub(r"^<w:p>(?:<w:pPr>((?:(?!<w:spacing|</w:pPr>).)*)(?:<w:spacing w:before=\"(\d+)\"/>)?((?:(?!<w:spacing|</w:pPr>).)*)</w:pPr>)?</w:p>$",          # an empty line is as tall as a line, no more
                   lambda m: f'<w:p><w:pPr>{m.group(1) or ""}<w:spacing w:before="{m.group(2) or 0}" w:after="0"/>{m.group(3) or ""}</w:pPr></w:p>', "<w:p></w:p>" if x == "<w:p/>" else x)
            if x == "<w:p/>" or x.startswith("<w:p>") else x.replace("</w:tbl><w:p/>", '</w:tbl><w:p><w:pPr><w:spacing w:after="0"/></w:pPr></w:p>') for x in body]
    for k, x in enumerate(body):          # a table stays on the page of its caption and of its note
        if x.startswith("<w:tbl>") and "<w:tblpPr" not in x[:300] and "<w:drawing>" not in x and '<w:bottom w:w="20" w:type="dxa"/>' not in x[:1500]:
            after = '<w:pStyle w:val="TableNote"/>' in first_(k + 1) or ('<w:pStyle w:val="Caption"' in first_(k + 1) and "<w:keepNext/>" not in first_(k + 1))
            if after or ('<w:pStyle w:val="Caption"' in first_(k - 1) and "<w:keepNext/>" in first_(k - 1)):
                body[k] = _keep_rows(x, after, tall(), hs)
    ns = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" '
          f'xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:m="{mathml.NS}"')
    tw = lambda mm: int(round(float(mm) * 56.693))
    pg = '<w:pgSz w:w="12240" w:h="15840"/>' if letter else '<w:pgSz w:w="11906" w:h="16838"/>'
    mt, mr, mb, ml = (mm.get("margins") or [25.4, 23, 25.4, 23])
    mar = (f'<w:pgMar w:top="{tw(mt)}" w:right="{tw(mr)}" w:bottom="{tw(mb)}" w:left="{tw(ml)}" w:header="{tw(min(mt, 12.5) * .6)}" w:footer="{tw(min(mb, 12.5) * .6)}" w:gutter="0"/>' if mm else
           '<w:pgMar w:top="1440" w:right="1304" w:bottom="1440" w:left="1304" w:header="708" w:footer="708" w:gutter="0"/>')
    pn, ln = lay.get("pnum") or "", lay.get("lnum") or "all"
    hf = "head" if pn in ("tc", "tr") else "foot"          # the page number goes in the header or in the footer
    sect = ('<w:sectPr>' + (f'<w:{hf}erReference w:type="default" r:id="rIdFtr"/>' if opts.get("pages") else '') + pg + mar
            + (f'<w:lnNumType w:countBy="{5 if ln.endswith("5") else 1}" w:restart="{"newPage" if ln.startswith("page") else "continuous"}"/>' if opts.get("lines") else '') + '@@</w:sectPr>')
    secs = [m.groups() for x in body if (m := _SEC.fullmatch(x))]
    ends = lambda x: x in LAND or bool(_SEC.fullmatch(x))

    def begin(fmt, start=None):          # the numbers of a section
        a = (f' w:fmt="{_PN_FMT[fmt]}"' if fmt != "1" else "") + (f' w:start="{start}"' if start is not None else "")
        return f"<w:pgNumType{a}/>" if a else ""
    fmt = first_pn[0]
    first = begin(fmt, first_pn[1] if first_pn[1] != 1 or secs or fmt != "1" else None)
    W_, H_ = ("12240", "15840") if letter else ("11906", "16838")
    turned = (sect.replace(pg, f'<w:pgSz w:w="{H_}" w:h="{W_}" w:orient="landscape"/>')          # a page on its side: its margins turn with it
              .replace(mar, re.sub(r'w:top="(\d+)" w:right="(\d+)" w:bottom="(\d+)" w:left="(\d+)"', r'w:top="\4" w:right="\1" w:bottom="\2" w:left="\3"', mar)))
    tab_end = f'<w:p><w:pPr><w:suppressLineNumbers/><w:spacing w:before="0" w:after="0" w:line="20" w:lineRule="exact"/>{sect}</w:pPr></w:p>'
    # no total when Word would count something else: a tab with sections of its own, numbers that go on or that don't begin from 1
    pages = ("" if any(x in body for x in LAND) or first_pn[1] != 1 or any(n != "1" for _f, n in secs) else "SECTIONPAGES") if secs else "NUMPAGES" if first_pn[1] == 1 or opts.get("start", 1) > 1 else ""
    feet = sorted({fmt, *(f for f, _n in secs)}) if pages and lay.get("ptot") else ["1"]          # the total is written as the numbers: a footer for each way
    foot_of = lambda x, f: x.replace('"rIdFtr"', f'"rIdFtr{feet.index(f) or ""}"') if f in feet else x
    # where a section ends: its last paragraph says how its pages are and whether their numbers begin again. Two ends with nothing between them are one
    parts, num, side, k = [], first, False, 0
    while k < len(body):
        if not ends(body[k]):
            parts.append(body[k])
            k += 1
            continue
        was, new, old, some = side, None, fmt, bool(parts) and not parts[-1].startswith("<!-- end -->")
        while k < len(body) and ends(body[k]):
            if m := _SEC.fullmatch(body[k]):
                fmt, new = m.group(1), m.group(2) or new or ""
            else:
                side = body[k] == LAND[0]
            k += 1
        if k == len(body):          # nothing after a landscape page, or after other page numbers: it is the last one
            side, fmt = was, old
            break
        if some:
            parts.append("<!-- end -->" + foot_of(tab_end.replace(sect, turned if was else sect), old).replace("@@", num))
            num = begin(fmt, int(new) if new else None)
        elif new is not None:
            num = begin(fmt, int(new) if new else first_pn[1])
    body = [x.removeprefix("<!-- end -->") for x in parts]
    sect = foot_of(turned if side else sect, fmt).replace("@@", num)
    def draw(x):          # the marks of the pictures among the words become the pictures
        cut = lambda m: "".join(drawn.get(int(p[1:-1]), "") if p[0] == "\ue070" else f'<w:r>{m.group(1) or ""}<w:t xml:space="preserve">{p}</w:t></w:r>' for p in re.split("(\ue070\\d+\ue071)", m.group(2)) if p)
        return re.sub("<w:r>(<w:rPr>(?:(?!</w:rPr>).)*</w:rPr>)?<w:t(?: xml:space=\"preserve\")?>([^<]*\ue070[^<]*)</w:t></w:r>", cut, x) if drawn else x
    inner = _links("".join(body), "" if (opts.get("lay") or {}).get("lnk") == "plain" else LINK_COLOR)
    if "comments" in rev:
        inner = review.finish(inner, rev["comments"], rev["authors"], rev.get("mode") == "color", rev["date"])
    inner = re.sub(r"<!--side:[^>]*-->", "", draw(inner))
    doc = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document {ns}><w:body>{inner}{sect}</w:body></w:document>')
    fnotes = [draw(x) for x in _W.get("notes") or []]
    hue = "" if (opts.get("lay") or {}).get("lnk") == "plain" else LINK_COLOR
    foot = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:footnotes {ns}>'
            '<w:footnote w:type="separator" w:id="-1"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:separator/></w:r></w:p></w:footnote>'
            '<w:footnote w:type="continuationSeparator" w:id="0"><w:p><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr><w:r><w:continuationSeparator/></w:r></w:p></w:footnote>'
            + "".join(f'<w:footnote w:id="{k}"><w:p><w:pPr><w:pStyle w:val="FootnoteText"/></w:pPr><w:r><w:rPr><w:rStyle w:val="FootnoteReference"/></w:rPr><w:footnoteRef/></w:r>'
                      f'<w:r><w:t xml:space="preserve"> </w:t></w:r>{_links(x, hue)}</w:p></w:footnote>' for k, x in enumerate(fnotes, 1)) + "</w:footnotes>") if fnotes else ""
    ns = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"'

    blue, line_ = lay.get("hd") == "blue" and not G, lay.get("hd") == "line" and not G

    tint = f'<w:color w:val="{LINK_COLOR}"/>' if blue else ""

    ix_sz = lambda k: f'<w:rPr><w:sz w:val="{round(hs * k / 100)}"/></w:rPr>' if k != 100 else ""

    def style(sid, name, size, bold=False, italic=False, after=120, before=0, ind=0):
        head = sid.startswith("Heading") or sid == "IndexTitle"          # never alone at the foot of a page
        pre = ("<w:keepNext/><w:keepLines/>" if head else "") + ('<w:pBdr><w:bottom w:val="single" w:sz="6" w:space="2" w:color="BBBBBB"/></w:pBdr>' if line_ and sid in ("Heading1", "IndexTitle") else "")
        jc = '<w:jc w:val="center"/>' if sid == "Title" and lay.get("ttl") and not G else '<w:jc w:val="left"/>' if head else ""
        ind_xml = f'<w:ind w:left="{ind}"/>' if ind else ""
        return (f'<w:style w:type="paragraph" w:styleId="{sid}"><w:name w:val="{name}"/><w:basedOn w:val="Normal"/><w:qFormat/>'
                f'<w:pPr>{pre}<w:spacing w:before="{before}" w:after="{after}"/>{ind_xml}{jc}</w:pPr>'
                f'<w:rPr>{"<w:b/>" if bold else ""}{"<w:i/>" if italic else ""}{tint if head else ""}<w:sz w:val="{size}"/></w:rPr></w:style>')
    fn = re.sub(r"[^A-Za-z0-9 ]", "", (G or lay).get("font") or "Calibri") or "Calibri"
    line = "480" if opts.get("double") else "240" if G else str(int(round(240 * lay["spacing"]))) if lay.get("spacing") else "276"
    sz = lambda k: int(round(k * hs / 22))          # the headings follow the size of the text
    small = lay.get("hd") == "sm"
    edges = "".join(f'<w:{e} w:val="single" w:sz="4" w:space="5" w:color="F3F4F6"/>' for e in ("top", "left", "bottom", "right"))
    above = lambda k: max(0, round(k * hs) - par)          # the space above a heading, with what the paragraph before it leaves
    big = (lambda k: hs + k * 2) if G else None
    styles = (f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles {ns}>'
              f'<w:docDefaults><w:rPrDefault><w:rPr><w:rFonts w:ascii="{fn}" w:hAnsi="{fn}" w:cs="{fn}"/><w:sz w:val="{hs}"/></w:rPr></w:rPrDefault>'
              '<w:pPrDefault><w:pPr><w:spacing w:after="' + str(par) + '" w:line="' + line + '" w:lineRule="auto"/></w:pPr></w:pPrDefault></w:docDefaults>'
              '<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/></w:style>'
              + (style("Title", "Title", big(5), True, after=160) + style("Heading1", "heading 1", big(3), True, before=200, after=80)
                 + style("Heading2", "heading 2", big(1), True, before=160, after=60) + style("Heading3", "heading 3", hs, True, before=120, after=40)
                 + style("Heading4", "heading 4", hs, True, True, before=100, after=40) if G else
                 style("Title", "Title", sz(40), True, after=sz(200)) + style("Heading1", "heading 1", sz(24 if small else 31), True, before=above(19), after=sz(90))
                 + style("Heading2", "heading 2", sz(22 if small else 27), True, before=above(16), after=sz(80)) + style("Heading3", "heading 3", sz(22 if small else 23), True, before=above(14), after=sz(80))
                 + style("Heading4", "heading 4", hs, True, True, before=above(13), after=sz(80)))
              + f'<w:style w:type="paragraph" w:styleId="Quote"><w:name w:val="Quote"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr><w:left w:val="single" w:sz="18" w:space="10" w:color="CCCCCC"/></w:pBdr><w:ind w:left="284"/></w:pPr><w:rPr><w:color w:val="444444"/></w:rPr></w:style>'
              + f'<w:style w:type="paragraph" w:styleId="Code"><w:name w:val="Code"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:pBdr>{edges}</w:pBdr><w:shd w:val="clear" w:color="auto" w:fill="F3F4F6"/><w:spacing w:before="100" w:after="{par + 100}" w:line="252" w:lineRule="auto"/><w:ind w:left="120" w:right="120"/><w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="{int(round(hs * .86))}"/></w:rPr></w:style>'
              + (style("Caption", "caption", hs, after=160) if G or lay.get("cap") == "text" else          # smaller and grey, next to its picture or table; on a grey band
                 '<w:style w:type="paragraph" w:styleId="Caption"><w:name w:val="caption"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr>'
                 + ('<w:shd w:val="clear" w:color="auto" w:fill="EEF1F3"/>' if lay.get("cap") == "band" else "")
                 + f'<w:spacing w:before="60" w:after="{100 if lay.get("cap") == "band" else 60}"/></w:pPr><w:rPr><w:color w:val="50555B"/><w:sz w:val="{int(round(hs * .87))}"/></w:rPr></w:style>')
              + f'<w:style w:type="paragraph" w:styleId="TableNote"><w:name w:val="Table Note"/><w:basedOn w:val="Normal"/><w:qFormat/><w:pPr><w:spacing w:before="60" w:after="{round(19 * hs)}"/></w:pPr><w:rPr><w:sz w:val="{int(round(hs * .83))}"/></w:rPr></w:style>'
              + (style("IndexTitle", "Index Title", big(3) if G else sz(24 if small else 31), True, before=200) + "".join(
                  f'<w:style w:type="paragraph" w:styleId="{sid}"><w:name w:val="{name}"/><w:basedOn w:val="Normal"/><w:next w:val="Normal"/><w:uiPriority w:val="39"/><w:pPr><w:tabs><w:tab w:val="right" w:leader="dot" w:pos="{at - r}"/></w:tabs>'
                  f'<w:spacing w:after="60"/><w:ind w:left="{le + ind * s // 100}" w:right="{567 + r}"/><w:jc w:val="left"/></w:pPr>{ix_sz(s)}</w:style>'
                  for sid, name, ind in [(f"TOC{k}", f"toc {k}", 240 * (k - 1)) for k in range(1, 5)] + [("TableofFigures", "table of figures", 0)] for (s, le, r), at in [ix_looks.get(sid.rstrip("1234"), ((100, 0, 0), twips))]) if has_ix else "")
              + (f'<w:style w:type="paragraph" w:styleId="FootnoteText"><w:name w:val="footnote text"/><w:basedOn w:val="Normal"/><w:pPr><w:spacing w:after="20" w:line="240" w:lineRule="auto"/><w:jc w:val="left"/></w:pPr><w:rPr><w:sz w:val="{int(round(hs * .84))}"/></w:rPr></w:style>'
                 '<w:style w:type="character" w:styleId="FootnoteReference"><w:name w:val="footnote reference"/><w:rPr><w:vertAlign w:val="superscript"/></w:rPr></w:style>' if fnotes else "") + "</w:styles>")
    ct = ('<?xml version="1.0" encoding="UTF-8"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
          '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>'
          '<Default Extension="jpeg" ContentType="image/jpeg"/><Default Extension="png" ContentType="image/png"/><Default Extension="gif" ContentType="image/gif"/><Default Extension="webp" ContentType="image/webp"/>'
          '<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>'
          '<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>'
          + ('<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>')
          + ("".join(f'<Override PartName="/word/{k}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{k}+xml"/>' for k in notes))
          + ('<Override PartName="/word/footnotes.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footnotes+xml"/>' if fnotes else '')
          + "".join(f'<Override PartName="/word/{hf}er{k}.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.{hf}er+xml"/>' for k in range(1, len(feet) + 1) if opts.get("pages")) + '</Types>')
    rels = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/></Relationships>')
    drels = ('<?xml version="1.0" encoding="UTF-8"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
             '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>'
             + "".join(f'<Relationship Id="rIdFtr{k or ""}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{hf}er" Target="{hf}er{k + 1}.xml"/>' for k in range(len(feet)) if opts.get("pages"))
             + "".join(f'<Relationship Id="rIdImg{k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/img{k}.{mt.split("/")[1].replace("jpeg", "jpeg")}"/>' for k, (mt, _) in enumerate(media, 1))
             + "".join(f'<Relationship Id="rIdLnk{k}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/hyperlink" Target="{escape(u, {chr(34): "&quot;"})}" TargetMode="External"/>' for k, u in enumerate(_W["links"]) if u[0] != "#")
             + ('<Relationship Id="rIdFn" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footnotes" Target="footnotes.xml"/>' if fnotes else '')
             + ('<Relationship Id="rIdSet" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>')
             + "".join(f'<Relationship Id="rId_{k}" Type="http://schemas.{"openxmlformats.org/officeDocument/2006" if k == "comments" else "microsoft.com/office/2011"}/relationships/{k}" Target="{k}.xml"/>' for k in notes)
             + '</Relationships>')
    buf = io.BytesIO()
    with zipfile.ZipFile(buf, "w", zipfile.ZIP_DEFLATED) as z:
        z.writestr("[Content_Types].xml", ct)
        z.writestr("_rels/.rels", rels)
        z.writestr("word/document.xml", doc)
        z.writestr("word/styles.xml", styles)
        up = '<w:updateFields w:val="true"/>' if has_ix and opts.get("pages") else ""          # Word asks to update the page numbers of the lists when it opens the file; the space after a paragraph and the one before the next add up
        pr = '<w:footnotePr><w:footnote w:id="-1"/><w:footnote w:id="0"/></w:footnotePr>' if fnotes else ""
        z.writestr("word/settings.xml", f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:settings {ns}>{up}{pr}<w:compat><w:doNotUseHTMLParagraphAutoSpacing/></w:compat></w:settings>')
        for k, x in notes.items():
            z.writestr(f"word/{k}.xml", x)
        if opts.get("pages"):
            field = lambda f: (f'<w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> {f} </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r>'
                               '<w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r>')
            tag = "hdr" if hf == "head" else "ftr"
            for k, f in enumerate(feet, 1):
                z.writestr(f"word/{hf}er{k}.xml", f'<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:{tag} {ns}><w:p><w:pPr><w:jc w:val="{"right" if pn in ("br", "tr") else "center"}"/></w:pPr>'
                           + field("PAGE") + ('<w:r><w:t xml:space="preserve"> / </w:t></w:r>' + field(pages + {"i": " \\* roman", "I": " \\* ROMAN"}.get(f, "")) if lay.get("ptot") and pages else "") + f"</w:p></w:{tag}>")
        z.writestr("word/_rels/document.xml.rels", drels)
        if fnotes:
            z.writestr("word/footnotes.xml", foot)
            z.writestr("word/_rels/footnotes.xml.rels", drels[:drels.index("<Relationship ")] + "".join(re.findall(r'<Relationship Id="rIdLnk[^>]*/>', drels)) + "</Relationships>")
        for k, (mt, raw) in enumerate(media, 1):
            z.writestr(f"word/media/img{k}.{mt.split('/')[1]}", raw)
    return buf.getvalue()


import review  # noqa: E402 - at the end: it reads the rules of this file
