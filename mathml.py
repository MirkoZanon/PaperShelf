"""PaperShelf - the formulas of the Word export: from MathML (made by static/maths.js, with KaTeX) to Word's own equations (OMML), that can be changed in Word. Pure Python."""
from __future__ import annotations

import re
import xml.etree.ElementTree as ET
from xml.sax.saxutils import escape, quoteattr

NS = "http://schemas.openxmlformats.org/officeDocument/2006/math"
_NARY = set("∑∏∐∫∬∭∮∯∰⋃⋂⋁⋀⨁⨂⨀⨄⨆")
_INT = set("∫∬∭∮∯∰")
# an accent over a letter: Word wants the combining sign
_ACC = {"^": "\u0302", "ˆ": "\u0302", "~": "\u0303", "˜": "\u0303", "ˉ": "\u0304", "¯": "\u0304", "→": "\u20d7", "⃗": "\u20d7", "˙": "\u0307", "¨": "\u0308", "⃛": "\u20db", "ˇ": "\u030c", "´": "\u0301", "ˊ": "\u0301", "`": "\u0300", "ˋ": "\u0300", "˘": "\u0306", "˚": "\u030a", "←": "\u20d6", "↔": "\u20e1"}
_STOP = set("=<>≤≥≠≈≡∼≃≅∝→⇒⇔↔←∈≪≫+−±,;")          # a sum goes as far as one of these
_SCRIPTS = {"msub", "msup", "msubsup", "munder", "mover", "munderover"}
_NAMED = {"red": "FF0000", "blue": "0000FF", "green": "008000", "orange": "FFA500", "purple": "800080", "gray": "808080", "grey": "808080", "black": "000000", "white": "FFFFFF", "teal": "008080", "brown": "A52A2A", "magenta": "FF00FF", "cyan": "00FFFF"}


def omml(mathml: str, color: str = "", size: str = "") -> str:
    """<m:oMath> of a formula, or '' when it can't be read. color, size: of the text around it (as Word writes them: 1F4E9E, 24)."""
    if not mathml or len(mathml) > 200_000 or "<!" in mathml or "<?" in mathml:
        return ""
    try:
        root = ET.fromstring(mathml)
        inner = _seq(list(root), {"color": color, "size": size})
    except (ET.ParseError, RecursionError, ValueError):
        return ""
    return f"<m:oMath>{inner}</m:oMath>" if inner else ""


def _tag(e) -> str:
    return e.tag.rsplit("}", 1)[-1]


def _flat(items) -> list:
    """The same things without the boxes that only hold them (a group between two brackets stays: it is one thing)."""
    out = []
    for e in items:
        t = _tag(e)
        if t in ("annotation", "annotation-xml"):
            continue
        if t in ("semantics", "mpadded") or (t == "mrow" and not _fenced(e)) or (t == "mstyle" and not e.get("mathcolor")):
            out += _flat(list(e))
        else:
            out.append(e)
    return out


def _fenced(e) -> bool:
    c = list(e)
    if len(c) == 2 and sorted(_tag(x) for x in c) == ["mo", "mtable"]:          # \begin{cases}: a brace on one side only
        return next(x for x in c if _tag(x) == "mo").get("fence") == "true"
    return len(c) >= 2 and all(_tag(x) == "mo" and x.get("fence") == "true" for x in (c[0], c[-1]))


def _text(e) -> str:
    return "".join(e.itertext())


def _run(t: str, fmt: dict, sty: str = "", scr: str = "", nor: bool = False) -> str:
    t = t.replace("\u2061", "").replace("\u200b", "")
    if not t:
        return ""
    pr = "<m:nor/>" if nor else (f'<m:scr m:val="{scr}"/>' if scr else "") + (f'<m:sty m:val="{sty}"/>' if sty else "")
    font = 'w:ascii="Cambria Math" w:hAnsi="Cambria Math"'
    w = f"<w:rFonts {font}/>" + ("<w:i/>" if not nor and sty in ("", "i") else "") + (f'<w:color w:val="{fmt["color"]}"/>' if fmt.get("color") else "") + (f'<w:sz w:val="{fmt["size"]}"/>' if fmt.get("size") else "")
    return f'<m:r>{f"<m:rPr>{pr}</m:rPr>" if pr else ""}<w:rPr>{w}</w:rPr><m:t xml:space="preserve">{escape(t)}</m:t></m:r>'


