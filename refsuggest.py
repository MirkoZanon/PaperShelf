"""Reference suggestions for a shared document: which papers fit the text right before the cursor.
Pure word matching on this computer (titles, keywords, abstracts weighted by how rare each word is) - nothing is sent anywhere."""
from __future__ import annotations

import math
import re
import unicodedata

STOP = set("""a about above after again against all also am an and any are as at be because been before being below between both but by can could did do
does doing down during each few for from further had has have having he her here hers him his how i if in into is it its itself just me more most my
no nor not now of off on once only or other our out over own same she should so some such than that the their them then there these they this those
through to too under until up very was we were what when where which while who whom why will with would you your thus however using used use based
study studies paper results result show shows shown found find new one two may might also within among across via per et al
although another any around become becomes given likely less least many much often rather several since still therefore three toward towards upon well
whether without yet e.g i.e fig figure table eq section see recent recently previous previously suggest suggests suggested propose proposed provide
provides important different various known example instance particular role effect effects evidence work approach""".split())
TOK = re.compile(r"[^\W\d_][^\W\d_']{2,}", re.U)
CITE = re.compile(r"\[@[^\]\n]*\]?")
# what belongs to the writing tool and not to the sentence
MARKS = re.compile(r"<!--.*?-->|!\[[^\]\n]*\]\([^)\n]*\)(?:\{\d+%[^{}\n]{0,60}\})?|</?u>|=?=?\{/?[a-z]*\}|\{[\d.]+pt\}|\{(?:font|box|panels):[\w %]+\}|(?<=\])\([^)\n]*\)|https?://\S+|\*\*|~~|==|[*`|]|img:[0-9a-f]{16}", re.S)
LEFT = re.compile(r"\[?\b(?:REFS?|CIT|CITE|CITATION|TODO|TBD|XXX+)\d*\b\]?|\?\?+")        # reminders left for a reference to come
PARA = re.compile(r"\n[ \t]*\n")
ABBR = re.compile(r"(?:\b(?:al|e\.g|i\.e|cf|vs|fig|figs|eq|eqs|ref|refs|approx|ca|no|dr|prof|etc|sec)|\b[A-Z])\.$", re.I)
ENDS = re.compile(r"[.!?][\"'”’)\]]*(?=\s+[^\sa-z])|\n")
ENDINGS = ("isations", "izations", "isation", "ization", "ations", "ation", "ments", "ment", "ings", "ing", "ions", "ion", "ives", "ive", "ised", "ized",
           "ises", "izes", "ise", "ize", "ally", "ies", "ely", "ed", "es", "ly", "al", "e", "y", "s")


def _norm(w: str) -> str:
    w = unicodedata.normalize("NFKD", w.lower())
    return "".join(c for c in w if not unicodedata.combining(c))


def _stem(w: str) -> str:
    """encode, encodes, encoded and encoding are the same word here."""
    if w.endswith(("ss", "us", "is")):
        return w
    for e in ENDINGS:
        if w.endswith(e) and len(w) - len(e) >= 4:
            return w[:-len(e)]
    return w[:-1] if len(w) > 3 and w.endswith("s") else w


def clean(text: str) -> str:
    """The words as a reader sees them: no citations, styles, layout marks or REF reminders."""
    t = LEFT.sub(" ", MARKS.sub("", CITE.sub(" ", text or "")))
    t = re.sub(r"^[ \t]*(?:#{1,6}|>|[-+]|\d+[.)])[ \t]+", "", t, flags=re.M)
    return re.sub(r"[ \t]+([.,;:!?])", r"\1", re.sub(r"[ \t]+", " ", re.sub(r"[\[\]]", " ", t))).strip()


def tokens(text: str) -> list:
    """[(stem, word)] of the words that say something."""
    out = []
    for w in TOK.findall(clean(text)):
        w = _norm(w)
        if w not in STOP and len(w) > 2:
            out.append((_stem(w), w))
    return out


def sentences(text: str) -> list:
    out, a = [], 0
    for m in ENDS.finditer(text):
        if m.group() != "\n" and ABBR.search(text[a:m.end()]):
            continue
        out.append(text[a:m.end()].strip())
        a = m.end()
    out.append(text[a:].strip())
    return [s for s in out if re.search(r"\w", s)]


