"""
refcheck.py - tidy and check the references of the library, on this computer only.

tidy():   ALL-CAPS titles, authors and journal names (a common fault of imported records) -> normal capitals.
missing(): what a copy-editor would query (volume, pages, publisher...), see citations.check_meta.
Nothing here goes online; filling gaps from a DOI is done by the caller, as at import.
"""
from __future__ import annotations

import re

_PARTS = {"van", "von", "der", "den", "de", "del", "della", "di", "da", "dos", "du", "la", "le", "ten", "ter", "bin", "ibn", "al", "el", "y", "af", "zu", "zur", "dal"}
_SMALL = {"of", "and", "the", "in", "for", "on", "a", "an", "to", "with", "at", "by", "from", "or", "de", "la", "des", "und", "et", "für"}
# acronyms and mixed-case words that must survive lower-casing in titles
_KEEP = {"DNA": "DNA", "RNA": "RNA", "MRNA": "mRNA", "MIRNA": "miRNA", "FMRI": "fMRI", "MRI": "MRI", "EEG": "EEG", "MEG": "MEG", "PCR": "PCR", "HIV": "HIV", "AIDS": "AIDS",
         "COVID-19": "COVID-19", "COVID": "COVID", "SARS-COV-2": "SARS-CoV-2", "USA": "USA", "UK": "UK", "EU": "EU", "ATP": "ATP", "GABA": "GABA", "NMDA": "NMDA", "AMPA": "AMPA",
         "PET": "PET", "CT": "CT", "II": "II", "III": "III", "IV": "IV", "UV": "UV", "LED": "LED", "GPS": "GPS", "AI": "AI", "COVID‐19": "COVID-19", "CRISPR": "CRISPR", "ADHD": "ADHD",
         "PTSD": "PTSD", "EMG": "EMG", "ECG": "ECG", "BOLD": "BOLD", "NASA": "NASA", "WHO": "WHO", "ICU": "ICU", "BMI": "BMI", "RCT": "RCT", "I": "I"}


def shouting(s: str, minimum: int = 4) -> bool:
    """True when the text is (almost) all capitals: 'EFFECTS OF SLEEP ON MEMORY'."""
    letters = [c for c in (s or "") if c.isalpha()]
    return len(letters) >= minimum and sum(c.isupper() for c in letters) / len(letters) >= 0.9


def _word(w: str, first: bool) -> str:
    core = re.sub(r"^\W+|\W+$", "", w)
    if core.upper() in _KEEP:
        return w.replace(core, _KEEP[core.upper()], 1)
    if not first and core.lower() in _SMALL:
        return w.lower()
    return re.sub(r"[A-Za-z\u00c0-\u024f]+", lambda m: m.group(0)[:1].upper() + m.group(0)[1:].lower(), w)


def title_case(s: str) -> str:
    """JOURNAL OF NEUROSCIENCE -> Journal of Neuroscience."""
    return " ".join(_word(w, i == 0) for i, w in enumerate(s.split()))


def sentence_case(s: str) -> str:
    """EFFECTS OF SLEEP ON MEMORY: A REVIEW -> Effects of sleep on memory: A review (acronyms kept)."""
    out, start = [], True
    for w in s.split():
        core = re.sub(r"^\W+|\W+$", "", w)
        if core.upper() in _KEEP:
            t = w.replace(core, _KEEP[core.upper()], 1)
        else:
            t = w.lower()
            if start:
                t = re.sub(r"[a-z\u00df-\u00ff]", lambda m: m.group(0).upper(), t, count=1)
        out.append(t)
        start = bool(re.search(r"[:?!.]$", w))
    return " ".join(out)


def name_case(s: str, family: bool = True) -> str:
    """SMITH -> Smith, MCDONALD -> McDonald, O'BRIEN -> O'Brien, VAN DER BERG -> van der Berg, JEAN-PAUL -> Jean-Paul; initials stay capital."""
    words = []
    for i, w in enumerate(s.split()):
        if re.fullmatch(r"(?:[A-Za-z]\.){1,3}|[A-Za-z]\.(?:-[A-Za-z]\.)*", w) or (not family and re.fullmatch(r"[A-Za-z]{1,2}", w)):     # J. R., J.-P., JR
            words.append(w.upper())
            continue
        if i > 0 and w.lower() in _PARTS:
            words.append(w.lower())
            continue
        parts = []
        for seg in re.split(r"([-'\u2019])", w):
            t = seg[:1].upper() + seg[1:].lower() if seg.isalpha() else seg
            t = re.sub(r"^(Mc|Mac(?=[a-z]{4,})|O')([a-z])", lambda m: m.group(1) + m.group(2).upper(), t) if t.startswith(("Mc", "Mac")) and len(t) > 4 else t
            parts.append(t)
        words.append("".join(parts))
    return " ".join(words)


def tidy(meta: dict) -> dict:
    """{'title': new, 'authors': new list, 'journal': new, ...} for the fields that look like ALL CAPS. Empty when nothing needs it."""
    out = {}
    t = (meta.get("title") or "").strip()
    if t and shouting(t, 6):
        out["title"] = sentence_case(t)
    j = (meta.get("journal") or "").strip()
    if j and shouting(j, 5):
        out["journal"] = title_case(j)
    au = meta.get("authors") or []
    new, changed = [], False
    for a in au:
        if isinstance(a, dict):
            fam, giv = (a.get("family") or ""), (a.get("given") or "")
            nf = name_case(fam) if shouting(fam, 2) and len(fam) > 1 else fam
            ng = name_case(giv, False) if giv and shouting(giv, 3) else giv
            if (nf, ng) != (fam, giv):
                changed = True
            new.append({**a, "family": nf, "given": ng})
        else:
            s = str(a)
            n = name_case(s) if shouting(s, 3) else s
            changed = changed or n != s
            new.append(n)
    if changed:
        out["authors"] = new
    return out


def label(meta: dict) -> str:
    au = (meta.get("authors") or [None])[0]
    fam = au.get("family") if isinstance(au, dict) else (str(au).split(",")[0] if au else "")
    return f"{fam or 'Anonymous'} {meta.get('year') or 'n.d.'}"