_VARIANT = {"normal": ("p", ""), "bold": ("b", ""), "italic": ("i", ""), "bold-italic": ("bi", ""), "double-struck": ("p", "double-struck"), "script": ("p", "script"), "bold-script": ("b", "script"), "fraktur": ("p", "fraktur"),
            "bold-fraktur": ("b", "fraktur"), "sans-serif": ("p", "sans-serif"), "bold-sans-serif": ("b", "sans-serif"), "sans-serif-italic": ("i", "sans-serif"), "monospace": ("p", "monospace")}


def _box(items, fmt) -> str:
    return _seq(items if isinstance(items, list) else [items], fmt)


def _op(e) -> str:
    """The sign of an operator that is alone in its box ('' if there is something else)."""
    f = _flat([e])
    return _text(f[0]).strip() if len(f) == 1 and _tag(f[0]) == "mo" else ""


def _seq(items, fmt) -> str:
    L, out, i = _flat(items), [], 0
    while i < len(L):
        e = L[i]
        t = _tag(e)
        kids = list(e)
        base = _op(kids[0]) if t in _SCRIPTS and kids else _text(e).strip() if t == "mo" else ""
        if base in _NARY and base:          # a sum or an integral holds what comes after it
            j = i + 1
            while j < len(L) and not (j > i + 1 and _tag(L[j]) == "mo" and _text(L[j]).strip() in _STOP) and not (_tag(L[j]) == "mo" and _text(L[j]).strip() in _STOP - {"−", "+", "±"}) and not (_tag(L[j]) == "mo" and _text(L[j]) in (")", "]", "}")):
                j += 1
            lo = kids[1] if t in ("msub", "munder", "msubsup", "munderover") else None
            hi = kids[-1] if t in ("msup", "mover", "msubsup", "munderover") else None
            out.append(f'<m:nary><m:naryPr><m:chr m:val="{base}"/><m:limLoc m:val="{"undOvr" if t.startswith("mu") or t == "mover" else "subSup"}"/>'
                       + ("" if lo is not None else '<m:subHide m:val="1"/>') + ("" if hi is not None else '<m:supHide m:val="1"/>')
                       + f"</m:naryPr><m:sub>{_box(lo, fmt) if lo is not None else ''}</m:sub><m:sup>{_box(hi, fmt) if hi is not None else ''}</m:sup><m:e>{_seq(L[i + 1:j], fmt) or _blank()}</m:e></m:nary>")
            i = j
            continue
        fn = "\u2061" in _text(kids[0]) if t in _SCRIPTS and kids else t != "mo" and i + 1 < len(L) and _tag(L[i + 1]) == "mo" and _text(L[i + 1]) == "\u2061"
        if fn:          # sin x, lim f(x): a function and what it is of
            i += 1 if t in _SCRIPTS else 2
            j, deep = i, 0
            while j < len(L):
                s = _text(L[j]) if _tag(L[j]) == "mo" else ""
                deep += (s in ("(", "[", "{")) - (s in (")", "]", "}"))
                if deep < 0 or (not deep and s in _STOP and s):
                    break
                j += 1
                if not deep and not (_tag(L[j - 1]) == "mspace"):
                    break
            # f(x) after "lim" goes with it
            if j < len(L) and j > i and _tag(L[j - 1]) == "mi" and _tag(L[j]) == "mo" and _text(L[j]) == "(":
                while j < len(L):
                    s = _text(L[j]) if _tag(L[j]) == "mo" else ""
                    deep += (s == "(") - (s == ")")
                    j += 1
                    if not deep:
                        break
            if j == i:          # nothing after it, as in the "sin" of sin²
                out.append(_one(e, fmt))
                continue
            out.append(f"<m:func><m:fName>{_one(e, fmt)}</m:fName><m:e>{_seq(L[i:j], fmt) or _blank()}</m:e></m:func>")
            i = j
            continue
        if not (t == "mo" and _text(e) == "\u2061"):
            out.append(_one(e, fmt))
        i += 1
    return "".join(out)


