"""PaperShelf - a document saved for review: with its open comments, with its changes marked, or clean (every open suggestion accepted).

`prepare` gives the text to export with some tokens in it: where a comment begins and ends, which words are new and which were removed. The tokens are characters
of the private area that no text has; they never fall inside a mark (**, {red}, a link, a citation), so the exports read the text as before and each one then
draws the tokens in its own way: docexport.py (Word comments and tracked changes, plain text, Markdown) and static/docs.js (PDF: reviewDom).

  \\ue040 n   a comment begins         \\ue041 n   it ends          (n: the number of the comment)
  \\ue042 n   new text begins          \\ue043     it ends          (n: who, a place in `authors`)
  \\ue044 n   removed text begins      \\ue045     it ends
  \\ue046 n   the whole line is new    \\ue047 n   the whole line was removed
The digits of n are \\ue050-\\ue059.
"""
from __future__ import annotations

import difflib
import re
from collections import Counter
from xml.sax.saxutils import escape

import docexport
import doclinks
import sharing

TOK = re.compile("([\ue040-\ue047])([\ue050-\ue059]*)")
_ANY = re.compile("[\ue040-\ue05f]")
_GONE = re.compile("\ue044[\ue050-\ue059]*[^\ue045]*\ue045")
num = lambda n: "".join(chr(0xE050 + int(c)) for c in str(n))
val = lambda s: int("".join(str(ord(c) - 0xE050) for c in s) or 0)


def strip(t: str) -> str:
    return _ANY.sub("", t) if t else t


def final(t: str) -> str:
    """The text without the tokens and without what was removed."""
    return strip(_GONE.sub("", t)) if t else t


# ---- which characters are text and which are marks
_CITE = re.compile(r"\[[^\]\n]{0,60}?-?@[^\]\n]{1,2000}\](?!\()(?:[ \t]*[;,]?[ \t]*\[@[^\]\n]{1,2000}\](?!\())*")
_BARE = re.compile(r"(?<![\w@./\-])@[A-Za-z][A-Za-z0-9]*(?![\w@])")
_PIC = re.compile(r"!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?")
_LINK = re.compile(r"(?<!!)\[([^\]\n]+)\](\([^)\s]+\))")
_MARK = re.compile(r"\{panels:[^{}\n]*\}|</?(?:u|su[bp])>|<br>|==(?:\{(?:green|blue|pink|orange|yellow)\})?|\{(?:red|orange|green|blue|purple|grey|gray)\}|\{/\}|\{[\d.]+pt\}|\{(?:font|box):[\w ]+\}|\{/(?:pt|font|box)\}"
                   r"|\*\*+|~~|`|\u2060|(?<![\w*])\*(?=[^\s*])|(?<=[^\s*])\*(?![\w*])")
_PREFIX = re.compile(r"^(?:>\s?)*(?:#{1,6}\s+|\s*(?:[-*+]|\d+[.)])\s+(?:\{list:\w+\}[ \t]*)?(?:\[[ xX]\]\s+)?|\s+)?(?:\s*\{(?:left|center|right|justify)\}(?: (?![ \t]))?)?")
_EQ = lambda l: bool(l.strip()) and docexport.MATH_RE.fullmatch(l.strip()) is not None and l.strip().startswith("$$")          # a formula on a line of its own
_FIXED = re.compile(r"^<!--.*-->[ \t]*$|^\s*```|^\s*(?:-{3,}|\*{3,})\s*$")
_ROW = re.compile(r"^\s*\|")
_WORDS = [doclinks.REF, doclinks.SEC, doclinks.SUPSEC]          # "Fig. 1" is one thing: a token inside it would hide it from the links
T, NONE, SP = 0, 1, 2          # a character of the text, of a mark, a space
_SEP = lambda l: "|" in l and bool(docexport.SEP_RE.match(l))


def _atoms(line: str) -> list:
    """[(from, to, kind)]: what stays in one piece. kind: math, cite, pic, url, or mark (not text)."""
    out, taken = [], [False] * len(line)

    def put(a, b, k):
        if b > a and not any(taken[a:b]):
            out.append((a, b, k))
            taken[a:b] = [True] * (b - a)
    for m in docexport.NOTE_RE.finditer(line) if "^[" in line else ():          # a footnote is one piece: its number in the text, its words at the foot
        put(m.start(), m.end(), "note")
    for m in docexport._MATH_OR_CODE.finditer(line) if "$" in line else ():
        if m.group(0)[0] == "$":
            put(m.start(), m.end(), "math")
    for m in _PIC.finditer(line):
        put(m.start(), m.end(), "pic")
    for m in _CITE.finditer(line):
        if m.group(0)[1:].lstrip().startswith(("@", "-@")) or "@" in m.group(0):
            put(m.start(), m.end(), "cite")
    for m in _LINK.finditer(line):
        put(m.start(), m.start() + 1, "mark")
        put(m.end(1), m.end(), "mark")
    for m in list(doclinks.URL.finditer(line)) + list(doclinks.DOI.finditer(line)):
        put(m.start(), m.end(), "url")
    for m in _BARE.finditer(line):
        put(m.start(), m.end(), "cite")
    for m in _MARK.finditer(line):
        put(m.start(), m.end(), "mark")
    return sorted(out)


