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

  /* ------------------------------------------------------------- reading the marks (the same rules as Preview, notes.js)
     A token is a piece of the text that is not shown as it is: {f, t, k, …}
       k 'open' / 'close'  the two marks around a formatted piece (same `p`)
       k 'line'            the mark that begins a line: # title, - item, > quote, {center}
       k 'atom'            something shown in its own way: a citation, a picture, a page break
       k 'url'             the address of a link */
  const FILL = '\u0001';
  const PAIRS = [      // [style, pattern, length of the opening mark, of the closing one]; group 1: what comes before
    ['under', /()<u>(.+?)<\/u>/g, () => 3, 4],
    ['bi', /()\*\*\*(?!\s)([^*]+)\*\*\*/g, () => 3, 3],
    ['bold', /()\*\*(.+?)\*\*(?!\*)/g, () => 2, 2],
    ['italic', /(^|[^\w*])\*(?!\s)(.+?)(?<!\s)\*(?!\w)/g, () => 1, 1],
    ['strike', /()~~(.+?)~~/g, () => 2, 2],
    ['hl', /()==(\{(?:yellow|green|blue|pink|orange)\})?(.+?)==/g, m => 2 + (m[2] || '').length, 2],
    ['tc', /()\{(red|orange|green|blue|purple|grey|gray)\}(.+?)\{\/\}/g, m => m[2].length + 2, 3]];
  const memo = new Map();
  function inlineTokens(line, caret) {      // caret: the cursor in this line (-1: elsewhere): a space just typed at the end of an italic piece must not undo it
    const key = caret >= 0 && /\*/.test(line) && /\s/.test(line[caret - 1] || '') && line[caret] === '*' ? line + '\u0002' + caret : line;
    let out = memo.get(key); if (out) return out;
    if (key !== line && (out = inlineTokens(line, -1)).some(k => k.f <= caret && caret < k.t)) return out;      // that star is the beginning of something
    out = []; let s = line;
    const blank = (a, b) => { s = s.slice(0, a) + FILL.repeat(b - a) + s.slice(b); };
    const each = (re, fn) => { for (const m of [...s.matchAll(re)]) fn(m, m.index, m.index + m[0].length); };
    each(/!\[([^\]\n]*)\]\(img:([0-9a-f]{16})\)(?:\{(\d{1,3})%\})?/g, (m, a, b) => { out.push({f: a, t: b, k: 'atom', w: 'img', id: m[2], alt: m[1], pc: +m[3] || 0}); blank(a, b); });
    each(/`([^`\n]+)`/g, (m, a, b) => { const p = {s: 'code'}; out.push({f: a, t: a + 1, k: 'open', p}, {f: b - 1, t: b, k: 'close', p}); blank(a, b); });
    each(/\[([^\]\n]+)\]\(((?:https?:\/\/|mailto:|doi:)[^)\s]*)\)/g, (m, a, b) => { const p = {s: 'link', url: m[2]}, u = a + 1 + m[1].length; out.push({f: a, t: a + 1, k: 'open', p}, {f: u, t: b, k: 'close', p, url: 1}); blank(a, a + 1); blank(u, b); });
    each(/\[([^\]\n]{0,60}?-?@[^\]\n]{1,200})\](?!\()/g, (m, a, b) => { out.push({f: a, t: b, k: 'atom', w: 'cite', raw: m[0]}); blank(a, b); });
    each(/(^|[^\w@.\-\/\u0001])@([A-Za-z][A-Za-z0-9]*)(?![\w@])/g, (m, a, b) => { const f = a + m[1].length; out.push({f, t: b, k: 'atom', w: 'cite', raw: '@' + m[2]}); });
    let c = key === line ? -1 : caret;
    if (c >= 0) { const n = /\s+$/.exec(s.slice(0, c))[0].length; if (s[c - n - 1] === '*') c = -1; else s = s.slice(0, c - n) + 'x'.repeat(n) + s.slice(c); }
    for (const [st, re, on, cn] of PAIRS) each(re, (m, a0, b) => {
      const a = a0 + m[1].length, n = on(m), p = {s: st}; if (a + n >= b - cn) return;
      if (st === 'hl') p.c = (m[2] || '{yellow}').slice(1, -1); if (st === 'tc') p.c = m[2];
      out.push({f: a, t: a + n, k: 'open', p}, {f: b - cn, t: b, k: 'close', p}); blank(a, a + n); blank(b - cn, b);
    });
    out.sort((x, y) => x.f - y.f || x.t - y.t);
    for (const x of out) if (x.p) x.p[x.k] = x;
    if (memo.size > 6000) memo.clear(); memo.set(key, out); return out;
  }
  const SEP = /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)*\|?\s*$/, AL = /^\s*\{(left|center|right|justify)\}[ \t]*/;
  // the whole text: {lines: [{f, t, cls, …}], toks: [...]} with places counted from the start of the text
  function scan(text, caret) {
    const L = text.split('\n'), lines = [], toks = []; let o = 0, code = false, table = false, al = '';
    for (let i = 0; i < L.length; i++) {
      const s = L[i], x = {f: o, t: o + s.length, cls: ''}; lines.push(x); const at = o; o += s.length + 1;
      const add = k => { toks.push({...k, f: at + k.f, t: at + k.t}); };
      if (/^\s*```/.test(s)) { code = !code; x.cls = 'dx-r-code dx-r-dim'; al = ''; continue; }
      if (code) { x.cls = 'dx-r-code'; continue; }
      if (table && !(s.trim() && s.includes('|'))) table = false;
      if (!table && s.includes('|') && (L[i + 1] || '').includes('|') && SEP.test(L[i + 1])) table = true;
      if (table) { x.cls = 'dx-r-table'; al = ''; continue; }
      if (!s.trim()) { al = ''; continue; }
      if (/^<!-- page break -->\s*$/.test(s)) { add({f: 0, t: s.length, k: 'atom', w: 'pb'}); al = ''; continue; }
      if (/^<!--.*-->\s*$/.test(s)) { x.cls = 'dx-r-dim'; al = ''; continue; }
      if (/^\s*(-{3,}|\*{3,})\s*$/.test(s)) { add({f: 0, t: s.length, k: 'atom', w: 'hr'}); al = ''; continue; }
      let p = 0, m;
      if ((m = /^(#{1,6})\s+/.exec(s))) { x.cls = 'dx-r-h' + Math.min(4, m[1].length); x.block = 'h'; x.lvl = m[1].length; p = m[0].length; add({f: 0, t: p, k: 'line', h: 1}); al = ''; }
      else if ((m = /^(\s*)([-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/.exec(s))) {
        const num = /\d/.test(m[2]); x.block = num ? 'ol' : 'ul'; x.cls = 'dx-r-li'; x.ind = Math.min(6, m[1].replace(/\t/g, '  ').length >> 1); p = m[0].length; al = '';
        add({f: 0, t: p, k: 'line', w: 'li', lab: m[3] ? (/x/i.test(m[3]) ? '☑' : '☐') : num ? m[2] : '•', box: m[3] ? m[0].indexOf('[') + 1 : 0});
      }
      else if ((m = /^\s*>\s?/.exec(s))) { x.cls = 'dx-r-quote'; x.block = 'quote'; p = m[0].length; add({f: 0, t: p, k: 'line'}); al = ''; }
      if ((m = AL.exec(s.slice(p)))) { add({f: p, t: p + m[0].length, k: 'line'}); if (x.block) x.al = m[1]; else al = m[1]; p += m[0].length; }
      if (!x.block && al) x.al = al;
      const c = caret >= at && caret <= at + s.length ? caret - at - p : -1, map = new Map();
      for (const k of inlineTokens(s.slice(p), c)) {
        const y = {...k, f: at + p + k.f, t: at + p + k.t};
        if (k.p) { let q = map.get(k.p); if (!q) map.set(k.p, q = {...k.p}); q[k.k] = y; y.p = q; }
        toks.push(y);
      }
    }
    return {lines, toks};
  }

  /* ------------------------------------------------------------- what is drawn instead of a mark */
  class Item extends WidgetType {
    constructor(key, make, on) { super(); this.key = key; this.make = make; this.on = on; }
    eq(o) { return o.key === this.key; }
    toDOM(view) { return this.make(view); }
    ignoreEvent(e) { return !!this.on && e.type === 'mousedown'; }
  }
  const el = (tag, cls, text) => { const e = document.createElement(tag); e.className = cls; if (text != null) e.textContent = text; return e; };

  function create(parent, opts) {
    const can = !opts.readOnly, ext = Annotation.define(), setMarks = StateEffect.define(), redraw = StateEffect.define();
    // a citation, or the address of a link, with the cursor inside is shown as it is written, to change it
    const openAt = (k, sel) => k.k === 'line' ? false : sel.from > k.f && sel.to < k.t;
    const widget = (k, cites) => {
      if (k.w === 'li') return new Item('li' + k.lab, view => {
        const e = el('span', 'dx-r-bul' + (k.box ? ' box' : ''), k.lab);
        if (k.box && can) e.addEventListener('mousedown', ev => { ev.preventDefault(); const at = view.posAtDOM(e), s = view.state.doc.lineAt(at), m = /^\s*(?:[-*+]|\d+[.)])\s+\[([ xX])\]/.exec(s.text); if (m) view.dispatch({changes: {from: s.from + m[0].length - 2, to: s.from + m[0].length - 1, insert: m[1] === ' ' ? 'x' : ' '}, userEvent: 'input.box'}); });
        return e;
      }, !!k.box);
      if (k.w === 'cite') { const c = cites.get(k.f) || {t: k.raw}; return new Item('c' + c.t + k.raw, view => { const e = el('span', 'dx-r-cite' + (c.bad ? ' bad' : ''), c.t); e.title = (c.title || k.raw) + (can ? ' – double-click to edit' : ''); if (can) e.addEventListener('dblclick', ev => { ev.preventDefault(); const at = view.posAtDOM(e); view.dispatch({selection: {anchor: at + k.raw.length - (k.raw[0] === '[' ? 1 : 0)}}); view.focus(); }); return e; }); }
      if (k.w === 'img') return new Item(`i${k.id}|${k.pc}|${k.alt}`, view => { const e = el('img', 'dx-r-img'); e.alt = k.alt; e.src = opts.img(k.id); if (k.pc) e.style.width = Math.min(100, Math.max(5, k.pc)) + '%'; e.addEventListener('load', () => view.requestMeasure()); e.addEventListener('error', () => { e.classList.add('gone'); view.requestMeasure(); }); return e; });
      if (k.w === 'pb') return new Item('pb', () => el('span', 'dx-r-pb', 'Page break'));
      return new Item('hr', () => el('span', 'dx-r-hr', ''));
    };
    const HIDE = Decoration.replace({}), markOf = new Map(), lineOf = new Map();
    const styleMark = p => { const key = p.s + (p.c || ''); let d = markOf.get(key); if (!d) markOf.set(key, d = Decoration.mark(p.s === 'tc' ? {attributes: {style: `color:${COLORS[p.c]}`}} : {class: `dx-r-${p.s}${p.s === 'hl' ? ' hl-' + p.c : ''}`})); return d; };
    const lineMark = x => { const key = x.cls + (x.al || '') + (x.ind || 0); let d = lineOf.get(key); if (!d) lineOf.set(key, d = Decoration.line({attributes: {class: x.cls + (x.al ? ' al-' + x.al : ''), ...(x.ind ? {style: `--ind:${x.ind}`} : {})}})); return d; };
    function read(state) {
      const text = state.doc.toString(), sel = state.selection.main, S = scan(text, sel.empty ? sel.head : -1), cites = opts.cites ? opts.cites(S.toks.filter(k => k.w === 'cite')) : new Map(), all = [], hid = [];
      S.toks = S.toks.filter(k => k.w !== 'cite' || cites.has(k.f));      // not one of our papers and not written as a citation: plain text
      for (const x of S.lines) if (x.cls || x.al) all.push(lineMark(x).range(x.f));
      for (const k of S.toks) {
        if (k.k === 'open' && k.p.close.f > k.t) all.push(styleMark(k.p).range(k.t, k.p.close.f));
        k.shown = (k.w === 'cite' || k.url) && openAt(k, sel); if (k.shown) { all.push(Decoration.mark({class: 'dx-r-raw'}).range(k.f, k.t)); continue; }
        const r = (k.w ? Decoration.replace({widget: widget(k, cites)}) : HIDE).range(k.f, k.t); all.push(r); hid.push(r);
      }
      return {text, toks: S.toks, lines: S.lines, deco: Decoration.set(all, true), hid: Decoration.set(hid, true)};
    }
    const F = StateField.define({
      create: read,
      update(v, tr) {
        if (tr.docChanged || tr.effects.some(e => e.is(redraw))) return read(tr.state);
        if (tr.selection) { const a = tr.startState.selection.main, b = tr.state.selection.main; if (v.toks.some(k => ((k.w === 'cite' || k.url) && openAt(k, b) !== !!k.shown) || (k.p?.s === 'italic' && k.k === 'close' && (k.f === a.head || k.f === b.head)))) return read(tr.state); }
        return v;
      },
      provide: f => [EditorView.decorations.from(f, v => v.deco), EditorView.atomicRanges.of(view => view.state.field(f).hid)]
    });
    // what the group does in the text: comments, other people's cursors, what they just wrote, who wrote what
    const M = StateField.define({
      create: () => Decoration.none,
      update(v, tr) { v = v.map(tr.changes); for (const e of tr.effects) if (e.is(setMarks)) v = e.value; return v; },
      provide: f => Prec.high(EditorView.decorations.from(f))
    });
    const info = state => state.field(F);

    /* ---- typing and deleting next to hidden marks: a mark never loses its other half, and what is deleted is what you see */
    const inside = (k, f, t) => k.f >= f && k.t <= t;
    function adjust(state, f, t, ins, ev) {      // -> {ch: [{from, to, insert}], caret} (places in the text before the change)
      const {toks, lines, text} = info(state), lineAt = p => lines.find(x => p <= x.t), hid = toks.filter(k => !k.shown), P = hid.filter(k => k.k === 'open').map(k => k.p).filter(p => !p.close.shown);
      if (!ins && t > f && /^delete/.test(ev)) {      // only marks in the way: go on to the first thing that is seen
        const cover = hid.filter(k => k.p && inside(k, f, t)); let n = 0; for (const k of cover) n += k.t - k.f;
        if (n === t - f) {
          const back = !/forward/.test(ev); let p = back ? f : t;
          for (;;) {
            const k = hid.find(y => (back ? y.t : y.f) === p && y.t > y.f);
            if (k && k.p) { p = back ? k.f : k.t; continue; }
            if (k) { f = k.f; t = k.t; break; }
            if (back ? p <= 0 : p >= text.length) return {ch: [], caret: null};
            const x = state.doc.lineAt(p), nl = back ? p === x.from : p === x.to, q = nl ? (back ? p - 1 : p + 1) : (back ? x.from + findClusterBreak(x.text, p - x.from, false) : x.from + findClusterBreak(x.text, p - x.from, true));
            f = Math.min(p, q); t = Math.max(p, q); break;
          }
        }
      }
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
        const w = ins ? around(f, ins) : null;
        for (const k of keep) { if (k.f > p) ch.push({from: p, to: k.f, insert: ''}); p = k.t; }
        if (t > p) ch.push({from: p, to: t, insert: ''});
        ch.sort((x, y) => x.from - y.from);
        if (w) { if (!keep.length && w.at === f && ch.length === 1) ch[0].insert = w.ins; else ch.unshift({from: w.at, to: w.at, insert: w.ins}); ch.sort((x, y) => x.from - y.from || x.to - y.to); }
        return {ch, caret: w ? w : {at: f, add: 0}, first: f};
      }
      if (!ins) return {ch: [], caret: null};
      if (ins[0] !== '\n') for (const k of hid) if (k.k === 'line' && k.f === f) f = k.t;      // before a bullet or a title's mark: after it
      if (ins[0] === '\n') { const x = lineAt(f), pre = hid.filter(k => k.k === 'line' && k.f >= x.f && k.t <= f), h = pre.find(k => k.h); if (h && pre[pre.length - 1].t === f && f < x.t) return {ch: [{from: h.f, to: h.f, insert: ins}], caret: {at: h.f, add: ins.length + f - h.f}}; }      // Enter before a title pushes it down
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
        const h = tr.newSelection.main.head, k = info(tr.startState).toks.filter(x => x.k === 'line' && x.f <= h && x.t > h); if (!k.length) return tr;
        let p = h; for (const x of info(tr.startState).toks) if (x.k === 'line' && x.f <= p && x.t > p) p = x.t; return [tr, {selection: {anchor: p}, sequential: true}];
      }
      if (!/^(input|delete|move)/.test(ev) || /compose|box/.test(ev)) return tr;
      const list = []; tr.changes.iterChanges((a, b, _c, _d, ins) => list.push([a, b, ins.toString()]), true); if (list.length !== 1) return tr;
      const [f, t, ins] = list[0], r = adjust(tr.startState, f, t, ins, ev);
      if (r.ch.length === 1 && r.ch[0].from === f && r.ch[0].to === t && r.ch[0].insert === ins) return tr;
      if (!r.ch.length) return [];
      const set = tr.startState.changes(r.ch), at = ins ? set.mapPos(r.caret.at, -1) + r.caret.add : set.mapPos(r.caret.at, -1);
      return {changes: set, selection: {anchor: at}, scrollIntoView: true, annotations: Transaction.userEvent.of(ev)};
    });

    /* ---- one press of an arrow moves over one thing that is seen */
    const step = (dir, extend) => view => {
      const {state} = view, S = state.selection.main; if (!extend && !S.empty) return false;
      const hid = info(state).toks.filter(k => !k.shown); let r = EditorSelection.cursor(S.head, S.assoc), p = S.head;
      for (let i = 0; i < 12; i++) {
        const n = view.moveByChar(r, dir > 0); if (n.head === r.head) break; const a = Math.min(n.head, r.head), b = Math.max(n.head, r.head); r = n; p = n.head;
        let c = 0, atom = false; for (const k of hid) if (k.f >= a && k.t <= b) { c += k.t - k.f; if (k.k === 'atom') atom = true; } if (c < b - a || atom) break;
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
    const keys = [{key: 'ArrowRight', run: side(1), shift: side(1, true)}, {key: 'ArrowLeft', run: side(-1), shift: side(-1, true)},
      ...['Mod-', 'Alt-', 'Ctrl-'].flatMap(m => [{key: m + 'Backspace', run: past(-1)}, {key: m + 'Delete', run: past(1)}])];

    /* ---- copying: with the formatting for other programs, with our own marks for PaperShelf */
    function piece(from, to) {      // the text with its marks, also when only a part of a formatted piece was selected
      const {toks, text} = info(view.state); let a = '', b = '';
      const one = !text.slice(from, to).includes('\n'), H = toks.filter(k => k.k === 'open').map(k => k.p);
      if (one) for (const p of H) { const o = p.open.f >= from, c = p.close.t <= to; if (o && c) continue; if (p.close.f <= from || p.open.t >= to) continue; if (!o && p.open.t <= from) a += text.slice(p.open.f, p.open.t); if (!c && p.close.f >= to) b = text.slice(p.close.f, p.close.t) + b; }
      let s = '', plain = '', q = from; const cites = opts.cites ? opts.cites(toks.filter(k => k.w === 'cite')) : new Map();
      for (const k of toks) {
        if (k.f < from || k.t > to) continue; const lone = one && k.p && !(k.p.open.f >= from && k.p.close.t <= to) && !(k.k === 'open' ? k.p.close.f >= to : k.p.open.t <= from);
        s += text.slice(q, k.f); plain += text.slice(q, k.f); q = k.t; const c = k.w === 'cite' ? cites.get(k.f)?.t : null;
        if (!lone) s += c || text.slice(k.f, k.t); plain += c || (k.w === 'li' ? k.lab + ' ' : k.w === 'img' ? k.alt : '');
      }
      s += text.slice(q, to); plain += text.slice(q, to);
      let raw = text.slice(from, to); if (one) { let r = '', q2 = from; for (const k of toks) { if (!k.p || k.f < from || k.t > to) continue; const both = k.p.open.f >= from && k.p.close.t <= to; const closes = k.k === 'close' ? k.p.open.t <= from : k.p.close.f >= to; if (both || closes) continue; r += text.slice(q2, k.f); q2 = k.t; } raw = r + text.slice(q2, to); }
      return {raw: a + raw + b, md: a + s + b, plain};
    }
    const copy = (e, cut) => {
      const S = view.state.selection.main; if (S.empty || !e.clipboardData) return false;
      const x = piece(S.from, S.to); e.clipboardData.clearData(); e.clipboardData.setData('text/plain', x.plain); e.clipboardData.setData('text/x-papershelf', x.raw);
      if (opts.html) e.clipboardData.setData('text/html', opts.html(x.md)); e.preventDefault();
      if (cut && can) view.dispatch({changes: {from: S.from, to: S.to}, selection: {anchor: S.from}, userEvent: 'delete.cut', scrollIntoView: true}); return true;
    };

    let ta = null, busy = false;
    const tell = (type, inputType) => { const e = new InputEvent(type, {bubbles: true, inputType}); e.dxRich = true; ta.dispatchEvent(e); };
    const hand = name => (e) => { opts[name]?.(e); return e.defaultPrevented; };
    const view = new EditorView({parent, state: EditorState.create({doc: opts.text || '', extensions: [
      F, M, guard, EditorView.lineWrapping, EditorState.lineSeparator.of('\n'), EditorState.readOnly.of(!can), EditorView.editable.of(can),
      Prec.highest(EditorView.domEventHandlers({keydown: hand('onKey'), paste: hand('onPaste'), drop: hand('onDrop'), copy: e => copy(e), cut: e => copy(e, true)})),
      Prec.high(keymap.of(keys)), keymap.of(standardKeymap),
      EditorView.contentAttributes.of({id: 'dx-text', class: 'dx-text dx-rich', spellcheck: 'true', autocorrect: 'on', autocapitalize: 'sentences', 'aria-label': 'Document text', ...(can ? {} : {tabindex: '0'})}),
      opts.placeholder ? placeholder(opts.placeholder) : [], EditorView.scrollMargins.of(() => ({top: (opts.top?.() || 0) + 10, bottom: 70})),
      EditorView.updateListener.of(u => {
        if (!ta) return;
        const own = u.transactions.some(t => t.docChanged && !t.annotation(ext));
        if (own) { const ev = u.transactions.map(t => t.annotation(Transaction.userEvent) || '').join(' '); tell('input', /paste/.test(ev) ? 'insertFromPaste' : /drop/.test(ev) ? 'insertFromDrop' : /^delete/.test(ev) ? 'deleteContent' : 'insertText'); }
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
    const full = () => { if (view.state.doc.length < 250000) { view.viewState.printing = true; view.requestMeasure(); } }; full();
    const afterPrint = () => setTimeout(full, 700); window.addEventListener('afterprint', afterPrint);

    /* ---- the same words as a <textarea> */
    ta = view.contentDOM; const D = (k, g, s) => Object.defineProperty(ta, k, {configurable: true, get: g, set: s}), len = () => view.state.doc.length, clamp = p => Math.max(0, Math.min(len(), p | 0));
    ta.rich = true; ta.view = view;
    const swap = (from, to, ins, sel) => view.dispatch({changes: {from, to, insert: view.state.toText(ins)}, ...(sel ? {selection: sel} : {}), annotations: ext.of(true)});
    D('value', () => info(view.state).text, v => {
      const old = info(view.state).text; v = String(v); if (old === v) return;
      let a = 0; const n = Math.min(old.length, v.length); while (a < n && old.charCodeAt(a) === v.charCodeAt(a)) a++;
      let b = 0; while (b < n - a && old.charCodeAt(old.length - 1 - b) === v.charCodeAt(v.length - 1 - b)) b++;
      swap(a, old.length - b, v.slice(a, v.length - b));
    });
    D('selectionStart', () => view.state.selection.main.from); D('selectionEnd', () => view.state.selection.main.to);
    ta.setSelectionRange = (a, b) => { a = clamp(a); b = clamp(b == null ? a : b); const m = view.state.selection.main; if (m.from !== a || m.to !== b) view.dispatch({selection: {anchor: a, head: b}, annotations: ext.of(true)}); };
    ta.setRangeText = (s, a, b) => swap(clamp(a), clamp(b), s, {anchor: clamp(a) + s.length});
    ta.type = (s, ev = 'input.type') => { const m = view.state.selection.main; view.dispatch({changes: {from: m.from, to: m.to, insert: view.state.toText(s)}, selection: {anchor: m.from + s.length}, userEvent: ev, scrollIntoView: true}); };
    let foc = false; const nat = HTMLElement.prototype.focus;
    ta.focus = o => { if (foc) return nat.call(ta, o); foc = true; try { view.focus(); } finally { foc = false; } };
    // where a place of the text is on the screen; the boxes of a piece of it
    ta.spot = p => { const c = view.coordsAtPos(clamp(p), 1) || view.coordsAtPos(clamp(p), -1); if (c) return c; const b = view.lineBlockAt(clamp(p)), r = ta.getBoundingClientRect(); return {left: r.left, right: r.left, top: view.documentTop + b.top, bottom: view.documentTop + b.bottom}; };
    ta.rects = (a, b) => {
      if (b <= a) { const c = ta.spot(a); return [{left: c.left, top: c.top, width: 0, height: c.bottom - c.top}]; }
      try { const x = view.domAtPos(a, 1), y = view.domAtPos(b, -1), r = document.createRange(); r.setStart(x.node, x.offset); r.setEnd(y.node, y.offset); const l = [...r.getClientRects()].filter(q => q.width > 0); if (l.length) return l; } catch (e) { /* not on the page */ }
      const c = ta.spot(a); return [{left: c.left, top: c.top, width: 0, height: c.bottom - c.top}];
    };
    // the styles at the cursor, for the buttons of the toolbar; the formatted piece of one style around it
    ta.stylesAt = p => { const {toks, lines} = info(view.state), s = new Set(), x = lines.find(l => p <= l.t); for (const k of toks) if (k.k === 'open' && k.t <= p && p <= k.p.close.f) { if (k.p.s === 'bi') { s.add('bold'); s.add('italic'); } else s.add(k.p.s); } if (x?.block) s.add(x.block === 'h' ? 'h' + x.lvl : x.block); return s; };
    ta.pairAt = (p, st) => { const k = info(view.state).toks.find(x => x.k === 'open' && x.t <= p && p <= x.p.close.f && (x.p.s === st || (x.p.s === 'bi' && (st === 'bold' || st === 'italic')))); return k ? {from: k.f, start: k.t, end: k.p.close.f, to: k.p.close.t, both: k.p.s === 'bi', url: k.p.url} : null; };
    /* ---- giving a style to a selection (bold, highlight…). The marks are hidden, so a selection can begin or end inside another formatted
       piece: the marks of the style are written again so that they never cross those of the others.
       P: the pieces selected, one or more for each line; st: the style; c: its color; off: take it away.  -> [{at, del, ins}] */
    const WRAP = {bold: ['**', '**'], italic: ['*', '*'], under: ['<u>', '</u>'], strike: ['~~', '~~']}, has = (p, st) => p.s === st || (p.s === 'bi' && (st === 'bold' || st === 'italic'));
    const rowOf = q => { const v = ta.value, f = v.lastIndexOf('\n', q - 1) + 1, t = v.indexOf('\n', q) < 0 ? v.length : v.indexOf('\n', q); return [f, t]; };
    // the marks of one line (of a table too, where they are shown), with their places in the text
    const rowMarks = (s, f = 0) => { const map = new Map(), toks = inlineTokens(s, -1).map(k => { const y = {...k, f: f + k.f, t: f + k.t}; if (k.p) { let q = map.get(k.p); if (!q) map.set(k.p, q = {...k.p}); q[k.k] = y; y.p = q; } return y; }); return {toks, pairs: [...map.values()]}; };
    const coversRow = (s, a, b, st, c) => { const {toks, pairs} = rowMarks(s), R = pairs.filter(p => has(p, st) && (!c || p.c === c)); let any = false, all = true; for (let q = a; q < b; q++) { const k = toks.find(x => x.p && x.f <= q && q < x.t); if (k) { q = k.t - 1; continue; } if (/\s/.test(s[q])) continue; if (R.some(p => p.open.t <= q && q < p.close.f)) any = true; else all = false; } return {any, all}; };
    ta.covered = (P, st) => P.length > 0 && P.every(([a, b]) => { const [f, t] = rowOf(a); return coversRow(ta.value.slice(f, t), a - f, b - f, st).all; });
    const seen = s => { let o = '', q = 0; for (const k of rowMarks(s).toks) { if (k.p) { o += s.slice(q, k.f); q = k.t; } } return o + s.slice(q); };
    const apply = (v, ed) => { let o = '', q = 0; for (const x of ed) { o += v.slice(q, x.at) + x.ins; q = x.at + x.del; } return o + v.slice(q); };
    // Markdown can't write everything (italics on half a word, for one): when what comes out is not read back as what was asked for,
    // whole words are taken, then the whole of the pieces the selection cuts
    ta.restyle = (P, st, c, off) => {
      const W = /[\p{L}\p{N}_]/u, v = ta.value, word = ([a, b]) => { const [f, t] = rowOf(a), k = rowMarks(v.slice(f, t), f).toks.filter(x => x.p), hop = (q, d) => { for (;;) { const x = k.find(y => (d < 0 ? y.t : y.f) === q); if (!x) return q; q = d < 0 ? x.f : x.t; } };
        const wide = off ? -1 : 1; if (wide) { for (let q; W.test(v[a] || '') && (q = hop(a, -1)) > f && W.test(v[q - 1]); ) a = q - 1; for (let q; W.test(v[b - 1] || '') && (q = hop(b, 1)) < t && W.test(v[q]); ) b = q + 1; } return [a, b]; };
      const whole = ([a, b]) => { const [f, t] = rowOf(a), {pairs} = rowMarks(v.slice(f, t), f); for (let go = true; go;) { go = false; for (const p of pairs) if (p.close.t > a && p.open.f < b && (p.open.f < a || p.close.t > b)) { a = Math.min(a, p.open.f); b = Math.max(b, p.close.t); go = true; } } return [a, b]; };
      const join = L => { const o = []; for (const x of L.sort((p, q) => p[0] - q[0])) { const l = o[o.length - 1]; if (l && x[0] <= l[1]) l[1] = Math.max(l[1], x[1]); else o.push(x.slice()); } return o; };
      const out = [], rows = new Map(); for (const x of P) { const [f] = rowOf(x[0]); (rows.get(f) || rows.set(f, []).get(f)).push(x); }
      for (const [f, sel] of rows) {      // each line by itself
        const t = rowOf(f)[1], s = v.slice(f, t), was = seen(s);
        for (const mk of [x => x, word, x => whole(word(x))]) {
          const Q = join(sel.map(mk)), ed = marksFor(Q, st, c, off), n = apply(s, ed.map(e => ({...e, at: e.at - f})));
          if (seen(n) !== was) continue;
          const at = p => { let d = 0; for (const x of ed) { if (x.at > p) break; d += x.ins.length - Math.min(x.del, p - x.at); } return p + d - f; };
          if (sel.every(([a, b]) => { const r = coversRow(n, at(a), Math.max(at(a), at(b)), st, off ? '' : st === 'hl' || st === 'tc' ? c : ''); return off ? !r.any : r.all; })) { out.push(...ed); break; }
        }
      }
      return out;
    };
    const marksFor = (P, st, c, off) => {
      const v = ta.value, dels = new Map(), adds = [];
      const lines = new Map(); for (const [a, b] of P) { const l = v.lastIndexOf('\n', a - 1) + 1; (lines.get(l) || lines.set(l, []).get(l)).push([a, b]); }
      for (const [ls, sel] of lines) {
        const le = v.indexOf('\n', ls) < 0 ? v.length : v.indexOf('\n', ls), L = rowMarks(v.slice(ls, le), ls).pairs, solid = L.filter(p => p.s === 'code' || p.s === 'link');
        const S = sel.map(([a, b]) => { for (const p of solid) if (a < p.close.t && b > p.open.f) { a = Math.min(a, p.open.f); b = Math.max(b, p.close.t); } return [a, b]; });      // code and links: whole
        const lo = S[0][0], hi = S[S.length - 1][1], mine = L.filter(p => has(p, st) && p.open.f <= hi && p.close.t >= lo), rest = L.filter(p => !mine.includes(p)), hid = (q, list) => list.find(p => (p.open.f <= q && q < p.open.t) || (p.close.f <= q && q < p.close.t));
        const n = le - ls, want = new Array(n).fill(null), skip = new Uint8Array(n); if (!mine.length && off) continue;
        for (const p of mine) { for (let q = p.open.t; q < p.close.f; q++) want[q - ls] = p.c || '1'; for (const k of [p.open, p.close]) { dels.set(k.f, k.t - k.f); for (let q = k.f; q < k.t; q++) skip[q - ls] = 1; } }
        for (const [a, b] of S) for (let q = a; q < b; q++) want[q - ls] = off ? null : c || '1';
        const runs = (w, wrap) => {      // pieces with the same color, one after the other
          const segs = []; let g = null;
          for (let q = 0; q < n; q++) { if (skip[q]) continue; if (rest.length && hid(ls + q, rest)) continue; if (g && w[q] === g.c) { g.b = ls + q + 1; continue; } g = w[q] ? {a: ls + q, b: ls + q + 1, c: w[q]} : null; if (g) segs.push(g); }
          for (const g2 of segs) {
            let {a, b} = g2; const O = rest.filter(p => p.close.t > a - 12 && p.open.f < b + 12);
            for (let go = true; go;) { go = false; for (const p of O) { if (p.open.t === a && p.close.f <= b) { a = p.open.f; b = Math.max(b, p.close.t); go = true; } else if (p.close.f === b && p.open.t >= a) { b = p.close.t; go = true; } } }
            const cuts = []; for (const p of rest) { const x = p.open.f >= a && p.open.t <= b, y = p.close.f >= a && p.close.t <= b; if (x !== y) cuts.push(x ? p.open : p.close); } cuts.sort((x, y) => x.f - y.f);
            let q = a; for (const k of [...cuts, {f: b, t: b}]) {
              let x = q, y = k.f; q = k.t; if (st === 'bold' || st === 'italic' || cuts.length === 0) { while (x < y && (/\s/.test(v[x]) || skip[x - ls])) x++; while (y > x && (/\s/.test(v[y - 1]) || skip[y - 1 - ls])) y--; }
              if (y <= x || !/\S/.test(v.slice(x, y))) continue; adds.push([x, y, ...wrap(g2.c)]);
            }
          }
        };
        const wr = st === 'hl' ? k => [k === 'yellow' ? '==' : `=={${k}}`, '=='] : st === 'tc' ? k => [`{${k}}`, '{/}'] : () => WRAP[st];
        const bi = mine.filter(p => p.s === 'bi'), other = st === 'bold' ? 'italic' : 'bold';
        for (const p of bi) adds.push([p.open.t, p.close.f, ...WRAP[other], 1]);      // bold and italic together: the other one stays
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
      const key = JSON.stringify(items); if (last && last.key === key && last.doc === view.state.doc) return; const n = len(), toks = info(view.state).toks, out = [];
      for (const x of items) {
        if (x.at != null) { let p = clamp(x.at); const k = toks.find(y => !y.shown && y.f < p && p < y.t); if (k) p = k.t; out.push(Decoration.widget({side: -1, widget: new Item(x.key + x.cls + x.style, () => { const e = el('span', x.cls); e.setAttribute('style', x.style); if (x.name) e.dataset.n = x.name; e.setAttribute('aria-hidden', 'true'); return e; })}).range(p)); }
        else if (x.s < x.e && x.e <= n) out.push(Decoration.mark({attributes: {class: x.cls, ...(x.style ? {style: x.style} : {})}}).range(x.s, x.e));
      }
      view.dispatch({effects: setMarks.of(Decoration.set(out, true)), annotations: ext.of(true)}); last = {key, doc: view.state.doc};
    };
    ta.repaint = () => view.dispatch({effects: redraw.of(null), annotations: ext.of(true)});
    ta.destroy = () => { window.removeEventListener('afterprint', afterPrint); view.destroy(); };
    return ta;
  }
  return {create, scan};
})();