def _blank() -> str:
    return '<m:r><m:t>\u200b</m:t></m:r>'


def _one(e, fmt) -> str:
    t, kids = _tag(e), list(e)
    txt = e.text or ""
    if t == "mi":
        sty, scr = _VARIANT.get(e.get("mathvariant") or "", ("", ""))
        if len(txt.strip()) > 1 and not scr and sty in ("", "p"):          # sin, lim: plain letters
            return _run(txt, fmt, nor=True)
        return _run(txt, fmt, sty, scr)
    if t == "mn":
        return _run(txt, fmt, *_VARIANT.get(e.get("mathvariant") or "normal", ("p", "")))
    if t == "mo":
        return _run(txt, fmt, "p")
    if t in ("mtext", "ms"):
        return _run(_text(e), fmt, nor=True)
    if t == "mspace":
        m = re.match(r"(-?[\d.]+)em", e.get("width") or "")
        w = float(m.group(1)) if m else 0
        return _run("\u2003" * max(1, min(8, round(w))) if w > .7 else "\u2002" if w > .4 else "\u2005" if w > .2 else "\u2009" if w > .1 else "", fmt, "p")
    if t == "mstyle":
        c = (e.get("mathcolor") or "").strip()
        c = c[1:].upper() if re.fullmatch(r"#[0-9a-fA-F]{6}", c) else "".join(x * 2 for x in c[1:]).upper() if re.fullmatch(r"#[0-9a-fA-F]{3}", c) else _NAMED.get(c.lower(), "")
        return _seq(kids, {**fmt, "color": c or fmt.get("color", "")})
    if t == "mfrac":
        bar = '<m:fPr><m:type m:val="noBar"/></m:fPr>' if re.match(r"0(?:\.0*)?(?:px|em|pt)?$", e.get("linethickness") or "") else ""
        return f"<m:f>{bar}<m:num>{_box(kids[0], fmt)}</m:num><m:den>{_box(kids[1], fmt)}</m:den></m:f>"
    if t == "msqrt":
        return f'<m:rad><m:radPr><m:degHide m:val="1"/></m:radPr><m:deg/><m:e>{_seq(kids, fmt)}</m:e></m:rad>'
    if t == "mroot":
        return f"<m:rad><m:deg>{_box(kids[1], fmt)}</m:deg><m:e>{_box(kids[0], fmt)}</m:e></m:rad>"
    if t in ("msub", "msup", "msubsup"):
        b = _box(kids[0], fmt) or _blank()
        if t == "msubsup":
            return f"<m:sSubSup><m:e>{b}</m:e><m:sub>{_box(kids[1], fmt)}</m:sub><m:sup>{_box(kids[2], fmt)}</m:sup></m:sSubSup>"
        k = t[1:].capitalize()
        return f"<m:s{k}><m:e>{b}</m:e><m:{t[1:]}>{_box(kids[1], fmt)}</m:{t[1:]}></m:s{k}>"
    if t in ("munder", "mover"):
        return _over(kids[0], kids[1], t == "mover", e.get("accent") == "true", fmt)
    if t == "munderover":
        return _lim("Upp", _lim("Low", _box(kids[0], fmt), _box(kids[1], fmt)), _box(kids[2], fmt))
    if t == "mrow":          # between two brackets
        if len(kids) == 2 and "mtable" in (_tag(kids[0]), _tag(kids[1])):
            kids = [*kids, ET.Element("mo")] if _tag(kids[0]) == "mo" else [ET.Element("mo"), *kids]
        parts, cur, sep = [], [], ""
        for x in kids[1:-1]:
            if _tag(x) == "mo" and x.get("fence") == "true" and x.get("lspace") and _text(x).strip():
                sep = _text(x).strip()
                parts.append(cur)
                cur = []
            else:
                cur.append(x)
        parts.append(cur)
        ch = lambda x: quoteattr({"⟨": "〈", "⟩": "〉", "∣": "|", "∥": "‖"}.get(_text(x).strip(), _text(x).strip()))
        return (f"<m:d><m:dPr><m:begChr m:val={ch(kids[0])}/>" + (f"<m:sepChr m:val={quoteattr(chr(124) if sep == chr(8739) else sep)}/>" if sep else "") + f"<m:endChr m:val={ch(kids[-1])}/></m:dPr>"
                + "".join(f"<m:e>{_seq(p, fmt) or _blank()}</m:e>" for p in parts) + "</m:d>")
    if t == "mtable":
        return _table(e, fmt)
    if t == "mphantom":
        return f'<m:phant><m:phantPr><m:show m:val="0"/></m:phantPr><m:e>{_seq(kids, fmt)}</m:e></m:phant>'
    if t == "menclose":
        n = (e.get("notation") or "").split()
        pr = "" if "box" in n else "".join(f'<m:hide{s} m:val="1"/>' for s in ("Top", "Bot", "Left", "Right"))
        pr += "".join(f'<m:strike{k} m:val="1"/>' for k, x in (("H", "horizontalstrike"), ("BLTR", "updiagonalstrike"), ("TLBR", "downdiagonalstrike")) if x in n)
        return f"<m:borderBox>{f'<m:borderBoxPr>{pr}</m:borderBoxPr>' if pr else ''}<m:e>{_seq(kids, fmt)}</m:e></m:borderBox>"
    return _seq(kids, fmt) if kids else _run(_text(e), fmt)