def _mask(line: str, sep: bool = False, code: bool = False) -> tuple:
    """(the kind of each character, [(from, to)] that a comment takes whole)."""
    n = len(line)
    if code and not re.match(r"^\s*```", line):
        return [SP if c.isspace() else T for c in line], []
    if not line.strip() or sep or _FIXED.match(line) or docexport.TAB_LINE.match(line):
        return [NONE] * n, []
    kind = [SP if c.isspace() else T for c in line]
    pre = _PREFIX.match(line).end()
    kind[:pre] = [NONE] * pre
    if _ROW.match(line):
        for m in re.finditer(r"(?<!\\)\|", line):
            kind[m.start()] = NONE
        for m in re.finditer(r"(?<=\|)[ \t]+|[ \t]+(?=\|)", line):
            kind[m.start():m.end()] = [NONE] * len(m.group(0))
        k = len(line.rstrip())
        kind[k:] = [NONE] * (n - k)
    whole = []
    for a, b, k in _atoms(line):
        if k == "mark":
            kind[a:b] = [NONE] * (b - a)
        elif k == "pic":          # only its end: a line with a picture has to begin with it
            kind[a:b] = [NONE] * (b - a)
            kind[b - 1] = 3
        else:
            whole.append((a, b))
    m = doclinks.CAP.match(line[pre:])
    if m:
        whole.append((pre, pre + len(line[pre:pre + m.end()].rstrip())))
    for rx in _WORDS:
        whole += [m.span() for m in rx.finditer(line)]
    return kind, whole


# ---- the changes between two texts. A character is [char, its place in the text as it is now (or None), who]
def _units(line: list) -> list:
    """The pieces that are compared: [(text, is a mark, characters)]."""
    s = "".join(c[0] for c in line)
    out, pos = [], 0

    def words(a, b):
        for m in re.finditer(r"\w+(?:['\u2019]\w+)?|\s+|.", s[a:b], re.S):
            out.append((m.group(0), "", line[a + m.start():a + m.end()]))
    for a, b, k in _atoms(s):
        words(pos, a)
        out.append((s[a:b], k, line[a:b]))
        pos = b
    words(pos, len(s))
    return out


def _one(new: list, old: list = ()):
    """Who made a change: one person for the whole of it, the one who wrote most of it."""
    n = Counter(c[2] for c in new if c[2] is not None) or Counter(c[2] for c in old if c[2] is not None)
    return n.most_common(1)[0][0] if n else None


def _inline(a: list, b: list, cited) -> list:
    """Two versions of a line in one: [[char, src, who, state]]; state '' | 'i' (new) | 'd' (removed). The marks are those of the new one."""
    A, B = _units(a), _units(b)
    ops = [list(o) for o in difflib.SequenceMatcher(None, [u[0] for u in A], [u[0] for u in B], autojunk=False).get_opcodes()]
    # a space or a comma alone between two changes belongs to them: whole phrases are easier to read
    joined = []
    for o in ops:
        joined.append(o)
        while len(joined) >= 3 and joined[-2][0] == "equal" and joined[-1][0] != "equal" and joined[-3][0] != "equal" and not any(u[1] for u in A[joined[-2][1]:joined[-2][2]]) \
                and not re.search(r"\w", "".join(u[0] for u in A[joined[-2][1]:joined[-2][2]])) and joined[-3][0] == joined[-1][0] == "replace":
            z, _e, y = joined.pop(), joined.pop(), joined.pop()
            joined.append(["replace", y[1], z[2], y[3], z[4]])
    out = []
    for tag, a0, a1, b0, b1 in joined:
        if tag == "equal":
            for (_t, _k, ca), (_t2, _k2, cb) in zip(A[a0:a1], B[b0:b1]):
                out += [[y[0], y[1] if y[1] is not None else x[1], y[2], ""] for x, y in zip(ca, cb)]
            continue
        w = _one([c for u in B[b0:b1] for c in u[2]], [c for u in A[a0:a1] for c in u[2]])
        for t, k, cs in A[a0:a1]:
            if k == "mark" or k == "pic":
                continue
            if k == "cite":          # as it was written then: it is not in the references any more
                out += [[c, cs[0][1], w, "d"] for c in cited(t)]
            else:
                out += [[c[0], c[1], w, "d"] for c in cs]
        for _t, k, cs in B[b0:b1]:
            out += [[c[0], c[1], w, "" if k == "mark" else "i"] for c in cs]
    return out


def _lines(chars: list) -> list:
    out = [[]]
    for c in chars:
        if c[0] == "\n":
            out.append([])
        else:
            out[-1].append(c)
    return out


_str = lambda line: "".join(c[0] for c in line)


def _blocks(lines: list) -> list:
    """A line, or the lines of a whole table: [(kind, lines)]; kind: line, table, fixed (marks of the layout, never shown as a change), blank."""
    out, i, code = [], 0, False
    S = [_str(l) for l in lines]
    while i < len(lines):
        s = S[i]
        if re.match(r"^\s*```", s):
            code = not code
        if not code and "|" in s and i + 1 < len(S) and _SEP(S[i + 1]):
            j = i + 2
            while j < len(S) and S[j].strip() and "|" in S[j]:
                j += 1
            out.append(("table", lines[i:j]))
            i = j
            continue
        out.append(("code" if code and not re.match(r"^\s*```", s) else "blank" if not s.strip() else "fixed" if _FIXED.match(s) else "line", [lines[i]]))
        i += 1
    return out