def context(before: str, after: str = "", selected: str = "") -> tuple:
    """(focus, rest) for a cursor between 'before' and 'after'. The focus is the sentence that ends at the cursor (with the one before it when it
    says too little); the rest is what comes earlier in the same paragraph. At the start of a paragraph: its first sentence, or, when the
    paragraph is empty, the end of the one above. A selection of a few words or more is the focus itself."""
    if len(tokens(selected)) >= 3:
        return clean(selected), ""
    m = re.match(r"\w+", after or "")
    if m and re.search(r"\w$", before or ""):          # the cursor is inside a word
        before, after = before + m.group(), after[m.end():]
    paras = PARA.split(before or "")
    here = sentences(clean(paras[-1]))
    if not here:
        here = sentences(clean(PARA.split(after or "")[0]))[:1]
    if not here:
        for p in reversed(paras[:-1]):                  # an empty paragraph: what stands right above it
            here = sentences(clean(p))
            if here:
                break
    if not here:
        return "", ""
    n = 1
    while n < len(here) and n < 3 and len({s for s, _ in tokens(" ".join(here[-n:]))}) < 4:
        n += 1
    return " ".join(here[-n:]), " ".join(here[:-n])


def _bigrams(toks: list) -> set:
    return {(a[0], b[0]) for a, b in zip(toks, toks[1:])}


def rank(text: str, docs: list, limit: int = 6, query: str = "", rest: str = "", loose: bool = False) -> list:
    """docs: [{'id', 'title', 'abs', 'kw'}]. Returns [{'id', 'score', 'why'}] best first. 'text' decides which papers fit, the later words a little
    more than the first ones; 'rest' (the paragraph so far) only helps to order them. 'query' (letters typed after [@) narrows by name.
    'loose': one word in common is enough (a word or two that somebody selected)."""
    q = tokens(text)
    if not q and not query:
        return []
    N = max(len(docs), 1)
    vecs, pairs, df = [], [], {}
    for d in docs:
        v = {}
        pr = {}
        for part, k in ((d.get("title") or "", 3), (d.get("kw") or "", 2), (d.get("abs") or "", 1)):
            ts = tokens(part)
            for w, _ in ts:
                v[w] = v.get(w, 0) + k
            for b in _bigrams(ts):
                pr[b] = max(pr.get(b, 0), k)
        vecs.append(v)
        pairs.append(pr)
        for w in v:
            df[w] = df.get(w, 0) + 1
    focus, said = {}, {}
    for i, (w, full) in enumerate(q):
        focus[w] = max(focus.get(w, 0), 0.6 + 0.4 * (i + 1) / len(q))
        said.setdefault(w, full)
    around = {w for w, _ in tokens(rest)} - set(focus)
    phrases = _bigrams(q)
    qn = (query or "").lower().strip()
    idf = {w: math.log(1 + N / df[w]) for w in df}
    out = []
    for d, v, pr in zip(docs, vecs, pairs):
        why = sorted(((idf[w] * k * v[w] / (v[w] + 1.5), w) for w, k in focus.items() if w in v), reverse=True)
        s = sum(x for x, _ in why)
        phrase = [b for b in phrases if b in pr]
        s += sum(0.5 * (idf[a] + idf[b]) * (1 if pr[(a, b)] >= 2 else 0.6) for a, b in phrase)
        fits = (loose and why) or len(why) >= 2 or (why and v[why[0][1]] >= 3 and df[why[0][1]] <= max(1, N * 0.1))      # one word is enough only if rare and in the title
        name = ((d.get("label") or "") + " " + (d.get("cite") or "") + " " + (d.get("title") or "")).lower()
        if qn:
            if qn not in name:
                continue
            s = s * 0.1 + 100 * (((d.get("label") or "") or (d.get("cite") or "")).lower().startswith(qn))
        elif not fits:
            continue
        s += 0.15 * sum(idf[w] * v[w] / (v[w] + 1.5) for w in around if w in v) * (0.1 if qn else 1)
        out.append({"id": d["id"], "score": round(s, 3), "why": [said[w] for _, w in why[:4]]})
    out.sort(key=lambda r: -r["score"])
    if out and not qn:
        out = [r for r in out if r["score"] >= 0.35 * out[0]["score"]]          # far behind the best one = only common words in common
    return out[:limit]


def fit(before: str, after: str, selected: str, docs: list, query: str = "") -> tuple:
    """(ranked docs, the text they were matched with, 'sentence', 'paragraph', 'selected' or 'before'). When no paper fits the sentence, the paragraph
    up to the cursor is tried. A word or two selected are looked for by themselves; when no paper has them, the text before them is used ('before')."""
    few = 0 < len(tokens(selected)) < 3 and not query
    if few:
        r = rank(clean(selected), docs, len(docs), loose=True)
        if r:
            return r, clean(selected), "selected"
    focus, rest = context(before, after, selected)
    if query:
        return rank(focus, docs, len(docs), query, rest), focus, "sentence"
    r = rank(focus, docs, len(docs), "", rest)
    if not r and rest:
        r = rank(rest + " " + focus, docs, len(docs))
        if r:
            return r, focus, "paragraph"
    return r, focus, "before" if few and r else "sentence"