def _lim(k: str, base: str, lim: str) -> str:
    return f"<m:lim{k}><m:e>{base or _blank()}</m:e><m:lim>{lim}</m:lim></m:lim{k}>"


def _over(base, mark, up: bool, accent: bool, fmt) -> str:
    s, b = _op(mark), _box(base, fmt) or _blank()
    if s in ("‾", "_", "―", "¯") and (not accent or s != "¯" or len(_text(base)) > 1):
        return f'<m:bar><m:barPr><m:pos m:val="{"top" if up else "bot"}"/></m:barPr><m:e>{b}</m:e></m:bar>'
    if s in ("⏞", "⏟", "⏠", "⏡", "⎴", "⎵"):
        return f'<m:groupChr><m:groupChrPr><m:chr m:val="{s}"/><m:pos m:val="{"top" if up else "bot"}"/><m:vertJc m:val="{"bot" if up else "top"}"/></m:groupChrPr><m:e>{b}</m:e></m:groupChr>'
    if up and accent and s in _ACC:
        return f'<m:acc><m:accPr><m:chr m:val="{_ACC[s]}"/></m:accPr><m:e>{b}</m:e></m:acc>'
    return _lim("Upp" if up else "Low", b, _box(mark, fmt))


def _table(e, fmt) -> str:
    rows = [[c for c in r if _tag(c) == "mtd"] for r in e if _tag(r) == "mtr"]
    al = (e.get("columnalign") or "center").split()
    n = max([len(r) for r in rows] or [1])
    if al[:2] == ["right", "left"] and (e.get("columnspacing") or "").startswith("0em"):          # lines lined up at their "=": & is the place in Word too
        return "<m:eqArr>" + "".join("<m:e>" + '<m:r><m:t>&amp;</m:t></m:r>'.join(_seq(list(c), fmt) for c in r) + "</m:e>" for r in rows) + "</m:eqArr>"
    cols = "".join(f'<m:mc><m:mcPr><m:count m:val="1"/><m:mcJc m:val="{(al + [al[-1]] * n)[k]}"/></m:mcPr></m:mc>' for k in range(n))
    return (f"<m:m><m:mPr><m:mcs>{cols}</m:mcs></m:mPr>"
            + "".join("<m:mr>" + "".join(f"<m:e>{_seq(list(c), fmt) or _blank()}</m:e>" for c in r + [ET.Element('mtd')] * (n - len(r))) + "</m:mr>" for r in rows) + "</m:m>")