def _like(a: str, b: str) -> float:
    a, b = re.findall(r"\w+|[^\w\s]", a.lower()), re.findall(r"\w+|[^\w\s]", b.lower())
    if not a or not b:
        return 0.0
    m = difflib.SequenceMatcher(None, a, b, autojunk=False)
    return m.ratio() if m.quick_ratio() > .3 else 0.0


def _pairs(A: list, B: list, score) -> list:
    """The pieces of A and of B that are the same one, changed: [(i, j)], in order."""
    n, m = len(A), len(B)
    if n * m > 6000:          # too many to compare: one after the other
        return [(k, k) for k in range(min(n, m)) if score(A[k], B[k]) > .3]
    W = [[score(a, b) for b in B] for a in A]
    best = [[0.0] * (m + 1) for _ in range(n + 1)]
    for i in range(n - 1, -1, -1):
        for j in range(m - 1, -1, -1):
            best[i][j] = max(best[i + 1][j], best[i][j + 1], (W[i][j] + best[i + 1][j + 1]) if W[i][j] > .3 else 0)
    out, i, j = [], 0, 0
    while i < n and j < m:
        if W[i][j] > .3 and best[i][j] == W[i][j] + best[i + 1][j + 1]:
            out.append((i, j))
            i, j = i + 1, j + 1
        elif best[i][j] == best[i + 1][j]:
            i += 1
        else:
            j += 1
    return out


def merge(old: list, new: list, cited) -> list:
    """The two texts in one: [(flag, [[char, src, who, state]])], a line each; flag: '' | 'i' (a new line) | 'd' (a removed one)."""
    A, B, out = _blocks(_lines(old)), _blocks(_lines(new)), []
    same = lambda l: ("", [[*c, ""] for c in l])
    text = lambda b: "\n".join(_str(l).rstrip() if b[0] != "table" else _str(l) for l in b[1])

    def flagged(l, f, code=False):
        if code:          # the lines of a block of code are one paragraph
            return ("", [[c[0], c[1], _one(l), f] for c in l])
        k, w = _PREFIX.match(_str(l)).end(), _one(l)
        l = [[c[0], c[1], w] for c in l]
        if f == "d":
            head, line = [[*c, ""] for c in l[:k]], []
            for t, kind, cs in _units(l[k:]):
                if kind == "cite":
                    line += [[c, cs[0][1], cs[0][2], "d"] for c in cited(t)]
                else:
                    line += [[*c, "" if kind in ("mark", "pic") else "d"] for c in cs]
            return ("d", head + line)
        return ("i", [[*c, "" if i < k else "i"] for i, c in enumerate(l)])

    def blank():
        if out and _str(out[-1][1]).strip():
            out.append(("", []))

    def gone(b):
        if b[0] == "fixed":
            return
        if b[0] == "blank":
            return blank()
        if b[0] == "code" and sum(1 for _f, l in out if re.match(r"^\s*```", _str(l))) % 2:
            out.append(flagged(b[1][0], "d", True))
            return
        if b[0] == "line" and _EQ(_str(b[1][0])):          # a formula is a line by itself, also in the middle of a paragraph
            out.append(flagged(b[1][0], "d"))
            return ""
        item = b[0] == "line" and re.match(r"^\s*(?:[-*+]|\d+[.)])\s", _str(b[1][0]))
        if not (item and out and re.match(r"^\s*(?:[-*+]|\d+[.)])\s", _str(out[-1][1]))):
            blank()
        for k, l in enumerate(b[1]):
            out.append(same(l) if b[0] == "table" and k == 1 else flagged(l, "d"))
        return "item" if item else "block"
    last = ""          # what was removed just before: a paragraph needs an empty line after it

    def put(l):
        nonlocal last
        if last and _str(l[1]).strip() and not (last == "item" and re.match(r"^\s*(?:[-*+]|\d+[.)])\s", _str(l[1]))):
            blank()
        last = ""
        out.append(l)

    def come(b):
        for k, l in enumerate(b[1]):
            put(same(l) if b[0] in ("fixed", "blank") or (b[0] == "table" and k == 1) else flagged(l, "i", b[0] == "code"))

    def row(a, b):          # cell by cell
        cut = lambda l: [k for k, _c in enumerate(l) if l[k][0] == "|" and (k == 0 or l[k - 1][0] != "\\")]
        ca, cb = cut(a), cut(b)
        if len(ca) != len(cb):
            return _inline(a, b, cited)
        res, pa, pb = [], 0, 0
        for x, y in zip(ca + [len(a)], cb + [len(b)]):
            res += _inline(a[pa:x], b[pb:y], cited) + [[*c, ""] for c in b[y:y + 1]]
            pa, pb = x + 1, y + 1
        return res

    def changed(a, b):
        if b[0] == "code":
            return put(("", _inline(a[1][0], b[1][0], cited)))
        if b[0] == "line":
            la, lb = a[1][0], b[1][0]
            ka, kb = _PREFIX.match(_str(la)).end(), _PREFIX.match(_str(lb)).end()
            return put(("", [[*c, ""] for c in lb[:kb]] + _inline(la[ka:], lb[kb:], cited)))
        ra, rb = a[1], b[1]
        put(("", row(ra[0], rb[0])))
        put(same(rb[1]))
        P = _pairs([_str(x) for x in ra[2:]], [_str(x) for x in rb[2:]], lambda x, y: 1.0 if x.rstrip() == y.rstrip() else _like(x, y))
        i = j = 0
        for x, y in P + [(len(ra) - 2, len(rb) - 2)]:
            for k in range(i, x):
                out.append(flagged(ra[2 + k], "d"))
            for k in range(j, y):
                out.append(flagged(rb[2 + k], "i"))
            if x < len(ra) - 2 and y < len(rb) - 2:
                out.append(("", row(ra[2 + x], rb[2 + y])))
            i, j = x + 1, y + 1
    width = lambda b: len(re.findall(r"(?<!\\)\|", _str(b[1][1]).strip()))

    def score(a, b):
        if a[0] != b[0] or a[0] in ("fixed", "blank") or (a[0] == "table" and width(a) != width(b)):
            return 0.0
        x, y = text(a), text(b)
        if x != y and (_EQ(x) or _EQ(y)):          # the old one and the new one, a line each
            return 0.0
        pa, pb = _PIC.search(x), _PIC.search(y)
        if (pa or pb) and not (pa and pb and pa.group(0)[-40:].split("{")[0] == pb.group(0)[-40:].split("{")[0]):
            return 0.0
        return 1.0 if x == y else max(_like(x, y), .31 if a[0] == "table" else 0)
    for tag, a0, a1, b0, b1 in difflib.SequenceMatcher(None, [(b[0], text(b)) for b in A], [(b[0], text(b)) for b in B], autojunk=False).get_opcodes():
        if tag == "equal":
            for a, b in zip(A[a0:a1], B[b0:b1]):
                for la, lb in zip(a[1], b[1]):
                    put(("", [[c[0], c[1] if c[1] is not None else (la[k][1] if k < len(la) else None), c[2], ""] for k, c in enumerate(lb)]))
            continue
        i, j = a0, b0
        for x, y in _pairs(A[a0:a1], B[b0:b1], score) + [(a1 - a0, b1 - b0)]:
            for k in range(i, a0 + x):
                last = gone(A[k]) or last
            for k in range(j, b0 + y):
                come(B[k])
            if a0 + x < a1 and b0 + y < b1:
                changed(A[a0 + x], B[b0 + y])
            i, j = a0 + x + 1, b0 + y + 1
    return out


