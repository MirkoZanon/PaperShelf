/* PaperShelf – the links inside a document: citations to their reference, "Fig. 2" to its caption, "Section 3" to its heading, the contents and the lists of
   figures and tables. Nothing is numbered or kept by hand: everything is read from the formatted text (the HTML of notes.js) each time.
   A caption is a paragraph that begins with "Figure 1.", "Table S2 –", "Supplementary Fig. 3:"… or that is next to its picture or table.
   The marks in the text: [words](#fig-2) is a link to a place of the document; a line with only <!-- contents -->, <!-- list of figures --> or
   <!-- list of tables --> is that list (a number after "contents", from 1 to 4: how many levels; "without: Methods | Notes": the tabs that are left out; "%2atab names" among them: the names of the tabs, when they are written as headings; then "size: 80", the size of its text in %, and "width: 60 center", how much of the page it takes, in %, and where: at the left if it says nothing). The same rules are in doclinks.py, for Word and Markdown. */
'use strict';
const Links = (() => {
  const ID = 'dxl-';      // in the page an id has this before it, so it is never one of the app
  const IX_SRC = '<!-- (contents|list of figures|list of tables|list of abbreviations)(?: ([1-4]))?(?: without: ([^\\n>]+?))?(?: size: (\\d{2,3}))?(?: width: (\\d{2,3})(?: (center|right))?)? -->';
  const IX_NAME = {contents: 'Contents', 'list of figures': 'List of figures', 'list of tables': 'List of tables', 'list of abbreviations': 'Abbreviations'};
  const SUPP = '(?:Supplementary|Supplemental|Supplementare|Suppl\\.?|Supp\\.?|Extended[ \\u00a0]Data|Online|Appendix)';
  const KIND = {fig: 'Figures|Figure|Figura|Figs?\\.?|Figg\\.?', tab: 'Tables?|Tabelle|Tabella|Tabs?\\.', box: 'Box(?:es)?', scheme: 'Schemes?', video: 'Videos?|Movies?', audio: 'Audios?', data: 'Datasets?|Data(?:[ \\u00a0]Files?)?', note: 'Notes?', text: 'Texts?', eq: 'Equations?|Eqs?\\.', app: 'Appendix|Appendices'};
  const NAMES = Object.values(KIND).join('|'), kindOf = w => Object.keys(KIND).find(k => new RegExp(`^(?:${KIND[k]})$`, 'i').test(w)) || '';
  const NUM = '(?:[A-Z]{1,2}[.\\-]?)?\\d{1,3}(?:\\.\\d{1,3})?', PAN = '(?:[a-zA-Z](?:[\\-\\u2013][a-zA-Z])?(?![\\w]))?', S = '[ \\u00a0]';
  const CAP = new RegExp(`^\\s*(?:(${SUPP})${S}+)?(${NAMES})${S}*(${NUM})([a-zA-Z]?)(?![\\w])[ \\u00a0]*((?:[.:|)\\u2013\\u2014\\-]+(?=[\\s\\u00a0]|$))?)[ \\u00a0]*`, 'i');
  const REF = new RegExp(`(?<![\\w\\u2010-])(?:(${SUPP})${S}+)?(${NAMES})${S}*(${NUM})${PAN}((?:${S}*(?:,${S}*(?:and|e)${S}|,|and${S}|&|e${S}|to${S}|a${S}|\\u2013|-)${S}*(?:${NUM})${PAN})*)(?![\\w])`, 'gi');
  const EQN = '\\([A-Za-z]{0,2}[.\\-]?\\d{1,3}(?:[.\\-]\\d{1,3})?[a-z]?\\)', EQ = new RegExp(`(?<![\\w\\u2010-])(?:Equations?|Equazion[ei]|Eqn?s?\\.?)${S}*${EQN}(?:${S}*(?:,${S}*(?:and|e)${S}|,|and${S}|&|e${S}|to${S}|a${S}|\\u2013|-)${S}*${EQN})*`, 'gi'), EQ1 = /\(([A-Za-z]{0,2}[.\-]?\d{1,3}(?:[.\-]\d{1,3})?[a-z]?)\)/gi;
  const MORE = new RegExp(`(${NUM})${PAN}`, 'gi');
  const SEC = new RegExp(`(?<![\\w\\u2010-])(?:Sections?|Sect?s?\\.|Sezione|Sezioni|Chapters?|\\u00a7{1,2})${S}*(\\d{1,2}(?:\\.\\d{1,2}){0,4})(?![\\w])`, 'gi');
  const SUPSEC = /(?<![\w])(?:Supplementary|Supplemental|Supporting)[ \u00a0](?:Materials?|Methods|Information|Results|Discussion|References)(?:[ \u00a0]and[ \u00a0]Methods)?(?![\w])/gi;
  const slug = t => (t.normalize('NFD').replace(/\p{M}/gu, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '-').replace(/^-+|-+$/g, '').slice(0, 60).replace(/-+$/, '')) || 'x';
  // "Supplementary Fig. 1" and "Fig. S1" are the same one
  function keyOf(supp, word, num) {
    const k = kindOf(word); if (!k) return ''; let n = num.toLowerCase().replace(/^([a-z]+)[.\-]/, '$1');
    if (supp && /^\d/.test(n)) n = (/^ext/i.test(supp) ? 'ed' : /^app/i.test(supp) ? 'a' : /^online/i.test(supp) ? '' : 's') + n;
    return `${k}-${n.replace('.', '-')}`;
  }
  // the title of a figure for the lists: the first sentence of its caption
  function firstSentence(t) {
    t = t.replace(/\s+/g, ' ').trim();
    for (const m of t.matchAll(/[.?!](?=\s+[\p{Lu}(\d])/gu)) { const w = /(\S+)$/.exec(t.slice(0, m.index))?.[1] || ''; if (m[0] === '.' && (/^\(?(?:vs|e\.g|i\.e|cf|etc|figs?|tabs?|no|nr|dr|prof|ca|approx|spp?|al|eq|ref|vol)$/i.test(w) || /^\(?\p{Lu}$/u.test(w))) continue; return t.slice(0, m.index); }
    return t.replace(/\.$/, '');
  }
  // the names of the tabs left out of a list, as they are in its mark ('': the first tab, when it has no name)
  const offTabs = s => s ? s.split('|').map(x => { try { return decodeURIComponent(x.trim()).trim(); } catch (e) { return x.trim(); } }) : [];
  const offText = names => names.length ? ' without: ' + names.map(n => n ? n.replace(/[^\p{L}\p{N} _.\-]/gu, c => /[!'()*]/.test(c) ? '%' + c.charCodeAt(0).toString(16) : encodeURIComponent(c)) : '%20').join(' | ') : '';
  const REFS = /^(?:(?:list of |cited )?references?(?: list| cited)?|bibliograph(?:y|ies)|works cited|cited (?:works|literature)|literature(?: cited)?|riferimenti(?: bibliografici)?|bibliografia|referenze)$/;      // the titles of a bibliography
  // the size and the width of a list: {size, width, pos} -> as they are in its mark, and as CSS
  const ixText = o => `${+o.size && +o.size !== 100 ? ` size: ${+o.size}` : ''}${+o.width && +o.width < 100 ? ` width: ${+o.width}${/^(center|right)$/.test(o.pos) ? ' ' + o.pos : ''}` : ''}`;
  const ixCss = o => `${+o.size ? `--ixs:${Math.min(200, Math.max(50, +o.size)) / 100};` : ''}${+o.width && +o.width < 100 ? `width:${Math.max(20, +o.width)}%;${o.pos === 'center' ? 'margin-left:auto;margin-right:auto;' : o.pos === 'right' ? 'margin-left:auto;' : ''}` : ''}`;
  const NO_NAMES = '*tab names';      // among the tabs left out: the names of the tabs themselves, only the headings written in the text stay (and the name that is the title of the bibliography: x.refs)
  // the entries of a list: n: how many levels (contents), off: the tabs left out. The first level is that of the headings that are in it
  function list(I, k, n, off) {
    const out = new Set(offTabs(off)), L = (k === 'contents' ? I.toc : k === 'list of figures' ? I.fig : I.tab).filter(x => !out.size || (!out.has(I.tabs[I.at.get(x.id)]) && !(x.tab && !x.refs && out.has(NO_NAMES)))); if (k !== 'contents') return L;
    const bare = out.has(NO_NAMES), own = L.filter(x => !(bare && x.tab)), lo = Math.min(...(own.length ? own : L).map(x => x.lvl)); return L.map(x => ({...x, lvl: Math.max(0, x.lvl - lo)})).filter(x => x.lvl < (+n || 3));
  }
  const cut = (t, n = 180) => t.length > n ? t.slice(0, n).replace(/\s+\S*$/, '') + '…' : t;
  const strip = s => s.replace(/\ue010\d+\ue011/g, '').replace(/[\ue010-\ue012]/g, ''), clean = strip;
  const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };

  // the words of an element, with its formulas in simple letters (or without them, for its id: the same in doclinks.py)
  function wordsOf(e, bare) { if (!e.querySelector('.dx-math')) return e.textContent; e = e.cloneNode(true); e.querySelectorAll('.dx-math').forEach(x => { x.textContent = bare ? '' : Maths.text(x.getAttribute('aria-label')); }); return e.textContent; }
  const only = (e, sel) => e && e.querySelector(sel) && !clean(e.textContent).trim();
  const isShow = e => !!e && (e.matches?.('.dx-tbl') || e.matches?.('.dx-img') || (only(e, '.dx-img') && !e.querySelector('.dx-pic.in')));      // a picture or a table by itself
  const near = (e, d) => { do e = e[d]; while (e && e.matches('.dx-empty')); return e; };
  // the text of a paragraph after its pictures, up to the first line break: {text, node (where it begins)}
  function lead(p) {
    const w = document.createTreeWalker(p, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let t = '', n, node = null, img = false, fm = null;
    while ((n = w.nextNode())) {
      const x = n.parentElement.closest('.dx-math'); if (x && p.contains(x)) { if (x !== fm) { fm = x; t += Maths.text(x.getAttribute('aria-label')); } continue; }
      if (n.nodeType === 3) { t += n.data; if (!node && n.data.trim()) node = n; }
      else if (n.tagName === 'IMG') { if (t.trim()) break; img = true; t = ''; node = null; }
      else if (n.tagName === 'BR' && t.trim()) break;
    }
    return {text: clean(t), node, img};
  }
  // a caption in the text as it is written, with its marks (**, {center}…): {key, label} or null. by: it is next to its picture or table
  function capOf(raw, by = false) {
    const t = raw.replace(/^\s*(?:\{(?:left|center|right|justify)\}\s*)?/, '').replace(/\*\*|~~|<\/?(?:u|su[bp])>|\{[^{}\n]{1,24}\}|==|[\u0001\u2060]/g, '').replace(/^\*/, ''), m = CAP.exec(t); if (!m) return null; const rest = t.slice(m[0].length);
    if (!(m[5] || !rest.trim() || (by && /^[^\p{Ll}]/u.test(rest)))) return null; const key = keyOf(m[1], m[2], m[3]);
    return key ? {key, label: m[0].replace(/[\s.:|)\u2013\u2014\-]+$/, '').trim(), text: rest} : null;
  }
  // what a piece of text names, from its place `from` on: [[from, to, id]]; I: what `apply` gives
  function named(s, I, from = 0, hits = []) {
    const free = (a, b) => a >= from && !hits.some(h => a < h[1] && b > h[0]), put = (a, b, id) => { if (id && I.ids.has(id) && free(a, b)) hits.push([a, b, id]); };
    for (const m of s.matchAll(REF)) {
      if (/^\s*(?:of|in|from|by|di|da)\s+(?:[(\[]?\ue010|\p{Lu}\p{L}+(?:\s+(?:et|and|&)\s|,?\s*\())/u.test(s.slice(m.index + m[0].length))) continue;      // "Fig. 2 of Smith (2020)": another paper's
      const first = m[0].slice(0, m[0].length - m[4].length); put(m.index, m.index + first.length, keyOf(m[1], m[2], m[3]));
      for (const k of m[4].matchAll(MORE)) { const a = m.index + first.length + k.index; put(a, a + k[0].length, keyOf(m[1], m[2], k[1])); }
    }
    for (const m of s.matchAll(EQ)) for (const [j, k] of [...m[0].matchAll(EQ1)].entries()) put(m.index + (j ? k.index : 0), m.index + k.index + k[0].length, 'eq-' + k[1].toLowerCase().replace(/[^a-z0-9]+/g, '-'));      // Eq. (1), Eqs. (2)–(4); with the formulas of maths.js
    for (const m of s.matchAll(SEC)) put(m.index, m.index + m[0].length, I.secNum.get(m[1]));
    for (const m of s.matchAll(SUPSEC)) put(m.index, m.index + m[0].length, I.secName.get(m[0].toLowerCase().replace(/\u00a0/g, ' ')));
    return hits;
  }
  /* ---- the abbreviations that a text explains: "event-related potentials (ERPs)" or "ERP (event-related potential)" -> [{abbr, long, at, from}] (places in s). The same rules are in doclinks.py */
  const isAbbr = w => w.length > 1 && w.length < 12 && /^[\p{L}\p{N}][\p{L}\p{N}\-\/&]*$/u.test(w) && (w.match(/\p{Lu}/gu) || []).length > 1;
  const oneOf = w => /^[\p{Lu}\p{N}\-]{2,}s$/u.test(w) ? w.slice(0, -1) : w;
  // the shortest words, up to the end of `t`, that have the letters of w in their order, the first one at the beginning of a word: where they begin, or -1
  function longOf(t, w) {
    const L = [...w.toLowerCase()].filter(c => /[\p{L}\p{N}]/u.test(c)), low = t.toLowerCase(); let p = t.length - 1; if (low.length !== t.length) return -1;
    for (let i = L.length - 1; i >= 0; i--, p--) { while (p >= 0 && (low[p] !== L[i] || (!i && p > 0 && /[\p{L}\p{N}]/u.test(low[p - 1])))) p--; if (p < 0) return -1; }
    return Math.max(t.lastIndexOf(' ', p + 1), t.lastIndexOf('\u00a0', p + 1)) + 1;
  }
  function abbrIn(s) {
    const out = [];
    for (const m of s.matchAll(/\(([^()\n]{2,160})\)/g)) {
      const head = m[1].split(/[;,]/)[0].trim(), at = m.index + 1 + m[1].indexOf(head); let abbr, long, from, pos;
      if (isAbbr(head)) {
        const w = oneOf(head), b = s.slice(0, m.index).split(/[|\n()]|[.;:!?](?=\s)/).pop().replace(/\s+$/, ''), k = b.split(/[ \u00a0]+/), t = k.slice(-Math.min(w.length + 5, w.length * 2)).join(' ').trim(), i = longOf(t, w); if (i < 0) continue;
        abbr = w; long = t.slice(i); pos = at; from = Math.max(0, s.lastIndexOf(long.split(' ')[0], m.index));
      } else {
        const p = /([\p{L}\p{N}][\p{L}\p{N}\-\/&]*)[ \u00a0]$/u.exec(s.slice(Math.max(0, m.index - 14), m.index)); if (!p || !isAbbr(p[1]) || longOf(head, oneOf(p[1])) !== 0 || !head.includes(' ') || head.split(' ').length > p[1].length * 2) continue;
        abbr = oneOf(p[1]); long = head; from = pos = m.index - p[0].length;
      }
      if (long.length > abbr.length + 1 && !/[\ue010-\ue012]/.test(long) && !long.split(/[ \u00a0]/).includes(abbr)) out.push({abbr, long: long.replace(/[ \u00a0]+/g, ' '), at: pos, from});
    }
    return out;
  }
  const byAbbr = L => { const M = new Map(); for (const x of L) if (!M.has(x.abbr)) M.set(x.abbr, {...x, long: /^\p{Ll}\p{Lu}/u.test(x.long) ? x.long : x.long[0].toUpperCase() + x.long.slice(1)}); return [...M.values()].sort((a, b) => { const x = a.abbr.toLowerCase(), y = b.abbr.toLowerCase(); return x < y ? -1 : x > y ? 1 : 0; }); };
  /* ---- numbers that follow the order of the text (docs.js: renumber). The places are those of the text as it is written, with its marks */
  const CAPN = new RegExp(CAP.source, 'id'), REFN = new RegExp(REF.source, 'gid'), MOREN = new RegExp(MORE.source, 'gid'), SHOW = /^\s*(?:\{(?:left|center|right|justify)\}\s*)?(?:\||!\[[^\]\n]*\]\(img:)/, TABLN = /^<!-- tab: .*? -->$/;
  const group = (key, n) => key.slice(0, key.length - n.length);      // fig-, tab-, fig-s…
  // the captions: [{g: their kind, n, f, t: where the number is, l, e: the line, w: where the name begins, tab}]. Only whole numbers: "2.1" and "B2" are left alone
  function captions(text) {
    const L = text.split('\n'), out = [], seen = i => { const s = L[i]; return s != null && SHOW.test(s); }; let o = 0, code = false, tab = 0;
    L.forEach((s, i) => {
      const at = o; o += s.length + 1; if (/^\s*```/.test(s)) { code = !code; return; } if (code) return; if (TABLN.test(s)) { if (at) tab++; return; }
      if (s.length < 5 || /^\s*\|/.test(s) || !/\d/.test(s)) return;
      let k = /^\s*#{1,6}\s+/.exec(s)?.[0].length || 0; const h = k > 0; k += /^.*\]\(img:[0-9a-f]{16}\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?/.exec(s.slice(k))?.[0].length || 0; const own = !h && k > 0;
      let p = i - 1, n = i + 1; while (p >= 0 && !L[p].trim()) p--; while (n < L.length && !L[n].trim()) n++;
      const c = capOf(s.slice(k), own || (!h && (seen(p) || seen(n)))); if (!c && !(h && capOf(s.slice(k) + '.'))) return;
      // the same without the marks, with the place of each letter
      const map = [], t = []; let q = k; for (const m of s.slice(k).matchAll(/^\s*\{(?:left|center|right|justify)\}\s*|\*\*|~~|<\/?(?:u|su[bp])>|\{[^{}\n]{1,24}\}|==|[\u0001\u2060]|^\*/g)) { for (; q < k + m.index; q++) { t.push(s[q]); map.push(q); } q = k + m.index + m[0].length; } for (; q < s.length; q++) { t.push(s[q]); map.push(q); }
      const m = CAPN.exec(t.join('')), num = m && /^(?:([A-Z]{1,2})[.\-]?)?(\d{1,3})$/i.exec(m[3]); if (!num) return; const key = keyOf(m[1], m[2], m[3]); if (!key || key.startsWith('eq-')) return;
      const b = m.indices[3][1], a = b - num[2].length; out.push({g: group(key, num[2]), n: +num[2], f: at + map[a], t: at + map[b - 1] + 1, l: at, e: at + s.length, w: at + map[m.indices[2][0]], tab});
    });
    return out;
  }
  // what the text says about them: [{g, n, f, t, tab, id: it is the target of a link, to: the other end of "2–5"}]. Not in code, in citations ([@a, fig. 2]), in web links, nor "Fig. 2 of Smith"
  function mentions(text, caps = captions(text)) {
    const own = new Map(caps.map(c => [c.l, c])), out = []; let o = 0, code = false, tab = 0;
    for (const s0 of text.split('\n')) {
      const at = o; o += s0.length + 1; if (/^\s*```/.test(s0)) { code = !code; continue; } if (code) continue; if (TABLN.test(s0)) { if (at) tab++; continue; } if (!/\d/.test(s0)) continue;
      for (const m of s0.matchAll(/\]\(#([a-z]+-(?:[a-z]{1,2})?)(\d{1,3})\)/g)) out.push({g: m[1], n: +m[2], f: at + m.index + 3 + m[1].length, t: at + m.index + 3 + m[1].length + m[2].length, tab, id: true});
      const gap = (m, c = ' ') => c + ' '.repeat(m.length - 1), s = s0.replace(/`[^`\n]+`|<!--.*?-->|!\[[^\]\n]*\]\([^)\n]*\)|https?:\/\/\S+/g, m => gap(m)).replace(/\[[^\]\n]*@[^\]\n]*\](?!\()/g, m => gap(m, '\ue010')).replace(/\[[^\]\n]*\]\((?!#)[^)\n]*\)/g, m => gap(m)).replace(/\]\(#[^)\n]*\)/g, m => gap(m)).replace(/(?<![\w@.\-/])@[A-Za-z][\w:.-]*/g, m => gap(m, '\ue010'));
      const c = own.get(at);
      for (const m of s.matchAll(REFN)) {
        if (/^\s*(?:of|in|from|by|di|da)\s+(?:[(\[]?\ue010|\p{Lu}\p{L}+(?:\s+(?:et|and|&)\s|,?\s*\())/u.test(s.slice(m.index + m[0].length))) continue;
        const add = (num, a, supp) => { const d = /^(?:[A-Z]{1,2}[.\-]?)?(\d{1,3})$/i.exec(num), key = d && keyOf(supp, m[2], num); if (!key) return null; const x = {g: group(key, d[1]), n: +d[1], f: at + a + num.length - d[1].length, t: at + a + num.length, tab}; if (c && x.f <= c.f) return null; out.push(x); return x; };
        let last = add(m[3], m.indices[3][0], m[1]), z = 0; const base = m.index + m[0].length - m[4].length;
        for (const k of m[4].matchAll(MOREN)) { const x = add(k[1], base + k.index, m[1]); if (x && last && /^[ \u00a0]*(?:-|\u2013|to|a)[ \u00a0]*$/i.test(m[4].slice(z, k.index))) last.to = x; last = x; z = k.index + k[0].length; }
      }
    }
    return out;
  }
  // the name of a figure or of a table that is being typed at the end of a text: {at, supp, word, num, kind, key}. Without a number yet only with a capital letter ("the table" is a word like the others)
  const TYPING = new RegExp(`(?<![\\w\\u2010-])(?:(${SUPP})${S}+)?(Figures|Figure|Figura|Figs?\\.?|Tables?|Tabella|Tabelle|Tabs?\\.?)(?:${S}*(${NUM})[a-zA-Z]?|${S}*)$`, 'i');
  function typing(s) {
    const m = TYPING.exec(s); if (!m || (!m[3] && !/^\p{Lu}/u.test(m[2]))) return null; const kind = /^f/i.test(m[2]) ? 'fig' : 'tab';
    return {at: m.index, supp: m[1] || '', word: m[2], num: m[3] || '', kind, key: m[3] ? keyOf(m[1], kind === 'fig' ? 'Fig' : 'Table', m[3]) : ''};
  }
  const NOTED = /^\s*(?:Notes?|Nota|Note alla tabella)\s*[.:](?=\s|$)/i;
  /* art: the formatted document (an element). auto: link also what is only written in the text (citations, "Fig. 2"). -> {toc: [{id, lvl, text}], fig: [{id, label, text}], tab: [...], other: [...], ids: Set} */
  function apply(art, {auto = true} = {}) {
    const ids = new Set(), I = {toc: [], fig: [], tab: [], other: [], ids, at: new Map(), secNum: new Map(), secName: new Map()}, {secNum, secName} = I, parts = [...art.querySelectorAll('.dx-tabpart')]; I.tabs = parts.map(p => p.dataset.tab || '');
    const give = (e, id) => { let k = id; for (let n = 2; ids.has(k); n++) k = `${id}-${n}`; ids.add(k); e.id = ID + k; const p = e.closest('.dx-tabpart'); I.at.set(k, p ? parts.indexOf(p) : -1); return k; };
    art.querySelectorAll('.dx-refs > li').forEach(li => { if (li.dataset.ref) give(li, 'ref-' + li.dataset.ref); });
    const title = art.firstElementChild?.matches('h1') ? art.firstElementChild : null;
    const ixs = [...art.querySelectorAll('.dx-ix')], ixHead = new Set(ixs.map(x => near(x, 'previousElementSibling')).filter(e => e && e !== title && (/^H[1-6]$/.test(e.tagName) || e.matches('.dx-tabh'))));
    // the name of a tab that is the title of the bibliography, or of the references written there by hand
    const isRefs = (e, t) => !!near(e, 'nextElementSibling')?.matches('.dx-refs') || (REFS.test(t.toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^\d+(?: \d+)* (?=\D)/, '')) && !e.parentElement.querySelector('.dx-refs'));
    // headings and captions, in the order of the text
    const seen = new Set(), heads = [];
    for (const e of art.querySelectorAll('h1, h2, h3, h4, h5, h6, p, .dx-tabh')) {
      if (e === title || e.closest('.dx-refs, .dx-ix')) continue; const H = /^H[1-6]$/.test(e.tagName), T = e.matches('.dx-tabh'), {text, img} = lead(e), m = T ? null : CAP.exec(text);
      if (m) {
        const rest = text.slice(m[0].length), key = keyOf(m[1], m[2], m[3]);
        const sure = H || m[5] || !rest.trim(), by = img || isShow(near(e, 'previousElementSibling')) || isShow(near(e, 'nextElementSibling')), up = /^[^\p{Ll}]/u.test(rest);
        if (key && !seen.has(key) && (sure || (by && up))) {
          seen.add(key); const x = {id: give(e, key), label: text.slice(0, m[0].length).replace(/[\s.:|)\u2013\u2014\-]+$/, '').trim(), text: cut(firstSentence(rest))}; e.classList.add('dx-cap'); if (!H) { const u = isShow(near(e, 'previousElementSibling')), o = isShow(near(e, 'nextElementSibling')); if (u || o) {      // its look and its place come from its picture or table
            const up = u && !(o && key.startsWith('tab-')), z = near(e, up ? 'previousElementSibling' : 'nextElementSibling'), al = /\bal-(center|right)\b/.exec(z.className)?.[0], pc = z.matches('p') ? parseFloat((z.querySelector('.dx-pans, .dx-pic') || z.querySelector('.dx-img'))?.style.width) : 0;
            e.classList.add(up ? 'cu' : 'co'); z.classList.add(up ? 'dx-capd' : 'dx-capo'); if (al && !/\bal-/.test(e.className)) e.classList.add(al); if (pc && pc < 100 && !e.classList.contains('al-center')) e.style.maxWidth = Math.max(45, pc) + '%';
          } }
          (I[key.split('-')[0]]?.push ? I[key.split('-')[0]] : I.other).push(x);
          if (!H) continue;
        } else if (!H) continue;
      }
      if (!H && !T) continue; const t = cut(clean(wordsOf(e)).replace(/\s+/g, ' ').trim()); if (!t || ixHead.has(e)) continue;
      const id = e.id ? e.id.slice(ID.length) : give(e, 'sec-' + slug(cut(clean(wordsOf(e, true)).replace(/\s+/g, ' ').trim()))), lvl = T ? 0 : e.tagName === 'H2' ? 9 : Math.max(1, +e.tagName[1] - 2); I.toc.push({id, lvl, text: t, ...(T ? {tab: true, refs: isRefs(e, t)} : e.tagName === 'H2' ? {auto: true} : {})});      // auto: the title that is written over the bibliography heads.push(e);
      const n = /^(\d{1,2}(?:\.\d{1,2})*)[.)]?\s/.exec(t); if (n && !secNum.has(n[1])) secNum.set(n[1], id);
      const nm = t.replace(/^[\d.]+\s+/, '').toLowerCase(); if (!secName.has(nm)) secName.set(nm, id);
    }
    // the numbered formulas
    art.querySelectorAll('.dx-math[data-tag]').forEach(e => { const k = Maths.idOf(e.dataset.tag); if (!k || seen.has(k) || e.closest('.dx-refs, .dx-ix')) return; seen.add(k); I.other.push({id: give(e, k), label: `Equation ${e.dataset.tag}`, text: cut(Maths.text(e.getAttribute('aria-label')), 80)}); });
    if (I.toc.length) { const lo = Math.min(...I.toc.map(x => x.lvl)), top = Math.min(...I.toc.filter(x => x.lvl).map(x => x.lvl)); I.toc.forEach(x => { x.lvl = (x.lvl === 9 ? top : x.lvl) - lo; }); }      // a document may begin with "##"; the title that PaperShelf writes over the bibliography (h2) is a main one
    const link = (id, cls) => { const a = el('a', cls); a.setAttribute('href', '#' + ID + id); return a; };
    // the links written in the text: to a place that is not there any more, only the words stay
    art.querySelectorAll('a[data-xr]').forEach(a => { const id = a.dataset.xr; if (ids.has(id)) { a.setAttribute('href', '#' + ID + id); a.className = 'dx-xr'; a.removeAttribute('data-xr'); } else a.replaceWith(...a.childNodes); });
    // "Note. …" right under a table: small, and next to it
    for (const t of art.querySelectorAll('.dx-tbl')) { const n = near(t, 'nextElementSibling'); if (n?.matches('p:not(.dx-cap)') && NOTED.test(clean(n.textContent).replace(/[\ue040-\ue05f]/g, ''))) { t.classList.add('dx-noted'); n.classList.add('dx-tnote'); } }
    // a picture with the text around it: it goes at the side together with its caption, as one block
    for (const s of art.querySelectorAll('.dx-pic.left, .dx-pic.right')) {
      const p = s.closest('p'); if (!p || p.closest('td, th, li') || !only(p, '.dx-img') || p.querySelectorAll('.dx-img').length > 1) continue; const b = document.createElement('div'), c = p.matches('.dx-capd') ? near(p, 'nextElementSibling') : p.matches('.dx-capo') ? near(p, 'previousElementSibling') : null;
      b.className = 'dx-figf ' + (s.matches('.left') ? 'left' : 'right'); b.style.width = s.style.width; s.classList.remove('left', 'right'); s.classList.add('own'); s.style.width = '100%'; p.classList.remove('al-center', 'al-right'); p.before(b);
      if (c) { for (let e = p.matches('.dx-capd') ? p : c, z = e === p ? c : p; e && e !== z;) { const n = e.nextElementSibling; if (e !== p && e !== c) e.remove(); e = n; } c.style.maxWidth = ''; c.classList.remove('al-center', 'al-right'); b.append(...(p.matches('.dx-capd') ? [p, c] : [c, p])); } else b.append(p);
    }
    // the same for a table, with its caption and its note; in the middle, the note is as wide as the table
    for (const t of art.querySelectorAll('.dx-tbl[data-side]')) {
      const n = t.matches('.dx-noted') ? near(t, 'nextElementSibling') : null, side = t.dataset.side; if (side === 'center') { if (n) { n.style.width = t.dataset.w + '%'; n.style.marginLeft = n.style.marginRight = 'auto'; } continue; } if (t.closest('td, th, li, .dx-box')) continue;
      const c = t.matches('.dx-capd') ? near(t, 'nextElementSibling') : t.matches('.dx-capo') ? near(t, 'previousElementSibling') : null, K = [c && t.matches('.dx-capo') ? c : null, t, c && t.matches('.dx-capd') ? c : null, n].filter(Boolean), b = document.createElement('div'); b.className = 'dx-figf ' + side; b.style.width = t.dataset.w + '%'; K[0].before(b);
      for (let e = K[0]; e;) { const z = e.nextElementSibling, end = e === K[K.length - 1]; if (K.includes(e)) b.append(e); else e.remove(); if (end) break; e = z; } const q = t.querySelector('table'); if (q) q.style.width = '100%'; if (c) c.style.maxWidth = '';
    }
    // where a picture or a table (with its caption) begins and ends: there is more space there
    for (const s of art.querySelectorAll('.dx-tbl, .dx-img')) {
      if (s.closest('td, th, li, .dx-figf, .dx-pic:not(.own)')) continue; const e = s.matches('.dx-img') ? s.closest('p') || s : s, a = e.matches('.dx-capo') ? near(e, 'previousElementSibling') : e, b = e.matches('.dx-capd, .dx-noted') ? near(e, 'nextElementSibling') : e, p = a.previousElementSibling, n = b.nextElementSibling;
      if (p && !p.matches('.dx-empty, .dx-pb')) a.classList.add('dx-ft'); if (n && !n.matches('.dx-empty, .dx-pb')) b.classList.add('dx-fb');
      // with its caption and its note it is one block, that stays on one page (docs.js, keepFit: when it is not longer than a page)
      if (a !== b && a.parentNode === b.parentNode && !a.closest('.dx-keep')) { const k = el('div', 'dx-keep'); a.before(k); for (let y = a; y;) { const z = y === b ? null : y.nextSibling; k.append(y); y = z; } }
    }
    // citations (docs.js: \ue010 number \ue011 words \ue012) and what is written in the text
    const work = [], w = document.createTreeWalker(art, NodeFilter.SHOW_TEXT), skip = 'a, code, pre, .dx-math, .dx-ix, .dx-refs, .fnl > sup, h1, h2, h3, h4, h5, h6, .dx-tabh';
    for (let n; (n = w.nextNode());) if (n.data.trim()) work.push(n);
    const labels = new Set([...art.querySelectorAll('.dx-cap')].map(e => lead(e).node));
    for (const n of work) {
      const s = n.data, inA = n.parentElement.closest('a'), hits = [], cites = [...s.matchAll(/\ue010(\d+)\ue011([^\ue010-\ue012]*)\ue012/g)];
      if (!inA && auto) for (const m of cites) if (ids.has('ref-' + m[1])) hits.push([m.index, m.index + m[0].length, 'ref-' + m[1]]);
      if (auto && !n.parentElement.closest(skip)) {
        named(s, I, labels.has(n) ? (CAP.exec(s)?.[0].length || 0) : 0, hits);
      }
      if (!hits.length) { if (/[\ue010-\ue012]/.test(s)) n.data = strip(s); continue; }
      hits.sort((x, y) => x[0] - y[0]); const out = []; let p = 0;
      for (const [a, b, id] of hits) { if (a > p) out.push(strip(s.slice(p, a))); const x = link(id, 'dx-xr'); x.textContent = strip(s.slice(a, b)); out.push(x); p = b; }
      if (p < s.length) out.push(strip(s.slice(p))); n.replaceWith(...out);
    }
    // the lists
    I.abbr = ixs.some(x => x.dataset.ix === 'list of abbreviations') ? byAbbr([...art.querySelectorAll('p, li, td, th, h1, h2, h3, h4, h5, h6')].filter(e => !e.closest('.dx-refs, .dx-ix, .dx-fns, .dx-gap')).flatMap(e => abbrIn(clean(wordsOf(e, true))))) : [];
    for (const x of ixs) {
      if (x.dataset.ix === 'list of abbreviations') { x.replaceChildren(); if (!ixHead.has(near(x, 'previousElementSibling'))) x.appendChild(el('div', 'dx-ixh', IX_NAME[x.dataset.ix])); if (!I.abbr.length) x.classList.add('none'); for (const y of I.abbr) { const d = el('div', 'dx-abr'); d.append(el('b', '', y.abbr), el('span', '', y.long)); x.appendChild(d); } continue; }
      const k = x.dataset.ix, own = ixHead.has(near(x, 'previousElementSibling')), L = list(I, k, x.dataset.n, x.dataset.off);
      x.replaceChildren(); if (!own) x.appendChild(el('div', 'dx-ixh', IX_NAME[k])); if (!L.length) { x.classList.add('none'); continue; }
      for (const y of L) { const a = link(y.id, `dx-ixe l${y.lvl || 0}`), t = el('span', 't'); if (y.label) t.append(el('b', '', y.label + '.'), y.text ? ' ' + y.text : ''); else t.textContent = y.text; const n = el('span', 'n'); n.dataset.p = y.id; a.append(t, el('i', 'd'), n); x.appendChild(a); }
    }
    return I;
  }
  // the numbers of the pages in the lists; pages: {id: number}
  const fill = (html, pages) => html.replace(/(<span class="n" data-p="([^"]*)">)[^<]*/g, (all, a, id) => pages && pages[id.replace(/&amp;/g, '&')] ? a + pages[id.replace(/&amp;/g, '&')] : a);
  // web addresses and DOIs in a reference (already escaped)
  const urls = h => h.replace(/https?:\/\/[^\s<]+[^\s<.,;:)\]]|(?<![\w/])doi:\s?(10\.\d{4,9}\/[^\s<]+[^\s<.,;:)\]])/gi, (u, d) => `<a class="dx-xu" href="${d ? 'https://doi.org/' + d : u}" target="_blank" rel="noopener">${u}</a>`);
  // the look of a caption: as `cap` of the layout says (nothing: smaller and grey; band: on a grey band; text: as the text)
  const CAP_CSS = `.dx-keep{break-inside:avoid} .dx-keep.long{break-inside:auto} .dx-keep>.dx-cap{break-inside:avoid} .dx-prev .dx-ixe,.dx-prev .dx-abr{font-size:calc(var(--ixs,1)*1em)} .tpad{visibility:hidden;user-select:none} tr.rsk{break-after:avoid} .dx-prev .dx-tbl.dx-noted.dx-noted,.dx-prev .dx-tbl.dx-noted.dx-noted table{margin-bottom:.35em} .dx-prev .dx-tnote{break-before:avoid;margin:0 0 1.5em;font-size:.83em;line-height:1.4;text-indent:0;text-align:left}
.dx-pans{display:block;max-width:100%} .al-center>.dx-pans{margin-left:auto;margin-right:auto} .al-right>.dx-pans{margin-left:auto} .dx-panr{display:flex;gap:.9em;align-items:flex-start;break-inside:avoid;text-indent:0;text-align:left} .dx-panr+.dx-panr{margin-top:.8em} .dx-pan,.dx-panf{display:block;min-width:0} .dx-pan[data-l]::before{content:attr(data-l);display:block;font:bold 11pt/1.25 Arial,Helvetica,sans-serif;margin-bottom:.15em} .dx-pan img.dx-img{width:100%;margin:0} .dx-pant{break-inside:avoid;text-indent:0;text-align:left} .dx-pth{display:flex;gap:12px;align-items:flex-start} .dx-pth>*{flex:none;min-width:0} .dx-ptv{display:flex;flex-direction:column;gap:12px} .dx-pant .dx-pan[data-l]::before{height:20px;line-height:20px;margin:0;overflow:hidden;color:var(--pl,inherit)} .dx-blank{display:block;align-self:stretch} .dx-pth>.dx-blank{margin-left:-12px} .dx-pth>.dx-blank:first-child{margin:0 -12px 0 0} .dx-ptv>.dx-blank{margin-top:-12px} .dx-ptv>.dx-blank:first-child{margin:0 0 -12px} .dx-slot,.dx-fit{display:block} .dx-fit{display:flex;align-items:center;justify-content:center} .dx-fit>span{display:block}
.dx-prev .dx-cap.cu{break-before:avoid;margin:0 0 1.5em} .dx-prev .dx-cap.co{break-after:avoid;margin:0 0 .4em} .dx-prev .dx-cap.cu,.dx-prev .dx-cap.co{text-indent:0;box-sizing:border-box} .dx-prev .dx-cap.al-center{margin-left:auto;margin-right:auto;text-align:center} .dx-prev .dx-cap.al-right{margin-left:auto;text-align:right}
.dx-prev p.dx-capd{margin-bottom:.4em} .dx-prev p.dx-capd .dx-img{margin-bottom:0} .dx-prev .dx-tbl.dx-capd{margin-bottom:.4em} .dx-prev .dx-tbl.dx-capo,.dx-prev .dx-tbl.dx-capo table{margin-top:0} .dx-prev .dx-tbl.dx-capo{margin-bottom:1.5em}
.dx-prev:not(.cap-text) .dx-cap.cu,.dx-prev:not(.cap-text) .dx-cap.co{font-size:.87em;line-height:1.45;color:var(--dx-capc,#50555b)} .dx-prev.lay-just .dx-cap.cu:not([class*="al-"]),.dx-prev.lay-just .dx-cap.co:not([class*="al-"]){text-align:left}
.dx-prev.cap-band .dx-cap.cu,.dx-prev.cap-band .dx-cap.co{background:var(--dx-capb,#eef1f3);padding:.45em .7em;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.dx-prev{--dx-fg:1.9em} .dx-prev.gap-s{--dx-fg:.95em} .dx-prev.gap-l{--dx-fg:3em} .dx-prev.gap-xl{--dx-fg:4.5em} .dx-prev:not(.gap-no) .dx-ft.dx-ft{margin-top:var(--dx-fg)} .dx-prev:not(.gap-no) .dx-fb.dx-fb{margin-bottom:var(--dx-fg)} .dx-prev:not(.gap-no):not(.cap-text) .dx-cap.dx-ft{margin-top:calc(var(--dx-fg)*1.15)} .dx-prev:not(.gap-no):not(.cap-text) .dx-cap.dx-fb{margin-bottom:calc(var(--dx-fg)*1.15)}
.dx-prev:not(.gap-no) .dx-tbl.dx-ft table{margin-top:0} .dx-prev:not(.gap-no) .dx-tbl.dx-fb table{margin-bottom:0} .dx-prev:not(.gap-no) .dx-ft>.dx-img:first-child{margin-top:0}
.dx-pic{display:block;position:relative;max-width:100%;break-inside:avoid;text-indent:0} .dx-pic>img.dx-img{width:100%;max-width:100%;margin:0} .dx-pic.cr{overflow:hidden;border-radius:4px} .dx-pic.cr>img.dx-img{position:absolute;max-width:none;max-height:none;object-fit:fill;border-radius:0}
.al-center>.dx-pic.own{margin-left:auto;margin-right:auto} .al-right>.dx-pic.own{margin-left:auto} .dx-pic.in{display:inline-block;vertical-align:baseline} .dx-pic.left{float:left;margin:.35em 1.1em .4em 0} .dx-pic.right{float:right;margin:.35em 0 .4em 1.1em}
.dx-prev p.dx-cap.al-center{width:fit-content;max-width:100%;margin-left:auto;margin-right:auto;text-align:left}
.dx-crp{display:block;position:relative;overflow:hidden} .dx-crp>img.dx-img{position:absolute;max-width:none;max-height:none;object-fit:fill}
.dx-prev{display:flow-root} .dx-figf{max-width:75%;break-inside:avoid;text-align:left} .dx-figf.left{float:left;clear:left;margin:.35em 1.3em .7em 0} .dx-figf.right{float:right;clear:right;margin:.35em 0 .7em 1.3em} .dx-figf>p,.dx-prev .dx-figf>p.dx-capd{margin:0 0 .4em;text-indent:0} .dx-figf>p:last-child{margin-bottom:0} .dx-prev .dx-figf>.dx-tbl.dx-tbl{clear:none;margin:0;overflow:visible} .dx-prev .dx-figf>.dx-tbl.dx-tbl table{margin:0} .dx-prev .dx-figf>p.dx-tnote,.dx-prev .dx-figf>.dx-tbl.dx-capd+p{margin:.4em 0 0} .dx-prev .dx-tbl.al-center{text-align:left} .dx-tbl.al-center>table{margin-left:auto;margin-right:auto}
.dx-tbl,.dx-box,.dx-pb,.dx-ix,.dx-refs,.dx-land,.dx-tabpart{clear:both} .dx-tabpart{display:flow-root}
.dx-prb{display:inline-block;width:0;height:1px} .dx-fl0{display:none} .dx-brk{display:block;break-before:page}`;
  const CSS = CAP_CSS + Maths.CSS + ` .dx-xr,.dx-xu,.dx-ixe{text-decoration:none} .dx-ix{margin:0 0 1.2em} .dx-ix.none{display:none} .dx-abr{display:flex;margin:.2em 0;text-indent:0;text-align:left;break-inside:avoid} .dx-abr b{flex:0 0 7em} .dx-abr span{flex:1 1 auto;min-width:0} .dx-ixh{font-weight:bold;font-size:1.25em;margin:0 0 .5em;break-after:avoid}
.dx-prev a.dx-ixe{color:inherit} .dx-ixe{display:flex;align-items:baseline;margin:.28em 0;text-indent:0;text-align:left;break-inside:avoid} .dx-ixe .t{flex:0 1 auto;min-width:0} .dx-ixe .t b{font-weight:bold} .dx-ixe .d{flex:1 1 1.5em;min-width:1.5em;margin:0 .4em;border-bottom:1.5px dotted #999} .dx-ixe .n{flex:none;min-width:1.7em;text-align:right}
.dx-ixe.l1{padding-left:1.4em} .dx-ixe.l2{padding-left:2.8em} .dx-ixe.l3{padding-left:4.2em} .dx-ixe.l4{padding-left:5.6em}`;
  if (typeof document !== 'undefined') { const st = document.createElement('style'); st.textContent = CAP_CSS; document.head.appendChild(st); }      // for Preview without pages
  return {ID, IX_SRC, IX_NAME, NO_NAMES, REFS, ixText, ixCss, offTabs, offText, list, capOf, captions, mentions, NOTED, abbrIn, named, typing, apply, fill, urls, CSS, slug};
})();
