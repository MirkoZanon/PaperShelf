/* PaperShelf – notes on papers.
   Private notes (🔒, only in your library) and public notes (🌐, on papers of a shared label, seen by
   every member). Notes are a small chat per paper, written in a safe Markdown with colours. */
const Notes = (() => {
  const COLORS = {red: '#d64545', orange: '#d9822b', green: '#2f9e44', blue: '#2f6fd6', purple: '#8b5cf6', grey: '#808a96', gray: '#808a96'};
  // the fonts of the documents: a short list of the best known, each with what replaces it where it is not installed (docexport.py: LAY_FONTS)
  const FONTS = {Arial: 'Arial, Helvetica, sans-serif', Calibri: 'Calibri, Carlito, sans-serif', Cambria: 'Cambria, Caladea, Georgia, serif', 'Courier New': "'Courier New', Courier, monospace", Georgia: 'Georgia, serif', Helvetica: 'Helvetica, Arial, sans-serif', 'Times New Roman': "'Times New Roman', Times, serif", Verdana: 'Verdana, Geneva, sans-serif'};
  const FONT_RE = new RegExp(`\\{font:(${Object.keys(FONTS).join('|')})\\}(.+?)\\{\\/font\\}`, 'g');      // {font:Arial}text{/font}
  /* boxes: a contour around some text. Around whole lines: <!-- box: round blue fill --> on the line before, <!-- /box --> on the line after (older versions
     do not show them while writing); around some words: {box:round blue fill}words{/box}. Shape, color, light background or not. The same rules are in docexport.py. */
  const BOX = '(?:rect|round|oval|bar) (?:grey|blue|green|orange|red|purple) (?:fill|line)', BOX_O = new RegExp(`^<!-- box: (${BOX}) -->[ \\t]*$`), BOX_C = /^<!-- \/box -->[ \t]*$/;
  const BOX_RE = new RegExp(`\\{box:(${BOX})\\}(.+?)\\{\\/box\\}`, 'g'), boxCls = spec => { const [s, c, f] = spec.split(' '); return `bx-${s} bx-${c} bx-${f}`; };
  // the boxes of a text cut in lines: [{a: the line where it begins, b: where it ends, spec}]. A line without its other half is not a box, nor is a box in another one, or in code
  function boxLines(L) {
    const out = []; let st = null, code = false;
    L.forEach((l, i) => {
      if (/^\s*```/.test(l)) code = !code; else if (code || !l.startsWith('<!-- ')) return;
      else if (/^<!-- tab: .*? -->$/.test(l)) st = null;
      else { const m = BOX_O.exec(l); if (m) st = {a: i, spec: m[1]}; else if (st && BOX_C.test(l)) { out.push({...st, b: i}); st = null; } }
    });
    return out;
  }
  // the pieces of text on pages turned on their side: from a line with only <!-- landscape --> to one with <!-- /landscape -->, in the same tab and not in a box: [[line, line]]. Also in docexport.py
  function landLines(L) {
    if (!L.some(l => l.startsWith('<!-- landscape'))) return [];
    const out = [], B = boxLines(L); let st = -1, code = false;
    L.forEach((l, i) => {
      if (/^\s*```/.test(l)) code = !code; else if (code || !l.startsWith('<!-- ')) return;
      else if (/^<!-- tab: .*? -->$/.test(l)) st = -1;
      else if (B.some(b => b.a < i && b.b > i)) return;
      else if (/^<!-- landscape -->[ \t]*$/.test(l)) st = i;
      else if (st >= 0 && /^<!-- \/landscape -->[ \t]*$/.test(l)) { out.push([st, i]); st = -1; }
    });
    return out;
  }
  /* the sizes of a table, set by dragging its borders. They are written where every version already hides them: the line of dashes has, for each column, as many
     signs as the hundredths of the width of the text it takes, then two spaces ("|------------------------------  |--------------------:  |"); a row has, after its
     last bar, a space for every 2 points of its least height. Anything else is a table with automatic sizes. The same rules are in docexport.py. */
  const COL_MIN = 4, ROW_MIN = 16;
  const tblCols = l => { if (!/^\|(?:(?: {3})?:?-{2,}:? {2}\|)+\s*$/.test(l)) return null; const w = l.trim().slice(1, -1).split('|').map(c => c.trim().length); return w.some(x => x < COL_MIN) || w.reduce((a, b) => a + b, 0) > 100 ? null : w; };
  /* where a table with its own sizes stays: after the last bar of the line of dashes, one space for the left and two for the right, with the text around it, three for the middle of the page.
     Older versions don't read them: there the table is by itself. */
  const SIDES = ['', 'left', 'right', 'center'], tblSide = l => tblCols(l) ? SIDES[/\| *$/.exec(l)?.[0].length - 1] || '' : '', tblAside = s => ' '.repeat(Math.max(0, SIDES.indexOf(s))), SIDE_MAX = 75;
  /* what a table can do besides its text (the same rules are in docexport.py): a cell with only {<} is one with the cell on its left, with only {^} one with the cell above it; {=sum} is the
     sum of the numbers over it, {=row} of those on its left (not the first column, where the names are), {=25%} that part of the numbers over it. A column whose dashes begin with three spaces and end with a colon has its numbers
     lined up on the decimal point: older versions put it on the right. */
  const tblDec = c => /^ {3}-+:\s*$/.test(c), MARKS_IN = /\*\*|~~|==(?:\{\w+\})?|<\/?[a-z]+>|&lt;\/?[a-z]+&gt;|\{[^{}\n]*\}|\^\[[^\]\n]*\]|[\ue040-\ue05f\u2060]|(?<!\w)\*|\*(?!\w)/g;
  function tblNum(c) {      // "€ 1,200.50" -> {pre, n (its digits), post}, or null
    const m = /^([^\d+\-\u2212]{0,5}?)\s*([+\-\u2212]?\d(?:[\d.,'\u2019\u00a0\u202f ]*\d)?)(\s*[^\d]{0,8})$/.exec(c.replace(MARKS_IN, '').trim()); return m && {pre: m[1] ? c.replace(MARKS_IN, '').trim().slice(0, c.replace(MARKS_IN, '').trim().indexOf(m[2])) : '', n: m[2], post: m[3]};
  }
  function tblSum(list, by = 1) {      // the sum, written as the numbers are
    const L = list.map(tblNum).filter(Boolean); if (!L.length) return '0';
    const dots = L.map(x => x.n).filter(n => n.includes('.') && !n.includes(',')), commas = L.map(x => x.n).filter(n => n.includes(',') && !n.includes('.')), both = L.map(x => x.n).find(n => n.includes(',') && n.includes('.'));
    const thou = (A, c) => A.length > 0 && A.every(n => new RegExp(`^[+\\-\u2212]?[1-9]\\d{0,2}(?:\\${c}\\d{3})+$`).test(n)); let dec, sep = '';
    if (both) dec = both.lastIndexOf('.') > both.lastIndexOf(',') ? '.' : ','; else if (dots.length && commas.length) dec = thou(dots, '.') && !thou(commas, ',') ? ',' : '.'; else dec = commas.length ? (thou(commas, ',') ? '.' : ',') : thou(dots, '.') ? ',' : '.';
    if (both || (dec === '.' && commas.length) || (dec === ',' && dots.length)) sep = dec === '.' ? ',' : '.'; else sep = (/\d(['\u2019\u00a0\u202f ])\d/.exec(L.map(x => x.n).join('|')) || [])[1] || '';
    let places = 0, t = 0; for (const x of L) { const s = x.n.replace(/['\u2019\u00a0\u202f ]/g, '').split(dec === '.' ? ',' : '.').join('').replace(dec, '.').replace('\u2212', '-'); places = Math.max(places, (s.split('.')[1] || '').length); t += +s || 0; } if (by !== 1) t = Math.round(t * by * 10 ** places * (1 + 1e-12)) / 10 ** places;
    const [a, b] = Math.abs(t).toFixed(places).split('.'), g = sep && a.length > 3 ? a.replace(/\B(?=(?:\d{3})+$)/g, sep) : a, one = k => { const v = L.map(x => x[k]).filter(x => x.trim()); return v.length && v.every(x => x === v[0]) ? v[0] : ''; };
    return one('pre') + (t < 0 && +t.toFixed(places) ? '\u2212' : '') + g + (b ? dec + b : '') + one('post');
  }
  const FORM = /\{=(sum|row|\d{1,2}(?:\.\d{1,2})?%)\}/, isUp = c => c.trim() === '{^}', isLeft = c => /^\{(?:<|&lt;)\}$/.test(c.trim());
  // rows: the cells as they are written, without the line of dashes; head: how many are header rows. -> the same with the sums in their place
  function tblSums(rows, head) {
    if (!rows.some(r => r.some(c => FORM.test(c)))) return rows; const R = rows.map(r => r.slice()), has = (c, k) => { const f = FORM.exec(c)?.[1]; return !!f && (f.endsWith('%') ? '%' : f) === k; }, over = (i, j, no) => R.slice(head, i).map((q, k) => no.some(z => has(rows[head + k][j] || '', z)) ? '' : q[j] || ''), put = (i, j, v) => { R[i][j] = R[i][j].replace(FORM, () => v); };
    const row = i => rows[i].forEach((c, j) => { if (has(c, 'row')) put(i, j, tblSum(R[i].slice(1, j).filter((x, k) => !has(rows[i][k + 1], 'row')))); }), kind = i => rows[i].some(c => has(c, 'sum')) ? 2 : rows[i].some(c => has(c, '%')) ? 1 : 0;
    const rowsOf = k => rows.forEach((_, i) => { if (kind(i) === k) row(i); });
    rowsOf(0); rows.forEach((r, i) => r.forEach((c, j) => { if (has(c, '%')) put(i, j, tblSum(over(i, j, ['sum', '%']), parseFloat(FORM.exec(c)[1]) / 100)); }));
    rowsOf(1); rows.forEach((r, i) => r.forEach((c, j) => { if (has(c, 'sum')) put(i, j, tblSum(over(i, j, ['sum']))); })); rowsOf(2); return R;
  }
  // what follows the units in the numbers of a column, and what each one lacks to be as long as the longest: the numbers are then on the right, one under the other
  const tblTail = t => { const m = /\d[\d.,]*/.exec(t = t.trim()); if (!m) return ''; const n = m[0].replace(/[.,]+$/, ''), d = n.lastIndexOf('.'), c = n.lastIndexOf(','), k = d >= 0 && d > c ? d : c >= 0 && !/^[1-9]\d{0,2}(?:,\d{3})+$/.test(n) ? c : -1; return t.slice(m.index + (k >= 0 ? k : n.length)); };
  const tblPads = col => { const T = col.map(tblTail), max = T.reduce((a, b) => b.length > a.length ? b : a, ''); return T.map(x => max.slice(x.length)); };
  const tblRow = l => { const n = 2 * (/\|( +)$/.exec(l)?.[1].length || 0); return n >= ROW_MIN ? Math.min(n, 1000) : 0; };
  const tblDash = (n, al) => (al === 'dec' ? '   ' + '-'.repeat(n - 1) + ':' : al === 'center' ? ':' + '-'.repeat(n - 2) + ':' : al === 'right' ? '-'.repeat(n - 1) + ':' : '-'.repeat(n)) + '  ';
  // whole numbers, none too small, that fit in the width of the text (null: too many columns)
  function tblFit(w) {
    if (w.length * COL_MIN > 100) return null; const sum = w.reduce((a, b) => a + b, 0), k = sum > 100 ? 100 / sum : 1; w = w.map(x => Math.max(COL_MIN, Math.round(x * k)));
    for (let d = w.reduce((a, b) => a + b, 0) - 100; d > 0; d--) w[w.indexOf(Math.max(...w))]--; return w;
  }
  function tblScale(w, to) {      // the same columns in a table of another width
    to = Math.max(w.length * COL_MIN, Math.min(100, Math.round(to))); const sum = w.reduce((a, b) => a + b, 0), o = w.map(x => Math.max(COL_MIN, Math.round(x * to / sum)));
    for (let d = o.reduce((a, b) => a + b, 0) - to; d; d -= Math.sign(d)) o[o.indexOf(Math.max(...o))] -= Math.sign(d); return o;
  }
  const tblAdd = (w, col) => { w = w.slice(); w.splice(col + 1, 0, w.reduce((a, b) => a + b, 0) / w.length); return tblFit(w); };      // a new column after one: as wide as the others on average
  const SAFE_URL = /^(https?:\/\/|mailto:|doi:)/i;
  let cur = null; // {id, m, data, filter, showHidden, editing}

  /* ---------------------------------------------------------------- markdown (escaped first: no HTML runs) */
  let mathOut = Maths.html;      // or as MathML, for what is copied
  const MATH_G = new RegExp(Maths.SRC, 'gu'), unesc = s => s.replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
  /* a figure with panels: some pictures in one line, then {panels:A 2 80%}: their letters (A, a or none), how many in a row (without it: as fits) and how wide it all is. The pictures of a row are equally tall.
     The same rules are in docexport.py (_panels). aspect: how wide a picture is for its height, given by docs.js */
  const PIC_SRC = '!\\[[^\\]\\n]*\\]\\(img:[0-9a-f]{16}\\)(?:\\{\\d{1,3}%[^{}\\n]{0,60}\\})?', PAN_MARK = '\\{panels:(A|a|none)(?: ([1-6]|[hv][hvpoew\\d]{1,600}))?(?: (\\d{2,3})%)?(?: c([0-9a-f]{6}))?\\}', PAN_SRC = `((?:${PIC_SRC}[ \\t\ue040-\ue05f]*)+)${PAN_MARK}`;
  /* what is written after a picture: {40%}, its width; {40% left} or right, the text goes around it; {15% in}, in a line of the text, like a word; {40% crop:x,y,w,h},
     the part of it that is shown, in % of the whole picture (which stays in the document as it was). The same is in docexport.py (pic_opt). -> {w, fl, crop} */
  const PIC_OPT = '(?:\\{(\\d{1,3})%([^{}\\n]{0,60})\\})?';
  function picOpt(w, more) {
    const m = /^(?: (left|right|in))?(?: crop:([\d.]+),([\d.]+),([\d.]+),([\d.]+))?$/.exec(more || ''), c = m?.[2] != null ? m.slice(2).map(Number) : null, ok = c && c.every(x => x >= 0 && x <= 100) && c[2] >= 1 && c[3] >= 1 && c[0] + c[2] <= 100.2 && c[1] + c[3] <= 100.2 && (c[2] < 99.9 || c[3] < 99.9);
    return {w: w ? Math.min(100, Math.max(1, +w)) : 0, fl: m?.[1] || '', crop: ok ? c : null};
  }
  const picMark = o => { const w = o.w || (o.fl || o.crop ? 40 : 0), n = x => String(+x.toFixed(1)); return w ? `{${Math.round(w)}%${o.fl ? ' ' + o.fl : ''}${o.crop ? ' crop:' + o.crop.map(n).join(',') : ''}}` : ''; };
  const cropAsp = (id, c) => (panel.aspect(id) || 1.4) * (c ? c[2] / c[3] : 1);
  const cropCss = c => `width:${(10000 / c[2]).toFixed(3)}%;height:${(10000 / c[3]).toFixed(3)}%;left:${(-100 * c[0] / c[2]).toFixed(3)}%;top:${(-100 * c[1] / c[3]).toFixed(3)}%`;
  // img: what follows <img of the picture. Only a width: the picture alone, as always
  function picHtml(id, alt, o) {
    const at = `class="dx-img" data-img="${id}"`, a = `alt="${alt.replace(/"/g, '&quot;')}"`; if (!o.fl && !o.crop) return `<img ${at}${o.w ? ` style="width:${Math.max(5, o.w)}%"` : ''} ${a}>`;
    const r = cropAsp(id, o.crop).toFixed(4); return `<span class="dx-pic ${o.fl || 'own'}${o.crop ? ' cr' : ''}" style="width:${o.w || 40}%${o.crop ? `;aspect-ratio:${r};--ar:${r}` : ''}"><img ${at}${o.crop ? ` style="${cropCss(o.crop)}"` : ''} ${a}></span>`;
  }
  const picCrop = s => { const m = /\{(\d{1,3})%([^{}\n]{0,60})\}\s*$/.exec(s); return m ? picOpt(m[1], m[2]).crop : null; };
  const panel = {aspect: () => 1.4}, perRow = n => n < 4 ? n : n === 4 ? 2 : n < 7 ? 3 : n < 9 ? 4 : n === 9 ? 3 : 4;
  // [[{i, a (its share of the row)}…], …]: the rows; the last one, when it is not full, has a piece without picture (i: -1)
  function panelRows(as, n) {
    n = n || perRow(as.length); const out = []; for (let i = 0; i < as.length; i += n) out.push(as.slice(i, i + n).map((a, k) => ({i: i + k, a})));
    const last = out[out.length - 1], up = out[out.length - 2]; if (up && last.length < n) { const s = l => l.reduce((t, x) => t + x.a, 0), d = s(up) - s(last); if (d > .05) last.push({i: -1, a: d}); } return out;
  }
  /* where the panels are, when they were put by hand: {panels:A hpvpoe 80% cf4f4f4}. h…e: side by side, v…e: one above the other, one inside the other as needed; p: the next picture of the line; o: an empty panel.
     A number after p or o is the shape that was given to it (width / height, in thousandths): the picture then fills it and what is outside is not seen, or with w after it is all there. Without, a picture has its own shape.
     o with a number and w: blank space, which a picture that is smaller than its place leaves; it takes no letter and no distance from the others. A number that begins with 0: an empty panel put by hand, with a size.
     c…: the color behind the panels, where nothing is seen (without it: the page). Everything is made to fit: those side by side are equally tall, those in a column equally wide. The same rules are in docexport.py (_panel_tree). */
  const panLeaves = t => t.c ? t.c.flatMap(panLeaves) : [t];
  const panBlank = t => !t.c && t.k === 'o' && !!t.a && !!t.w;
  function panTidy(t) { if (!t.c) return t; t.c = t.c.map(panTidy).filter(x => !x.c || x.c.length); t.c = t.c.flatMap(x => x.k === t.k ? x.c : [x]); return t.c.length === 1 ? t.c[0] : t; }
  // version 5.18 left empty panels around a picture made smaller, v h p o950 e o3200 e: they are blank space
  function panOld(t) { for (const x of t.c || []) panOld(x); const o = y => y && !y.c && y.k === 'o' && y.a && !y.w && !y.add; if (t.c && t.k === 'v') t.c.forEach((x, k) => { if (x.k !== 'h' || x.c.length !== 2) return; const s = x.c.find(o), u = [t.c[k + 1], t.c[k - 1]].find(o); if (s && u && x.c.some(y => y.k === 'p')) s.w = u.w = true; }); }
  function panTree(s, n) {      // n: how many pictures there are
    const root = {k: 'v', c: []}, st = [root]; for (const x of String(s || '').match(/[hve]|[po]\d*w?/g) || []) { const top = st[st.length - 1]; if (x === 'e') { if (st.length > 1) st.pop(); } else if (x === 'h' || x === 'v') { const y = {k: x, c: []}; top.c.push(y); st.push(y); } else top.c.push({k: x[0], a: (parseInt(x.slice(1)) || 0) / 1000, w: x.endsWith('w'), add: /^o0/.test(x)}); }
    const P = panLeaves(root).filter(x => x.k === 'p'); for (const x of P.slice(n)) x.k = 'o'; for (let i = P.length; i < n; i++) root.c.push({k: 'p', a: 0, w: false});
    let i = 0, j = 0; const t = panTidy(root); panOld(t); for (const x of panLeaves(t)) x.i = x.k === 'p' ? i++ : j++; return t;
  }
  const panStr = t => t.c ? t.k + t.c.map(panStr).join('') + 'e' : panBlank(t) ? `o${Math.round(Math.min(400, Math.max(.003, t.a)) * 1000)}w` : t.k + (t.a ? (t.add && t.k === 'o' ? '0' : '') + Math.round(Math.min(20, Math.max(.05, t.a)) * 1000) : '') + (t.w && t.a ? 'w' : '');
  const PAN_GAP = 12, PAN_LET = 20;      // between the panels; for a letter. In px
  // each piece is A times as tall as it is wide, and B px more
  function panFit(t, asp, L) {
    if (!t.c) { t.as = t.a || (t.k === 'p' ? asp[t.i] : t.as || 1.4); t.A = 1 / t.as; t.B = panBlank(t) ? 0 : L; return t; }
    for (const x of t.c) if (x.c || x.k === 'p' || x.a) panFit(x, asp, L); const near = t.c.find(x => x.c || x.k === 'p' || x.a); for (const x of t.c) if (!x.c && x.k === 'o' && !x.a) { x.as = near ? Math.min(2.5, Math.max(.5, 1 / near.A)) : 1.4; panFit(x, asp, L); }
    const g = PAN_GAP * Math.max(0, t.c.filter(x => !panBlank(x)).length - 1); if (t.k === 'v') { t.A = t.c.reduce((s, x) => s + x.A, 0); t.B = t.c.reduce((s, x) => s + x.B, g); } else { t.A = 1 / t.c.reduce((s, x) => s + 1 / x.A, 0); t.B = t.A * (t.c.reduce((s, x) => s + x.B / x.A, 0) - g); } return t;
  }
  // the place of each piece, for a figure W px wide
  function panBoxes(t, W, x = 0, y = 0) { t.x = x; t.y = y; t.W = W; t.H = t.A * W + t.B; if (t.c) t.c.forEach((z, k) => { const w = t.k === 'v' ? W : (t.H - z.B) / z.A, g = panBlank(z) || !t.c.slice(k + 1).some(q => !panBlank(q)) ? 0 : PAN_GAP; panBoxes(z, w, x, y); if (t.k === 'v') y += z.H + g; else x += w + g; }); return t; }
  const panInk = c => { const [r, g, b] = [0, 2, 4].map(i => parseInt(c.slice(i, i + 2), 16)); return r * .299 + g * .587 + b * .114 < 128 ? '#fff' : '#111'; };      // the letters, on a background
  // the part of a picture that fills a panel of another shape
  function panCover(c, as, b) { const [x, y, w, h] = c || [0, 0, 100, 100]; if (as > b) { const n = w * b / as; return [x + (w - n) / 2, y, n, h]; } const n = h * as / b; return [x, y + (h - n) / 2, w, n]; }
  // img: (its id, its name, its place in the line) -> the picture; slot: (which one) -> what is in an empty panel
  function panelHtml(pics, letters, n, w, img, slot, bg) {
    const L = [...pics.matchAll(/!\[([^\]\n]*)\]\(img:([0-9a-f]{16})\)(\{\d{1,3}%[^{}\n]{0,60}\})?/g)], C = L.map(m => picCrop(m[3] || '')), as = L.map((m, i) => Math.min(8, Math.max(.15, cropAsp(m[2], C[i])))), css = (w ? `width:${Math.min(100, Math.max(20, +w))}%;` : '') + (bg ? `background:#${bg};--pl:${panInk(bg)};-webkit-print-color-adjust:exact;print-color-adjust:exact` : ''), size = css ? ` style="${css}"` : '';
    const cut = (h, c, r) => `<span class="dx-crp" style="aspect-ratio:${r.toFixed(4)}">${h.replace('<img ', `<img style="${cropCss(c)}" `).replace(/(<img )(style="[^"]*" )(class="dx-img" data-img="\w+")/, '$1$3 $2')}</span>`, one = (i, h) => C[i] ? cut(h, C[i], cropAsp(L[i][2], C[i])) : h;
    if (/^[hv]/.test(n || '')) {
      const t = panFit(panTree(n, L.length), as, letters === 'none' ? 0 : PAN_LET), f = x => +x.toFixed(3), pic = z => { const h = img(L[z.i][2], L[z.i][1], z.i); if (!z.a || Math.abs(z.a / as[z.i] - 1) < .004) return one(z.i, h); return z.w ? `<span class="dx-fit" style="aspect-ratio:${z.a}"><span style="width:${f(100 * Math.min(1, as[z.i] / z.a))}%">${one(z.i, h)}</span></span>` : cut(h, panCover(C[z.i], as[z.i], z.a), z.a); };
      const box = (z, st, up) => z.c ? `<span class="dx-pt${z.k}"${st}>${z.c.map(y => box(y, z.k === 'v' ? '' : ` style="width:calc(${f(100 * z.A / y.A)}% ${(z.B - y.B) / y.A < 0 ? '-' : '+'} ${f(Math.abs((z.B - y.B) / y.A))}px)"`, z.k)).join('')}</span>` : panBlank(z) ? `<span class="dx-blank" data-slot="${z.i}"${up === 'v' ? ` style="aspect-ratio:${f(z.as)}"` : st}></span>` : `<span class="dx-pan"${letters === 'none' ? '' : ` data-l="${z.k === 'p' ? String.fromCharCode((letters === 'a' ? 97 : 65) + z.i % 26) : ''}"`}${st}>${z.k === 'p' ? pic(z) : `<span class="dx-slot" data-slot="${z.i}" style="aspect-ratio:${f(z.as)}">${slot ? slot(z.i) : ''}</span>`}</span>`;
      return `<span class="dx-pans dx-pant"${size}>${box(t, '')}</span>`;
    }
    const rows = panelRows(as, +n);
    return `<span class="dx-pans"${size}>${rows.map(r => `<span class="dx-panr">${r.map(x => x.i < 0 ? `<span class="dx-panf" style="flex:${x.a.toFixed(3)} 1 0"></span>` : `<span class="dx-pan"${letters === 'none' ? '' : ` data-l="${String.fromCharCode((letters === 'a' ? 97 : 65) + x.i % 26)}"`} style="flex:${x.a.toFixed(3)} 1 0">${one(x.i, img(L[x.i][2], L[x.i][1], x.i))}</span>`).join('')}</span>`).join('')}</span>`;
  }
  const PAN_G = new RegExp(PAN_SRC, 'g'), PIC_G = new RegExp('!\\[([^\\]\\n]*)\\]\\(img:([0-9a-f]{16})\\)' + PIC_OPT, 'g');
  function inline(t) {
    const codes = [], imgs = [], maths = [];
    if (t.includes('{panels:')) t = t.replace(PAN_G, (_, p, l, n, w, bg) => { imgs.push(panelHtml(p, l, n, w, (id, alt) => `<img class="dx-img" data-img="${id}" alt="${alt.replace(/"/g, '&quot;')}">`, null, bg)); return `\u0001${imgs.length - 1}\u0001\u0006${p.replace(/[^\ue040-\ue05f]/g, '')}`; });
    t = t.replace(PIC_G, (_, alt, id, w, more) => { imgs.push(picHtml(id, alt, picOpt(w, more))); return `\u0001${imgs.length - 1}\u0001`; });
    t = t.replace(/`([^`\n]+)`/g, (_, c) => { codes.push(c); return `\u0000${codes.length - 1}\u0000`; });
    if (t.includes('$')) t = t.replace(MATH_G, (...a) => { const k = Maths.make(Object.assign([a[0], a[1], a[2]], {index: 0})); maths.push(mathOut(unesc(k.tex), k.dsp) + (k.dsp ? '\u0005' : '')); return `\u0003${maths.length - 1}\u0003`; });      // \u0005: a line that ends by itself (md)
    t = t.replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, (all, label, url) => {
      let u = url.replace(/&amp;/g, '&');
      if (/^#[^"<>]+$/.test(u)) return `<a data-xr="${esc(u.slice(1))}">${label}</a>`;      // a place of the document (links.js)
      if (!SAFE_URL.test(u)) return all;
      if (/^doi:/i.test(u)) u = 'https://doi.org/' + u.slice(4);
      return `<a href="${esc(u)}" target="_blank" rel="noopener">${label}</a>`;
    });
    t = t.replace(/(^|[^"'>=\w])(https?:\/\/[^\s<\ue014\ue040-\ue05f]+[^\s<.,;:)\]\ue014\ue040-\ue05f])/g, (_, pre, u) => `${pre}<a href="${u}" target="_blank" rel="noopener">${u}</a>`);
    t = t.replace(/&lt;(u|sup|sub)&gt;(.+?)&lt;\/\1&gt;/g, '<$1>$2</$1>').replace(/&lt;(sup|sub)&gt;(.+?)&lt;\/\1&gt;/g, '<$1>$2</$1>');
    t = t.replace(/\*\*\*(?!\s)([^*]+)\*\*\*/g, '<strong><em>$1</em></strong>').replace(/\*\*(.+?)\*\*(?!\*)/g, '<strong>$1</strong>').replace(/__(.+?)__/g, '<strong>$1</strong>');
    t = t.replace(/(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, '$1<em>$2</em>');
    t = t.replace(/(^|[^\w_/])_(?!\s)(.+?)(?<!\s)_(?![\w_])/g, '$1<em>$2</em>');
    t = t.replace(/~~(.+?)~~/g, '<del>$1</del>').replace(/==(?:\{(yellow|green|blue|pink|orange)\})?(.+?)==/g, (_, c, x) => c ? `<mark class="hl-${c}">${x}</mark>` : `<mark>${x}</mark>`);
    t = t.replace(/\{(red|orange|green|blue|purple|grey|gray)\}([\s\S]+?)\{\/\}/g, (_, c, x) => `<span style="color:${COLORS[c]}">${x}</span>`);
    t = t.replace(/\{((?:[5-9]|[1-9]\d)(?:\.5)?)pt\}(.+?)\{\/pt\}/g, (_, n, x) => `<span class="dx-sz" style="font-size:calc(${n} * var(--dx-pt, 1pt))">${x}</span>`);      // --dx-pt: a point on this screen (docs.js)
    t = t.replace(BOX_RE, (_, b, x) => `<span class="dx-ibox ${boxCls(b)}">${x}</span>`);
    t = t.replace(FONT_RE, (_, f, x) => `<span class="dx-fn" style="font-family:${FONTS[f]}">${x}</span>`);
    t = t.replace(/\ue013([^\ue013\ue014]*)\ue014/g, '<span class="dx-fnn">$1</span>');
    return t.replace(/\u2060/g, '').replace(/\u0000(\d+)\u0000/g, (_, i) => `<code>${codes[+i]}</code>`).replace(/\u0001(\d+)\u0001/g, (_, i) => imgs[+i]).replace(/\u0003(\d+)\u0003/g, (_, i) => maths[+i]);
  }
  /* the types of lists of the documents: a mark after the bullet or the number, "1. {list:i} text" is shown as "i. text" and "- {list:arrow} text" with
     an arrow. The number stays a number, so adding items, levels and older versions work as before. The same names are in docexport.py. */
  const BULLETS = {circle: '○', square: '▪', dash: '–', arrow: '→', check: '✓'}, NUMS = {i: 'lower-roman', I: 'upper-roman', a: 'lower-alpha', A: 'upper-alpha'};
  const LIST_RE = /^\{list:(\w+)\}[ \t]*/;
  function listNum(n, sty) {      // 4 -> iv, IV, d, D
    let s = '', k = n;
    if (/^i$/i.test(sty) && n > 0 && n < 4000) for (const [v, r] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (k >= v) { s += r; k -= v; }
    else if (/^a$/i.test(sty) && n > 0) for (; k > 0; k = Math.floor((k - 1) / 26)) s = String.fromCharCode(97 + (k - 1) % 26) + s;
    else return String(n);
    return /[IA]/.test(sty) ? s.toUpperCase() : s;
  }
  // what is shown for "-" or "3." with a type
  const listLabel = (mark, sty) => /\d/.test(mark) ? (NUMS[sty] ? listNum(parseInt(mark, 10), sty) : String(parseInt(mark, 10))) + mark.slice(-1) : BULLETS[sty] || '•';
  const listAttr = (k, sty, sep, css) => {      // the same for a list in HTML; the numbers with a parenthesis are in LIST_CSS. In the style too: the page view sets the look of its lists again, and type alone loses
    const t = k === 'ul' ? (BULLETS[sty] ? `'${BULLETS[sty]}  '` : '') : sep === ')' ? `ps-${NUMS[sty] || 'decimal'}` : NUMS[sty] || '', s = [t && `list-style-type:${t}`, css].filter(Boolean).join(';');
    return (NUMS[sty] ? ` type="${sty}"` : '') + (s ? ` style="${s}"` : '') + (/^i$/i.test(sty) ? ' class="rom"' : '');
  };
  const LIST_CSS = ['decimal', ...Object.values(NUMS)].map(x => `@counter-style ps-${x}{system:extends ${x};suffix:') '}`).join('');
  { const e = document.createElement('style'); e.textContent = LIST_CSS; document.head.appendChild(e); }
  /* more lines in an item: a line right under it that begins with the spaces of the next level ("- one" and then "  two") goes on in the same item, lined up with its
     text. For each line null, or {i: the line of its item, lvl: its level, n: how many characters are only the place, end: an empty line with nothing after it in the
     item, which only the editor shows}. Older versions show an indented paragraph. The same rules are in docexport.py. */
  function contLines(L) {
    const out = new Array(L.length).fill(null); let st = [], code = false, blank = [];
    const stop = () => { for (const k of blank) k.end = true; blank = []; };
    for (let i = 0; i < L.length; i++) {
      const l = L[i]; if (/^\s*```/.test(l)) { code = !code; st = []; stop(); continue; } if (code) continue;
      const m = /^(\s*)(?:[-*+]|\d+[.)])\s/.exec(l); if (m) { const lvl = m[1].replace(/\t/g, '  ').length >> 1; st = st.filter(x => x.lvl < lvl); st.push({i, lvl}); stop(); continue; }
      const ws = st.length ? /^[ \t]*/.exec(l)[0] : '', c = ws.replace(/\t/g, '  ').length >> 1; st = st.filter(x => x.lvl < c);
      if (!st.length || /^\s*(?:>|\||(?:-{3,}|\*{3,})\s*$)/.test(l) || (l.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(L[i + 1] || '') && L[i + 1].includes('|'))) { st = []; stop(); continue; }
      const own = st[st.length - 1]; let n = 0; for (let w = 0; w < 2 * (own.lvl + 1); n++) w += ws[n] === '\t' ? 2 : 1;
      out[i] = {i: own.i, lvl: own.lvl, n}; if (l.trim()) blank = []; else blank.push(out[i]);
    }
    stop(); return out;
  }
  /* footnotes: ^[the words of the note], right after a word. The words can have citations, links and formatting. Before anything else reads the brackets
     they become \ue013words\ue014 (the same in docexport.py); inline() gives <span class="dx-fnn">, and docs.js makes the numbers and the notes out of it */
  const NOTE_RE = /\^\[((?:[^\[\]\n]|\[[^\[\]\n]*\])+)\]/g;
  const NOTE_ANY = new RegExp(NOTE_RE.source + '|`[^`\\n]+`|' + Maths.SRC, 'gu');      // not in code, nor in a formula
  const noteHits = l => [...l.matchAll(NOTE_ANY)].filter(m => m[1] != null).map(m => [m.index, m.index + m[0].length]);
  function noteMarks(t) {
    if (!t.includes('^[')) return t; let code = false;
    return t.split('\n').map(l => { if (/^\s*```/.test(l)) { code = !code; return l; } return code || !l.includes('^[') ? l : l.replace(NOTE_ANY, (m, x) => x == null ? m : `\ue013${x}\ue014`); }).join('\n');
  }
  // layout marks of the documents: {center} (left, right, justify) at the start of a paragraph, heading, list item or quote; <!-- page break -->
  const ALIGN = /^\s*\{(left|center|right|justify)\}(?: (?![ \t]))?/;
  const alOf = t => { const m = ALIGN.exec(t); return m ? [` class="al-${m[1]}"`, t.slice(m[0].length)] : ['', t]; };
  /* A caption next to its picture or table, and a picture alone on its line, are paragraphs of their own also when there is no empty line between them and the text: as in Edit.
     -> [the lines that begin one, the lines that end one] */
  function ownLines(L) {
    const a = new Set(), b = new Set(), T = L.map(l => l.replace(/[\ue040-\ue05f]/g, '').replace(/^\s*\{(?:left|center|right|justify)\}[ \t]*/, '')), sep = l => l != null && l.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/.test(l), tab = new Set();
    for (let i = 0; i + 1 < T.length; i++) if (T[i].includes('|') && sep(T[i + 1])) while (i < T.length && T[i].trim() && T[i].includes('|')) tab.add(i++);
    const pic = T.map((l, i) => !tab.has(i) && /^\s*(?:!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)(?:\{[^{}\n]*\})?\s*)+$/.test(l)), flt = l => /\{[^{}\n]*\b(?:left|right)\b[^{}\n]*\}\s*$/.test(l); if (!tab.size && !pic.includes(true)) return [a, b];
    const near = (i, d) => { do i += d; while (i >= 0 && i < T.length && !T[i].trim()); return i; }, at = i => tab.has(i) || pic[i], cap = new Set();
    T.forEach((l, i) => { if (!l.trim() || at(i) || /^#/.test(l) || !/\d/.test(l) || !(at(near(i, 1)) || at(near(i, -1))) || !Links.capOf(l, true)) return; cap.add(i); a.add(i); b.add(i); });
    pic.forEach((x, i) => { if (!x) return; const was = i > 0 && !!T[i - 1].trim() && !pic[i - 1], is = i + 1 < T.length && !!T[i + 1].trim() && !pic[i + 1], f = flt(T[i]); if (was && (!f || cap.has(i - 1))) a.add(i); if (is && (!f || cap.has(i + 1))) b.add(i); });
    return [a, b];
  }
  // spaces: the documents show the spaces as they were typed: the empty lines after the first one, the indentation, the levels of a list
  function md(src, {spaces = false, mathml = false} = {}) {
    if (mathml) { const was = mathOut; mathOut = Maths.mathml; try { return md(src, {spaces}); } finally { mathOut = was; } }
    const src0 = String(src || '').replace(/\r\n/g, '\n'), boxes = new Map(src0.includes('<!-- box: ') ? boxLines(src0.split('\n')).flatMap(b => [[b.a, `<div class="dx-box ${boxCls(b.spec)}">`], [b.b, '</div>']]) : []);
    for (const [a, b] of landLines(src0.split('\n'))) { boxes.set(a, '<div class="dx-land">'); boxes.set(b, '</div>'); }
    const lines = src0.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').split('\n');
    const [ownA, ownB] = spaces ? ownLines(src0.split('\n')) : [new Set(), new Set()];
    const cont = spaces ? contLines(src0.split('\n')) : [];
    const out = []; let para = [], pAl = '', list = null, quote = [], inCode = false, code = [], empty = 0;
    const line = t => { const n = spaces ? /^\s*/.exec(t)[0].length : 0; return (n ? `<span class="dx-ind">${t.slice(0, n)}</span>` : '') + inline(t.slice(n)); };
    const fPara = () => { if (para.length) { out.push(`<p${pAl}>` + para.map(line).join('<br>').replace(/(<span class="dx-pic (?:own|left|right)[^>]*><img class="dx-img"[^>]*><\/span>|(?<!<span class="dx-pic [^>]*>)<img class="dx-img"[^>]*>)<br>/g, '$1') + '</p>'); para = []; } pAl = ''; };
    const listHtml = l => { const by = l.lvl - (l.up ? l.up.lvl + 1 : 0), ml = by ? `margin-left:${by * 1.6}em` : ''; return `<${l.k}${l.start !== 1 ? ` start="${l.start}"` : ''}${listAttr(l.k, l.sty, l.sep, ml)}>${l.items.join('')}</${l.k}>`; };
    const endList = () => { const l = list; list = l.up; if (list) list.items.push(list.items.pop().replace(/<\/li>$/, () => listHtml(l) + '</li>')); else out.push(listHtml(l)); };      // a list inside another one goes in its last item
    const fList = () => { while (list) endList(); };
    const fQuote = () => { if (quote.length) { out.push('<blockquote>' + md(quote.join('\n').replace(/&gt;/g, '>').replace(/&lt;/g, '<').replace(/&amp;/g, '&'), {spaces}) + '</blockquote>'); quote = []; } };
    const raw = r => r.trim().replace(/^\|/, '').replace(/(?<!\\)\|$/, '').split(/(?<!\\)\|/);
    const cells = r => raw(r).map(c => c.trim().replace(/\\\|/g, '|'));
    const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/;
    for (let i = 0; i < lines.length; i++) {
      const ln = lines[i];
      if (!inCode && /^&lt;!-- (?:box: [\w ]+|\/box|\/?landscape) --&gt;\s*$/.test(ln)) { fPara(); fList(); fQuote(); if (boxes.has(i)) out.push(boxes.get(i)); empty = 0; continue; }
      if (cont[i] && !cont[i].end && list) {      // one more line in an item
        while (list.up && list.lvl > Math.min(6, cont[i].lvl)) endList();
        const t = line(ln.slice(cont[i].n)); list.items.push(list.items.pop().replace(/<\/li>$/, '') .replace(/(<\/[uo]l>)?$/, (_, sub) => (sub || '<br>') + t + '</li>')); empty = 0; continue;
      }
      if (spaces && !inCode) {
        if (!ln.trim()) empty++;
        else { if (empty > 1 && !/^&lt;!-- (?:page break|page numbers: [1iI](?: from \d{1,5})?|references|(?:contents(?: [1-4])?|list of (?:figures|tables|abbreviations))(?: (?:without|size|width): [^\n&]+)?) --&gt;\s*$/.test(ln)) out.push(`<div class="dx-empty">${'<br>'.repeat(empty - 1)}</div>`); empty = 0; }
      }
      if (!inCode && ln.includes('|') && i + 1 < lines.length && lines[i + 1].includes('|') && SEP.test(lines[i + 1])) {   // a table
        fPara(); fList(); fQuote();
        const sepAt = i + 1, szs = tblCols(lines[i + 1]), dec = raw(lines[i + 1]).map(tblDec), al = cells(lines[i + 1]).map(c => /^:-*:$/.test(c) ? 'center' : /-:$/.test(c) ? 'right' : /^:-/.test(c) ? 'left' : '');
        // header cells followed by an empty cell ("Monday||") are merged (colspan); in the body an empty cell is just an empty cell
        const MID = /^\s*\|(\s*:?-{3,}:?\s*\|?)+\s*$/, tl = []; let j = i + 2;
        while (j < lines.length && lines[j].trim() && lines[j].includes('|')) tl.push(lines[j++]);
        const lastMid = tl.reduce((m, l, k) => MID.test(l) ? k : m, -1);   // a second dashed line makes the rows above it header rows too
        let bounds = null;     // column edges of the first header row: the main separation lines, kept visible all the way down
        const LS = [ln, ...tl.filter(l => !MID.test(l))], hn = 1 + tl.filter((l, k) => k < lastMid && !MID.test(l)).length, CS = tblSums(LS.map(raw), hn), ups = [];
        let most = 0; const cut = (r, cs, merge) => { const out = [], h = tblRow(r); let col = 0; most = Math.max(most, cs.length);
          cs.forEach((c, k) => { if (k > 0 && (isLeft(c) || (merge && c === ''))) { out[out.length - 1].span++; col++; return; } out.push({c: c.trim().replace(/\\\|/g, '|'), span: 1, col}); col++; });
          if (!bounds) { const e = new Set(); out.forEach(o => e.add(o.col + o.span)); bounds = out.some(o => o.span > 1) ? e : new Set(); }
          out.forEach((o, k) => { if (!isUp(o.c)) return; const m = ups.length && ups[ups.length - 1].find(x => x.col === o.col && x.span === o.span); o.c = ''; if (m) { const t = m.top || m; t.rows = (t.rows || 1) + 1; o.top = t; } }); ups.push(out); return {out, h}; };
        const G = CS.map((c, k) => cut(LS[k], c, k < hn));
        dec.forEach((d, c) => { if (!d) return; const L = G.slice(hn).map(g => g.out.find(o => o.col === c && o.span === 1 && !o.top)).filter(Boolean); tblPads(L.map(o => unesc(o.c.replace(MARKS_IN, '')))).forEach((p, k) => { L[k].pad = p; }); });
        const row = (k, tag) => { const {out, h} = G[k]; out.forEach(o => { const t = o.top || o; if (t.rows) t.left = (t.left ?? t.rows) - 1; }); const keep = out.some(o => (o.top || o).left > 0);
          return `<tr${keep ? ' class="rsk"' : ''}${h ? ` style="height:calc(${h} * var(--dx-pt, 1pt))"` : ''}>` + out.filter(o => !o.top).map(o => `<${tag}${o.rows ? ` rowspan="${o.rows}"` : ''}${o.span > 1 ? ` colspan="${o.span}"` : ''}${(c => c ? ` class="${c}"` : '')([bounds.has(o.col + o.span) ? 'tg' : '', o.rows && k + o.rows >= G.length ? 'tl' : ''].filter(Boolean).join(' '))}${al[o.col] ? ` style="text-align:${al[o.col]}"` : ''}>${inline(o.c).replace(/&lt;br&gt;/g, '<br>')}${o.pad ? `<span class="tpad" aria-hidden="true">${esc(o.pad)}</span>` : ''}</${tag}>`).join('') + '</tr>'; };
        let head = '', body = ''; LS.forEach((_, k) => { if (k < hn) head += row(k, 'th'); else body += row(k, 'td'); });
        i = j;
        const W = szs && szs.length >= most ? szs.slice(0, most) : null, all = W?.reduce((a, b) => a + b, 0);
        const sd = W ? tblSide(lines[sepAt]) : '';      // links.js puts it at its side, with its caption
        out.push(`<div class="dx-tbl${sd === 'center' ? ' al-center' : ''}"${sd ? ` data-side="${sd}" data-w="${all}"` : ''}><table${W ? ` style="table-layout:fixed;width:${all}%;min-width:0;overflow-wrap:anywhere"` : ''}>${W ? `<colgroup>${W.map(x => `<col style="width:${(100 * x / all).toFixed(2)}%">`).join('')}</colgroup>` : ''}<thead>${head}</thead><tbody>${body}</tbody></table></div>`); i--; continue;
      }
      if (/^\s*```/.test(ln)) {
        if (inCode) { out.push('<pre><code>' + code.join('\n') + '</code></pre>'); code = []; inCode = false; }
        else { fPara(); fList(); fQuote(); inCode = true; }
        continue;
      }
      if (inCode) { code.push(ln); continue; }
      const q = ln.match(/^\s*&gt;\s?(.*)$/);
      if (q) { fPara(); fList(); quote.push(q[1]); continue; }
      fQuote();
      if (!ln.trim()) { fPara(); fList(); continue; }
      const h = ln.match(/^(#{1,6})\s+(.*)$/);
      if (h) { fPara(); fList(); const k = Math.min(6, h[1].length + 2), [al, t] = alOf(h[2]); out.push(`<h${k}${al}>${inline(t)}</h${k}>`); continue; }
      if (/^&lt;!-- references --&gt;\s*$/.test(ln)) { fPara(); fList(); out.push('<div class="dx-refhere"></div>'); continue; }      // where the bibliography goes: docs.js puts it there
      { const x = /^&lt;!-- (contents|list of figures|list of tables|list of abbreviations)(?: ([1-4]))?(?: without: ([^\n&]+?))?(?: size: (\d{2,3}))?(?: width: (\d{2,3})(?: (center|right))?)? --&gt;\s*$/.exec(ln); if (x) { fPara(); fList(); out.push(`<nav class="dx-ix" data-ix="${x[1]}"${x[2] ? ` data-n="${x[2]}"` : ''}${x[3] ? ` data-off="${x[3].replace(/"/g, '')}"` : ''}${x[4] || x[5] ? ` style="${Links.ixCss({size: x[4], width: x[5], pos: x[6]})}"` : ''}></nav>`); continue; } }      // the contents, a list of figures or tables: links.js fills it
      if (/^&lt;!-- page break --&gt;\s*$/.test(ln)) { fPara(); fList(); out.push('<div class="dx-pb"></div>'); continue; }
      { const x = /^&lt;!-- page numbers: ([1iI])(?: from (\d{1,5}))? --&gt;\s*$/.exec(ln); if (x) { fPara(); fList(); out.push(`<div class="dx-pb dx-pn" data-pn="${x[1]}" data-from="${x[2] || ''}" data-t="Page numbers: ${pnWords(x[1], x[2])}"></div>`); continue; } }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(ln)) { fPara(); fList(); out.push('<hr>'); continue; }
      const l = ln.match(/^(\s*)([-*+]|\d+[.)])\s+(.*)$/);
      if (l) {
        fPara();
        const k = /\d/.test(l[2][0]) ? 'ol' : 'ul', lvl = spaces ? Math.min(6, l[1].replace(/\t/g, '  ').length >> 1) : 0;      // the levels as in Edit (rich.js)
        const num = k === 'ol' ? Math.min(parseInt(l[2], 10), 999999) : 1;
        const tm = LIST_RE.exec(l[3]), sty = (tm && (k === 'ol' ? NUMS : BULLETS)[tm[1]] && tm[1]) || '', sep = k === 'ol' ? l[2].slice(-1) : ''; if (tm) l[3] = l[3].slice(tm[0].length);
        while (list && (list.lvl > lvl || (list.lvl === lvl && (list.k !== k || list.sty !== sty || list.sep !== sep)))) endList();
        if (!list || list.lvl < lvl) list = {k, sty, sep, lvl, up: list, items: [], start: num, n: num - 1};      // a list goes on from the number that was typed, also after a paragraph
        const val = k === 'ol' && num > list.n + 1 ? ` value="${num}"` : ''; list.n = val ? num : list.n + 1;
        const [al, lt] = alOf(l[3]);
        const c = lt.match(/^\[( |x|X)\]\s+(.*)$/);
        list.items.push(c ? `<li${val} class="task${al ? ' ' + al.slice(8, -1) : ''}">${c[1].toLowerCase() === 'x' ? '☑' : '☐'} ${inline(c[2])}</li>` : `<li${val}${al}>${inline(lt)}</li>`);
        continue;
      }
      fList(); const [al, pt] = alOf(ln);
      if (al) { fPara(); pAl = al; if (!pt.trim()) continue; }      // a mark starts a paragraph; alone on its line it aligns the lines below
      if (ownA.has(i)) { const was = pAl; fPara(); pAl = was; }
      para.push(pt);
      if (ownB.has(i)) { const was = pAl; fPara(); pAl = was; }
    }
    if (inCode) out.push('<pre><code>' + code.join('\n') + '</code></pre>');
    fPara(); fList(); fQuote();
    return out.join('\n').replace(/\u0006([\ue040-\ue05f]*)(?:<br>)?/g, '$1').replace(/<br>(?=[\ue040-\ue05f]*<span class="dx-math dsp")/g, '').replace(/\u0005([\ue040-\ue05f]*)(?:<br>)?/g, '$1');
  }
  const plain = s => String(s || '').replace(/\{(left|center|right|justify)\}[ \t]*/g, '').replace(/\{(red|orange|green|blue|purple|grey|gray)\}([\s\S]+?)\{\/\}/g, '$2')
    .replace(/\{(?:box:[\w ]+|\/box)\}|^<!-- (?:box: [\w ]+|\/box|\/?landscape) -->\n?/gm, '').replace(/\[([^\]\n]+)\]\(([^)\s]+)\)/g, '$1').replace(/\*\*|__|~~|==|`|<\/?u>/g, '').replace(/^#{1,6}\s+/gm, '').replace(/^\s*>\s?/gm, '');

  /* ---------------------------------------------------------------- list row, detail panel */
  function counts(p) { return p.note_counts || {private: (p.note_list || []).length, public: 0}; }
  function badge(p) {
    const c = counts(p), n = c.private + c.public;
    const cls = c.private && c.public ? 'both' : c.public ? 'pub' : c.private ? 'priv' : 'none';
    const tip = n ? [c.private ? `${c.private} private` : '', c.public ? `${c.public} public` : ''].filter(Boolean).join(' + ') + ` note${n > 1 ? 's' : ''} – click to read` : 'Write a note';
    return `<button class="note-btn ${cls}" data-notes title="${tip}">${ic('note')}${n ? `<b>${n}</b>` : ''}</button>`;
  }
  function detailField(p) {
    const c = counts(p), lst = p.note_list || [];
    const last = lst[lst.length - 1];
    const prev = last ? `<div class="note-prev md">${md(last.body.length > 600 ? last.body.slice(0, 600) + '…' : last.body)}</div>` : '';
    const info = c.private + c.public ? [c.private ? `🔒 ${c.private} private` : '', c.public ? `🌐 ${c.public} public` : ''].filter(Boolean).join(' · ') : 'No notes yet.';
    return `<div class="fld"><span>Notes</span><div class="notes-sum">
      <div class="notes-sum-head"><span class="muted small">${info}</span><span class="grow"></span><button class="btn small" data-act="notes">📝 ${c.private + c.public ? 'Open notes' : 'Write a note'}</button></div>${prev}</div></div>`;
  }

  /* ---------------------------------------------------------------- your name */
  async function ensureName(what = 'public notes') {
    if (state.settings.display_name) return state.settings.display_name;
    return new Promise(resolve => {
      const m = modal(`<h3>Your name for ${esc(what)}</h3>
        <p class="muted small">Shown next to your public notes and in the groups you create, so people know who wrote what. Use your name, initials or a nickname – it's seen only by the people in your groups. You can change it later in ⚙︎ Settings → 👥 Groups.</p>
        <input class="input wide" id="dn-in" maxlength="60" placeholder="e.g. Mirko Z. or MZ" value="${esc(state.settings.share_user || '')}">
        <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="dn-ok">Save</button></div>`);
      let res = null; m.onclose = () => resolve(res);
      const go = async () => {
        const v = $('#dn-in', m.el).value.trim(); if (!v) { $('#dn-in', m.el).focus(); return; }
        try { const d = await api('/api/settings', {method: 'PUT', body: {display_name: v}}); state.settings = d.settings; res = v; m.close(); }
        catch (err) { toast(err.message, 'error'); }
      };
      $('#dn-ok', m.el).onclick = go;
      $('#dn-in', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') go(); });
      setTimeout(() => { $('#dn-in', m.el).focus(); $('#dn-in', m.el).select(); }, 40);
    });
  }

  /* ---------------------------------------------------------------- the notes window */
  const initials = n => (String(n || '?').match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const hue = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  const when = (s) => { if (!s) return ''; const d = new Date(s); return isNaN(d) ? s.slice(0, 10) : d.toLocaleString(undefined, {dateStyle: 'medium', timeStyle: 'short'}); };

  function allNotes(d) {
    const out = d.private.map(n => ({...n, kind: 'private', mine: true, who: d.display_name || 'Me'}));
    const latest = {}; // everybody is shown with the name of their most recent note
    for (const g of d.public) for (const n of g.notes) if (n.name && (!latest[n.by] || (n.at || '') >= latest[n.by].at)) latest[n.by] = {name: n.name, at: n.at || ''};
    for (const g of d.public) for (const n of g.notes) out.push({...n, kind: 'public', share_id: g.share_id, share_name: g.share_name,
      who: (n.mine && d.display_name) || latest[n.by]?.name || n.name || n.by});
    return out.sort((a, b) => (a.created || '').localeCompare(b.created || ''));
  }
  function bubble(n) {
    const editing = cur.editing === n.id;
    const meta = `<span class="nb-who">${esc(n.kind === 'private' ? 'You' : n.mine ? `${n.who} (you)` : n.who)}</span>
      <span class="nb-tag ${n.kind}">${n.kind === 'private' ? '🔒 Private' : `🌐 ${esc(n.share_name)}`}</span>
      <span class="nb-time" title="${n.at && n.at !== n.created ? 'edited ' + esc(when(n.at)) : ''}">${esc(when(n.created))}${n.at && n.at !== n.created ? ' · edited' : ''}</span>`;
    const canPub = cur.data.public.some(g => g.can_write);
    const move = n.kind === 'public' ? '<button data-nmove title="Make it private: it is removed from the group and stays only in your library">🔒 Make private</button>'
      : canPub ? '<button data-nmove title="Make it public: the members of the group will see it, signed with your name">🌐 Make public</button>' : '';
    const acts = n.mine
      ? `${move}<button data-nedit title="Edit (also who can read it)">✎</button><button data-ndel title="${n.kind === 'private' ? 'Delete' : 'Delete for everybody'}">🗑</button>`
      : `<button data-nhide title="${n.hidden ? 'Show it again' : 'Hide it on this computer (the others still see it)'}">${n.hidden ? '👁 Show' : '🙈 Hide'}</button>`;
    const avatar = n.mine ? '' : `<span class="nb-av" style="background:hsl(${hue(n.by)} 55% 46%)" title="${esc(n.by)}">${esc(initials(n.who))}</span>`;
    return `<div class="nb ${n.mine ? 'mine' : 'theirs'} ${n.kind} ${n.hidden ? 'hidden-note' : ''}" data-nid="${esc(n.id)}" data-kind="${n.kind}" data-share="${esc(n.share_id || '')}">
      ${avatar}<div class="nb-box"><div class="nb-meta">${meta}<span class="grow"></span><span class="nb-acts">${acts}</span></div>
      ${editing ? composerHtml({value: n.body, editing: true, where: n.kind === 'public' ? n.share_id : ''}) : `<div class="nb-body md">${md(n.body)}</div>`}</div></div>`;
  }
  function targets() {
    const d = cur.data;
    return [{v: '', label: '🔒 Private – only me', ok: true}].concat(d.public.map(g => ({v: g.share_id, label: `🌐 Public in the group “${g.share_name}”`, ok: g.can_write})));
  }
  function composerHtml({value = '', editing = false, where = ''} = {}) {
    const tb = [['b', 'B', 'Bold'], ['i', '<i>I</i>', 'Italic'], ['s', '<s>S</s>', 'Strike-through'], ['mark', '<mark>H</mark>', 'Highlight'],
      ['h', 'H', 'Heading'], ['ul', '• List', 'List'], ['task', '☐', 'To-do item'], ['q', '❝', 'Quote'], ['code', '&lt;/&gt;', 'Code'], ['link', '🔗', 'Link']];
    const colors = Object.entries(COLORS).filter(([k]) => k !== 'gray').map(([k, c]) => `<button data-tb="color" data-c="${k}" title="${k}" class="nc-dot" style="background:${c}"></button>`).join('');
    const opts = targets();
    const vis = editing
      ? (opts.length > 1 ? `<select class="input nc-vis" title="Who can read it – change it to make the note private or public">${opts.map(t => `<option value="${esc(t.v)}" ${t.v === where ? 'selected' : ''} ${t.ok || t.v === where ? '' : 'disabled'}>${esc(t.label)}${t.ok || t.v === where ? '' : ' (you only read it)'}</option>`).join('')}</select>` : '')
      : `<select class="input nc-vis" title="Who can read it">${opts.map(t => `<option value="${esc(t.v)}" ${t.ok ? '' : 'disabled'}>${esc(t.label)}${t.ok ? '' : ' (you only read it)'}</option>`).join('')}</select>`;
    return `<div class="nc ${editing ? 'nc-edit' : ''}">
      <div class="nc-tools">${tb.map(([k, l, t]) => `<button data-tb="${k}" title="${t}">${l}</button>`).join('')}<span class="nc-sep"></span>${colors}<span class="grow"></span><button data-tb="preview" class="nc-prev-btn" title="Preview">👁 Preview</button></div>
      <textarea class="input nc-text" rows="${editing ? 4 : 3}" placeholder="Write a note… Markdown: **bold**, *italic*, ==highlight==, {red}colour{/}, - list, > quote">${esc(value)}</textarea>
      <div class="nc-preview md" style="display:none"></div>
      <div class="nc-foot">${vis}<span class="grow"></span><span class="muted small">${navigator.platform.includes('Mac') ? '⌘' : 'Ctrl'}+Enter</span>
        ${editing ? '<button class="btn small" data-ncancel>Cancel</button><button class="btn small primary" data-nsave>Save</button>' : '<button class="btn small" data-ndiscard title="Clear the text without saving">Discard</button><button class="btn small primary" data-nsend>Add note</button>'}</div></div>`;
  }
  function render() {
    const d = cur.data, all = allNotes(d);
    const hiddenN = all.filter(n => n.hidden).length;
    const shown = all.filter(n => (cur.showHidden || !n.hidden) && (cur.filter === 'all' || (cur.filter === 'private' ? n.kind === 'private' : n.kind === 'public' && (cur.filter === 'public' || n.share_id === cur.filter))));
    const tabs = [['all', 'All'], ['private', '🔒 Private']].concat(d.public.length > 1 ? d.public.map(g => [g.share_id, `🌐 ${g.share_name}`]) : d.public.length ? [['public', '🌐 Public']] : []);
    const p = paperById(cur.id) || {};
    const body = $('.notes-body', cur.m.el);
    body.innerHTML = `<div class="notes-tabs">${tabs.map(([k, l]) => `<button data-nf="${esc(k)}" class="${cur.filter === k ? 'on' : ''}">${esc(l)}</button>`).join('')}
        <span class="grow"></span>${hiddenN ? `<button class="linklike small" data-nshowhidden>${cur.showHidden ? 'Hide' : 'Show'} ${hiddenN} hidden</button>` : ''}</div>
      <div class="notes-thread">${shown.length ? shown.map(bubble).join('') : `<div class="notes-empty muted">${all.length ? 'No notes in this view.' : 'No notes yet – write the first one below.'}</div>`}</div>
      ${cur.editing ? '' : composerHtml()}
      ${!d.public.length ? `<p class="muted small notes-hint">🔒 Notes are private. To discuss this paper with colleagues, put it in a <b>group</b>: you can then also write public notes that all its members see.</p>` : ''}`;
    $('.notes-title', cur.m.el).textContent = p.title || 'Notes';
    const th = $('.notes-thread', cur.m.el); th.scrollTop = th.scrollHeight;
    const vis = $('.nc:not(.nc-edit) .nc-vis', cur.m.el);
    if (vis) { vis.value = cur.target ?? ''; if (vis.selectedOptions[0]?.disabled) vis.value = ''; vis.onchange = () => { cur.target = vis.value; }; }
    if (cur.m.dock && !cur.focus && !cur.editing) return;   // beside the PDF: don't take the focus away from it
    cur.focus = !cur.m.dock;
    if (!cur.editing) setTimeout(() => $('.nc:not(.nc-edit) .nc-text', cur.m.el)?.focus({preventScroll: true}), 20);
    else setTimeout(() => { const t = $('.nc-edit .nc-text', cur.m.el); if (t && document.activeElement !== t) { t.focus(); t.setSelectionRange(t.value.length, t.value.length); } }, 20);
  }
  function applyCounts(d) {
    const p = paperById(cur.id); if (!p) return;
    p.note_counts = d.counts; p.note_list = d.private; p.notes = d.private.map(n => plain(n.body)).join('\n\n');
    renderList(); if (state.openId === cur.id) renderDetail();
    document.dispatchEvent(new CustomEvent('papershelf-notes', {detail: {id: cur.id}}));
  }
  async function call(path, opts) {
    try { const d = await api(path, opts); cur.data = d; applyCounts(d); render(); return true; }
    catch (err) { toast(err.message, 'error'); return false; }
  }

  // toolbar actions
  function wrap(ta, a, b = a, ph = 'text') {
    const s = ta.selectionStart, e = ta.selectionEnd, sel = ta.value.slice(s, e) || ph;
    ta.setRangeText(a + sel + b, s, e, 'end');
    if (s === e) { ta.selectionStart = s + a.length; ta.selectionEnd = s + a.length + sel.length; }
    ta.focus();
  }
  function prefix(ta, pre) {
    const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
    const ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', e) < 0 ? v.length : v.indexOf('\n', e);
    const block = v.slice(ls, le).split('\n').map(l => pre + l).join('\n');
    ta.setRangeText(block, ls, le, 'end'); ta.focus();
  }
  function tool(btn) {
    const nc = btn.closest('.nc'), ta = $('.nc-text', nc), k = btn.dataset.tb;
    if (k === 'preview') {
      const pv = $('.nc-preview', nc), on = pv.style.display === 'none';
      pv.style.display = on ? '' : 'none'; ta.style.display = on ? 'none' : ''; btn.classList.toggle('on', on);
      if (on) pv.innerHTML = md(ta.value) || '<span class="muted">Nothing to preview.</span>'; else ta.focus();
      return;
    }
    if (k === 'b') wrap(ta, '**'); if (k === 'i') wrap(ta, '*'); if (k === 's') wrap(ta, '~~'); if (k === 'mark') wrap(ta, '==');
    if (k === 'code') wrap(ta, '`', '`', 'code');
    if (k === 'color') wrap(ta, `{${btn.dataset.c}}`, '{/}');
    if (k === 'link') wrap(ta, '[', '](https://)', 'link text');
    if (k === 'h') prefix(ta, '## '); if (k === 'ul') prefix(ta, '- '); if (k === 'task') prefix(ta, '- [ ] '); if (k === 'q') prefix(ta, '> ');
  }

  async function send() {
    const ta = $('.nc:not(.nc-edit) .nc-text', cur.m.el); const body = ta.value;
    if (!body.trim()) { ta.focus(); return; }
    const share_id = $('.nc-vis', cur.m.el)?.value || '';
    if (share_id && !(await ensureName())) return;
    cur.target = share_id;
    const b = $('[data-nsend]', cur.m.el); setBusy(b, true, 'Saving…'); cur.focus = true;
    const ok = await call(`/api/papers/${cur.id}/notes`, {method: 'POST', body: {body, share_id}});
    if (!ok) setBusy($('[data-nsend]', cur.m.el), false);
    else if (share_id) toast('Public note saved – the group will see it at their next update.', 'ok');
  }

  // changing who can read a note
  const gName = sid => cur.data.public.find(g => g.share_id === sid)?.share_name || 'the group';
  async function confirmMove(from, to) {
    if (to && !(await ensureName())) return false;
    if (!to) return confirmBox('Make this note private?', `It is removed from “${gName(from)}” – the other members will no longer see it (from their next update). It stays in your library, only for you.`, {ok: '🔒 Make private'});
    return confirmBox('Make this note public?', `All the members of “${gName(to)}” will see it, signed with your name.${from ? ` It is removed from “${gName(from)}”.` : ''} You can still edit it, delete it or make it private again.`, {ok: '🌐 Make public'});
  }
  const movedToast = to => toast(to ? `Note made public in “${gName(to)}” – the group will see it at their next update.` : 'Note made private – only you can read it now.', 'ok');

  // dock: an element to show the notes in (the side of the PDF reader) instead of a window
  async function open(id, {filter = 'all', dock = null} = {}) {
    let d;
    try { d = await api(`/api/papers/${id}/notes`); } catch (err) { toast(err.message, 'error'); return; }
    if (cur?.m) cur.m.close();
    let m;
    if (dock) {
      const el = document.createElement('div'); el.className = 'notes-dock';
      el.innerHTML = `<div class="notes-dock-h"><span class="notes-title" hidden></span><span class="muted small">Your notes on this paper – while you read</span><span class="grow"></span><button class="btn small" data-nexport title="Download these notes with the reference">⤓</button><button class="help-q" data-help="notes" title="How notes work">?</button></div><div class="notes-body"></div>`;
      dock.innerHTML = ''; dock.appendChild(el);
      m = {el, dock: true, onclose: null, close() { el.remove(); this.onclose?.(); }};
    } else {
      m = modal(`<h3 class="notes-h"><span class="notes-title"></span><span class="grow"></span><button class="btn small" data-nexport title="Download these notes with the reference">⤓ Export</button><button class="btn small" data-help="notes" title="How notes work">📘 Guide</button><button class="btn small" data-close title="Close without saving the text you are writing (Esc)">Close ✕</button></h3>
        <div class="notes-body"></div>`, {wide: true});
      m.el.querySelector('.modal').classList.add('notes-modal');
    }
    cur = {id, m, data: d, filter, showHidden: false, editing: null, target: '', focus: !dock};
    const prevClose = m.onclose; m.onclose = () => { if (cur?.m === m) cur = null; prevClose?.(); };
    render();
    m.el.addEventListener('click', async e => {
      const t = e.target;
      const tb = t.closest('[data-tb]'); if (tb) { e.preventDefault(); tool(tb); return; }
      const f = t.closest('[data-nf]'); if (f) { cur.filter = f.dataset.nf; render(); return; }
      if (t.closest('[data-nshowhidden]')) { cur.showHidden = !cur.showHidden; render(); return; }
      if (t.closest('[data-nsend]')) { send(); return; }
      if (t.closest('[data-ndiscard]')) { const ta = $('.nc:not(.nc-edit) .nc-text', cur.m.el); ta.value = ''; const pv = $('.nc:not(.nc-edit) .nc-preview', cur.m.el); if (pv.style.display !== 'none') $('.nc:not(.nc-edit) [data-tb=preview]', cur.m.el).click(); ta.focus(); return; }
      if (t.closest('[data-nexport]')) { exportDialog([cur.id]); return; }
      const nb = t.closest('.nb'); if (!nb) return;
      const nid = nb.dataset.nid, kind = nb.dataset.kind, sid = nb.dataset.share;
      if (t.closest('[data-nedit]')) { cur.editing = nid; render(); return; }
      if (t.closest('[data-ncancel]')) { cur.editing = null; render(); return; }
      if (t.closest('[data-nsave]')) {
        const body = $('.nc-edit .nc-text', nb).value; if (!body.trim()) return;
        const from = kind === 'public' ? sid : '', to = $('.nc-edit .nc-vis', nb)?.value ?? from;
        if (to !== from && !(await confirmMove(from, to))) return;
        if (await call(`/api/papers/${cur.id}/notes/${nid}`, {method: 'PUT', body: {body, share_id: from, to}})) { cur.editing = null; render(); if (to !== from) movedToast(to); }
        return;
      }
      if (t.closest('[data-nmove]')) {
        const n = allNotes(cur.data).find(x => x.id === nid); if (!n) return;
        const from = kind === 'public' ? sid : '';
        let to = '';
        if (!from) {
          const w = cur.data.public.filter(g => g.can_write);
          if (w.length !== 1) { cur.editing = nid; render(); setTimeout(() => $('.nc-edit .nc-vis', cur.m.el)?.focus(), 40); toast('Choose the group in “Who can read it”, then Save.'); return; }
          to = w[0].share_id;
        }
        if (!(await confirmMove(from, to))) return;
        if (await call(`/api/papers/${cur.id}/notes/${nid}`, {method: 'PUT', body: {body: n.body, share_id: from, to}})) movedToast(to);
        return;
      }
      if (t.closest('[data-ndel]')) {
        const ok = await confirmBox('Delete this note?', kind === 'public' ? 'It is deleted for everybody in the group.' : 'It is deleted from your library.', {ok: 'Delete', danger: true});
        if (ok) call(`/api/papers/${cur.id}/notes/${nid}${kind === 'public' ? `?share=${encodeURIComponent(sid)}` : ''}`, {method: 'DELETE'});
        return;
      }
      if (t.closest('[data-nhide]')) {
        const n = allNotes(cur.data).find(x => x.id === nid);
        call(`/api/papers/${cur.id}/notes/${nid}/hide`, {method: 'POST', body: {share_id: sid, hidden: !n?.hidden}});
      }
    });
    m.el.addEventListener('keydown', e => {
      if (e.key === 'Escape' && e.target.classList.contains('nc-text') && e.target.value.trim()) { e.stopPropagation(); e.target.blur(); return; }
      if (e.key === 'Enter' && (e.metaKey || e.ctrlKey) && e.target.classList.contains('nc-text')) {
        e.preventDefault();
        if (e.target.closest('.nc-edit')) e.target.closest('.nb').querySelector('[data-nsave]').click(); else send();
      }
    });
  }

  // where a note on this paper can go: private, or public in each shared label you are a member of
  async function targetsFor(id) {
    const d = await api(`/api/papers/${id}/notes`);
    return [{v: '', label: '🔒 Private – only me'}].concat(d.public.filter(g => g.can_write).map(g => ({v: g.share_id, label: `🌐 Public in the group “${g.share_name}”`, name: g.share_name})));
  }
  async function add(id, body, shareId = '') {
    if (shareId && !(await ensureName())) return null;
    const d = await api(`/api/papers/${id}/notes`, {method: 'POST', body: {body, share_id: shareId}});
    const p = paperById(id);
    if (p) { p.note_counts = d.counts; p.note_list = d.private; p.notes = d.private.map(n => plain(n.body)).join('\n\n'); }
    renderList(); if (state.openId === id) renderDetail();
    if (cur?.id === id) { cur.data = d; render(); }
    return d;
  }
  async function addPrivate(id, body) {
    const d = await api(`/api/papers/${id}/notes`, {method: 'POST', body: {body}});
    const p = paperById(id);
    if (p) { p.note_counts = d.counts; p.note_list = d.private; p.notes = d.private.map(n => plain(n.body)).join('\n\n'); }
    renderList(); if (state.openId === id) renderDetail();
    if (cur?.id === id) { cur.data = d; render(); }
    return d;
  }

  /* ---------------------------------------------------------------- export */
  function exportDialog(ids) {
    ids = (ids || []).filter(id => paperById(id));
    const withNotes = ids.filter(id => { const c = counts(paperById(id)); return c.private + c.public; }).length;
    const styleOpts = state.styles.map(s => `<option value="${s.id}" ${s.id === state.settings.default_style ? 'selected' : ''}>${esc(s.name)}</option>`).join('');
    const m = modal(`<h3>Export notes</h3>
      <p class="muted small">${ids.length} paper${ids.length === 1 ? '' : 's'} – ${withNotes} with notes. Each paper's reference is followed by its notes, with who wrote them and when.</p>
      <div class="section-label">Format</div>
      <label class="opt"><input type="radio" name="nfmt" value="md" checked><span>Markdown (.md)<small>Keeps bold, lists, highlights – opens in Obsidian, Typora, Notion, VS Code…</small></span></label>
      <label class="opt"><input type="radio" name="nfmt" value="txt"><span>Plain text (.txt)<small>Opens everywhere</small></span></label>
      <label class="opt"><input type="radio" name="nfmt" value="html"><span>Web page (.html)<small>With styles and colours; open it in the browser and print or paste into Word</small></span></label>
      <div class="section-label">Which notes</div>
      <label class="opt"><input type="checkbox" id="nx-priv" checked><span>🔒 My private notes</span></label>
      <label class="opt"><input type="checkbox" id="nx-pub" checked><span>🌐 Public notes of groups<small>Notes you hid are left out</small></span></label>
      <label class="opt"><input type="checkbox" id="nx-only" ${withNotes && withNotes < ids.length ? 'checked' : ''}><span>Only papers that have notes</span></label>
      <div class="section-label">Reference style</div>
      <select class="input wide" id="nx-style">${styleOpts}</select>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="nx-go">⤓ Download</button></div>`);
    $('#nx-go', m.el).onclick = async () => {
      const format = $('input[name=nfmt]:checked', m.el).value;
      try {
        const r = await fetch('/api/notes/export', {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({
          ids, format, style: $('#nx-style', m.el).value, private: $('#nx-priv', m.el).checked, public: $('#nx-pub', m.el).checked,
          only_with_notes: $('#nx-only', m.el).checked, name: ids.length === 1 ? 'notes_' + (paperById(ids[0])?.title || '').slice(0, 40) : 'notes', title: 'Notes'})});
        if (!r.ok) throw new Error('Export failed');
        const blob = await r.blob();
        const fn = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || `notes.${format}`;
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn; document.body.appendChild(a); a.click();
        setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
        m.close(); toast(`Notes saved as ${fn} (in your Downloads).`, 'ok', 7000);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  const undock = () => { if (cur?.m?.dock) cur.m.close(); };
  const draft = () => (cur?.m?.dock && $('.nc:not(.nc-edit) .nc-text', cur.m.el)?.value.trim()) || '';
  /* page numbers from a point on: a line with only <!-- page numbers: i from 1 --> begins a new page, whose number is written as 1, i or I; without "from" the numbers go on. The same in docexport.py */
  const PN_SRC = '<!-- page numbers: ([1iI])(?: from (\\d{1,5}))? -->', PN_RE = new RegExp(`^${PN_SRC}[ \\t]*$`), PN_CSS = {1: 'decimal', i: 'lower-roman', I: 'upper-roman'};
  function pageNo(n, fmt) {
    if (fmt !== 'i' && fmt !== 'I' || n < 1) return String(n); let s = '';
    for (const [v, t] of [[1000, 'm'], [900, 'cm'], [500, 'd'], [400, 'cd'], [100, 'c'], [90, 'xc'], [50, 'l'], [40, 'xl'], [10, 'x'], [9, 'ix'], [5, 'v'], [4, 'iv'], [1, 'i']]) while (n >= v) { s += t; n -= v; }
    return fmt === 'I' ? s.toUpperCase() : s;
  }
  const pnWords = (fmt, from) => from ? `${pageNo(+from, fmt)}, ${pageNo(+from + 1, fmt)}, ${pageNo(+from + 2, fmt)}…` : `go on as ${{1: '1, 2, 3', i: 'i, ii, iii', I: 'I, II, III'}[fmt]}`;
  return {PN_SRC, PN_RE, PN_CSS, pageNo, pnWords, PIC_SRC, PIC_OPT, PIC_G, picOpt, picMark, picCrop, cropCss, cropAsp, PAN_SRC, panel, perRow, panelRows, panLeaves, panBlank, panTidy, panTree, panStr, panFit, panBoxes, panCover, panInk, PAN_GAP, PAN_LET, panelHtml, FONTS, FONT_RE, BOX_RE, BOX_O, BOX_C, boxLines, landLines, boxCls, contLines, NOTE_RE, noteHits, noteMarks, COL_MIN, ROW_MIN, tblDec, tblSums, tblPads, FORM, isUp, isLeft, tblCols, tblRow, tblDash, tblFit, tblAdd, tblScale, tblSide, tblAside, SIDE_MAX, BULLETS, NUMS, listLabel, LIST_CSS, md, badge, detailField, open, add, targets: targetsFor, addPrivate, ensureName, exportDialog, undock, draft,
    isOpen: () => !!cur && !cur.m.dock, docked: () => !!cur?.m?.dock};
})();