# ---- the document
def _span(c, at, live):
    """Where a comment is in the text as it is now: [from, to), empty when its words are not there any more."""
    if not c.get("anchor"):
        return (0, 0)
    a, b = at.get(tuple(c["anchor"][0])), at.get(tuple(c["anchor"][1]))
    if b is None and a is None:
        return None
    b = b if b is not None else a
    end = b[0] + (0 if b[1] else 1)
    if c.get("ins"):
        return (end, end)
    start = (a or b)[0]
    return (start, max(start, end))


def accepted(cur: list, sugs: list) -> tuple:
    """The text with the open suggestions accepted -> (characters, the ids of the suggestions that are in it). sugs: [(from, to, new text, who, id)]"""
    out, pos, done = [], 0, set()
    for a, b, rep, who, cid in sorted(sugs, key=lambda s: (s[0], s[1])):
        if a < pos:          # two suggestions for the same words: the first one
            continue
        out += [[*c[:2], None] for c in cur[pos:a]] + [[ch, None, who] for ch in rep]
        pos = b
        done.add(cid)
    return out + [[*c[:2], None] for c in cur[pos:]], done


def prepare(d: dict, names: dict, items: dict, style: str = "", mode: str = "as", since=None, comments: bool = False) -> dict:
    """mode: 'as' (the text as it is), 'clean' (the open suggestions accepted), 'track' and 'color' (the same, with what changed marked: since the version `since`, or only
    the suggestions). -> {text, comments: [{n, tab, name, date, body, quote, sug, gone, replies}], authors, changes}"""
    nodes = sharing.doc_nodes(d)
    cur, at = [], {}
    for i, ch, dead in nodes:
        at[tuple(i)] = (len(cur), dead)
        if not dead:
            cur.append([ch, len(cur), None])
    authors, order = [], {}

    def who(a, n=""):
        nm = names.get(sharing.au_base(a)) or names.get(a) or n or sharing.au_base(a) or "Author"
        if nm not in order:
            order[nm] = len(authors)
            authors.append(nm)
        return order[nm]
    everything = sharing._cm_view(d)["comments"]
    opened = [c for c in everything if not c.get("parent") and c.get("state") == "open"]
    sugs = []
    for c in opened if mode != "as" else []:
        s = _span(c, at, nodes) if c.get("rep") is not None else None
        if s and (c.get("ins") or s[1] > s[0]):
            sugs.append((s[0], s[1], c["rep"], who(c["by"], c.get("name")), c["id"]))
    new, done = accepted(cur, sugs)
    live = {tuple(i): dead for i, _ch, dead in nodes}
    if mode in ("track", "color"):
        by = [i[1] for i, _ch, dead in nodes if not dead]
        if since is None:
            old = [[*c] for c in cur]
            for a, b, _r, w, cid in sugs:
                if cid in done:
                    for k in range(a, b):
                        old[k][2] = w
        else:
            cut = {}          # who took a character away since then
            for a, log in (d.get("ops") or {}).items():
                for op in log:
                    if op["k"] == "d" and op["c"] > since:
                        for c0, a0, n in op["r"]:
                            for k in range(n):
                                cut.setdefault((c0 + k, a0), a)
            old = [[ch, at[tuple(i)][0] if tuple(i) in live and not live[tuple(i)] else None, who(cut[tuple(i)]) if tuple(i) in cut else None]
                   for i, ch, dead in sharing.doc_nodes(d, since) if not dead]
            for a, b, _r, w, cid in sugs:
                if cid in done:
                    for c in old:
                        if c[1] is not None and a <= c[1] < b:
                            c[2] = w
        for c in new:          # who wrote it
            if c[2] is None and c[1] is not None and since is not None:
                c[2] = who(by[c[1]])
        otxt = _str(old)
        cited = docexport.resolve(otxt, items, style)[1]
        lab = docexport.labels(items)
        first = " ".join(f"[@{lab[k]}]" for k in cited)
        L = merge(old, new, lambda t: docexport.resolve(f"{first}\n\n\x1f{t}", items, style)[0].split("\x1f")[-1])
        if mode == "color":
            was, L = L, []
            for k, (f, l) in enumerate(was):
                if f != "d" and not (k and was[k - 1][0] == "d" and not l and L and not L[-1][1]):          # nor the empty line after what was removed
                    L.append((f, [c for c in l if c[3] != "d"]))
    else:
        L = [("", [[*c, ""] for c in l]) for l in _lines(new)]
    shown = []
    if comments:
        for c in opened:
            kids = [r for r in everything if r.get("parent") == c["id"]]
            if c["id"] in done and not c.get("body") and not kids:
                continue          # a suggestion that is in the text already
            s = _span(c, at, nodes) or (0, 0)
            shown.append((s, c, kids))
        shown.sort(key=lambda x: (x[0], x[1].get("created") or ""))
    marks = [(n, s[0], s[1]) for n, (s, _c, _k) in enumerate(shown, 1)]
    text, tabs = _tokens(L, marks, max(0, order.get(names.get(d.get("by"), ""), 0)))
    nm = lambda c: names.get(c["by"]) or c.get("name") or c["by"]
    out = []
    for n, (s, c, kids) in enumerate(shown, 1):
        sug, quote = c.get("rep") is not None and c["id"] not in done, plain(c.get("quote") or "")
        if sug and not c.get("ins"):
            quote = plain(_str(cur[s[0]:s[1]])) or quote
        a = c.get("assign") or {}
        out.append({"n": n, "tab": tabs.get(n, 0), "name": nm(c), "date": c.get("created") or "", "body": c.get("body") or "", "quote": quote,
                    "sug": ("insert" if c.get("ins") else "replace" if c.get("rep") else "delete") if sug else "", "rep": plain(c.get("rep") or "") if sug else "",
                    "gone": bool(c.get("anchor")) and not c.get("ins") and s[0] == s[1] and c["id"] not in done,
                    "task": " ".join(x for x in ("for " + ", ".join(names.get(p, p) for p in a["to"]) if a.get("to") else "", "by " + a["due"] if a.get("due") else "") if x),
                    "replies": [{"name": nm(k), "date": k.get("created") or "", "body": k.get("body") or ""} for k in kids]})
    return {"text": text, "comments": out, "authors": authors or ["Author"], "changes": sum(1 for f, l in L if f or any(c[3] for c in l))}


