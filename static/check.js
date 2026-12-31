/* PaperShelf – "Check before sending": what is easy to miss in a document before it goes to a journal, a funder or a colleague. It only reads the text and says where to look
   (docs.js: checkOpen shows the list and goes to the place). Nothing is sent anywhere. */
'use strict';

const Check = (() => {
  /* the text as it is read, without its marks: {s, at: the place in the source of each letter}. A citation is one \ue010, a formula, an address or a piece of code one \ue011; the footnotes come at the end */
  const MARKS = () => new RegExp('(?<code>```[\\s\\S]*?(?:```|$))|(?<tab><!-- tab: .*? -->)|(?<gone><!--.*?-->|!\\[[^\\]\\n]*\\]\\([^)\\n]*\\)(?:\\{\\d{1,3}%[^{}\\n]{0,60}\\})?)|(?<one>`[^`\\n]+`|https?:\\/\\/\\S+|doi:\\s?10\\.\\S+|(?:' + Maths.SRC
    + '))|(?<cite>\\[[^\\]\\n]{0,60}?-?@[^\\]\\n]+\\](?!\\()|(?<![\\w@.\\-\\/])@[A-Za-z][A-Za-z0-9]*)|(?<note>\\^\\[(?:[^\\[\\]\\n]|\\[[^\\[\\]\\n]*\\])+\\])|\\[(?<link>[^\\]\\n]+)\\]\\([^)\\s]+\\)'
    + '|(?<mark><\\/?(?:u|su[bp])>|\\*\\*|~~|==(?:\\{\\w+\\})?|\\{[^{}\\n]{1,24}\\}|\\u2060|(?<![\\w*])\\*(?=[^\\s*])|(?<=[^\\s*])\\*(?![\\w*]))|(?<br><br>)', 'gu');
  function read(text) {
    const out = [], at = [], notes = [];
    const add = (s, o) => { for (let i = 0; i < s.length; i++) { out.push(s[i]); at.push(o + i); } };
    const go = (src, o) => { let p = 0; for (const m of src.matchAll(MARKS())) {
      const g = m.groups, i = o + m.index; add(src.slice(p, m.index), o + p); p = m.index + m[0].length;
      if (g.code || g.tab || g.br) add('\n', i); else if (g.cite) add('\ue010', i); else if (g.one) add('\ue011', i); else if (g.note) notes.push([g.note.slice(2, -1), i + 2]); else if (g.link) go(g.link, i + 1);
    } add(src.slice(p), o + p); };
    go(text, 0); for (const [n, o] of notes) { add('\n', o); go(n, o); }
    return {s: out.join(''), at};
  }
  /* ---- the abbreviations that everybody knows, or that no journal asks to explain */
  const KNOWN = new Set(('DNA RNA mRNA USA US UK EU UN UNESCO NASA WHO PhD MD MSc BSc MA BA PI PIs DOI URL HTTP HTTPS PDF HTML XML JSON CSV ISBN ISSN ORCID COVID SARS HIV AIDS ANOVA ANCOVA MANOVA SD SE SEM CI AM PM ID IDs IT OK TV CEO ERC MSCA NIH NSF LED CPU GPU RAM USB AI IQ GPS '
    + 'MATLAB SPSS SAS LaTeX IEEE APA ACM CC BY NC ND SA DC AC NA ISO FAQ REF REFS TODO TBD TBC FIXME XXX CRediT GitHub MacOS iOS NOT AND OR').split(' '));
  const ROMAN = /^X{0,3}(?:IX|IV|V?I{0,3})$/, TOKEN = /(?<![\p{L}\p{N}_@#.\-\u2010\u2011])\p{L}[\p{L}\p{N}]{1,9}(?:-\p{N}{1,3})?(?![\p{L}\p{N}_]|\.\p{L})/gu;
  const caps = w => (w.match(/\p{Lu}/gu) || []).length, single = w => /^\p{Lu}{2,}s$/u.test(w) ? w.slice(0, -1) : w;
  const isShort = w => { const n = caps(w), l = (w.match(/\p{L}/gu) || []).length; return n >= 2 && n >= l / 2 && !ROMAN.test(w); };
  function abbreviations({s}) {
    const defs = new Map(), uses = new Map();
    for (const d of Links.abbrIn(s)) if (!defs.has(d.abbr)) defs.set(d.abbr, d);
    let o = 0; for (const l of s.split('\n')) {
      const L = l.match(/\p{L}/gu) || [], loud = L.length > 12 && caps(l) > L.length * .6;      // a title all in capital letters
      if (!loud) for (const m of l.matchAll(TOKEN)) { const w = single(m[0]); if (KNOWN.has(w.replace(/-\p{N}+$/u, '')) || KNOWN.has(m[0]) || !isShort(w)) continue; if (!uses.has(w)) uses.set(w, []); uses.get(w).push([o + m.index, o + m.index + m[0].length]); }
      o += l.length + 1;
    }
    return {defs, uses};
  }
  const cut = (t, n = 60) => t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t;
  const NAMES = {'fig-': 'Figure', 'fig-s': 'Supplementary Figure', 'fig-ed': 'Extended Data Figure', 'tab-': 'Table', 'tab-s': 'Supplementary Table', 'tab-ed': 'Extended Data Table'};
  const nameOf = (g, n) => `${NAMES[g] || (g.startsWith('tab') ? 'Table' : g.startsWith('fig') ? 'Figure' : g.replace(/-.*/, '').replace(/^./, c => c.toUpperCase())) + (NAMES[g] ? '' : ' ' + g.split('-')[1].toUpperCase())}${NAMES[g] || !g.split('-')[1] ? ' ' : ''}${n}`;
  /* o: {caps, ments (links.js), M: the captions by group, numOf(M, x), up(l), refs: Set of the keys that can be cited, ids: Set of the places that a link can go to}
     -> [{sev: 'fix' | 'look', kind, msg, f, t (a place in the text, or null), key, act}] */
  function run(text, o) {
    const out = [], R = read(text), {s, at} = R, src = i => at[Math.min(i, at.length - 1)] ?? 0;
    const put = (sev, kind, msg, f = null, t = f, more = {}) => out.push({sev, kind, msg, f, t, key: kind + '|' + msg, ...more});
    const put2 = (sev, kind, msg, a, b) => put(sev, kind, msg, src(a), src(b - 1) + 1);
    // ---- figures and tables
    const {caps: C, ments: T, M, numOf} = o, has = new Map([...M].map(([k, l]) => [k, new Set(l.map(c => c.n))])), said = new Map(), lost = new Set();
    for (const [, l] of M) if (!o.up(l)) { const i = l.findIndex((c, j) => j && c.n <= l[j - 1].n), c = l[i]; put('fix', 'Numbers', `${nameOf(c.g, c.n)} comes after ${nameOf(c.g, l[i - 1].n)}`, c.f, c.t, {act: 'renum'}); }
    for (const x of T) {
      const k = numOf(M, x), S = has.get(k), to = x.to?.n > x.n && x.to.n - x.n < 60 ? x.to.n : x.n; for (let n = x.n; n <= to; n++) { if (!said.has(k)) said.set(k, new Set()); said.get(k).add(n); }
      if (!S?.has(x.n)) { const m = nameOf(x.g, x.n); if (!lost.has(m)) { lost.add(m); put('fix', 'Figures and tables', `${m} is mentioned, but it has no caption in the document`, x.f, x.t); } }
    }
    for (const m of s.matchAll(/(?<![\p{L}])(?:Figs?\.?|Figures?|Tables?|Tabs?\.|Eqs?\.?|Sections?)[ \u00a0]\?+/gu)) put2('fix', 'Figures and tables', `“${m[0]}” has no number`, m.index, m.index + m[0].length);
    for (const c of C) if (!said.get(numOf(M, c))?.has(c.n)) put('look', 'Figures and tables', `${nameOf(c.g, c.n)} is never mentioned in the text`, c.f, c.t);
    const L = text.split('\n'), O = []; { let p = 0; for (const l of L) { O.push(p); p += l.length + 1; } } const own = new Set(C.map(c => c.l));
    const PIC = /^\s*(?:\{(?:left|center|right|justify)\}\s*)?(?:!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)(?!\{\d{1,3}% in)(?:\{\d{1,3}%[^{}\n]{0,60}\})?\s*)+(?:\{panels:[\w %]+\}\s*)?/, row = i => /^\s*\|/.test(L[i] || ''), pic = i => PIC.test(L[i] || ''), bare = i => pic(i) && !L[i].replace(PIC, '').trim();
    // each caption takes the picture or table next to it: a figure the one above first, a table the one below
    const E = []; let code = false; for (let i = 0; i < L.length; i++) {
      if (/^\s*```/.test(L[i])) { code = !code; E.push({}); continue; } if (code || !L[i].trim()) continue; const c = own.has(O[i]), last = E[E.length - 1];
      if (row(i)) { const a = i; while (row(i + 1)) i++; E.push(i > a ? {tab: true, i: a} : {}); } else if (pic(i)) { if (last?.pic && !last.ok && !c) { if (!bare(i)) last.ok = true; } else E.push({pic: true, i, ok: c || !bare(i)}); if (c) E[E.length - 1].ok = true; } else E.push({cap: c && C.find(x => x.l === O[i]).g});
    }
    E.forEach((e, k) => { if (!e.cap) return; const free = x => x && (x.pic || x.tab) && !x.ok, near = /^tab/.test(e.cap) ? [E[k + 1], E[k - 1]] : [E[k - 1], E[k + 1]], x = near.find(free); if (x) x.ok = true; });
    for (const {pic: P, tab, i, ok} of E) if ((P || tab) && !ok) put('look', 'Figures and tables', tab ? `A table has no caption: “${cut(L[i].replace(/^\s*\||\|\s*$/g, '').replace(/\s*\|\s*/g, ' · ').replace(/\*\*|\{[^{}]*\}/g, '').trim(), 40)}”` : 'A picture has no caption', O[i], O[i] + L[i].length);
    for (const m of text.matchAll(/\{panels:(?:A|a|none) [hv]\w*o\w*(?: \d+%)?( c\w+)?\}/g)) if (!m[1]) put('look', 'Figures and tables', 'A figure has an empty panel: it stays blank in Preview, PDF and Word', m.index, m.index + m[0].length);
    // ---- citations and links
    const noRef = new Set(); for (const m of text.replace(/```[\s\S]*?(?:```|$)|`[^`\n]+`|https?:\/\/\S+/g, x => ' '.repeat(x.length)).matchAll(/\[[^\]\n]{0,60}?-?@[^\]\n]{1,2000}\](?!\()|(?<![\w@.\-/])@[A-Z][A-Za-z]*(?:19|20)\d\d[a-z]?(?!\w)/g)) for (const k of m[0].matchAll(/(?<![\w@.\-/])-?@([A-Za-z][A-Za-z0-9]*)/g)) if (!o.refs.has(k[1]) && !noRef.has(k[1])) { noRef.add(k[1]); put('fix', 'Citations', `${k[1]} is cited, but its paper is not there`, m.index + k.index, m.index + k.index + k[0].length); }
    for (const m of text.matchAll(/\[([^\]\n]+)\]\(#([^)\s]+)\)/g)) if (!o.ids.has(m[2]) && !/^(?:fig|tab)-/.test(m[2])) put('fix', 'Citations', `The link “${cut(m[1], 40)}” goes to a place that is not there any more`, m.index + 1, m.index + 1 + m[1].length);
    // ---- left to write
    for (const m of s.matchAll(/(?<![\p{L}\p{N}])(?:TODO|TBD|TBC|FIXME|XX+|REFS?|lorem ipsum)(?![\p{L}\p{N}])|\?{2,}|_{4,}|[[(](?:refs?|citations?(?: needed)?|cite|add [^\])\n]{1,40}|insert [^\])\n]{1,40}|to be (?:added|completed|defined|written)[^\])\n]{0,40}|\?|\.{3}|…)[\])]/giu)) {
      const w = m[0]; if (/^(?:refs?|xx+)$/i.test(w) && w !== w.toUpperCase()) continue; const a = s.lastIndexOf('\n', m.index) + 1, b = s.indexOf('\n', m.index); put2('fix', 'Left to write', `“${w}” in “${cut(s.slice(Math.max(a, m.index - 25), b < 0 ? s.length : b).trim(), 55)}”`, m.index, m.index + w.length); }
    const H = []; code = false; L.forEach((l, i) => { if (/^\s*```/.test(l)) code = !code; const m = !code && /^(#{1,6})\s+(.*\S)/.exec(l); if (m) H.push([i, m[1].length, m[2].replace(/\*\*|\{[^{}]*\}/g, '')]); });
    H.forEach(([i, lvl, name]) => { let j = i + 1; while (j < L.length && !L[j].trim()) j++; const m = /^(#{1,6})\s/.exec(L[j] || ''); if ((j >= L.length || /^<!-- tab: /.test(L[j]) || (m && m[1].length <= lvl)) && !/^(?:references|bibliography|bibliografia)$/i.test(name.trim())) put('look', 'Left to write', `“${cut(name, 45)}” has nothing under it`, O[i], O[i] + L[i].length); });
    for (const m of s.matchAll(/(?<![\p{L}\p{N}'’\-])(\p{L}{2,})[ \u00a0]+\1(?![\p{L}\p{N}'’\-])/giu)) if (!/^(?:that|had|bla|very|\p{Lu}+)$/u.test(m[1])) put2('look', 'Left to write', `“${m[0].replace(/\s+/g, ' ')}”: the same word twice`, m.index, m.index + m[0].length);
    // ---- abbreviations
    const {defs, uses} = abbreviations(R), none = [];
    for (const [w, l] of uses) { const d = defs.get(w); if (!d) { if (w.length > 2 || l.length > 1) none.push([w, l]); } else if (l[0][0] < Math.min(d.at, d.from)) put2('look', 'Abbreviations', `${w} is used before it is explained (“${cut(d.long, 40)}”)`, ...l[0]); else if (l.length === 1) put2('look', 'Abbreviations', `${w} is explained, but never used again`, ...l[0]); }
    none.sort((a, b) => b[1].length - a[1].length); for (const [w, l] of none) put2('look', 'Abbreviations', `${w} is never explained${l.length > 1 ? ` (used ${l.length} times)` : ''}`, ...l[0]);
    return out;
  }
  return {run, read, abbreviations};
})();
