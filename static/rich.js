/* PaperShelf – the writing box of the documents that shows the formatting while you write (bold, titles, lists, citations…).
   The text underneath is the same as always (Markdown with a few marks of our own): the marks are only hidden, never removed,
   so typing together, comments, versions, exports and members with an older PaperShelf are not affected.
   Built on CodeMirror (static/vendor/codemirror). The element it returns answers like a <textarea> (value, selectionStart,
   setSelectionRange…), so docs.js works in the same way with this box and with the plain one. */
'use strict';

const Rich = (() => {
  if (typeof CM === 'undefined') return null;
  const {EditorState, EditorSelection, StateField, StateEffect, Transaction, Annotation, Prec, findClusterBreak, EditorView, Decoration, WidgetType, keymap, placeholder, standardKeymap} = CM;
  const COLORS = {red: '#d64545', orange: '#d9822b', green: '#2f9e44', blue: '#2f6fd6', purple: '#8b5cf6', grey: '#808a96', gray: '#808a96'};

  const FONTS = Notes.FONTS;

  /* ------------------------------------------------------------- reading the marks (the same rules as Preview, notes.js)
     A token is a piece of the text that is not shown as it is: {f, t, k, …}
       k 'open' / 'close'  the two marks around a formatted piece (same `p`)
       k 'line'            the mark that begins a line: # title, - item, > quote, {center}
       k 'atom'            something shown in its own way: a citation, a picture, a page break
       k 'url'             the address of a link */
  const FILL = '\u0001', J = '\u2060', WORD = /[\p{L}\p{N}_]/u;      // J: an invisible joiner next to the star of italics inside a word (*N*s is not italic for Markdown, with it it is, in older versions too)
  const PAIRS = [      // [style, pattern, length of the opening mark, of the closing one]; group 1: what comes before
    ['under', /()<u>(.+?)<\/u>/g, () => 3, 4],
    ['sup', /()<sup>(.+?)<\/sup>/g, () => 5, 6],
    ['sub', /()<sub>(.+?)<\/sub>/g, () => 5, 6],
    ['bi', /()\*\*\*(?!\s)([^*]+)\*\*\*/g, () => 3, 3],
    ['bold', /()\*\*(.+?)\*\*(?!\*)/g, () => 2, 2],
    ['italic', /(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, () => 1, 1],
    ['strike', /()~~(.+?)~~/g, () => 2, 2],
    ['hl', /()==(\{(?:yellow|green|blue|pink|orange)\})?(.+?)==/g, m => 2 + (m[2] || '').length, 2],
    ['tc', /()\{(red|orange|green|blue|purple|grey|gray)\}(.+?)\{\/\}/g, m => m[2].length + 2, 3],
    ['sz', /()\{((?:[5-9]|[1-9]\d)(?:\.5)?)pt\}(.+?)\{\/pt\}/g, m => m[2].length + 4, 5],
    ['fn', new RegExp(`()\\{font:(${Object.keys(FONTS).join('|')})\\}(.+?)\\{\\/font\\}`, 'g'), m => m[2].length + 7, 7],
    ['bx', new RegExp('()' + Notes.BOX_RE.source, 'g'), m => m[2].length + 6, 6]];
  const memo = new Map();
  function inlineTokens(line, caret, cell) {      // caret: the cursor in this line (-1: elsewhere): a space just typed at the end of an italic piece must not undo it
    const key = caret >= 0 && /\*/.test(line) && /\s/.test(line[caret - 1] || '') && line[caret] === '*' ? line + '\u0002' + caret : line, mk = cell ? key + '\u0003' : key;
    let out = memo.get(mk); if (out) return out;
    if (key !== line && (out = inlineTokens(line, -1, cell)).some(k => k.f <= caret && caret < k.t)) return out;      // that star is the beginning of something
    out = []; let s = line;
    const blank = (a, b) => { s = s.slice(0, a) + FILL.repeat(b - a) + s.slice(b); };
    const each = (re, fn) => { for (const m of [...s.matchAll(re)]) fn(m, m.index, m.index + m[0].length); };
    if (line.includes('{panels:')) each(new RegExp(Notes.PAN_SRC, 'g'), (m, a, b) => { const p = /!\[([^\]\n]*)\]\(img:([0-9a-f]{16})\)/.exec(m[1]); out.push({f: a, t: b, k: 'atom', w: 'img', id: p[2], alt: [...m[1].matchAll(/!\[([^\]\n]*)\]/g)].map(x => x[1]).join(', '), pc: +m[4] || 0, pans: m}); blank(a, b); });
    each(Notes.PIC_G, (m, a, b) => { const o = Notes.picOpt(m[3], m[4]); out.push({f: a, t: b, k: 'atom', w: 'img', id: m[2], alt: m[1], pc: o.w, o}); blank(a, b); });
    if (cell) { each(/<br>/g, (m, a, b) => { out.push({f: a, t: b, k: 'atom', w: 'br'}); blank(a, b); }); each(/\\(?=\|)/g, (m, a, b) => { out.push({f: a, t: b, k: 'esc'}); }); }
    each(/`([^`\n]+)`/g, (m, a, b) => { const p = {s: 'code'}; out.push({f: a, t: a + 1, k: 'open', p}, {f: b - 1, t: b, k: 'close', p}); blank(a, b); });
    if (s.includes('^[')) for (const [a, b] of Notes.noteHits(s)) { out = out.filter(x => x.f < a || x.f >= b); out.push({f: a, t: b, k: 'atom', w: 'note', raw: line.slice(a, b)}); blank(a, b); }
    if (s.includes('$')) each(new RegExp(Maths.SRC, 'gu'), (m, a, b) => { const k = Maths.make(m); out = out.filter(x => x.k !== 'esc' || x.f < a || x.f >= b); out.push({f: a, t: b, k: 'atom', w: 'math', tex: cell ? k.tex.replace(/\\\|/g, '|') : k.tex, dsp: k.dsp}); blank(a, b); });
    each(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|doi:|#)[^)\s]*)\)/g, (m, a, b) => { const p = {s: 'link', url: m[2]}, u = a + 1 + m[1].length; out.push({f: a, t: a + 1, k: 'open', p}, {f: u, t: b, k: 'close', p, url: 1}); blank(a, a + 1); blank(u, b); });
    each(/\[([^\]\n]{0,60}?-?@[^\]\n]{1,2000})\](?!\()/g, (m, a, b) => { out.push({f: a, t: b, k: 'atom', w: 'cite', raw: m[0]}); blank(a, b); });
    each(/(^|[^\w@.\-\/\u0001])@([A-Za-z][A-Za-z0-9]*)(?![\w@])/g, (m, a, b) => { const f = a + m[1].length; out.push({f, t: b, k: 'atom', w: 'cite', raw: '@' + m[2]}); });
    let c = key === line ? -1 : caret;
    if (c >= 0) { const n = /\s+$/.exec(s.slice(0, c))[0].length; if (s[c - n - 1] === '*') c = -1; else s = s.slice(0, c - n) + 'x'.repeat(n) + s.slice(c); }
    for (const [st, re, on, cn] of PAIRS) each(re, (m, a0, b) => {
      const a = a0 + m[1].length, n = on(m), p = {s: st}; if (a + n >= b - cn) return; const j0 = s[a - 1] === J ? 1 : 0, j1 = s[b] === J ? 1 : 0;
      if (st === 'hl') p.c = (m[2] || '{yellow}').slice(1, -1); if (st === 'tc' || st === 'sz' || st === 'fn' || st === 'bx') p.c = m[2];
      out.push({f: a - j0, t: a + n, k: 'open', p}, {f: b - cn, t: b + j1, k: 'close', p}); blank(a - j0, a + n); blank(b - cn, b + j1);
    });
    out.sort((x, y) => x.f - y.f || x.t - y.t);
    for (const x of out) if (x.p) x.p[x.k] = x;
    if (memo.size > 6000) memo.clear(); memo.set(mk, out); return out;
  }
  const IX = new RegExp(`^${Links.IX_SRC}\\s*$`), SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/, AL = /^\s*\{(left|center|right|justify)\}(?: (?![ \t]))?/;
  /* tables: lines with a bar at both ends, the second one of dashes. The bars are hidden and every cell is drawn as a box, but the text stays
     the text: cursors, comments and suggestions work inside a cell as everywhere else. */
  const isRow = l => /^\s*\|.*\|\s*$/.test(l) && !/^\s*\|\s*$/.test(l), isSep = l => /^\s*\|[\s:|-]+\|\s*$/.test(l) && l.includes('-'), MID = /^\s*\|(\s*:?-{3,}:?\s*\|?)+\s*$/;
  const bars = l => { const o = []; for (let i = 0; i < l.length; i++) if (l[i] === '|' && l[i - 1] !== '\\') o.push(i); return o; };
  const alignOf = c => { if (Notes.tblDec(c)) return 'dec'; c = c.trim(); return /^:-*:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : 'left'; };
  const PRE = /^(?:#{1,6}\s+|\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+|\{list:\w+\}[ \t]*)?|\s*>\s?|\{(?:left|center|right|justify)\}(?: (?![ \t]))?)+$/;
  const PRE2 = /^(?:#{1,6}\s+|\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+|\{list:\w+\}[ \t]*)?|\s*>\s?)?(?:\s*\{(?:left|center|right|justify)\}(?: (?![ \t]))?)?/;
  const sizeCols = (T, cw) => { const all = cw.reduce((a, b) => a + b, 0); T.cw = cw; T.w = cw.map(x => 100 * x / all); T.all = all; };      // cw: hundredths of the width of the text
  function tableFrom(L, i, at, caret, add, struckAt) {      // L[i]: its first line, at: where it begins
    const rows = [], al = bars(L[i + 1]).slice(0, -1).map((b, k, B) => alignOf(L[i + 1].slice(b + 1, B[k + 1] ?? L[i + 1].lastIndexOf('|')))); let o = at, n = i, end = at, lastMid = -1;
    const T = {f: at, rows, al, sep: null, mids: [], cw: null, side: ''};
    for (; n < L.length && (n === i || n === i + 1 || isRow(L[n])); n++) {
      const l = L[n], f = o; o += l.length + 1; end = f + l.length;
      if (n === i + 1 || (n > i + 1 && MID.test(l))) { if (n === i + 1) T.sep = {f, t: end}; else { lastMid = rows.length; T.mids.push({f, t: end}); } const r = rows[rows.length - 1]; r.closing.t = end; r.tail = end; continue; }
      const B = bars(l), r = {f, t: end, tail: end, cells: [], B: B.map(b => f + b), h: Notes.tblRow(l), n}; rows.push(r);
      for (let c = 0; c < B.length - 1; c++) {
        const p = f + B[c], q = f + B[c + 1], raw = l.slice(B[c] + 1, B[c + 1]), blank = !raw.trim(), lead = /^\s/.test(raw) && (raw.length > 1 || !blank) ? 1 : 0, x = {f: p + 1 + lead, raw, col: c, from: c ? p : f, to: q, span: 1};
        let e = blank ? Math.min(q, x.f) : p + 1 + raw.trimEnd().length; const base = e; if (caret > e && caret <= q && caret >= x.f) e = caret; x.t = e; x.e = base; x.ext = e > base;
        const show = blank ? Math.min(q, Math.max(e, x.f + 1)) : e; add({f: x.from, t: x.f, k: 'bar'}); if (q > show) add({f: show, t: q, k: 'bar', pad: 1}); r.cells.push(x);
      }
      r.closing = {f: f + B[B.length - 1], t: end, k: 'bar'};
    }
    for (const [k, r] of rows.entries()) {
      add(r.closing); r.head = k === 0 || k < lastMid;
      for (let c = r.cells.length - 1; c > 0; c--) if ((r.head && r.cells[c].raw === '') || Notes.isLeft(r.cells[c].raw)) { if (r.cells[c].raw) add({f: r.cells[c].f, t: r.cells[c].e, k: 'bar'}); const y = r.cells[c]; r.cells[c - 1].span += y.span; r.cells[c - 1].to = y.to; r.cells.splice(c, 1); }      // "Monday||": one cell over two columns
    }
    rows.forEach((r, k) => { for (const c of r.cells) if (Notes.isUp(c.raw)) { add({f: c.f, t: c.e, k: 'bar'}); const u = rows[k - 1]?.cells.find(y => y.col === c.col && y.span === c.span); if (u) { c.up = true; u.down = true; } } });
    { const G = rows.map(r => r.B.slice(0, -1).map((b, k) => L[r.n].slice(b - r.f + 1, r.B[k + 1] - r.f))), S = Notes.tblSums(G, rows.filter(r => r.head).length); if (S !== G) rows.forEach((r, k) => { for (const c of r.cells) if (Notes.FORM.test(c.raw)) { const m = Notes.FORM.exec(c.raw), f = c.from + (c.col ? 1 : r.B[0] - c.from + 1) + m.index; add({f, t: f + m[0].length, k: 'atom', w: 'sum', v: S[k][c.col].slice(G[k][c.col].indexOf(m[0]), S[k][c.col].length - G[k][c.col].length + G[k][c.col].indexOf(m[0]) + m[0].length), form: m[1]}); c.val = S[k][c.col]; } }); }
    al.forEach((a, k) => { if (a !== 'dec') return; const C = rows.filter(r => !r.head).map(r => r.cells.find(c => c.col === k && c.span === 1 && !c.up)).filter(Boolean); Notes.tblPads(C.map(c => (c.val ?? c.raw).replace(/\*\*|\{[^{}]*\}|<[^>]*>/g, ''))).forEach((p, j) => { C[j].pad = p; }); });
    T.t = end; T.n = n - i; const cols = Math.max(...rows.map(r => r.cells.reduce((a, x) => a + x.span, 0)), 1), w = new Array(cols).fill(5);
    for (const r of rows) for (const x of r.cells) if (x.span === 1) w[x.col] = Math.max(w[x.col], Math.min(46, ...[Math.max(...(x.val ?? x.raw).trim().split('<br>').map(y => y.length))]) + 3);
    const sum = w.reduce((a, b) => a + b, 0); T.cols = cols; T.w = w.map(x => 100 * x / sum); T.em = Math.max(16, sum * 0.62);
    const cw = Notes.tblCols(L[i + 1]); if (cw && cw.length >= cols) { sizeCols(T, cw.slice(0, cols)); T.side = Notes.tblSide(L[i + 1]); } return T;
  }
  // the boxes of the text (notes.js) with the places of their two lines; what a suggestion deletes is not read: [{o: {f, t}, c: {f, t}, a, b (line numbers), spec}]
  function boxesOf(text, L, struck) {
    if (!text.includes('<!-- box: ')) return [];
    const at = []; let o = 0; for (const l of L) { at.push(o); o += l.length + 1; }
    return Notes.boxLines(liveLines(text, L, struck, 'box')).map(b => ({...b, o: {f: at[b.a], t: at[b.a] + L[b.a].length}, c: {f: at[b.b], t: at[b.b] + L[b.b].length}}));
  }
  // the lines without what a suggestion deletes (only those with some words in them, if given)
  function liveLines(text, L, struck, only = '') {
    const at = []; let o = 0; for (const l of L) { at.push(o); o += l.length + 1; }
    return struck.length ? L.map((l, i) => { let s = '', q = at[i]; const e = q + l.length; if (!l.includes(only)) return l; for (const [a, b] of struck.slice().sort((x, y) => x[0] - y[0])) { if (b <= q || a >= e) continue; s += text.slice(q, Math.max(q, a)); q = b; } return s + text.slice(Math.min(q, e), e); }) : L;
  }
  // the whole text: {lines: [{f, t, cls, …}], toks: [...], tables, boxes} with places counted from the start of the text.
  // struck: the pieces that a suggestion deletes [[from, to]]: they are read by themselves, as if they were not part of the line
  function scan(text, caret, struck = []) {
    const L = text.split('\n'), lines = [], toks = [], tables = [], boxes = boxesOf(text, L, struck), edges = new Set(boxes.flatMap(b => [b.a, b.b])), cont = Notes.contLines(liveLines(text, L, struck)); let o = 0, code = false, table = 0, al = '';
    const put = k => { if (k.t > k.f) toks.push(k); };
    const words = (s, f, c, cell) => {      // the marks inside a piece of a line
      const cut = struck.filter(([a, b]) => a < f + s.length && b > f).map(([a, b]) => [Math.max(0, a - f), Math.min(s.length, b - f)]);
      let m = s; for (const [a, b] of cut) m = m.slice(0, a) + FILL.repeat(b - a) + m.slice(b);
      for (const [q, d] of [[m, 0], ...cut.map(([a, b]) => [s.slice(a, b), a])]) {
        const map = new Map();
        for (const k of inlineTokens(q, d || q !== m ? -1 : c, cell)) { const y = {...k, f: f + d + k.f, t: f + d + k.t}; if (k.p) { let z = map.get(k.p); if (!z) map.set(k.p, z = {...k.p}); z[k.k] = y; y.p = z; } toks.push(y); }
      }
    };
    for (let i = 0; i < L.length; i++) {
      const s = L[i], x = {f: o, t: o + s.length, cls: ''}; lines.push(x); const at = o; o += s.length + 1;
      const add = k => { toks.push({...k, f: at + k.f, t: at + k.t}); };
      if (table > 0) { table--; const T = tables[tables.length - 1], r = T.rows.find(y => y.f === at); if (r) { x.row = r; x.table = T; } continue; }
      if (/^\s*```/.test(s)) { code = !code; x.cls = 'dx-r-code dx-r-dim'; al = ''; continue; }
      if (code) { x.cls = 'dx-r-code'; continue; }
      if (edges.has(i)) { add({f: 0, t: s.length, k: 'atom', w: 'bx'}); al = ''; continue; }
      if (cont[i]) {      // one more line in an item of a list: lined up with its text
        const k = cont[i], it = lines[k.i]; let p = 0; const gone = () => { for (const [a, b] of struck) if (a === at + p && b <= at + s.length && b > a && PRE.test(text.slice(a, b))) { add({f: p, t: b - at, k: 'line', gone: 1}); p = b - at; } };
        gone(); const n = Math.min(k.n, /^[ \t]*/.exec(s.slice(p))[0].length); add({f: p, t: p + n, k: 'line'}); p += n; gone();
        x.cls = 'dx-r-lc'; x.block = 'lc'; x.ind = Math.min(6, k.lvl); if (it.wide) x.wide = 1; if (it.al) x.al = it.al; al = '';
        words(s.slice(p), at + p, caret >= at + p && caret <= at + s.length ? caret - at - p : -1); continue;
      }
      if (isRow(s) && isSep(L[i + 1] || '') && !isSep(s)) {
        const T = tableFrom(L, i, at, caret, put); tables.push(T); table = T.n - 1; al = ''; x.row = T.rows[0]; x.table = T;
        for (const r of T.rows) for (const c of r.cells) if (c.t > c.f) words(text.slice(c.f, c.t), c.f, caret >= c.f && caret <= c.t ? caret - c.f : -1, true);
        continue;
      }
      if (s.includes('|') && (L[i + 1] || '').includes('|') && SEP.test(L[i + 1] || '')) { let n = i; while (n < L.length && L[n].trim() && L[n].includes('|')) n++; x.cls = 'dx-r-table'; x.raw = n; al = ''; continue; }
      const up = lines[lines.length - 2]; if (up?.raw > i) { x.cls = 'dx-r-table'; x.raw = up.raw; continue; }
      if (!s.trim()) { al = ''; continue; }
      if (/^<!-- page break -->\s*$/.test(s)) { add({f: 0, t: s.length, k: 'atom', w: 'pb'}); al = ''; continue; }
      { const x = Notes.PN_RE.exec(s); if (x) { add({f: 0, t: s.length, k: 'atom', w: 'pn', fmt: x[1], from: x[2] || ''}); al = ''; continue; } }
      { const x = /^<!-- (\/?)landscape -->\s*$/.exec(s); if (x) { add({f: 0, t: s.length, k: 'atom', w: x[1] ? 'ld1' : 'ld0'}); al = ''; continue; } }
      if (/^<!-- references -->\s*$/.test(s)) { add({f: 0, t: s.length, k: 'atom', w: 'refs'}); al = ''; continue; }
      { const x = IX.exec(s); if (x) { add({f: 0, t: s.length, k: 'atom', w: 'ix', ix: x[1], n: x[2] || '', off: x[3] || '', sz: x[4] || '', wd: x[5] || '', ps: x[6] || ''}); al = ''; continue; } }
      if (/^<!--.*-->\s*$/.test(s)) { x.cls = 'dx-r-dim'; al = ''; continue; }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(s)) { add({f: 0, t: s.length, k: 'atom', w: 'hr'}); al = ''; continue; }
      let p = 0, m;
      for (const [a, b] of struck) if (a === at + p && b < at + s.length && PRE.test(text.slice(a, b))) { add({f: p, t: b - at, k: 'line', gone: 1}); p = b - at; }      // a title's mark that a suggestion takes away
      const s1 = s.slice(p), q0 = p;
      if ((m = /^(#{1,6})\s+/.exec(s1))) { x.cls = 'dx-r-h' + Math.min(4, m[1].length); x.block = 'h'; x.lvl = m[1].length; p += m[0].length; add({f: q0, t: p, k: 'line', h: 1}); al = ''; }
      else if ((m = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+|\{list:(\w+)\}[ \t]*)?/.exec(s1))) {
        const num = /\d/.test(m[2]), box = m[3]?.[0] === '['; if (num && /^i$/i.test(m[4])) x.wide = 1; x.block = num ? 'ol' : 'ul'; x.cls = 'dx-r-li'; x.ind = Math.min(6, m[1].replace(/\t/g, '  ').length >> 1); p += m[0].length; al = '';
        add({f: q0, t: p, k: 'line', w: 'li', lab: box ? (/x/i.test(m[3]) ? '☑' : '☐') : Notes.listLabel(m[2], m[4]), box: box ? m[0].indexOf('[') + 1 : 0});
      }
      else if ((m = /^\s*>\s?/.exec(s1))) { x.cls = 'dx-r-quote'; x.block = 'quote'; p += m[0].length; add({f: q0, t: p, k: 'line'}); al = ''; }
      if ((m = AL.exec(s.slice(p)))) { add({f: p, t: p + m[0].length, k: 'line'}); if (x.block) x.al = m[1]; else al = m[1]; p += m[0].length; }
      { const g = struck.find(([a, b]) => a === at + q0 && b > at + p && b < at + s.length), r = g && PRE2.exec(text.slice(g[1], at + s.length)); if (r?.[0]) add({f: g[1] - at, t: g[1] - at + r[0].length, k: 'line'}); }      // the whole line rewritten: the mark of the new one
      if (!x.block) { x.cls = 'dx-r-p' + (lines[lines.length - 2]?.cls.startsWith('dx-r-p') ? '' : ' first'); if (al) x.al = al; }
      words(s.slice(p), at + p, caret >= at && caret <= at + s.length ? caret - at - p : -1);
    }
    toks.sort((x, y) => x.f - y.f || x.t - y.t); return {lines, toks, tables, boxes};
  }

  /* ------------------------------------------------------------- what is drawn instead of a mark */
  class Item extends WidgetType {
    constructor(key, make, on) { super(); this.key = key; this.make = make; this.on = on; }
    eq(o) { return o.key === this.key; }
    toDOM(view) { return this.make(view); }
    ignoreEvent(e) { return !!this.on && e.type === 'mousedown'; }
  }
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text != null) e.textContent = text; return e; };

  // something that is not in the text, between two of its lines (the form of a caption): it has its own keys and mouse
  class Hold extends WidgetType { constructor(node) { super(); this.node = node; } eq(o) { return o.node === this.node; } toDOM() { return this.node; } ignoreEvent() { return true; } destroy() { /* it is used again */ } }
  // the pictures and the tables of the text: [{kind, a, b: their lines, f, t}], and the line with the caption of one: under a picture, over a table, or the other way round when that one is not of its neighbour
  function thingsOf(S, text) {
    const out = [], n = S.lines.length, str = i => text.slice(S.lines[i].f, S.lines[i].t), next = (i, d) => { do i += d; while (i >= 0 && i < n && !str(i).trim()); return i >= 0 && i < n ? i : -1; };
    const row = p => { let a = 0, b = n - 1; while (a < b) { const m = (a + b) >> 1; if (S.lines[m].t < p) a = m + 1; else b = m; } return a; };
    const alone = x => !text.slice(x.f, x.t).replace(Notes.PIC_G, '').replace(AL, '').trim();      // a picture among the words has no caption of its own
    for (const T of S.tables) out.push({kind: 'tab', f: T.f, t: T.t, a: row(T.f), b: row(T.t)});
    for (const k of S.toks) if (k.w === 'img') { const i = row(k.f), x = S.lines[i]; if (k.o?.fl && (k.o.fl === 'in' || !alone(x))) { k.loose = true; continue; } if (x.table || out.some(y => y.kind === 'fig' && y.a === i)) continue; out.push({kind: 'fig', f: x.f, t: x.t, a: i, b: i}); }
    out.sort((x, y) => x.f - y.f); const has = new Map(), is = i => i >= 0 && !S.lines[i].table && !/^#/.test(str(i)) && !out.some(y => y.a === i) && Links.capOf(str(i), true);
    for (const x of out) if (x.kind === 'fig') { const w = str(x.a).replace(/^.*\]\(img:[0-9a-f]{16}\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?(?:[ \t]*\{panels:[^{}\n]*\})?/, ''); if (w.trim() && Links.capOf(w, true)) x.cap = x.a; }      // in the picture's own paragraph: the words after it
    for (const [side, any] of [[1, false], [-1, false], [1, true]]) for (const x of out) if (x.cap == null) {      // first the ones of its own kind in their usual place
      const d = (x.kind === 'fig' ? 1 : -1) * side, i = next(d > 0 ? x.b : x.a, d); if (has.has(i)) continue; const c = is(i); if (!c || (!any && /^(fig|tab)-/.test(c.key) && !c.key.startsWith(x.kind))) continue; has.set(i, x); x.cap = i;
    }
    return out;
  }

  function create(parent, opts) {
    const can = !opts.readOnly, ext = Annotation.define(), setMarks = StateEffect.define(), setCiteMarks = StateEffect.define(), redraw = StateEffect.define(), setStruck = StateEffect.define(), setSize = StateEffect.define(), setKeep = StateEffect.define();
    const K = StateField.define({create: () => opts.struck || [], update(v, tr) { for (const e of tr.effects) if (e.is(setStruck)) return e.value; return tr.docChanged ? v.map(([a, b]) => [tr.changes.mapPos(a, 1), tr.changes.mapPos(b, -1)]).filter(([a, b]) => b > a) : v; }});
    // the border being dragged: {f: the table, w: its columns, rf, h: a row and its height}, shown before it is written
    const Z = StateField.define({create: () => null, update(v, tr) { for (const e of tr.effects) if (e.is(setSize)) return e.value; return v && tr.docChanged ? {...v, f: tr.changes.mapPos(v.f, 1), ...(v.rf != null ? {rf: tr.changes.mapPos(v.rf, 1)} : {})} : v; }});
    // the selection stays visible while one works outside the text (searching a paper to cite, for one): the browser shows it only where the keyboard is
    const KEEP = Decoration.mark({class: 'dx-r-keep', inclusive: true}), kept = (on, st) => { const m = st.selection.main; return {on, d: on && !m.empty ? Decoration.set([KEEP.range(m.from, m.to)]) : Decoration.none}; };
    const A = StateField.define({create: st => kept(false, st), update(v, tr) { let on = v.on; for (const e of tr.effects) if (e.is(setKeep)) on = e.value; return on !== v.on || (on && (tr.selection || tr.docChanged)) ? kept(on, tr.state) : v; }, provide: f => Prec.low(EditorView.decorations.from(f, v => v.d))});
    // a citation, or the address of a link, with the cursor inside is shown as it is written, to change it
    const openAt = (k, sel) => k.k === 'line' ? false : sel.from > k.f && sel.to < k.t;
    const widget = (k, cites) => {
      if (k.w === 'li') return new Item('li' + k.lab, view => {
        const e = el('span', 'dx-r-bul' + (k.box ? ' box' : ''), k.lab);
        if (k.box && can) e.addEventListener('mousedown', ev => { ev.preventDefault(); const at = view.posAtDOM(e), s = view.state.doc.lineAt(at), m = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(s.text); if (m) view.dispatch({changes: {from: s.from + m[0].length - 2, to: s.from + m[0].length - 1, insert: m[1] === ' ' ? 'x' : ' '}, userEvent: 'input.box'}); });
        return e;
      }, !!k.box);
      if (k.w === 'cite') { const c = cites.get(k.f) || {t: k.raw}; return new Item('c' + c.t + k.raw, view => { const L = c.n > 1 ? [/(?<=;)/, /(?<=,)/].map(r => c.t.split(r)).find(x => x.length === c.n) : null, e = el('span', 'dx-r-cite' + (c.bad ? ' bad' : ''), L ? null : c.t); if (L) for (const x of L) e.appendChild(el('span', 'p', x));      // each paper of a citation by itself
        e.title = (c.title || k.raw) + (can ? ' – click to change it, double-click to write in it' : ''); if (can && opts.onCite) e.addEventListener('click', ev => { if (ev.button || ev.detail > 1 || ev.shiftKey || !view.state.selection.main.empty) return; const at = view.posAtDOM(e); view.dispatch({selection: {anchor: at + k.raw.length}}); view.focus(); opts.onCite(at, L ? [...e.children].indexOf(ev.target.closest('.p')) : -1); });
        if (can) e.addEventListener('dblclick', ev => { ev.preventDefault(); const at = view.posAtDOM(e); view.dispatch({selection: {anchor: at + k.raw.length - (k.raw[0] === '[' ? 1 : 0)}}); view.focus(); }); return e; }); }
      if (k.w === 'note') return new Item(`n${k.no}|${k.raw}`, view => {      // a footnote: its number; a click opens its words
        const e = el('sup', 'dx-r-note', String(k.no)); e.title = k.raw.slice(2, -1) + (can ? ' – click to change it' : ''); if (can && opts.onNote) e.addEventListener('click', ev => { if (ev.button || ev.shiftKey) return; const at = view.posAtDOM(e); opts.onNote({f: at, t: at + k.raw.length}); }); return e; });
      if (k.pans) return new Item('pans' + k.pans[0] + [...k.pans[1].matchAll(/img:(\w+)/g)].map(m => Notes.panel.aspect(m[1])).join(), view => {
        const e = el('span', 'dx-r-pans'); e.innerHTML = Notes.panelHtml(k.pans[1], k.pans[2], k.pans[3], k.pans[4], (id, alt, i) => `<img class="dx-r-img" data-pan="${i}" data-id="${id}">`, opts.slot && can ? opts.slot : null, k.pans[5]);
        const A = [...k.pans[1].matchAll(/!\[([^\]\n]*)\]/g)]; e.querySelectorAll('img').forEach((g, i) => { g.alt = A[i][1]; g.src = opts.img(g.dataset.id); g.addEventListener('load', () => view.requestMeasure()); g.addEventListener('error', () => { g.classList.add('gone'); view.requestMeasure(); }); }); return e; });
      if (k.w === 'img') return new Item(`i${k.id}|${k.pc}|${k.alt}|${k.o.fl}|${k.o.crop}${k.o.crop ? '|' + Notes.panel.aspect(k.id) : ''}`, view => {
        const g = el('img', 'dx-r-img'), c = k.o.crop, e = c ? el('span', 'dx-r-img cr') : g; if (c) { g.className = ''; g.style.cssText = Notes.cropCss(c); e.style.aspectRatio = Notes.cropAsp(k.id, c).toFixed(4); e.appendChild(g); } if (k.o.fl) e.classList.add('fl-' + k.o.fl);
        g.alt = k.alt; g.src = opts.img(k.id); g.draggable = false; if (k.pc) e.style.width = Math.min(100, Math.max(k.o.fl === 'in' ? 1 : 5, k.pc)) + '%'; g.addEventListener('load', () => view.requestMeasure()); g.addEventListener('error', () => { e.classList.add('gone'); view.requestMeasure(); }); return e; });
      if (k.w === 'math') return new Item((k.dsp ? 'M' : 'm') + k.tex, view => {
        const e = el('span', 'dx-r-math' + (k.dsp ? ' dsp' : '')); e.innerHTML = Maths.html(k.tex, k.dsp); if (!can || !opts.onMath) return e; e.title = 'Click to change the formula';
        e.addEventListener('click', ev => { if (ev.button || ev.shiftKey || !view.state.selection.main.empty) return; const at = view.posAtDOM(e), y = info(view.state).toks.find(x => x.w === 'math' && x.f === at); if (y) { ta.setSelectionRange(y.t, y.t); opts.onMath(); } }); return e;
      });
      if (k.w === 'br') return new Item('br', () => document.createElement('br'));
      if (k.w === 'refs') return new Item('refs', view => { const e = el('div', 'dx-r-refs', ''); opts.refs?.(e); if (window.ResizeObserver) new ResizeObserver(() => view.requestMeasure()).observe(e); return e; }, true);      // the bibliography: docs.js fills it
      if (k.w === 'sum') return new Item('sum' + k.v + (k.sty || []).map(p => p.s + (p.c || '')).join('|'), () => { let e = el('span', 'dx-r-sum', k.v);  e.title = k.form === 'sum' ? 'The sum of the numbers above' : k.form.endsWith('%') ? `${k.form} of the numbers above` : 'The sum of the numbers on the left'; for (const p of (k.sty || []).slice().reverse()) { const y = styleMark(p).spec, o = el('span', y.class || y.attributes?.class || ''); if (y.attributes?.style) o.style.cssText = y.attributes.style; o.appendChild(e); e = o; } return e; });
      if (k.w === 'ix') return new Item('ix' + k.ix + k.n + '|' + k.off + '|' + [k.sz, k.wd, k.ps], view => { const e = el('div', 'dx-r-refs dx-r-ix', ''); e.dataset.ix = k.ix; e.dataset.n = k.n; e.dataset.off = k.off; e.dataset.sz = k.sz; e.dataset.wd = k.wd; e.dataset.ps = k.ps; opts.refs?.(e); if (window.ResizeObserver) new ResizeObserver(() => view.requestMeasure()).observe(e); return e; }, true);      // the contents, the lists of figures and tables: docs.js too
      if (k.w === 'bx') return new Item('bx', () => el('span', 'dx-r-bxe', ''));
      if (k.w === 'ld0' || k.w === 'ld1') return new Item(k.w, () => el('span', 'dx-r-pb', k.w === 'ld0' ? 'Landscape page' : 'End of the landscape page'));
      if (k.w === 'pn') return new Item(`pn${k.fmt}|${k.from}`, view => {
        const e = el('span', 'dx-r-pb dx-r-pn', 'Page numbers from here: ' + Notes.pnWords(k.fmt, k.from)); if (!can || !opts.onPages) return e; e.title = 'Click to change the page numbers from here';
        e.addEventListener('click', ev => { if (ev.button || ev.shiftKey) return; opts.onPages(view.state.doc.lineAt(view.posAtDOM(e)).from); }); return e; });
      if (k.w === 'pb') return new Item('pb', () => el('span', 'dx-r-pb', 'Page break'));
      return new Item('hr', () => el('span', 'dx-r-hr', ''));
    };
    const HIDE = Decoration.replace({}), markOf = new Map(), lineOf = new Map();
    const styleMark = p => { const key = p.s + (p.c || ''); let d = markOf.get(key); if (!d) markOf.set(key, d = Decoration.mark(p.s === 'tc' ? {attributes: {style: `color:${COLORS[p.c]}`}} : p.s === 'sz' ? {attributes: {class: 'dx-sz', style: `font-size:calc(${p.c} * var(--dx-pt, 1pt))`}} : p.s === 'fn' ? {attributes: {class: 'dx-fn', style: `font-family:${FONTS[p.c]}`}} : {class: p.s === 'bx' ? `dx-ibox ${Notes.boxCls(p.c)}` : `dx-r-${p.s}${p.s === 'hl' ? ' hl-' + p.c : ''}`})); return d; };
    const lineMark = x => { const key = x.cls + (x.al || '') + (x.ind || 0) + (x.wide || ''); let d = lineOf.get(key); if (!d) lineOf.set(key, d = Decoration.line({attributes: {class: x.cls + (x.al ? ' al-' + x.al : ''), ...(x.ind || x.wide ? {style: `--ind:${x.ind || 0}${x.wide ? ';--lw:2.4em' : ''}`} : {})}})); return d; };
    function read(state) {
      const text = state.doc.toString(), sel = state.selection.main, S = scan(text, sel.empty ? sel.head : -1, state.field(K)), cut = state.field(K), cites = opts.cites ? opts.cites(S.toks.filter(k => k.w === 'cite' && ((k.gone = cut.some(([a, b]) => a <= k.f && b >= k.t)) || true)), text) : new Map(), all = [], hid = [];
      { let n = null; for (const k of S.toks) if (k.w === 'note') { if (n == null) n = opts.notesUp?.() || 0; k.no = cut.some(([a, b]) => a <= k.f && b >= k.t) ? '×' : ++n; } }
      S.toks = S.toks.filter(k => k.w !== 'cite' || cites.has(k.f));      // not one of our papers and not written as a citation: plain text
      for (const x of S.lines) if (x.cls || x.al) all.push(lineMark(x).range(x.f));
      for (const k of S.toks) {
        if (k.k === 'open' && k.p.close.f > k.t) all.push(styleMark(k.p).range(k.t, k.p.close.f));
        k.shown = (k.w === 'cite' || k.w === 'math' || k.url) && openAt(k, sel); if (k.shown) { all.push(Decoration.mark({class: 'dx-r-raw'}).range(k.f, k.t)); continue; }
        if (k.w === 'sum') k.sty = S.toks.filter(x => x.k === 'open' && x.t <= k.f && x.p.close.f >= k.t).map(x => x.p);      // a widget is not inside the styles around it: it takes them
        const r = (k.w ? Decoration.replace({widget: widget(k, cites)}) : HIDE).range(k.f, k.t); all.push(r); hid.push(r); const sk = k.w === 'cite' && cites.get(k.f)?.skip; if (sk) { const h = HIDE.range(k.t, sk); all.push(h); hid.push(h); }
      }
      const things = S.tables.length || S.toks.some(k => k.w === 'img') ? thingsOf(S, text) : [], capt = new Set(); let auto = [];
      const capf = [], LD = (i, c) => all.push(Decoration.line({attributes: {class: c}}).range(S.lines[i].f)), side = new Set();
      for (const x of things) if (x.kind === 'fig') {      // a picture at the side of the text: its line, and the one of its caption, take no height. Any other begins under those at the side
        const im = S.toks.find(k => k.w === 'img' && k.f >= x.f && k.t <= x.t), fl = im?.o?.fl; if (!fl || S.toks.some(k => k.w === 'img' && k !== im && k.f >= x.f && k.t <= x.t)) { LD(x.a, 'dx-r-clr'); continue; }
        side.add(x); LD(x.a, 'dx-r-fll'); const c = x.cap != null && x.cap !== x.a ? x.cap : null; if (c != null) { capt.add(c); LD(c, 'dx-r-fll' + ' dx-r-cap'); for (let i = Math.min(x.a, c) + 1; i < Math.max(x.a, c); i++) LD(i, 'dx-r-fll'); if (S.lines[c].t > S.lines[c].f) capf.push(Decoration.mark({inclusive: true, attributes: {class: `dx-r-fcap fl-${fl}`, style: `width:${im.pc}%`}}).range(S.lines[c].f, S.lines[c].t)); }
        for (let i = Math.max(x.a, c ?? x.a) + 1; i < S.lines.length - 1 && S.lines[i].f === S.lines[i].t; i++) LD(i, 'dx-r-capg');
      }
      const Zn = state.field(Z), Zt = Zn && S.tables.find(T => T.f === Zn.f); if (Zt) { if (Zn.w?.length === Zt.cols) sizeCols(Zt, Zn.w); if (Zn.rf != null) { const r = Zt.rows.find(y => y.f === Zn.rf); if (r) r.h = Zn.h; } }
      const rowf = [], noteOf = x => { let i = x.b + 1; while (i < S.lines.length && S.lines[i].f === S.lines[i].t) i++; const l = S.lines[i]; return l && !l.table && i !== x.cap && Links.NOTED.test(text.slice(l.f, l.t).replace(/[*_]/g, '')) ? i : -1; };
      for (const x of things) if (x.kind === 'tab') {      // a table at the side: the same, each of its rows is a block of its own there, with the caption and the note as wide as the table
        const T = S.tables.find(y => y.f === x.f); if (!T || S.boxes.some(b => b.a <= x.a && x.a <= b.b)) { if (T && T.side !== 'center') T.side = ''; continue; } if (T.side !== 'left' && T.side !== 'right') continue;
        side.add(x); const c = x.cap, n = noteOf(x), W = Math.min(Notes.SIDE_MAX, T.all).toFixed(2), a = Math.min(x.a, c ?? x.a), b = Math.max(x.b, c ?? x.b, n), at = new Set(T.rows.map(r => r.f));
        for (let i = a; i <= b; i++) { const l = S.lines[i]; if (i >= x.a && i <= x.b && !at.has(l.f)) continue; LD(i, 'dx-r-fll' + (i === c ? ' dx-r-cap' : i === n ? ' dx-r-tnote' : '')); if ((i === c || i === n) && l.t > l.f) capf.push(Decoration.mark({inclusive: true, attributes: {class: `dx-r-fcap fl-${T.side}${i === n ? ' note' : i < x.a ? ' up' : ''}`, style: `width:${W}%`}}).range(l.f, l.t)); }
        if (c != null) capt.add(c); T.rows.forEach((r, i) => rowf.push(Decoration.mark({inclusive: true, attributes: {class: `dx-r-row fl-${T.side}${i ? '' : ' first'}${i < T.rows.length - 1 ? '' : n >= 0 || c > x.b ? ' last near' : ' last'}`, style: `width:${W}%${r.h ? `;min-height:calc(${r.h} * var(--dx-pt, 1pt))` : ''}`}}).range(r.f, Math.max(r.cells[r.cells.length - 1].to, r.f + 1))));
        for (let i = b + 1; i < S.lines.length - 1 && S.lines[i].f === S.lines[i].t; i++) LD(i, 'dx-r-capg');
      }
      const mids = x => x.kind === 'tab' && S.tables.find(T => T.f === x.f)?.side === 'center';
      for (const x of things) if (x.cap != null && x.cap !== x.a && !side.has(x)) {      // the caption stays close to its picture or table
        capt.add(x.cap); const pl = S.lines[x.a], cl = S.lines[x.cap], im = x.kind === 'fig' && S.toks.find(k => k.w === 'img' && k.f >= x.f && k.t <= x.t), pc = im ? im.pc : 0, al = !cl.al && x.kind === 'fig' && /^(center|right)$/.test(pl.al) ? pl.al : !cl.al && mids(x) ? 'center' : '';
        all.push(Decoration.line({attributes: {class: `dx-r-cap ${x.kind}${al ? ' al-' + al : ''}`, ...(pc && pc < 100 && (cl.al || al) !== 'center' ? {style: `max-width:${Math.max(45, pc)}%`} : {})}}).range(cl.f)); const [a, b] = x.cap > x.b ? [x.b, x.cap] : [x.cap, x.a]; for (let i = a + 1; i < b; i++) all.push(Decoration.line({attributes: {class: 'dx-r-capg'}}).range(S.lines[i].f));
      }
      for (const x of things) if (x.kind === 'tab' && !side.has(x)) { const i = noteOf(x), l = S.lines[i]; if (l) { const T = mids(x) && S.tables.find(y => y.f === x.f); all.push(Decoration.line({attributes: {class: 'dx-r-tnote', ...(T ? {style: `padding-left:${((100 - T.all) / 2).toFixed(2)}%;padding-right:${((100 - T.all) / 2).toFixed(2)}%`} : {})}}).range(l.f)); for (let k = x.b + 1; k < i; k++) all.push(Decoration.line({attributes: {class: 'dx-r-capg'}}).range(S.lines[k].f)); } }
      const near = new Set();      // the lines before and after a picture or a table (with its caption): a bit more space there
      for (const x of things) if (!side.has(x)) {
        const a = Math.min(x.a, x.cap ?? x.a) - 1, b = Math.max(x.b, x.cap ?? x.b) + 1;
        for (const [i, c] of [[a, 'dx-r-fa'], [b, 'dx-r-fz']]) if (i >= 0 && i < S.lines.length && !near.has(i) && !S.lines[i].table) { near.add(i); all.push(Decoration.line({attributes: {class: c}}).range(S.lines[i].f)); }
      }
      if (opts.named) {      // "Fig. 1", "Table 2", "Section 3": links by themselves
        const mask = [...S.toks.filter(k => k.k === 'open' && /^(link|code)$/.test(k.p.s)).map(k => ({f: k.f, t: k.p.close.t})), ...S.toks, ...cut.map(([f, t]) => ({f, t}))].sort((x, y) => x.f - y.f); let q = 0;
        S.lines.forEach((x, i) => {
          while (q < mask.length && mask[q].t <= x.f) q++; if (x.block === 'h' || /dx-r-(?:code|dim)/.test(x.cls) || x.t - x.f < 4) return;
          let s = text.slice(x.f, x.t); for (let j = q; j < mask.length && mask[j].f < x.t; j++) { const a = Math.max(0, mask[j].f - x.f), b = Math.min(s.length, mask[j].t - x.f); if (b > a) s = s.slice(0, a) + (mask[j].w === 'cite' ? '\ue010' : FILL) + FILL.repeat(b - a - 1) + s.slice(b); }
          for (const [a, b, id] of opts.named(s, capt.has(i))) auto.push({f: x.f + a, t: x.f + b, id});
        });
        for (const x of auto) all.push(Decoration.mark({class: 'dx-r-auto'}).range(x.f, x.t));
      }
      for (const b of S.boxes) for (let i = b.a; i <= b.b; i++) { const cls = `dx-r-bx ${Notes.boxCls(b.spec)}${i === b.a ? ' bxo' : i === b.b ? ' bxc' : ''}`; let d = lineOf.get(cls); if (!d) lineOf.set(cls, d = Decoration.line({attributes: {class: cls}})); all.push(d.range(S.lines[i].f)); }
      const box = capf;
      for (const T of S.tables) T.rows.forEach((r, i) => {
        all.push(Decoration.line({attributes: {class: 'dx-r-tr' + (r.head ? ' head' : '') + (i ? '' : ' first') + (T.side === 'center' ? ' mid' : ''), style: `--tw:${T.cw ? T.all.toFixed(2) + '%' : T.em.toFixed(1) + 'em'}${r.h ? `;min-height:calc(${r.h} * var(--dx-pt, 1pt))` : ''}`}}).range(r.f));
        for (const c of r.cells) { let w = 0; for (let q = 0; q < c.span; q++) w += T.w[c.col + q] || 0; if (c === r.cells[r.cells.length - 1]) for (let q = c.col + c.span; q < T.cols; q++) w += T.w[q]; if (c.to > c.from) box.push(Decoration.mark({inclusive: true, attributes: {class: 'dx-r-td al-' + (T.al[c.col] === 'dec' ? 'right' : T.al[c.col] || 'left') + (c.up ? ' up' : '') + (c.down ? ' down' : ''), style: `width:${w.toFixed(2)}%${c.pad ? `;padding-right:calc(9px + ${(c.pad.replace(/[^.,]/g, '').length * .25 + c.pad.replace(/[.,]/g, '').length * .5).toFixed(2)}em)` : ''}`}}).range(c.from, c.to)); }
      });
      return {text, auto, things, toks: S.toks, lines: S.lines, tables: S.tables, boxes: S.boxes, box: Decoration.set(box, true), row: Decoration.set(rowf, true), deco: Decoration.set(all, true), hid: Decoration.set(hid, true)};
    }
    const F = StateField.define({
      create: read,
      update(v, tr) {
        if (tr.docChanged || tr.effects.some(e => e.is(redraw) || e.is(setStruck) || e.is(setSize))) return read(tr.state);
        if (tr.selection && v.tables.some(T => T.rows.some(r => r.cells.some(c => c.ext)))) return read(tr.state);
        if (tr.selection) { const a = tr.startState.selection.main, b = tr.state.selection.main; if (v.toks.some(k => ((k.w === 'cite' || k.w === 'math' || k.url) && openAt(k, b) !== !!k.shown) || (k.p?.s === 'italic' && k.k === 'close' && (k.f === a.head || k.f === b.head)))) return read(tr.state); }
        return v;
      },
      provide: f => [EditorView.decorations.from(f, v => v.deco), Prec.lowest(EditorView.decorations.from(f, v => v.box)), Prec.lowest(EditorView.decorations.from(f, v => v.row)), EditorView.atomicRanges.of(view => view.state.field(f).hid)]
    });
    // what the group does in the text: comments, other people's cursors, what they just wrote, who wrote what
    const M = StateField.define({
      create: () => Decoration.none,
      update(v, tr) { v = v.map(tr.changes); for (const e of tr.effects) if (e.is(setMarks)) v = e.value; return v; },
      provide: f => Prec.high(EditorView.decorations.from(f))
    });
    // the same marks around the citations they cover: these are drawn in their own way, so a mark of a higher rank leaves them out
    const MC = StateField.define({
      create: () => Decoration.none,
      update(v, tr) { v = v.map(tr.changes); for (const e of tr.effects) if (e.is(setCiteMarks)) v = e.value; return v; },
      provide: f => Prec.low(EditorView.decorations.from(f))
    });
    const info = state => state.field(F);
    const setHold = StateEffect.define(), H = StateField.define({      // {pos, side, node, keep}: to: the end of the lines it takes the place of; keep: another place of the text that is remembered
      create: () => null,
      update(v, tr) { for (const e of tr.effects) if (e.is(setHold)) return e.value; return v && tr.docChanged ? {...v, pos: tr.changes.mapPos(v.pos, -v.side), to: v.to == null ? null : tr.changes.mapPos(v.to, -1), keep: v.keep == null ? null : tr.changes.mapPos(v.keep, 1)} : v; },
      provide: f => EditorView.decorations.from(f, v => v ? Decoration.set([v.to != null ? Decoration.replace({widget: new Hold(v.node), block: true}).range(v.pos, v.to) : Decoration.widget({widget: new Hold(v.node), block: true, side: v.side}).range(v.pos)]) : Decoration.none)
    });

    /* ---- tables: the cell with a place of the text in it, and the nearest place where one can write */
    const tableOf = (st, p) => info(st).tables.find(T => p >= T.f && p <= T.t);
    const cellAt = (st, p) => { const T = tableOf(st, p); if (!T) return null; const r = T.rows.find(x => p >= x.f && p <= x.tail); if (!r) return null; let c = r.cells.find(x => p >= x.f && p <= x.t) || r.cells.find(x => p <= x.to) || r.cells[r.cells.length - 1]; return c && {T, r, c, ri: T.rows.indexOf(r), ok: p >= c.f && p <= c.t}; };
    // the two lines of a box are only its edges: the cursor goes past them. It stops before a box only at the start of the text, or between two boxes; after it, only at the end
    function offEdge(st, p, dir) {
      const I = info(st), n = st.doc.length;
      for (let go = I.boxes.length; go > 0; go--) {
        const q = p; for (const b of I.boxes) {
          const before = !b.o.f || I.boxes.some(x => x.c.t + 1 === b.o.f), after = b.c.t === n;
          if (p >= b.o.f && p <= b.o.t) p = before && (p === b.o.f || dir < 0) ? b.o.f : dir < 0 ? b.o.f - 1 : Math.min(b.o.t + 1, b.c.f - 1);
          else if (p >= b.c.f && p <= b.c.t) p = after && (p === b.c.t || dir > 0) ? b.c.t : dir > 0 ? b.c.t + 1 : b.c.f - 1;
          if (p !== q) break;
        }
        if (p === q) break;
      }
      return p;
    }
    function snap(st, p, dir) {      // dir: where the cursor comes from (0: the nearest)
      p = offEdge(st, p, dir);
      const X = cellAt(st, p); if (!X || X.ok) return p; const all = X.T.rows.flatMap(r => r.cells), n = st.doc.length;
      if (dir > 0) { const c = all.find(x => x.f >= p); return c ? c.f : X.T.t < n ? X.T.t + 1 : all[all.length - 1].t; }
      if (dir < 0) { const c = all.slice().reverse().find(x => x.t <= p); return c ? c.t : X.T.f > 0 ? X.T.f - 1 : all[0].f; }
      return p > X.c.t ? X.c.t : X.c.f;
    }
    const cellText = t => t.replace(/^\n+|\n+$/g, m => t === m ? '\n' : '').replace(/\n+/g, '<br>').replace(/(^|[^\\])\|/g, '$1\\|').replace(/(^|[^\\])\|/g, '$1\\|');
    /* ---- typing and deleting next to hidden marks: a mark never loses its other half, and what is deleted is what you see */
    const inside = (k, f, t) => k.f >= f && k.t <= t;
    // next to a box: what is typed goes on a line of its own; a box loses both its edges or none
    const ownLine = (state, p, s) => { const B = info(state).boxes; return !s ? s : B.some(b => b.o.f === p) ? s + (s.endsWith('\n') ? '' : '\n') : B.some(b => b.c.t === p) ? (s[0] === '\n' ? '' : '\n') + s : s; };
    // the two lines of a landscape page go away together
    function adjust(state, f, t, ins, ev) {
      const r = adjustBox(state, f, t, ins, ev); if (f === t || !info(state).toks.some(k => k.w === 'ld0')) return r;
      const text = info(state).text, L = text.split('\n'), at = []; let o = 0; for (const l of L) { at.push(o); o += l.length + 1; } const cut = i => r.ch.some(c => c.from <= at[i] && c.to >= at[i] + L[i].length), more = [];
      for (const [a, b] of Notes.landLines(L)) {
        // the line next to one of the two would join it: that is the way to take the landscape page away
        const join = i => r.ch.some(c => !c.insert && !(c.from <= at[i] && c.to >= at[i] + L[i].length) && ((c.from <= at[i] + L[i].length && c.to > at[i] + L[i].length && c.to < text.length && text[c.to] !== '\n') || (c.from < at[i] && c.to >= at[i] && c.from && text[c.from - 1] !== '\n')));
        if (join(a) || join(b)) return {ch: [a, b].map(i => ({from: at[i], to: Math.min(text.length, at[i] + L[i].length + 1), insert: ''})), caret: {at: t === f + 1 && t === at[b] + L[b].length + 1 ? t : f, add: 0}};
        const x = cut(a), y = cut(b); if (x !== y) { const i = x ? b : a; more.push({from: at[i], to: Math.min(text.length, at[i] + L[i].length + 1), insert: ''}); } }
      const ok = more.filter(m => !r.ch.some(c => c.from < m.to && c.to > m.from)); return ok.length ? {...r, ch: [...r.ch, ...ok].sort((x, y) => x.from - y.from)} : r;
    }
    function adjustBox(state, f, t, ins, ev) {
      const I = info(state), text = I.text, n = text.length, STOP = go => ({ch: [], caret: null, go}); if (!I.boxes.length) return adjustIn(state, f, t, ins, ev);
      if (f === t) {
        const p = offEdge(state, f, 0), s = ownLine(state, p, ins); if (s !== ins) return {ch: [{from: p, to: p, insert: s}], caret: {at: p, add: s.length - (s.length > ins.length && s.endsWith('\n') ? 1 : 0)}};
        return adjustIn(state, p, p, ins, ev);
      }
      const hit = I.boxes.filter(b => !(f <= b.o.f && t >= b.c.t)).flatMap(b => [{...b.o, b, open: 1}, {...b.c, b}]).filter(m => (f < m.t && t > m.f) || (m.f && f < m.f && t >= m.f) || (f <= m.t && t > m.t)).sort((x, y) => x.f - y.f);
      if (!hit.length) return adjustIn(state, f, t, ins, ev);
      const m = hit[0], back = !/forward/.test(ev), empty = p => !state.doc.lineAt(p).length;
      if (!ins && /^delete/.test(ev) && hit.length === 1 && state.selection.main.empty) {
        const {o, c} = m.b, off = {ch: [{from: o.f, to: o.t + 1, insert: ''}, {from: Math.max(o.t + 1, c.f - 1), to: c.t, insert: ''}], caret: {at: o.f, add: 0}};
        if (m.open) return f >= o.f ? off : f === o.f - 1 && empty(f) ? adjustIn(state, f, t, ins, ev) : STOP(back ? o.f - 1 : o.t + 1);      // Backspace at the beginning of a box takes the box away, not the text
        return f >= c.t && t < n && empty(t) ? adjustIn(state, f, t, ins, ev) : STOP(back ? c.f - 1 : c.t < n ? c.t + 1 : c.t);
      }
      const parts = []; let q = f; for (const k of hit) { if (k.f - 1 > q) parts.push([q, k.f - 1]); q = Math.max(q, k.t + 1); } if (t > q) parts.push([q, t]);      // some of the text in it and some outside
      if (!parts.length) { const p = offEdge(state, f, 0); return ins ? adjustIn(state, p, p, ins, ev) : STOP(p); }
      const ch = []; let caret = null; parts.forEach(([x, y], i) => { const r = adjustIn(state, x, y, i ? '' : ins, 'cut'); ch.push(...r.ch); if (!i) caret = r.caret; });
      return ch.length ? {ch, caret} : STOP(offEdge(state, f, 0));
    }
    function adjustIn(state, f, t, ins, ev) {      // -> {ch: [{from, to, insert}], caret} (places in the text before the change)
      const I = info(state), text = I.text, NO = {ch: [], caret: null}, a = cellAt(state, f), b = cellAt(state, t);
      if (!ins && t > f && state.field(K).length) {      // what is already struck out is passed over: the next thing goes
        const run = state.field(K).slice().sort((x, y) => x[0] - y[0]), back = !/forward/.test(ev); if (/^delete/.test(ev) && run.some(([x, y]) => x <= f && y >= t)) {
          let p = back ? f : t; for (let go = true; go;) { go = false; for (const [x, y] of run) if (back ? x < p && y >= p : x <= p && y > p) { p = back ? x : y; go = true; } }
          if (back ? p <= 0 : p >= text.length) return NO; const q = back ? p - 1 : p + 1; f = Math.min(p, q); t = Math.max(p, q);
        }
      }
      if (!I.tables.length) return adjustText(state, f, t, ins, ev);
      if (ins[0] === '\n' && t > f && a?.ok && /^\s+$/.test(text.slice(f, t))) return adjustIn(state, f, f, ins, ev);      // Enter: the editor takes the spaces after the cursor too
      if (a?.ok && b?.ok && a.c === b.c) { const r = adjustText(state, f, t, ins ? cellText(ins) : '', ev); return r; }
      const cut = I.tables.filter(T => T.t >= f && T.f <= t && !(f <= T.f && t >= T.t && t > f));
      if (!cut.length) return adjustText(state, f, t, ins, ev);
      if (t === f) { const p = snap(state, f, 0); return p === f && !a ? adjustText(state, f, t, ins, ev) : adjustText(state, p, p, cellText(ins), ev); }
      // the frame of a table stays: only what is written in the cells goes
      const parts = []; let q = f;
      for (const T of cut) { if (q < T.f) parts.push([q, T.f - 1 >= q && !(T.f - 1 === q && !state.doc.lineAt(q).length) ? T.f - 1 : T.f]); for (const c of T.rows.flatMap(r => r.cells)) { const x = Math.max(c.f, f), y = Math.min(c.t, t); if (y > x && !c.up) parts.push([x, y]); } q = T.t + 1; }
      if (q <= t) { const nx = state.doc.lineAt(Math.min(q, state.doc.length)); if (t > q) parts.push([q, t]); else if (!nx.length && cut[cut.length - 1].t === f) parts.push([f, t]); }
      const ch = []; let caret = null; for (const [i, [x, y]] of parts.filter(z => z[1] > z[0]).entries()) { const c = cellAt(state, x), r = adjustText(state, x, y, i ? '' : c?.ok ? cellText(ins) : ins, 'cut'); ch.push(...r.ch); if (!i) caret = r.caret; }
      return ch.length ? {ch, caret} : {ch, caret: null, go: f === t - 1 || !ins ? snap(state, /forward/.test(ev) ? t : f, /forward/.test(ev) ? 1 : -1) : null};
    }
    function adjustText(state, f, t, ins, ev) {
      const {toks, lines, text} = info(state), lineAt = p => lines.find(x => p <= x.t), hid = toks.filter(k => !k.shown), P = hid.filter(k => k.k === 'open').map(k => k.p).filter(p => !p.close.shown);
      { const e = hid.find(k => k.k === 'esc' && k.t === t && k.f <= f); if (e && t === f) f = t = e.f; else if (e && f === e.f && !ins) { if (/forward/.test(ev)) t = e.t + 1; else if (/^delete/.test(ev)) { t = e.f; f = t - 1; } } }      // never between \\ and |
      if (!ins && t > f && /^delete/.test(ev)) {      // only marks in the way: go on to the first thing that is seen
        const cover = hid.filter(k => k.p && inside(k, f, t)); let n = 0; for (const k of cover) n += k.t - k.f;
        if (n === t - f) {
          const back = !/forward/.test(ev); let p = back ? f : t;
          for (;;) {
            const k = hid.find(y => (back ? y.t : y.f) === p && y.t > y.f);
            if (k && k.p) { p = back ? k.f : k.t; continue; }
            if (k?.k === 'bar') return {ch: [], caret: null};
            if (k && k.k === 'esc') { p = back ? k.f : k.t; continue; }
            if (k) { f = k.f; t = k.t; break; }
            if (back ? p <= 0 : p >= text.length) return {ch: [], caret: null};
            const x = state.doc.lineAt(p), nl = back ? p === x.from : p === x.to, q = nl ? (back ? p - 1 : p + 1) : (back ? x.from + findClusterBreak(x.text, p - x.from, false) : x.from + findClusterBreak(x.text, p - x.from, true));
            f = Math.min(p, q); t = Math.max(p, q); break;
          }
        }
      }
      { const e = hid.find(k => k.k === 'esc' && k.t === f && t > f); if (e) f = e.f; }      // \\| goes together
      if (t > f) {
        if (text[t - 1] === '\n' && f > lineAt(f).f && !ins.includes('\n')) for (const k of hid) if (k.k === 'line' && k.f === t) t = k.t;      // two lines become one: the mark of the second goes
        if (ins) for (const k of hid) if (k.k === 'line' && k.f === f && k.t < t && t <= lineAt(f).t) f = k.t;      // writing over a whole title: still a title
        const cut = [], keep = [];
        if (ins && !ins.includes('\n')) for (const p of P) if (p.open.f === f && p.close.t === t) { f = p.open.t; t = p.close.f; }
        for (const p of P) {
          const a = inside(p.open, f, t), b = inside(p.close, f, t); if (a && b) continue;
          if (p.close.f < f && !b || p.open.t > t && !a) continue;
          let left = ins && !a && f >= p.open.t && f <= p.close.f ? 1 : 0;      // is anything of the formatted piece still there?
          for (let q = p.open.t; q < p.close.f && !left; q++) if (q < f || q >= t) { const k = hid.find(y => y.p && q >= y.f && q < y.t); if (k) q = k.t - 1; else left = 1; }
          if (!left) { if (!a) cut.push(p.open); if (!b) cut.push(p.close); } else { if (a) keep.push(p.open); if (b) keep.push(p.close); }
        }
        const ch = cut.filter(k => !inside(k, f, t)).map(k => ({from: k.f, to: k.t, insert: ''})); keep.sort((x, y) => x.f - y.f); let p = f;
        const w = ins ? around(f, ins) : null, it = p2 => p2.s === 'italic' || p2.s === 'bi';
        const glue = !ins && P.find(k => it(k) && ((k.close.t === f && WORD.test(text[t] || '') && text[f - 1] !== J) || (k.open.f === t && WORD.test(text[f - 1] || '') && text[t] !== J)));
        for (const k of keep) { if (k.f > p) ch.push({from: p, to: k.f, insert: ''}); p = k.t; }
        if (t > p) ch.push({from: p, to: t, insert: ''});
        ch.sort((x, y) => x.from - y.from);
        if (w) { if (!keep.length && w.at === f && ch.length === 1) ch[0].insert = w.ins; else ch.unshift({from: w.at, to: w.at, insert: w.ins}); ch.sort((x, y) => x.from - y.from || x.to - y.to); }
        if (glue && ch.length === 1) ch[0].insert = J;
        return {ch, caret: w ? w : {at: f, add: 0}, first: f};
      }
      if (!ins) return {ch: [], caret: null};
      if (ins[0] !== '\n') for (const k of hid) if (k.k === 'line' && k.f === f) f = k.t;      // before a bullet or a title's mark: after it
      if (ins[0] === '\n') { const x = lineAt(f), pre = hid.filter(k => k.k === 'line' && k.f >= x.f && k.t <= f), h = pre.find(k => k.h); if (h && pre[pre.length - 1].t === f && f < x.t) return {ch: [{from: h.f, to: h.f, insert: ins}], caret: {at: h.f, add: ins.length + f - h.f}}; }      // Enter before a title pushes it down
      { const n = ins.length, it = P.filter(k => k.s === 'italic' || k.s === 'bi');      // a letter right next to italics
        if (it.some(k => k.close.t === f) && WORD.test(ins[0]) && text[f - 1] !== J) return {ch: [{from: f, to: f, insert: J + ins}], caret: {at: f, add: n + 1}};
        if (it.some(k => k.open.f === f) && WORD.test(ins[n - 1]) && text[f] !== J) return {ch: [{from: f, to: f, insert: ins + J}], caret: {at: f, add: n}}; }
      const w = around(f, ins); return {ch: [{from: w.at, to: w.at, insert: w.ins}], caret: w};
      // a line break inside a formatted piece: the marks are closed before it and opened again after it
      function around(at, s) {
        if (!s.includes('\n')) return {at, ins: s, add: s.length};
        const within = P.filter(p => at >= p.open.t && at <= p.close.f); if (!within.length) return {at, ins: s, add: s.length};
        if (t === f) {
          for (let go = true; go;) { go = false; for (const p of within) { if (p.close.f === at) { at = p.close.t; go = true; } } }
          for (let go = true; go;) { go = false; for (const p of within) { if (p.open.t === at) { at = p.open.f; go = true; } } }
        }
        const now = P.filter(p => at >= p.open.t && at <= p.close.f).sort((x, y) => x.open.f - y.open.f); if (!now.length) return {at, ins: s, add: s.length};
        const op = now.map(p => text.slice(p.open.f, p.open.t)).join(''), cl = now.slice().sort((x, y) => x.close.f - y.close.f).map(p => text.slice(p.close.f, p.close.t)).join('');
        return {at, ins: cl + s + op, add: cl.length + s.length + op.length};
      }
    }
    const guard = EditorState.transactionFilter.of(tr => {
      const ev = tr.annotation(Transaction.userEvent) || '';
      if (tr.annotation(ext)) return tr;
      if (!tr.docChanged) {      // the cursor is never before the bullet or the mark of a title
        if (!tr.selection || !tr.newSelection.main.empty) return tr;
        const h0 = tr.newSelection.main.head, h = info(tr.startState).toks.find(x => x.k === 'esc' && x.t === h0)?.f ?? h0; if (h !== h0) return [tr, {selection: {anchor: h}, sequential: true}];
        const h2 = snap(tr.startState, h, Math.sign(h - tr.startState.selection.main.head) * (/pointer/.test(ev) ? 0 : 1)); if (h2 !== h) return [tr, {selection: {anchor: h2}, sequential: true}];
        const k = info(tr.startState).toks.filter(x => x.k === 'line' && x.f <= h && x.t > h); if (!k.length) return tr;
        let p = h; for (const x of info(tr.startState).toks) if (x.k === 'line' && x.f <= p && x.t > p) p = x.t; return [tr, {selection: {anchor: p}, sequential: true}];
      }
      if (!/^(input|delete|move)/.test(ev) || /compose|box/.test(ev)) return tr;
      const list = []; tr.changes.iterChanges((a, b, _c, _d, ins) => list.push([a, b, ins.toString()]), true); if (list.length !== 1) return tr;
      const [f, t, ins] = list[0], r = adjust(tr.startState, f, t, ins, ev);
      if (r.ch.length === 1 && r.ch[0].from === f && r.ch[0].to === t && r.ch[0].insert === ins && !info(tr.startState).tables.length && !info(tr.startState).boxes.length) return tr;
      if (!r.ch.length) return r.go != null ? {selection: {anchor: r.go}, scrollIntoView: true} : [];
      const set = tr.startState.changes(r.ch), at = ins ? set.mapPos(r.caret.at, -1) + r.caret.add : set.mapPos(r.caret.at, -1);
      const sp = {changes: set, selection: {anchor: at}, scrollIntoView: true, annotations: Transaction.userEvent.of(ev)};
      if (info(tr.startState).tables.length || info(tr.startState).boxes.length) { const st = tr.startState.update({...sp, filter: false}).state, p = snap(st, at, 0); if (p !== at) sp.selection = {anchor: p}; }
      return sp;
    });

    /* ---- one press of an arrow moves over one thing that is seen */
    const step = (dir, extend) => view => {
      const {state} = view, S = state.selection.main; if (!extend && !S.empty) return false;
      const hid = info(state).toks.filter(k => !k.shown); let r = EditorSelection.cursor(S.head, S.assoc), p = S.head;
      for (let i = 0; i < 12; i++) {
        const n = view.moveByChar(r, dir > 0); if (n.head === r.head) break; const a = Math.min(n.head, r.head), b = Math.max(n.head, r.head); r = n; p = n.head;
        let c = 0, atom = false; for (const k of hid) if (k.f >= a && k.t <= b) { c += k.t - k.f; if (k.k === 'atom' || (k.k === 'bar' && !k.pad)) atom = true; } if (c < b - a || atom) break;
        if (dir > 0 && p === state.doc.length) break;
      }
      const s2 = extend ? EditorSelection.range(S.anchor, p) : EditorSelection.cursor(p, r.assoc);
      view.dispatch({selection: s2, scrollIntoView: true, userEvent: 'select'}); return true;
    };
    // deleting a word: first past the marks next to the cursor, then the word
    const past = dir => view => {
      const S = view.state.selection.main; if (!S.empty) return false; let p = S.head;
      for (let k; (k = info(view.state).toks.find(x => x.p && !x.shown && (dir < 0 ? x.t : x.f) === p)); ) p = dir < 0 ? k.f : k.t;
      if (p !== S.head) view.dispatch({selection: {anchor: p}}); return false;
    };
    const rtl = v => v.textDirectionAt(v.state.selection.main.head) === 1, side = (d, x) => v => step(rtl(v) ? -d : d, x)(v);
    const caretAt = (x, y) => { const d = document, r = d.caretPositionFromPoint?.(x, y) || d.caretRangeFromPoint?.(x, y); if (!r) return null; const n = r.offsetNode || r.startContainer, o = r.offset ?? r.startOffset; if (!view.contentDOM.contains(n)) return null; try { return view.posAtDOM(n, o); } catch (e) { return null; } };
    // a point on a table or on a caption at the side of the text: the editor goes by the height of the lines, and there it finds the line next to it
    const floatAt = (x, y) => {
      const e = document.elementFromPoint(x, y)?.closest?.('.dx-r-row .dx-r-td, .dx-r-fcap'); if (!e || !view.contentDOM.contains(e)) return null; let p = caretAt(x, y), q; try { q = view.posAtDOM(e); } catch (err) { return null; } if (p == null) p = q;
      if (e.matches('.dx-r-fcap')) { const l = view.state.doc.lineAt(q); return Math.max(l.from, Math.min(l.to, p)); } const T = tableOf(view.state, q), c = T?.rows.find(r => q >= r.f && q <= r.t)?.cells.find(c => q >= c.from && q < c.to); return c ? Math.max(c.f, Math.min(c.t, p)) : null;
    };
    const boxOf = c => { const d = view.domAtPos(c.f); return (d.node.nodeType === 3 ? d.node.parentElement : d.node.childNodes[d.offset]?.closest?.('.dx-r-td') || d.node)?.closest?.('.dx-r-td') || [...view.contentDOM.querySelectorAll('.dx-r-td')].find(e => { try { const p = view.posAtDOM(e); return p >= c.from && p <= c.to; } catch (x) { return false; } }); };
    // up and down inside a table: the next line of the cell, then the same column of the next row
    const vert = dir => v => {
      const S = v.state.selection.main, X = S.empty && cellAt(v.state, S.head); if (!X) return false;
      const c = v.coordsAtPos(S.head) , e = boxOf(X.c), go = p => { v.dispatch({selection: {anchor: p}, scrollIntoView: true, userEvent: 'select'}); return true; }; if (!c || !e) return false;
      const b = e.getBoundingClientRect(), h = c.bottom - c.top, y = dir > 0 ? c.bottom + h * 0.6 : c.top - h * 0.6;
      if (y > b.top + 3 && y < b.bottom - 3) { const p = caretAt(c.left, y); if (p != null && p >= X.c.f && p <= X.c.t && (dir > 0 ? p > S.head : p < S.head)) return go(p); }
      const r = X.T.rows[X.ri + dir]; if (r) { const n = r.cells.find(q => q.col + q.span > X.c.col) || r.cells[r.cells.length - 1], b2 = boxOf(n)?.getBoundingClientRect(), p = b2 && caretAt(Math.max(b2.left + 4, Math.min(b2.right - 4, c.left)), dir > 0 ? b2.top + h * 0.9 : b2.bottom - h * 0.9); return go(p != null && p >= n.f && p <= n.t ? p : n.t); }
      if (dir > 0) { if (X.T.t < v.state.doc.length) return go(X.T.t + 1); if (can) v.dispatch({changes: {from: X.T.t, insert: '\n'}, selection: {anchor: X.T.t + 1}, userEvent: 'input.box', scrollIntoView: true}); return true; }
      return X.T.f > 0 ? go(X.T.f - 1) : true;
    };
    const tab = dir => v => {      // Tab: the next cell (a new row after the last one); in a list, one level in or out
      const S = v.state.selection.main, X = cellAt(v.state, S.head);
      if (X) { const all = X.T.rows.flatMap(r => r.cells), n = all[all.indexOf(X.c) + dir]; if (n) v.dispatch({selection: {anchor: n.f, head: n.t}, scrollIntoView: true, userEvent: 'select'}); else if (dir > 0 && can) ta.tableOp('addrow'); return true; }
      if (!can) return false; const x = info(v.state).lines.find(l => S.head <= l.t); if (x?.cls !== 'dx-r-li') return false; const pre = /^\s*/.exec(info(v.state).text.slice(x.f, x.t))[0].length;
      if (dir > 0) ta.user([{at: x.f, del: 0, ins: '  '}], [S.anchor + 2, S.head + 2]); else if (pre) ta.user([{at: x.f, del: Math.min(2, pre), ins: ''}], [S.anchor - Math.min(2, pre), S.head - Math.min(2, pre)]); return true;
    };
    const edge = (dir, ext) => v => {      // Home and End: the line of the cell
      const S = v.state.selection.main, X = cellAt(v.state, S.head); if (!X) return false; const s = info(v.state).text.slice(X.c.f, X.c.e), h = S.head - X.c.f;
      const p = X.c.f + (dir < 0 ? (s.lastIndexOf('<br>', h - 4) < 0 || h < 4 ? 0 : s.lastIndexOf('<br>', h - 4) + 4) : (s.indexOf('<br>', h) < 0 ? s.length : s.indexOf('<br>', h)));
      v.dispatch({selection: {anchor: ext ? S.anchor : p, head: p}, scrollIntoView: true, userEvent: 'select'}); return true;
    };
    const keys = [...[['Home', -1], ['End', 1], ['Cmd-ArrowLeft', -1], ['Cmd-ArrowRight', 1]].map(([key, d]) => ({[key[0] === 'C' ? 'mac' : 'key']: key, run: edge(d), shift: edge(d, true)})), {key: 'Mod-a', run: v => !ta.wholeTable() && cellAt(v.state, v.state.selection.main.from)?.T === cellAt(v.state, v.state.selection.main.to)?.T && ta.selectTable()}, {key: 'ArrowDown', run: vert(1)}, {key: 'ArrowUp', run: vert(-1)}, {key: 'Tab', run: tab(1), shift: tab(-1)}, {key: 'ArrowRight', run: side(1), shift: side(1, true)}, {key: 'ArrowLeft', run: side(-1), shift: side(-1, true)},
      ...['Mod-', 'Alt-', 'Ctrl-'].flatMap(m => [{key: m + 'Backspace', run: past(-1)}, {key: m + 'Delete', run: past(1)}])];

    const wholeBoxes = s => { const L = s.split('\n'), ok = new Set(Notes.boxLines(L).flatMap(x => [x.a, x.b])); return L.filter((l, i) => ok.has(i) || !(Notes.BOX_O.test(l) || Notes.BOX_C.test(l))).join('\n'); };      // an edge copied without the other one stays behind
    /* ---- copying: with the formatting for other programs, with our own marks for PaperShelf */
    function piece(from, to) {      // the text with its marks, also when only a part of a formatted piece was selected
      const S0 = info(view.state), {toks, text, tables} = S0; let a = '', b = '';
      if (tables.some(T => (from > T.f || to < T.t) && toks.some(k => k.k === 'bar' && !k.pad && k.f >= from && k.t <= to && k.f >= T.f && k.t <= T.t))) {      // some cells of a table: a small table
        let md = '', plain = '', q = from; const lines = (x, y) => { if (y > x) { md += text.slice(x, y); plain += piece(x, y).plain; } };
        for (const T of tables) {
          if (T.t < from || T.f > to) continue; lines(q, Math.min(T.f, to)); const R0 = T.rows.map(r => r.cells.filter(c => c.t >= from && c.f <= to).map(c => piece(Math.max(c.f, from), Math.min(c.t, to)))).filter(r => r.length);
          if (R0.length) { const n = Math.max(...R0.map(r => r.length)); md += R0.map((r, i) => '| ' + r.map(c => c.md.trim()).concat(Array(n - r.length).fill(' ')).join(' | ') + ' |' + (i ? '' : '\n|' + '---|'.repeat(n))).join('\n') + '\n'; plain += R0.map(r => r.map(c => c.plain.trim()).join('\t')).join('\n') + '\n'; }
          q = T.t + 1;
        }
        lines(q, to); return {raw: '', md, plain: plain.replace(/\n$/, '')};
      }
      const one = !text.slice(from, to).includes('\n'), H = toks.filter(k => k.k === 'open').map(k => k.p);
      if (one) for (const p of H) { const o = p.open.f >= from, c = p.close.t <= to; if (o && c) continue; if (p.close.f <= from || p.open.t >= to) continue; if (!o && p.open.t <= from) a += text.slice(p.open.f, p.open.t); if (!c && p.close.f >= to) b = text.slice(p.close.f, p.close.t) + b; }
      let s = '', plain = '', q = from; const cites = opts.cites ? opts.cites(toks.filter(k => k.w === 'cite'), text, from, to) : new Map();
      for (const k of toks) {
        if (k.f < from || k.t > to) continue; const lone = one && k.p && !(k.p.open.f >= from && k.p.close.t <= to) && !(k.k === 'open' ? k.p.close.f >= to : k.p.open.t <= from);
        s += text.slice(q, k.f); plain += text.slice(q, k.f); q = (k.w === 'cite' && cites.get(k.f)?.skip) || k.t; const c = k.w === 'cite' ? cites.get(k.f)?.t : null;
        if (!lone) s += c || text.slice(k.f, k.t); plain += c || (k.k === 'bar' ? (k.pad || k.f === tables.find(T => k.f >= T.f && k.f <= T.t)?.rows.find(r => k.f >= r.f && k.f <= r.t)?.f || k.t - k.f > 3 || text[k.t] === '\n' ? '' : '\t') : k.w === 'br' ? ' ' : k.w === 'bx' ? '\uE000' : k.w === 'li' ? k.lab + ' ' : k.w === 'img' ? k.alt : k.w === 'math' ? text.slice(k.f, k.t) : '');
      }
      s += text.slice(q, to); plain += text.slice(q, to);
      let raw = text.slice(from, to); if (one) { let r = '', q2 = from; for (const k of toks) { if (!k.p || k.f < from || k.t > to) continue; const both = k.p.open.f >= from && k.p.close.t <= to; const closes = k.k === 'close' ? k.p.open.t <= from : k.p.close.f >= to; if (both || closes) continue; r += text.slice(q2, k.f); q2 = k.t; } raw = r + text.slice(q2, to); }
      if (!one) { raw = wholeBoxes(raw); s = wholeBoxes(s); }
      return {raw: a + raw + b, md: a + s + b, plain: S0.boxes.length ? plain.replace(/\uE000\n?/g, '') : plain};
    }
    const copy = (e, cut) => {
      const S = view.state.selection.main; if (S.empty || !e.clipboardData) return false;
      const x = piece(S.from, S.to); e.clipboardData.clearData(); e.clipboardData.setData('text/plain', x.plain); if (x.raw) e.clipboardData.setData('text/x-papershelf', x.raw);
      if (opts.html) e.clipboardData.setData('text/html', opts.html(x.md)); e.preventDefault();
      if (cut && can) view.dispatch({changes: {from: S.from, to: S.to}, selection: {anchor: S.from}, userEvent: 'delete.cut', scrollIntoView: true}); return true;
    };

    let ta = null, busy = false;
    const tell = (type, inputType, ch, ev) => { const e = new InputEvent(type, {bubbles: true, inputType}); e.dxRich = true; e.dxChanges = ch; e.dxEvent = ev; ta.dispatchEvent(e); };
    const hand = name => (e) => { opts[name]?.(e); return e.defaultPrevented; };
    const view = new EditorView({parent, state: EditorState.create({doc: opts.text || '', extensions: [
      K, Z, F, H, M, MC, A, EditorView.focusChangeEffect.of((_st, on) => setKeep.of(!on && document.activeElement !== ta)), guard, EditorView.lineWrapping, EditorState.lineSeparator.of('\n'), EditorState.readOnly.of(!can), EditorView.editable.of(can),
      Prec.highest(EditorView.domEventHandlers({keydown: hand('onKey'), paste: hand('onPaste'), drop: hand('onDrop'), copy: e => copy(e), cut: e => copy(e, true)})),
      Prec.high(keymap.of(keys)), keymap.of(standardKeymap),
      EditorView.contentAttributes.of({id: 'dx-text', class: 'dx-text dx-rich', spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', 'aria-label': 'Document text', ...(can ? {} : {tabindex: '0'})}),
      opts.placeholder ? placeholder(opts.placeholder) : [], EditorView.scrollMargins.of(() => ({top: (opts.top?.() || 0) + 10, bottom: 70})),
      EditorView.updateListener.of(u => {
        if (!ta) return;
        const own = u.transactions.some(t => t.docChanged && !t.annotation(ext));
        if (own) { const ev = u.transactions.map(t => t.annotation(Transaction.userEvent) || '').join(' ').trim(), ch = []; u.changes.iterChanges((a, b, _c, _d, ins) => ch.push({at: a, del: b - a, ins: ins.toString()}), true); tell('input', /paste/.test(ev) ? 'insertFromPaste' : /drop/.test(ev) ? 'insertFromDrop' : /^delete/.test(ev) ? 'deleteContent' : 'insertText', ch, ev); }
        if (u.selectionSet) { opts.onSelect?.(); if (!own && !busy && can) tidy(u); }
      })]})});
    // the cursor left an italic piece that ends with a space ("*word *" is not italic for Markdown): the space goes after the mark
    function tidy(u) {
      const k = info(u.startState).toks.find(x => x.k === 'close' && x.p.s === 'italic' && x.f === u.startState.selection.main.head); if (!k || u.docChanged || view.composing) return;
      const text = info(u.state).text, h = u.state.selection.main.head, sp = /\s+$/.exec(text.slice(k.p.open.t, k.f)); if (!sp || h === k.f) return;
      busy = true; Promise.resolve().then(() => { busy = false; if (info(view.state).text !== text) return; const S = view.state.selection.main, n = sp[0].length, mv = p => p > k.f - n && p <= k.f ? p : p; view.dispatch({changes: [{from: k.f - n, to: k.f}, {from: k.t, insert: sp[0]}], selection: {anchor: S.head === k.t ? k.t : mv(S.anchor), head: S.head === k.t ? k.t : mv(S.head)}, userEvent: 'input.box'}); });
    }
    view.dom.addEventListener('input', e => { if (!e.dxRich) e.stopPropagation(); });      // the browser's own event comes before the text is read: ours follows
    // the whole text stays in the page, not only the part on screen: the browser's search and the outline need it
    let whole = false; const full = () => { if (whole || view.state.doc.length < 250000) { view.viewState.printing = true; view.requestMeasure(); } }; full();
    const afterPrint = () => setTimeout(full, 700); window.addEventListener('afterprint', afterPrint);

    /* ---- the same words as a <textarea> */
    ta = view.contentDOM; const D = (k, g, s) => Object.defineProperty(ta, k, {configurable: true, get: g, set: s}), len = () => view.state.doc.length, clamp = p => Math.max(0, Math.min(len(), p | 0));
    ta.rich = true; ta.view = view; ta.whole = on => { if (on === whole) return; whole = on; if (view.state.doc.length >= 250000) { view.viewState.printing = on; view.requestMeasure(); } };      // find.js reads all of it, however long
    const swap = (from, to, ins, sel) => view.dispatch({changes: {from, to, insert: view.state.toText(ins)}, ...(sel ? {selection: sel} : {}), annotations: ext.of(true)});
    D('value', () => info(view.state).text, v => {
      const old = info(view.state).text; v = String(v); if (old === v) return;
      let a = 0; const n = Math.min(old.length, v.length); while (a < n && old.charCodeAt(a) === v.charCodeAt(a)) a++;
      let b = 0; while (b < n - a && old.charCodeAt(old.length - 1 - b) === v.charCodeAt(v.length - 1 - b)) b++;
      swap(a, old.length - b, v.slice(a, v.length - b));
    });
    D('selectionStart', () => view.state.selection.main.from); D('selectionEnd', () => view.state.selection.main.to);
    const offEsc = p => { const k = info(view.state).toks.find(x => x.k === 'esc' && x.t === p); return k ? k.f : p; };
    ta.setSelectionRange = (a, b) => { a = offEsc(clamp(a)); b = offEsc(clamp(b == null ? a : b)); if (a === b) { a = b = snap(view.state, a, 0); const k = info(view.state).toks.find(x => x.p && !x.shown && x.f < a && a < x.t); if (k) a = b = k.k === 'open' ? k.t : k.f; const l = info(view.state).toks.find(x => x.k === 'line' && !x.shown && x.f < a && a < x.t); if (l) a = b = l.t; } const m = view.state.selection.main; if (m.from !== a || m.to !== b) view.dispatch({selection: {anchor: a, head: b}, annotations: ext.of(true)}); };
    ta.setRangeText = (s, a, b) => swap(clamp(a), clamp(b), s, {anchor: clamp(a) + s.length});
    ta.user = (ed, sel, ev = 'input.box') => { if (ed.length) view.dispatch({changes: ed.map(x => ({from: x.at, to: x.at + (x.del || 0), insert: view.state.toText(x.del ? x.ins || '' : ownLine(view.state, x.at, x.ins || ''))})), ...(sel ? {selection: {anchor: sel[0], head: sel[1] ?? sel[0]}} : {}), userEvent: ev, scrollIntoView: !!sel}); else if (sel) ta.setSelectionRange(sel[0], sel[1]); };
    // Suggest: another text with other pieces struck out, in one go
    ta.show = (v, struck, a, b) => {
      const old = info(view.state).text; let i = 0; const n = Math.min(old.length, v.length); while (i < n && old.charCodeAt(i) === v.charCodeAt(i)) i++; let j = 0; while (j < n - i && old.charCodeAt(old.length - 1 - j) === v.charCodeAt(v.length - 1 - j)) j++;
      const same = JSON.stringify(view.state.field(K)) === JSON.stringify(struck), m = view.state.selection.main; if (old === v && same && (a == null || (m.anchor === a && m.head === (b ?? a)))) return;
      view.dispatch({changes: old === v ? [] : {from: i, to: old.length - j, insert: view.state.toText(v.slice(i, v.length - j))}, ...(a != null ? {selection: {anchor: Math.min(a, v.length), head: Math.min(b ?? a, v.length)}} : {}), effects: same && old === v ? [] : setStruck.of(struck), annotations: ext.of(true)}); if (a != null) ta.setSelectionRange(view.state.selection.main.anchor, view.state.selection.main.head);
    };
    ta.type = (s, ev = 'input.type') => {
      const m = view.state.selection.main, v = info(view.state).text; if (/(^|\n)<!-- (box: |\/box)/.test(s)) { if (s.startsWith('<!-- ') && m.from && v[m.from - 1] !== '\n') s = '\n' + s; if (/--> *$/.test(s) && v[m.to] !== '\n') s += '\n'; }      // a box is pasted on lines of its own
      view.dispatch({changes: {from: m.from, to: m.to, insert: view.state.toText(s)}, userEvent: ev, scrollIntoView: true, ...(ev === 'input.box' ? {selection: {anchor: m.from + s.length}} : {selection: {anchor: m.from + s.length}})}); };
    // find and replace: [[from, to, words]], in order, each as if it was typed over (the marks around and inside stay in pairs), all in one go
    ta.replaceIn = L => {
      const st = view.state, ch = []; let end = -1, n = 0, last = null;
      for (const [f, t, s] of L) { const r = adjust(st, f, t, s, s ? 'input.type' : 'delete.selection'), c = r.ch.filter(x => x.from < x.to || x.insert); if (!c.length || c[0].from < end) continue; ch.push(...c); end = c[c.length - 1].to; n++; last = t; }
      if (n) { const set = st.changes(ch); view.dispatch({changes: set, selection: {anchor: set.mapPos(last, 1)}, userEvent: 'input.box'}); } return n;
    };
    let foc = false; const nat = HTMLElement.prototype.focus;
    ta.focus = o => { if (foc) return nat.call(ta, o); foc = true; try { view.focus(); } finally { foc = false; } };
    // where a place of the text is on the screen; the boxes of a piece of it
    ta.spot = p => { const c = view.coordsAtPos(clamp(p), 1) || view.coordsAtPos(clamp(p), -1); if (c) return c; const b = view.lineBlockAt(clamp(p)), r = ta.getBoundingClientRect(); return {left: r.left, right: r.left, top: view.documentTop + b.top, bottom: view.documentTop + b.bottom}; };
    { const near = view.posAndSideAtCoords.bind(view), at = view.posAtCoords.bind(view); view.posAndSideAtCoords = (t, e) => { const p = floatAt(t.x, t.y); return p == null ? near(t, e) : {pos: p, assoc: 1}; }; view.posAtCoords = (t, e) => floatAt(t.x, t.y) ?? at(t, e); }
    ta.posAt = (x, y) => view.posAtCoords({x, y}, false);      // the place of the text nearest to a point of the screen
    ta.rects = (a, b) => {
      if (b <= a) { const c = ta.spot(a); return [{left: c.left, top: c.top, width: 0, height: c.bottom - c.top}]; }
      try { const x = view.domAtPos(a, 1), y = view.domAtPos(b, -1), r = document.createRange(); r.setStart(x.node, x.offset); r.setEnd(y.node, y.offset); const l = [...r.getClientRects()].filter(q => q.width > 0); if (l.length) return l; } catch (e) { /* not on the page */ }
      const c = ta.spot(a); return [{left: c.left, top: c.top, width: 0, height: c.bottom - c.top}];
    };
    // the styles at the cursor, for the buttons of the toolbar; the formatted piece of one style around it
    ta.stylesAt = p => { const {toks, lines} = info(view.state), s = new Set(), x = lines.find(l => p <= l.t); for (const k of toks) if (k.k === 'open' && k.t <= p && p <= k.p.close.f) { if (k.p.s === 'bi') { s.add('bold'); s.add('italic'); } else s.add(k.p.s); } if (x?.block) s.add(x.block === 'h' ? 'h' + x.lvl : x.block); return s; };
    ta.pairAt = (p, st) => { const k = info(view.state).toks.find(x => x.k === 'open' && x.t <= p && p <= x.p.close.f && (x.p.s === st || (x.p.s === 'bi' && (st === 'bold' || st === 'italic')))); return k ? {from: k.f, start: k.t, end: k.p.close.f, to: k.p.close.t, both: k.p.s === 'bi', url: k.p.url} : null; };
    // the citation that is being changed (its pieces begin at the places of `at`), and the one paper of it that was clicked: i, in the piece at f
    ta.pickCite = (at, f, i) => { for (const e of ta.querySelectorAll('.dx-r-cite')) { const p = at.length ? view.posAtDOM(e) : -1; e.classList.toggle('open', at.includes(p)); [...e.children].forEach((x, n) => x.classList.toggle('on', p === f && n === i)); } };
    ta.mathAt = p => info(view.state).toks.filter(x => x.w === 'math' && x.f <= p && p <= x.t).pop() || null;      // the formula at a place, or right before it
    ta.struckIn = (a, b) => view.state.field(K).some(([x, y]) => x <= b && y >= a);      // does a suggestion delete something there?
    ta.boxAt = (a, b = a) => { const x = info(view.state).boxes.find(k => k.o.f <= b && k.c.t >= a); return x || null; };
    // the size (st 'sz') or the font ('fn') given to the text at a place ('': none); fwd: the text that begins there, past the marks in between
    ta.valueAt = (st, p, fwd) => {
      const T = info(view.state).toks; if (fwd) for (let k; (k = T.find(x => x.p && !x.shown && x.f <= p && p < x.t)); ) p = k.t;
      const k = T.find(x => x.k === 'open' && x.p.s === st && x.t <= p && (fwd ? p < x.p.close.f : p <= x.p.close.f)); return k ? k.p.c : '';
    };
    /* ---- rows and columns: only the lines and the bars that change, so what the others are writing in the other cells stays */
    const alDash = (T, col, k, raw) => { const w = Math.max(3, raw.trim().replace(/:/g, '').length); return T.cw ? Notes.tblDash(T.cw[col], k) : k === 'dec' ? '   ' + '-'.repeat(w) + ':' : k === 'center' ? ':' + '-'.repeat(w) + ':' : k === 'right' ? '-'.repeat(w) + ':' : '-'.repeat(w); };
    ta.cell = p => { const X = cellAt(view.state, p); return X && {al: X.T.al[X.c.col] || 'left', merged: X.c.span > 1 || !!X.c.up || !!X.c.down, sized: !!X.T.cw || X.T.rows.some(r => r.h), from: X.c.f, to: X.c.t}; };
    // all the cells of a table: f, where it begins (or the one with the cursor)
    ta.selectTable = f => {
      const T = f == null ? tableOf(view.state, view.state.selection.main.head) : info(view.state).tables.find(t => t.f === f); if (!T) return false; const R = T.rows[T.rows.length - 1].cells;
      ta.setSelectionRange(T.rows[0].cells[0].f, R[R.length - 1].t); return true;
    };
    ta.wholeTable = () => {      // the table, when all its text is selected (the hidden marks at the two ends may stay out)
      const {from, to, empty} = view.state.selection.main, {tables, toks, text} = info(view.state), T = !empty && tables.find(t => from >= t.f && to <= t.t); if (!T) return null; const R = T.rows[T.rows.length - 1].cells, a = T.rows[0].cells[0].f, b = R[R.length - 1].t;
      const none = (x, y) => { for (let p = x; p < y; p++) { const k = toks.find(q => q.p && !q.shown && q.f <= p && p < q.t); if (k) p = k.t - 1; else if (text[p].trim()) return false; } return true; }; return none(a, from) && none(to, b) ? T : null;
    };
    ta.tableOp = op => {
      { const W = /^al-/.test(op) && ta.wholeTable(); if (W) { const s = ta.value.slice(W.sep.f, W.sep.t), B = bars(s), k = op.slice(3); ta.user(B.slice(0, -1).map((b, i) => { const c = s.slice(b + 1, B[i + 1]); return {at: W.sep.f + b + 1, del: c.length, ins: alDash(W, i, k, c)}; }).filter((x, i) => x.ins !== s.slice(B[i] + 1, B[i + 1]))); return ''; } }
      const X = cellAt(view.state, view.state.selection.main.head); if (!X) return 'Put the cursor inside a table first.';
      const {T, r, c, ri} = X, text = ta.value, n = T.cols, col = c.col + (op === 'addcol' ? c.span - 1 : 0), L = [...T.rows, T.sep, ...T.mids].map(l => ({f: l.f, s: text.slice(l.f, l.t), head: l.head, sep: !l.cells})).map(l => ({...l, B: bars(l.s)})), raw = (l, k) => l.B[k + 1] == null ? null : l.s.slice(l.B[k] + 1, l.B[k + 1]);
      const below = T.rows[ri + 1], upAt = k => { const y = below?.cells.find(q => q.col === k); return !!y?.up; };
      if (op === 'addrow') { const at = r.tail; ta.user([{at, del: 0, ins: '\n|' + Array.from({length: n}, (_, k) => upAt(k) ? ' {^} |' : '   |').join('')}], [at + 3]); return ''; }
      // merged cells: the words of the cell that goes are added to the one that stays
      if (op === 'merge-right' || op === 'merge-down') {
        const own = text.slice(c.f, c.e).trim(), add2 = (t, br) => t ? [{at: c.e, del: 0, ins: (own ? (br ? '<br>' : ' ') : '') + t}] : [];
        if (op === 'merge-right') {
          const y = r.cells[r.cells.indexOf(c) + 1]; if (!y) return 'There is no cell on the right to merge with.'; if (c.up || c.down || y.up || y.down) return 'Merge along the row first, then down.'; const a = y.from + 1;
          ta.user([...add2(text.slice(y.f, y.e).trim(), false), {at: a, del: r.B[y.col + 1] - a, ins: ' {<} '}].filter(x => x.del || x.ins), [c.f]); return '';
        }
        let i = ri, b; while ((b = T.rows[i + 1]) && b.cells.find(q => q.col === c.col)?.up) i++; if (!b) return 'There is no cell below to merge with.'; if (!!b.head !== !!r.head) return 'A header cell and a cell of the table cannot be one.'; const Y = b.cells.filter(q => q.col >= c.col && q.col < c.col + c.span);
        if (!Y.length || Y[0].col !== c.col || Y[Y.length - 1].col + Y[Y.length - 1].span !== c.col + c.span) return 'The cells below are wider: split them first.'; const all = Y.map(q => q.up ? '' : text.slice(q.f, q.e).trim()).filter(Boolean).join(' ');
        const p0 = b.B[c.col] + 1, p1 = b.B[c.col + c.span]; ta.user([...add2(all, true), {at: p0, del: p1 - p0, ins: ' {^} ' + '| {<} '.repeat(c.span - 1)}], [c.f]); return '';
      }
      if (op === 'split') {
        let top = ri; while (T.rows[top].cells.find(q => q.col === c.col)?.up) top--; const ed = []; for (let i = top; i < T.rows.length; i++) { const R0 = T.rows[i], q = R0.cells.find(z => z.col === c.col); if (i > top && !q?.up) break; const a = R0.B[c.col] + 1, e = R0.B[c.col + c.span]; if (i > top) ed.push({at: a, del: e - a, ins: '   ' + '|   '.repeat(c.span - 1)}); else if (c.span > 1) { const a2 = R0.B[c.col + 1] + 1; ed.push({at: a2, del: e - a2, ins: '   ' + '|   '.repeat(c.span - 2)}); } }
        if (!ed.length) return 'This cell is not a merged one.'; ta.user(ed); return '';
      }
      if (op === 'sum' || op === 'sumrow') { if (r.head) return 'Put the cursor in the cell where the total goes.'; if (op === 'sumrow' && c.col < 2) return 'The total of a row goes after its numbers.'; const s = op === 'sum' ? '{=sum}' : '{=row}'; ta.user([{at: c.f, del: c.e - c.f, ins: s}], [c.f + s.length]); return ''; }
      if (op === 'delrow') { if (!ri) return 'The first row is the header; it cannot be deleted.'; if (T.rows.length <= 2) return 'A table needs a header row and at least one more row.'; const mv = r.cells.filter(q => !q.up && upAt(q.col)).map(q => ({at: below.B[q.col] + 1, del: below.B[q.col + 1] - below.B[q.col] - 1, ins: ` ${text.slice(q.f, q.e)} `})); ta.user([{at: r.f - 1, del: r.tail - r.f + 1, ins: ''}, ...mv], [T.rows[ri - 1].cells[0].f]); return ''; }
      if (op === 'deltable') { const e = T.t < text.length ? T.t + 1 : T.t; ta.user([{at: T.f, del: e - T.f, ins: ''}], [T.f]); return ''; }
      if (op === 'auto') { ta.user([...sepEdits(T, null), ...T.rows.flatMap(y => rowEdits(y, 0))].sort((a, b) => a.at - b.at)); return ''; }
      if (op === 'addcol') { const cw = T.cw && Notes.tblAdd(T.cw, col), al = T.al.slice(); al.splice(col + 1, 0, 'left'); ta.user(L.flatMap(l => T.cw && l.f === T.sep.f ? [{at: l.f, del: l.s.length, ins: '|' + Array.from({length: n + 1}, (_, k) => dashes(cw, k, al[k]) + '|').join('') + Notes.tblAside(T.side)}] : ({at: l.f + (l.B[col + 1] ?? l.B[l.B.length - 1]) + 1, del: 0, ins: l.sep ? '---|' : l.head && raw(l, col + 1) === '' ? '|' : Notes.isLeft(raw(l, col + 1) || '') ? ' {<} |' : '   |'})).sort((a, b) => a.at - b.at)); const y = cellAt(view.state, view.state.selection.main.head), z = y && y.T.rows[y.ri].cells.find(q => q.col > y.c.col); if (z) ta.setSelectionRange(z.f, z.f); return ''; }
      if (op === 'delcol') { if (n <= 1) return 'A table needs at least one column.'; ta.user(L.filter(l => l.B[col + 1] != null).map(l => { const k = (l.head && raw(l, col + 1) === '') || (Notes.isLeft(raw(l, col + 1) || '') && !Notes.isLeft(raw(l, col))) ? col + 1 : col; return {at: l.f + l.B[k], del: l.B[k + 1] - l.B[k], ins: ''}; }).sort((a, b) => a.at - b.at)); const Y = cellAt(view.state, view.state.selection.main.head); if (Y) ta.setSelectionRange(Math.min(Y.c.e, Math.max(Y.c.f, view.state.selection.main.head))); return ''; }
      if (/^al-/.test(op)) { const l = L.find(y => y.sep && y.f === T.sep.f); if (l.B[col + 1] == null) return ''; ta.user([{at: l.f + l.B[col] + 1, del: l.B[col + 1] - l.B[col] - 1, ins: alDash(T, col, op.slice(3), raw(l, col))}]); return ''; }
      return '';
    };
    /* ---- sizes: the border between two columns, the one on the right of the table and the ones under the rows can be dragged. A double click on
       one gives the size back to the text. How the sizes are written: notes.js. */
    const dashes = (cw, k, al) => cw ? Notes.tblDash(cw[k], al) : al === 'dec' ? '   ---:' : al === 'center' ? ':---:' : al === 'right' ? '---:' : '---';
    function sepEdits(T, cw, side = T.side) {      // only the columns that change, so two people can work on the same table
      const s = info(view.state).text.slice(T.sep.f, T.sep.t), B = bars(s), al = k => T.al[k] || 'left'; if (!cw && !T.cw) return [];
      const tail = cw ? Notes.tblAside(side) : ''; if (cw && T.cw && B.length === T.cols + 1) { const e = T.sep.f + B[T.cols] + 1; return [...cw.flatMap((x, k) => x === T.cw[k] ? [] : [{at: T.sep.f + B[k] + 1, del: B[k + 1] - B[k] - 1, ins: Notes.tblDash(x, al(k))}]), ...(side === T.side ? [] : [{at: e, del: T.sep.t - e, ins: tail}])]; }
      return [{at: T.sep.f, del: s.length, ins: '|' + Array.from({length: T.cols}, (_, k) => dashes(cw, k, al(k)) + '|').join('') + tail}];
    }
    const rowEdits = (r, h) => { const at = r.B[r.B.length - 1] + 1, ins = ' '.repeat(h / 2); return r.t - at === ins.length ? [] : [{at, del: r.t - at, ins}]; };
    if (can) {
      const NEAR = 4; let line = null, drag = null, raf = 0;
      const inRow = l => l?.querySelector(':scope > .dx-r-row') || l, limOf = T => T.side === 'left' || T.side === 'right' ? Notes.SIDE_MAX : 100;      // a table at the side: its rows are inside their lines
      const rowsOf = T => T.rows.map(r => { const n = view.domAtPos(r.f).node; return inRow((n.nodeType === 1 ? n : n.parentElement).closest('.dx-r-tr')); }).filter(Boolean);
      const roomOf = tr => { const l = tr.closest('.cm-line'), cs = getComputedStyle(l.parentElement), ls = getComputedStyle(l), m = l.matches('.mid:not(.dx-r-bx)') ? 0 : parseFloat(ls.marginLeft) + parseFloat(ls.marginRight); return l.parentElement.getBoundingClientRect().width - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight) - m; };
      const colsNow = (T, tr) => T.cw ? T.cw.slice() : T.w.map(x => x * (tr.getBoundingClientRect().width - parseFloat(getComputedStyle(tr).paddingRight)) / roomOf(tr));
      // the whole table, for docs.js: its columns in hundredths of the text, its side, how wide the text is; a size that is only shown; what is written for a size and a side
      ta.tab = f => { const T = info(view.state).tables.find(t => t.f === f), tr = T && rowsOf(T)[0]; return tr ? {f, w: colsNow(T, tr), side: T.side, min: T.cols * Notes.COL_MIN, room: roomOf(tr), box: S_boxed(T)} : null; };
      const S_boxed = T => { const I = info(view.state); return I.boxes.some(b => I.lines[b.a].f <= T.f && T.f <= I.lines[b.b].t); };
      ta.tabSize = (f, w) => view.dispatch({effects: setSize.of(w ? {f, w} : null)});
      ta.tabEdits = (f, w, side) => { const T = info(view.state).tables.find(t => t.f === f); return T ? sepEdits(T, w, side) : []; };
      const may = () => !opts.resize || opts.resize();
      function hit(e) {      // the border under the mouse: {T, tr, col} or {T, tr, r}
        const x = e.clientX, y = e.clientY; let tr = null;
        for (const [dx, dy] of [[0, 0], [-NEAR - 1, 0], [0, -NEAR]]) { tr = document.elementFromPoint(x + dx, y + dy)?.closest?.('.dx-r-tr'); if (tr) break; } tr = inRow(tr);
        if (!tr || !view.contentDOM.contains(tr)) return null; let p; try { p = view.posAtDOM(tr); } catch (err) { return null; }
        const T = tableOf(view.state, p), i = T ? T.rows.findIndex(r => p >= r.f && p <= r.t) : -1; if (i < 0) return null; const r = T.rows[i], b = tr.getBoundingClientRect();
        if (T.cols * Notes.COL_MIN <= 100) for (const td of tr.querySelectorAll('.dx-r-td')) if (Math.abs(td.getBoundingClientRect().right - x) <= NEAR) { const q = view.posAtDOM(td), k = r.cells.findIndex(c => q >= c.from && q < c.to); if (k >= 0 && !(T.side === 'right' && k === r.cells.length - 1)) return {T, tr, col: k === r.cells.length - 1 ? T.cols - 1 : r.cells[k].col + r.cells[k].span - 1, x: td.getBoundingClientRect().right}; }
        if (x > b.right || x < b.left) return null;
        if (b.bottom - y <= 3) return {T, tr, r}; if (y - b.top <= 3 && i) return {T, tr: rowsOf(T)[i - 1], r: T.rows[i - 1]}; return null;
      }
      const show = h => {      // the line over the border
        const k = h ? (h.r ? 'row' : 'col') : ''; if ((view.dom.dataset.rz || '') !== k) { if (k) view.dom.dataset.rz = k; else delete view.dom.dataset.rz; }
        if (!h) { line?.remove(); line = null; return; }
        if (!line) { line = el('div', 'dx-rzline'); document.body.appendChild(line); }
        const R = rowsOf(h.T), a = R[0].getBoundingClientRect(), z = R[R.length - 1].getBoundingClientRect(), b = h.tr.getBoundingClientRect();
        line.style.cssText = h.r ? `left:${a.left}px;width:${a.width}px;top:${b.bottom - 1.5}px;height:2px` : `left:${h.x - 1.5}px;width:2px;top:${a.top}px;height:${z.bottom - a.top}px`;
      };
      const now = () => { const z = view.state.field(Z), T = z && info(view.state).tables.find(t => t.f === z.f); return T ? {T, z, r: z.rf != null ? T.rows.find(y => y.f === z.rf) : null} : null; };
      const preview = () => {
        raf = 0; if (!drag) return; const N = now(); if (!N) return stop(false); const d = drag;
        if (d.w) {
          const w = d.w.slice(), k = d.col, by = 100 * (d.x - d.x0) / d.W, m = Notes.COL_MIN;
          if (k < w.length - 1) { const go = Math.max(m - w[k], Math.min(w[k + 1] - m, by)); w[k] += go; w[k + 1] -= go; }
          else w[k] = Math.max(m, Math.min(limOf(N.T) - w.reduce((a, b) => a + b, 0) + w[k], w[k] + by * (N.T.side === 'center' ? 2 : 1)));
          view.dispatch({effects: setSize.of({...N.z, w})});
        } else view.dispatch({effects: setSize.of({...N.z, h: Math.max(Notes.ROW_MIN, Math.min(1000, 2 * Math.round((d.h + d.y - d.y0) / d.pt / 2)))})});
        const M = now(), R = M && rowsOf(M.T); if (!R?.length) return;
        if (d.w) show({T: M.T, tr: R[0], col: d.col, x: R[0].getBoundingClientRect().left + R[0].getBoundingClientRect().width * M.T.w.slice(0, d.col + 1).reduce((a, b) => a + b, 0) / 100}); else if (M.r) show({T: M.T, tr: R[M.T.rows.indexOf(M.r)], r: M.r});
      };
      const move = e => { if (!drag) return; e.preventDefault(); drag.x = e.clientX; drag.y = e.clientY; if (Math.abs(drag.x - drag.x0) + Math.abs(drag.y - drag.y0) > 2) drag.moved = true; if (drag.moved && !raf) raf = requestAnimationFrame(preview); };
      const esc = e => { if (e.key === 'Escape') { e.preventDefault(); e.stopImmediatePropagation(); stop(false); } }, up = () => stop(true), away = () => stop(false);
      function stop(keep) {
        const d = drag; if (!d) return; if (raf) { cancelAnimationFrame(raf); raf = 0; if (keep) preview(); }
        drag = null; document.removeEventListener('mousemove', move, true); document.removeEventListener('mouseup', up, true); document.removeEventListener('keydown', esc, true); window.removeEventListener('blur', away);
        const N = now(), tr = N?.r && rowsOf(N.T)[N.T.rows.indexOf(N.r)], tight = tr && tr.getBoundingClientRect().height > N.z.h * d.pt + 1.5;      // no taller than its text: automatic again
        show(null); view.dispatch({effects: setSize.of(null)}); if (!keep || !d.moved || !N) return;
        const T = info(view.state).tables.find(t => t.f === N.z.f); if (!T) return;
        if (d.w) { if (N.z.w?.length === T.cols) { const w = Notes.tblFit(N.z.w); if (w) ta.user(sepEdits(T, w)); } }
        else { const r = T.rows.find(y => y.f === N.z.rf); if (r) ta.user(rowEdits(r, tight ? 0 : N.z.h)); }
        opts.onSelect?.(); opts.onSize?.();
      }
      ta.stopSize = () => { stop(false); show(null); };
      view.dom.addEventListener('mousemove', e => { if (!drag) show(!e.buttons && may() ? hit(e) : null); });
      view.dom.addEventListener('mouseleave', () => { if (!drag) show(null); });
      window.addEventListener('scroll', ta.offScroll = () => { if (!drag) show(null); else if (!raf) raf = requestAnimationFrame(preview); }, true);
      view.dom.addEventListener('mousedown', e => {
        if (e.button || drag || !may()) return; const h = hit(e); if (!h) return; e.preventDefault(); e.stopPropagation();
        if (e.detail > 1) { show(null); if (!h.r && limOf(h.T) < 100) return; ta.user(h.r ? rowEdits(h.r, 0) : sepEdits(h.T, null)); opts.onSize?.(); return; }
        const L = h.tr.getBoundingClientRect(), pr = el('div', ''); pr.style.cssText = 'position:absolute;visibility:hidden;height:0;width:calc(100 * var(--dx-pt, 1pt))'; view.dom.appendChild(pr); const pt = pr.getBoundingClientRect().width / 100 || 4 / 3; pr.remove();
        
        drag = {x0: e.clientX, y0: e.clientY, x: e.clientX, y: e.clientY, pt, W: roomOf(h.tr), h: L.height, ...(h.r ? {} : {col: h.col, w: colsNow(h.T, h.tr)})};
        if (drag.w && drag.w.some(x => x < Notes.COL_MIN)) drag.w = Notes.tblFit(drag.w);
        view.dispatch({effects: setSize.of({f: h.T.f, ...(h.r ? {rf: h.r.f, h: h.r.h} : {w: drag.w})})});
        document.addEventListener('mousemove', move, true); document.addEventListener('mouseup', up, true); document.addEventListener('keydown', esc, true); window.addEventListener('blur', away);
      }, true);
    }
    ta.fill = rows => {      // a copied table: its cells go into the cells from here on; rows and columns are added when they are missing
      const X = () => cellAt(view.state, view.state.selection.main.head), at0 = X(); if (!at0) return; const col = at0.c.col, ri = at0.ri, need = col + Math.max(...rows.map(r => r.length));
      for (let k = 0; k < 40 && X().T.cols < need; k++) { const l = X().r.cells; ta.setSelectionRange(l[l.length - 1].f, l[l.length - 1].f); ta.tableOp('addcol'); }
      const T = X().T, n = T.cols, ed = []; let more = ''; const cell = t => cellText(t.trim());
      rows.forEach((r, i) => { const R0 = T.rows[ri + i]; if (!R0) { more += '\n|' + Array.from({length: n}, (_, c) => ` ${cell(r[c - col] || '')} |`).join(''); return; } r.forEach((t, j) => { const c = R0.cells.find(y => y.col === col + j); if (c) ed.push({at: c.f, del: c.t - c.f, ins: cell(t)}); }); });
      if (more) ed.push({at: T.t, del: 0, ins: more}); ta.user(ed.filter(x => x.del || x.ins), null, 'input.box.paste'); const Y = cellAt(view.state, T.rows[ri].cells.find(c => c.col >= col)?.f ?? T.f); if (Y) ta.setSelectionRange(Y.c.t, Y.c.t);
    };
    /* ---- giving a style to a selection (bold, highlight…). The marks are hidden, so a selection can begin or end inside another formatted
       piece: the marks of the style are written again so that they never cross those of the others.
       P: the pieces selected, one or more for each line; st: the style; c: its color (or, from the one it has, the new one: old => new); off: take it away.  -> [{at, del, ins}] */
    const WRAP = {bold: ['**', '**'], italic: ['*', '*'], under: ['<u>', '</u>'], strike: ['~~', '~~'], sup: ['<sup>', '</sup>'], sub: ['<sub>', '</sub>']}, has = (p, st) => p.s === st || (p.s === 'bi' && (st === 'bold' || st === 'italic'));
    const shadow = () => { let v = ta.value; for (const [a, b] of view.state.field(K)) v = v.slice(0, a) + v.slice(a, b).replace(/[^\n]/g, FILL) + v.slice(b); return v; };      // what is struck out is not read
    const rowOf = q => { const v = ta.value, f = v.lastIndexOf('\n', q - 1) + 1, t = v.indexOf('\n', q) < 0 ? v.length : v.indexOf('\n', q); return [f, t]; };
    // the marks of one line (of a table too, where they are shown), with their places in the text
    const rowMarks = (s, f = 0, cells = isRow(s)) => { const map = new Map(), B = cells ? bars(s) : null, list = B ? B.slice(0, -1).flatMap((b, i) => inlineTokens(s.slice(b + 1, B[i + 1]), -1, true).map(k => ({...k, f: k.f + b + 1, t: k.t + b + 1}))) : inlineTokens(s, -1), toks = list.map(k => { const y = {...k, f: f + k.f, t: f + k.t}; if (k.p) { let q = map.get(k.p); if (!q) map.set(k.p, q = {...k.p}); q[k.k] = y; y.p = q; } return y; }); return {toks, pairs: [...map.values()]}; };
    const coversRow = (s, a, b, st, c) => { const {toks, pairs} = rowMarks(s), R = pairs.filter(p => has(p, st) && (!c || p.c === c)); let any = false, all = true; for (let q = a; q < b; q++) { const k = toks.find(x => x.p && x.f <= q && q < x.t); if (k) { q = k.t - 1; continue; } if (/\s/.test(s[q])) continue; if (R.some(p => p.open.t <= q && q < p.close.f)) any = true; else all = false; } return {any, all}; };
    ta.covered = (P, st) => P.length > 0 && P.every(([a, b]) => { const [f, t] = rowOf(a); return coversRow(shadow().slice(f, t), a - f, b - f, st).all; });
    const seen = s => { let o = '', q = 0; for (const k of rowMarks(s).toks) { if (k.p) { o += s.slice(q, k.f); q = k.t; } } return o + s.slice(q); };
    const apply = (v, ed) => { let o = '', q = 0; for (const x of ed) { o += v.slice(q, x.at) + x.ins; q = x.at + x.del; } return o + v.slice(q); };
    // Markdown can't write everything (italics on half a word, for one): when what comes out is not read back as what was asked for,
    // whole words are taken, then the whole of the pieces the selection cuts
    ta.restyle = (P, st, c, off) => {
      const W = WORD, v = shadow(), word = ([a, b]) => { const [f, t] = rowOf(a), k = rowMarks(v.slice(f, t), f).toks.filter(x => x.p), hop = (q, d) => { for (;;) { const x = k.find(y => (d < 0 ? y.t : y.f) === q); if (!x) return q; q = d < 0 ? x.f : x.t; } };
        const wide = off ? -1 : 1; if (wide) { for (let q; W.test(v[a] || '') && (q = hop(a, -1)) > f && W.test(v[q - 1]); ) a = q - 1; for (let q; W.test(v[b - 1] || '') && (q = hop(b, 1)) < t && W.test(v[q]); ) b = q + 1; } return [a, b]; };
      const whole = ([a, b]) => { const [f, t] = rowOf(a), {pairs} = rowMarks(v.slice(f, t), f); for (let go = true; go;) { go = false; for (const p of pairs) if (p.close.t > a && p.open.f < b && (p.open.f < a || p.close.t > b)) { a = Math.min(a, p.open.f); b = Math.max(b, p.close.t); go = true; } } return [a, b]; };
      const join = L => { const o = []; for (const x of L.sort((p, q) => p[0] - q[0])) { const l = o[o.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else o.push(x.slice()); } return o; };
      const out = [], rows = new Map(); for (const x of P) { const [f] = rowOf(x[0]); (rows.get(f) || rows.set(f, []).get(f)).push(x); }
      for (const [f, sel] of rows) {      // each line by itself
        const t = rowOf(f)[1], s = v.slice(f, t), was = seen(s);
        for (const [mk, jn] of [[x => x], [x => x, 1], [word], [word, 1], [x => whole(word(x)), 1]]) {
          const Q = join(sel.map(mk)), ed = marksFor(Q, st, c, off, jn), n = apply(s, ed.map(e => ({...e, at: e.at - f})));
          if (seen(n) !== was) continue; if (typeof c === 'function') { out.push(...ed); break; }
          const at = p => { let d = 0; for (const x of ed) { if (x.at > p) break; d += x.ins.length - Math.min(x.del, p - x.at); } return p + d - f; };
          if (sel.every(([a, b]) => { const r = coversRow(n, at(a), Math.max(at(a), at(b)), st, off ? '' : st === 'hl' || st === 'tc' || st === 'sz' || st === 'fn' || st === 'bx' ? c : ''); return off ? !r.any : r.all; })) { out.push(...ed); break; }
        }
      }
      return out;
    };
    const marksFor = (P, st, c, off, jn) => {
      const v = shadow(), dels = new Map(), adds = [];
      const glued = (x, y, [o, e], ls, le) => jn && o === '*' ? [(x > ls && !/\s/.test(v[x - 1]) ? J : '') + o, e + (y < le && !/\s/.test(v[y]) ? J : '')] : [o, e];
      const lines = new Map(); for (const [a, b] of P) { const l = v.lastIndexOf('\n', a - 1) + 1; (lines.get(l) || lines.set(l, []).get(l)).push([a, b]); }
      for (const [ls, sel] of lines) {
        const le = v.indexOf('\n', ls) < 0 ? v.length : v.indexOf('\n', ls), L = rowMarks(v.slice(ls, le), ls).pairs, solid = L.filter(p => p.s === 'code' || p.s === 'link');
        const S = sel.map(([a, b]) => { for (const p of solid) if (a < p.close.t && b > p.open.f) { a = Math.min(a, p.open.f); b = Math.max(b, p.close.t); } return [a, b]; });      // code and links: whole
        const lo = S[0][0], hi = S[S.length - 1][1], mine = L.filter(p => has(p, st) && p.open.f <= hi && p.close.t >= lo), rest = L.filter(p => !mine.includes(p)), hid = (q, list) => list.find(p => (p.open.f <= q && q < p.open.t) || (p.close.f <= q && q < p.close.t));
        const n = le - ls, want = new Array(n).fill(null), skip = new Uint8Array(n); if (!mine.length && off) continue;
        for (const p of mine) { for (let q = p.open.t; q < p.close.f; q++) want[q - ls] = p.c || '1'; for (const k of [p.open, p.close]) { dels.set(k.f, k.t - k.f); for (let q = k.f; q < k.t; q++) skip[q - ls] = 1; } }
        for (const [a, b] of S) for (let q = a; q < b; q++) want[q - ls] = off ? null : typeof c === 'function' ? c(want[q - ls]) : c || '1';
        const runs = (w, wrap) => {      // pieces with the same color, one after the other
          const segs = []; let g = null;
          for (let q = 0; q < n; q++) { if (skip[q]) continue; if (rest.length && hid(ls + q, rest)) continue; if (g && w[q] === g.c) { g.b = ls + q + 1; continue; } g = w[q] ? {a: ls + q, b: ls + q + 1, c: w[q]} : null; if (g) segs.push(g); }
          for (const g2 of segs) {
            let {a, b} = g2; const O = rest.filter(p => p.close.t > a - 12 && p.open.f < b + 12);
            for (let go = true; go;) { go = false; for (const p of O) { if (p.open.t === a && p.close.f <= b) { a = p.open.f; b = Math.max(b, p.close.t); go = true; } else if (p.close.f === b && p.open.t >= a) { b = p.close.t; go = true; } } }
            const cuts = []; for (const p of rest) { const x = p.open.f >= a && p.open.t <= b, y = p.close.f >= a && p.close.t <= b; if (x !== y) cuts.push(x ? p.open : p.close); } cuts.sort((x, y) => x.f - y.f);
            let q = a; for (const k of [...cuts, {f: b, t: b}]) {
              let x = q, y = k.f; q = k.t; if (st === 'bold' || st === 'italic' || cuts.length === 0) { while (x < y && (/\s/.test(v[x]) || skip[x - ls])) x++; while (y > x && (/\s/.test(v[y - 1]) || skip[y - 1 - ls])) y--; }
              if (y <= x || !/\S/.test(v.slice(x, y))) continue; adds.push([x, y, ...glued(x, y, wrap(g2.c), ls, le)]);
            }
          }
        };
        const wr = st === 'hl' ? k => [k === 'yellow' ? '==' : `=={${k}}`, '=='] : st === 'tc' ? k => [`{${k}}`, '{/}'] : st === 'sz' ? k => [`{${k}pt}`, '{/pt}'] : st === 'fn' ? k => [`{font:${k}}`, '{/font}'] : st === 'bx' ? k => [`{box:${k}}`, '{/box}'] : () => WRAP[st];
        const bi = mine.filter(p => p.s === 'bi'), other = st === 'bold' ? 'italic' : 'bold';
        for (const p of bi) adds.push([p.open.t, p.close.f, ...(other === 'italic' ? glued(p.open.t, p.close.f, WRAP[other], ls, le) : WRAP[other]), 1]);      // bold and italic together: the other one stays
        runs(want, wr);
      }
      const ed = [...dels].map(([at, del]) => ({at, del, ins: '', o: 1}));
      for (const [a, b, op, cl, out] of adds) ed.push({at: a, del: 0, ins: op, o: out ? 2 : 3, len: b - a}, {at: b, del: 0, ins: cl, end: 1, o: out ? 0.5 : 0, len: b - a});
      if (st === 'tc') for (const [a, , op] of adds) if (/green|blue|orange/.test(op) && v.slice(a - 2, a) === '==' && rowMarks(v.slice(...rowOf(a)), rowOf(a)[0]).pairs.some(p => p.s === 'hl' && p.open.t === a && p.open.t - p.open.f === 2)) ed.push({at: a, del: 0, ins: '{yellow}', o: 2});
      if (st === 'hl') for (const e of ed) if (e.ins === '==' && !e.end && v[e.at] === '{') e.ins = '=={yellow}';
      ed.sort((x, y) => x.at - y.at || x.o - y.o);
      // a mark taken away and put back in the same place is left alone
      for (let i = 0; i < ed.length; i++) if (ed[i].del) { const old = v.slice(ed[i].at, ed[i].at + ed[i].del), j = ed.findIndex(e => e.ins === old && (e.at === ed[i].at + ed[i].del || e.at === ed[i].at) && !ed.some(z => z !== e && z !== ed[i] && z.at >= ed[i].at && z.at <= ed[i].at + ed[i].del)); if (j >= 0) { ed[i].gone = ed[j].gone = 1; } }
      const res = []; for (const e of ed) { if (e.gone) continue; const l = res[res.length - 1]; if (l && l.at === e.at) { l.ins += e.ins; l.del = Math.max(l.del, e.del); } else res.push({at: e.at, del: e.del, ins: e.ins}); }
      return res;      // at one place one change: two would be put in the opposite order
    };
    // items: {s, e, cls, style} for a piece of the text, {at, key, cls, style, name} for a cursor
    let last = null;
    ta.mark = items => {
      const key = JSON.stringify(items); if (last && last.key === key && last.doc === view.state.doc) return; const n = len(), toks = info(view.state).toks, out = [], around = [], C = toks.filter(k => (k.w === 'cite' || k.w === 'math') && !k.shown);
      for (const x of items) {
        if (x.s < x.e && x.e <= n) for (const k of C) if (k.f >= x.s && k.t <= x.e) around.push(Decoration.mark({inclusive: true, attributes: {class: x.cls, ...(x.style ? {style: x.style} : {}), ...(x.ref ? {'data-cmref': x.ref} : {})}}).range(k.f, k.t));
        if (x.at != null) { let p = snap(view.state, clamp(x.at), 0); const k = toks.find(y => !y.shown && y.k !== 'bar' && y.f < p && p < y.t); if (k) p = k.t; out.push(Decoration.widget({side: -1, widget: new Item(x.key + x.cls + x.style, () => { const e = el('span', x.cls); e.setAttribute('style', x.style); if (x.name) e.dataset.n = x.name; e.setAttribute('aria-hidden', 'true'); return e; })}).range(p)); }
        else if (x.line != null) out.push(Decoration.line({attributes: {class: x.cls, ...(x.ref ? {'data-cmref': x.ref} : {})}}).range(view.state.doc.lineAt(clamp(x.line + (view.state.doc.sliceString(x.line, x.line + 1) === '\n' ? 1 : 0))).from));
        else if (x.s < x.e && x.e <= n) out.push(Decoration.mark({attributes: {class: x.cls, ...(x.style ? {style: x.style} : {}), ...(x.ref ? {'data-cmref': x.ref} : {})}}).range(x.s, x.e));
      }
      view.dispatch({effects: [setMarks.of(Decoration.set(out, true)), setCiteMarks.of(Decoration.set(around, true))], annotations: ext.of(true)}); last = {key, doc: view.state.doc};
    };
    ta.unseen = (a, b) => { const t = info(view.state); let p = a; if (t.text[p] === '\n') p++; for (const k of t.toks) if (!k.shown && k.k !== 'atom' && k.f <= p && k.t > p) p = k.t; return p >= b; };      // only hidden marks
    /* ---- pictures and tables, their captions, what is a link by itself */
    ta.autoAt = p => info(view.state).auto.find(x => x.f <= p && p <= x.t) || null;
    ta.things = () => { const I = info(view.state); return I.things.map(x => ({kind: x.kind, f: x.f, t: x.t, own: x.cap === x.a, cap: x.cap == null ? null : [I.lines[x.cap].f, I.lines[x.cap].t]})); };
    ta.thingRect = x => {      // where it is on the screen
      const at = p => { const n = view.domAtPos(p).node; return (n.nodeType === 1 ? n : n.parentElement)?.closest('.cm-line'); }, a = at(x.f), b = at(x.t); if (!a || !b) return null;
      const r = x.kind === 'tab' ? [a, b].map(e => { e = e.querySelector(':scope > .dx-r-row') || e; const q = e.getBoundingClientRect(), cs = getComputedStyle(e); return {left: q.left + parseFloat(cs.paddingLeft), top: q.top, right: q.right - parseFloat(cs.paddingRight), bottom: q.bottom}; }) : [...a.querySelectorAll('.dx-r-pans > .dx-pans, .dx-r-img')].filter(e => !e.closest('.dx-crp')).map(e => e.getBoundingClientRect()); if (!r.length) return null;
      return {left: Math.min(...r.map(y => y.left)), top: Math.min(...r.map(y => y.top)), right: Math.max(...r.map(y => y.right)), bottom: Math.max(...r.map(y => y.bottom))};
    };
    // the pictures of a line that are among its words, or at its side: {f, t, id, alt, o, loose: it is in the text, not a figure by itself}
    ta.picAt = p => info(view.state).toks.find(k => k.w === 'img' && !k.pans && k.f <= p && p <= k.t) || null;
    ta.picNode = f => [...ta.querySelectorAll('.dx-r-img')].find(e => !e.closest('.dx-r-pans') && ta.placeOf(e) === f) || null;
    ta.atomAt = (a, b) => info(view.state).toks.find(k => k.f < b && k.t > a && !k.shown) || null;
    ta.lineOf = p => { const L = info(view.state).lines; return L.find(x => p <= x.t) || L[L.length - 1]; };
    ta.lines = () => info(view.state).lines;
    ta.placeOf = node => { try { return view.posAtDOM(node); } catch (e) { return -1; } };
    ta.hold = h => view.dispatch({effects: setHold.of(h), annotations: ext.of(true)});
    ta.held = () => view.state.field(H);
    ta.repaint = () => view.dispatch({effects: redraw.of(null), annotations: ext.of(true)});
    ta.destroy = () => { if (ta.stopSize) { ta.stopSize(); window.removeEventListener('scroll', ta.offScroll, true); } window.removeEventListener('afterprint', afterPrint); view.destroy(); };
    return ta;
  }
  return {create, scan, J};
})();