def plain(t: str) -> str:
    """The words, without the marks; when there are only marks, as it is."""
    p = " ".join(x for x in (re.sub(r"\s+", " ", docexport.plain(l)).strip() for l in t.split("\n") if not docexport.TAB_LINE.match(l)) if x)
    return p or t.strip()


def words(c: dict) -> str:
    """What a comment says, in words: also for a suggestion, a task, and text that is not there any more."""
    q = (c["quote"][:200] + "\u2026") if len(c["quote"]) > 200 else c["quote"]
    out = []
    if c["sug"] == "insert":
        out.append(f"Suggestion: insert \u201c{c['rep']}\u201d")
    elif c["sug"] == "replace":
        out.append(f"Suggestion: replace \u201c{q}\u201d with \u201c{c['rep']}\u201d")
    elif c["sug"]:
        out.append(f"Suggestion: delete \u201c{q}\u201d")
    elif c["gone"] and q:
        out.append(f"About words that are no longer in the text: \u201c{q}\u201d")
    if c["task"]:
        out.append(f"Task {c['task']}")
    return "\n".join(out + ([c["body"]] if c["body"] else []))


def _tokens(L: list, marks: list, owner: int) -> tuple:
    """The lines as text, with the tokens. marks: [(n, from, to)] in the places of the text as it is now. -> (text, {n: its tab})"""
    kinds, S, tab, tabs, code = [], [_str(l) for _f, l in L], [], 0, False
    for i, s in enumerate(S):
        m = docexport.TAB_LINE.match(s)
        if m and i:
            tabs += 1
        tab.append(tabs)
        code ^= bool(re.match(r"^\s*```", s))
        kinds.append(_mask(s, i > 0 and _SEP(s) and "|" in S[i - 1], code))
        if "$" in s and not code:          # the formulas of the old text and of the new one, that here can be next to each other
            for other in "id":
                at = [k for k, c in enumerate(L[i][1]) if c[3] != other]
                for m in docexport._MATH_OR_CODE.finditer("".join(s[k] for k in at)):
                    if m.group(0)[0] == "$":
                        a, b = at[m.start()], at[m.end() - 1] + 1
                        if b - a == m.end() - m.start():
                            kinds[-1][0][a:b] = [T] * (b - a)
                            kinds[-1][1].append((a, b))
    flat = [(i, k) for i, (_f, l) in enumerate(L) for k in range(len(l)) if kinds[i][0][k] in (T, 3)]          # the places a comment can hold on to
    src = {p: L[p[0]][1][p[1]][1] for p in flat}
    known = [p for p in flat if src[p] is not None]
    pics = {}          # a picture is all in its last character
    for i, s in enumerate(S):
        for m in _PIC.finditer(s):
            if kinds[i][0][m.end() - 1:m.end()] == [3]:
                pics[(i, m.end() - 1)] = {c[1] for c in L[i][1][m.start():m.end()] if c[1] is not None}
    ins = {}          # (line, place): [(rank, token)]
    where = {}
    add = lambda i, k, r, t: ins.setdefault((i, k), []).append((r, t))
    for n, a, b in marks:
        inside = [p for p in flat if (a <= src[p] < b if src[p] is not None and p not in pics else p in pics and any(a <= x < b for x in pics[p]))]
        if inside:
            p, q = inside[0], inside[-1]
        else:          # nothing to mark: the word before, or the first one after
            before = [p for p in known if src[p] < max(a, 1)] or known[:1]
            if not before:
                continue
            p = q = max(before, key=lambda x: src[x])
            while p[1] and (p[0], p[1] - 1) in src and kinds[p[0]][0][p[1]] == T:
                p = (p[0], p[1] - 1)
        for x, y in kinds[p[0]][1]:
            if x <= p[1] < y:
                p = (p[0], x)
        for x, y in kinds[q[0]][1]:
            if x <= q[1] < y:
                q = (q[0], y - 1)
        pic = kinds[p[0]][0][p[1]] == 3
        add(p[0], p[1] + (1 if pic else 0), 5 if not pic else 6, "\ue040" + num(n))
        add(q[0], q[1] + 1, 0 if not (pic and p == q) else 7, "\ue041" + num(n))
        where[n] = tab[p[0]]
    for i, (flag, l) in enumerate(L):
        kind, run = kinds[i][0], None
        for k in range(len(l) + 1):
            st = l[k][3] if k < len(l) and kind[k] in (T, SP) else ""
            key = (st, l[k][2] if l[k][2] is not None else owner) if st else None
            if key != run:
                if run:
                    add(i, k, 1, "\ue043" if run[0] == "i" else "\ue045")
                if key:
                    add(i, k, 4, ("\ue042" if st == "i" else "\ue044") + num(key[1]))
                run = key
        if flag:
            ends = [k for k in range(len(l)) if kind[k] != NONE]
            if ends:
                w = next((c[2] for c in l if c[2] is not None), owner)
                add(i, ends[-1] + 1, 9, ("\ue046" if flag == "i" else "\ue047") + num(w))
    out = []
    for i, s in enumerate(S):
        P = sorted(k for j, k in ins if j == i) if ins else []
        t, pos = "", 0
        for k in P:
            t += s[pos:k] + "".join(x for _r, x in sorted(ins[(i, k)], key=lambda x: x[0]))
            pos = k
        out.append(t + s[pos:])
    return "\n".join(out), where


# ---- plain text and Markdown
def written(md: str, comments: list, fmt: str = "txt") -> str:
    """The tokens written out: [C1] where a comment is and the comments in a list at the end; what is new and what was removed between marks."""
    mark = {"\ue042": "<ins>", "\ue043": "</ins>", "\ue044": "<del>", "\ue045": "</del>"} if fmt == "md" else {"\ue042": "{++", "\ue043": "++}", "\ue044": "{--", "\ue045": "--}"}
    md = TOK.sub(lambda m: f"[C{val(m.group(2))}]" if m.group(1) == "\ue041" else mark.get(m.group(1), ""), md)
    if not comments:
        return md
    L = ["", "## Comments" if fmt == "md" else "COMMENTS", ""]
    for c in comments:
        q = c["quote"][:120] + ("\u2026" if len(c["quote"]) > 120 else "")
        q = "" if c["sug"] or c["gone"] or not q else f" on \u201c{q}\u201d"
        say = lambda t, pad: ("  \n" if fmt == "md" else "\n").join(pad + x for x in t.split("\n"))
        bold = "**" if fmt == "md" else ""
        L.append(f"{bold}[C{c['n']}] {c['name']}{bold}, {c['date'][:10]}{q}:" + ("  " if fmt == "md" else ""))
        L.append(say(words(c), "" if fmt == "md" else "    "))
        for r in c["replies"]:
            L += [""] if fmt == "md" else []
            L.append(say(f"{r['name']}, {r['date'][:10]}: {r['body']}", "> " if fmt == "md" else "        "))
        L.append("")
    return md.rstrip("\n") + "\n" + "\n".join(L)


# ---- Word
_BAD = re.compile("[\x00-\x08\x0b\x0c\x0e-\x1f\ufffe\uffff\ud800-\udfff]")
_x = lambda t: escape(_BAD.sub("", t), {'"': "&quot;"})
COLOR = "C00000"          # "New text in color" (docs.js: the same)
_stamp = lambda s: s if re.fullmatch(r"\d{4}-\d\d-\d\dT\d\d:\d\d:\d\dZ", s or "") else "2000-01-01T00:00:00Z"


def leaf(kind: str, n: int) -> str:
    """A token in the XML of a paragraph: a comment is written at once, the changes when the document is complete (`finish`)."""
    ids = _ids.get(n) or []
    if kind == "\ue040":
        return "".join(f'<w:commentRangeStart w:id="{i}"/>' for i in ids)
    if kind == "\ue041":
        return "".join(f'<w:commentRangeEnd w:id="{i}"/><w:r><w:commentReference w:id="{i}"/></w:r>' for i in ids)
    return {"\ue042": f"<!--i{n}-->", "\ue043": "<!--/-->", "\ue044": f"<!--d{n}-->", "\ue045": "<!--/-->", "\ue046": f"<!--pi{n}-->", "\ue047": f"<!--pd{n}-->"}[kind]


_ids: dict = {}          # the comments of the document being written: {n: [the id of the comment, those of its replies]}


def begin(comments: list):
    _ids.clear()
    k = 0
    for c in comments:
        _ids[c["n"]] = list(range(k, k + 1 + len(c["replies"])))
        k += 1 + len(c["replies"])


def _who(authors, n, date):
    return f'w:author="{_x(authors[n] if n < len(authors) else authors[0])}" w:date="{date}"'


def equation(xml: str, line: str) -> str:
    """A numbered formula (a small table: docexport.py) with the tokens of its line."""
    toks = [(k, val(n)) for k, n in TOK.findall(line)]
    if not toks:
        return xml
    pre = "".join(leaf(k, n) for k, n in toks if k == "\ue040")
    post = "".join(leaf(k, n) for k, n in toks if k == "\ue041")
    ch = next(("i" if k in "\ue042\ue046" else "d", n) for k, n in toks if k in "\ue042\ue044\ue046\ue047") if any(k in "\ue042\ue044\ue046\ue047" for k, _n in toks) else None
    cell = xml.index('<w:jc w:val="center"/></w:pPr>') + len('<w:jc w:val="center"/></w:pPr>')
    end = xml.index("</w:p>", cell)
    xml = xml[:cell] + pre + xml[cell:end] + post + xml[end:]
    if ch:
        a, b = xml.index("<w:tr>"), xml.index("</w:tr>")
        row = re.sub(r"(<w:p><w:pPr>.*?</w:pPr>)(.*?)(</w:p>)", lambda m: f"{m.group(1)}<!--{ch[0]}{ch[1]}-->{m.group(2)}<!--/-->{m.group(3)}", xml[a:b], flags=re.S)
        row = row.replace("</w:trPr>", f"<!--r{ch[0]}{ch[1]}--></w:trPr>", 1)
        xml = xml[:a] + row + xml[b:]
        xml = xml.removesuffix("</w:p>") + f"<!--p{ch[0]}{ch[1]}--></w:p>"
    return xml


def table_row(xml: str) -> str:
    """A row of a table that is new or was removed: Word has a mark for it."""
    m = re.search(r"<!--p([id])(\d+)-->", xml)
    if not m:
        return xml
    xml = re.sub(r"<!--p[id]\d+-->", "", xml)
    mark = f"<!--r{m.group(1)}{m.group(2)}-->"
    return xml.replace("</w:trPr>", mark + "</w:trPr>", 1) if xml.startswith("<w:tr><w:trPr>") else xml.replace("<w:tr>", f"<w:tr><w:trPr>{mark}</w:trPr>", 1)


def _tinted(rp: str) -> str:
    rp = re.sub(r"<w:color [^>]*/>", "", rp)
    cut = re.match(r"(?:<w:(?:rFonts|b|i|strike)(?: [^>]*)?/>)*", rp).end()
    return f'{rp[:cut]}<w:color w:val="{COLOR}"/>{rp[cut:]}'


def finish(body: str, comments: list, authors: list, color: bool, date: str) -> str:
    """The tracked changes of Word (or, color: only the color of what is new), and a place for the comments that have none."""
    k = 500000

    def tag(t, n):
        nonlocal k
        k += 1
        return f'w:{t} w:id="{k}" {_who(authors, int(n), date)}'
    if color:
        body = re.sub(r"<!--[pr][id]\d+-->", "", body).replace("<w:trPr></w:trPr>", "")
    else:
        body = re.sub(r"<!--r([id])(\d+)-->", lambda m: f"<{tag('ins' if m.group(1) == 'i' else 'del', m.group(2))}/>", body)

        def para(m):
            p = m.group(0)
            f = re.search(r"<!--p([id])(\d+)-->", p)
            if not f:
                return m.group(0)
            t = "ins" if f.group(1) == "i" else "del"
            mark = lambda: f"<w:rPr><{tag(t, f.group(2))}/></w:rPr>"
            p = re.sub(r"<!--p[id]\d+-->", "", p)
            p = re.sub(r"<!--(?:[id]\d+|/)-->", "", p)          # all of it: also the bullet of a list, or a picture
            p = re.sub(r"^<w:p>(?:<w:pPr>.*?</w:pPr>)?", lambda x: x.group(0) + f"<!--{f.group(1)}{f.group(2)}-->", p, count=1)
            p = re.sub(r"^(<w:p><w:pPr>.*?)</w:pPr>", lambda x: x.group(1) + mark() + "</w:pPr>", p, count=1) if p.startswith("<w:p><w:pPr>") else p.replace("<w:p>", f"<w:p><w:pPr>{mark()}</w:pPr>", 1)
            return p
        body = re.sub(r"(<w:p>(?:(?!</w:p>).)*</w:p>)", para, body, flags=re.S)
    out, st = [], None
    for part in re.split(r"(<!--(?:[id]\d+|/)-->|<m:oMathPara>.*?</m:oMathPara>|<m:oMath>.*?</m:oMath>|<w:r>.*?</w:r>|</w:p>)", body, flags=re.S):
        if part.startswith("<!--"):
            st = None if part == "<!--/-->" else (part[4], part[5:-3])
        elif part == "</w:p>":
            st = None
            out.append(part)
        elif st and part.startswith("<m:"):          # a formula
            if color:
                out.append(re.sub(r"(?<=<w:rPr>)(.*?)(?=</w:rPr>)", lambda m: _tinted(m.group(1)), part, flags=re.S))
            else:
                t = "ins" if st[0] == "i" else "del"
                out.append(f"<{tag(t, st[1])}>{part}</w:{t}>")
        elif st and part.startswith("<w:r>") and "<w:commentReference" not in part:
            if color:
                out.append(re.sub(r"^<w:r>(<w:rPr>(.*?)</w:rPr>)?", lambda m: f"<w:r><w:rPr>{_tinted(m.group(2) or '')}</w:rPr>", part))
            else:
                t = "ins" if st[0] == "i" else "del"
                if t == "del":
                    part = re.sub(r"(</?)w:t(?=[ >])", r"\1w:delText", part).replace("w:instrText", "w:delInstrText")
                out.append(f"<{tag(t, st[1])}>{part}</w:{t}>")
        else:
            out.append(part)
    body = "".join(out)
    for c in comments:          # one that lost its place (its words are not in this file): on the first paragraph
        ids = _ids[c["n"]]
        if all(f'<w:commentRangeStart w:id="{i}"/>' in body and f'<w:commentReference w:id="{i}"/>' in body for i in ids):
            continue
        for i in ids:
            body = re.sub(rf'<w:commentRange(?:Start|End) w:id="{i}"/>|<w:r>(?:<w:rPr>(?:(?!</w:rPr>).)*</w:rPr>)?<w:commentReference w:id="{i}"/></w:r>', "", body)
        body = re.sub(r"<w:p>(<w:pPr>(?:(?!</w:pPr>).)*</w:pPr>)?((?:(?!</w:p>).)*)</w:p>", lambda m: f"<w:p>{m.group(1) or ''}{leaf(chr(0xE040), c['n'])}{m.group(2)}{leaf(chr(0xE041), c['n'])}</w:p>", body, count=1, flags=re.S)
    return body


def comment_parts(comments: list) -> dict:
    """The two files of a .docx with the comments and their replies."""
    ns = ('xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:mc="http://schemas.openxmlformats.org/markup-compatibility/2006" '
          'xmlns:w14="http://schemas.microsoft.com/office/word/2010/wordml" xmlns:w15="http://schemas.microsoft.com/office/word/2012/wordml" mc:Ignorable="w14 w15"')
    out, ext = [], []
    para = lambda i: f"{0x10000000 + i * 16:08X}"

    def one(i, name, date, text, parent=None):
        ini = "".join(w[0] for w in name.split()[:3]).upper()
        L = text.split("\n")
        pid = f' w14:paraId="{para(i)}"'
        ps = "".join(f'<w:p{pid if j == len(L) - 1 else ""}><w:pPr><w:spacing w:after="0" w:line="240" w:lineRule="auto"/></w:pPr>'
                     f'<w:r><w:rPr><w:sz w:val="20"/></w:rPr><w:t xml:space="preserve">{_x(t)}</w:t></w:r></w:p>' for j, t in enumerate(L))
        out.append(f'<w:comment w:id="{i}" w:author="{_x(name)}" w:date="{_stamp(date)}" w:initials="{_x(ini)}">{ps}</w:comment>')
        ext.append(f'<w15:commentEx w15:paraId="{para(i)}"' + (f' w15:paraIdParent="{para(parent)}"' if parent is not None else "") + ' w15:done="0"/>')
    for c in comments:
        ids = _ids[c["n"]]
        one(ids[0], c["name"], c["date"], words(c))
        for i, r in zip(ids[1:], c["replies"]):
            one(i, r["name"], r["date"], r["body"], ids[0])
    head = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>'
    return {"comments": f"{head}<w:comments {ns}>{''.join(out)}</w:comments>", "commentsExtended": f"{head}<w15:commentsEx {ns}>{''.join(ext)}</w15:commentsEx>"}
