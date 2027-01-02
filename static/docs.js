/* Shared documents of a group (inside the Lab).
   The text is a character-level sequence CRDT: every member appends operations to their own log, the text is
   rebuilt from all the logs in one fixed order (same rules as sharing.py), so simultaneous typing never overwrites
   anybody. This file: the replay, the editor, comments and suggestions, versions, citations, export. */
const Docs = (() => {
  const D = {sid: null, can: false, list: null, id: null, host: null, R: null, mode: 'write', side: 'comments', sel: null, view: null,
             pending: null, poll: null, flushT: null, flushing: false, status: 'saved', showArch: false, composing: false, selCm: null, filter: 'open', auth: false, sq: new Map(), items: [], caret: null, split: false, standalone: false, ext: new Set(), rsel: null};
  const root = () => $('#dx-root', D.host) || D.host;
  const MOD = navigator.platform.includes('Mac') ? '⌘' : 'Ctrl';
  const hue = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  const initials = n => (String(n || '?').match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const av = (id, name, size = 22) => { const me = !!id && (id === D.R?.me || id === state.settings?.share_user), u = state.settings?.share_user;
    return `<span class="lab-av${me ? ' me' : ''}" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.5)}px;${me ? '' : `background:hsl(${hue(id)} 42% 44%)`}" title="${esc(name || id)}">${esc(initials(name || id))}${me && u && state.settings?.share_gist ? `<img src="/api/avatar/${encodeURIComponent(u)}" alt="" onerror="this.remove()">` : ''}</span>`; };
  const q = s => encodeURIComponent(s);
  const base = () => `/api/shares/${q(D.sid)}/docs`;
  function ago(s) {
    const t = Date.parse(s); if (!t) return '';
    const m = Math.round((Date.now() - t) / 60000);
    if (m < 1) return 'just now'; if (m < 60) return `${m} min ago`;
    const h = Math.round(m / 60); if (h < 24) return `${h} h ago`;
    const d = Math.round(h / 24); return d < 7 ? `${d} day${d > 1 ? 's' : ''} ago` : new Date(t).toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'});
  }
  const num = n => Number(n || 0).toLocaleString();

  /* ------------------------------------------------------------- the text engine (mirror of sharing.py) */
  const cmpId = (a, b) => (a.c - b.c) || (a.a < b.a ? -1 : a.a > b.a ? 1 : 0);
  const opEnd = op => op.k === 'i' ? op.c + Array.from(op.t).length - 1 : op.c;
  function replay(ops, upto) {
    const all = [], miss = new Set(); let odd = false, made = 0;      // miss: characters that are spoken of but are not there (yet); odd: a text that grow() must not touch
    for (const a of Object.keys(ops)) ops[a].forEach((op, i) => { if (upto == null || op.c <= upto) all.push({c: op.c, a, i, op}); });
    all.sort((x, y) => (x.c - y.c) || (x.a < y.a ? -1 : x.a > y.a ? 1 : 0) || (x.i - y.i));
    const head = {c: 0, a: '', ch: '', next: null, dead: false}, byId = new Map([['0|', head]]);
    for (const {c, a, op} of all) {
      if (op.k !== 'i') continue;
      const anchor = op.a ? byId.get(op.a[0] + '|' + op.a[1]) : head;
      if (!anchor) { miss.add(op.a[0] + '|' + op.a[1]); continue; } if (byId.has(c + '|' + a)) { odd = true; continue; }
      let p = anchor; const me = {c, a}; if (cmpId(anchor, me) >= 0) odd = true;
      while (p.next && cmpId(p.next, me) > 0) p = p.next;
      const after = p.next; let prev = p;
      Array.from(op.t).forEach((ch, j) => { const n = {c: c + j, a, ch, next: null, dead: false, i: 0}; prev.next = n; byId.set(n.c + '|' + a, n); prev = n; made++; });
      prev.next = after;
    }
    for (const {op} of all) if (op.k === 'd') for (const [c0, a0, n] of op.r) for (let k = 0; k < n; k++) { const x = byId.get((c0 + k) + '|' + a0); if (x) x.dead = true; else if (miss.size < 1e5) miss.add((c0 + k) + '|' + a0); else odd = true; }
    const nodes = []; for (let p = head.next; p; p = p.next) { p.i = nodes.length; nodes.push(p); }
    for (const n of nodes) n.next = null; byId.delete('0|');
    return {nodes, byId, miss, odd: odd || made !== byId.size};
  }
  // where a character is: its place in `nodes`. All the states of one text share the same characters, so only the newest state may be asked
  const idxOf = (byId, from, n) => ({get: k => { const x = byId.get(k), i = x ? x.i - from : -1; return i >= 0 && i < n ? i : undefined; }, has(k) { return this.get(k) !== undefined; }});
  // everything the editor needs about one state of the text
  function build(ops, upto) {
    const {nodes, byId, miss, odd} = replay(ops, upto), vis = [], pref = new Int32Array(nodes.length), ch = [];
    nodes.forEach((n, i) => { if (!n.dead) { vis.push(n); ch.push(n.ch); } pref[i] = vis.length; });
    const off = new Int32Array(vis.length + 1); for (let i = 0; i < ch.length; i++) off[i + 1] = off[i] + ch[i].length;
    return {nodes, vis, pref, idx: idxOf(byId, 0, nodes.length), off, text: ch.join(''), byId, miss, odd, done: odd ? null : doneOf(ops)};
  }
  /* ---- the same after a few more words: only what is new is added to the state before, so a letter costs the same in a page and in a book.
     build() from nothing and grow() give the same text whatever the order in which the operations arrive: a character always has a larger number than the one it
     follows, so the text is a tree, read with the larger numbers first. Where that is not so (odd), or what was there has changed, grow() gives null. */
  const sizeOf = op => { if (op.k === 'i') return {op, n: op.t.length, m: Array.from(op.t).length}; const l = op.r[op.r.length - 1]; return {op, n: op.r.length, m: l ? l[2] : 0}; };
  const doneOf = ops => { const M = new Map(); for (const a of Object.keys(ops)) { const l = ops[a]; M.set(a, {ops: l.slice(), last: l.length ? sizeOf(l[l.length - 1]) : null}); } return M; };
  const sameId = (x, y) => x === y || (!x && !y) || (!!x && !!y && x[0] === y[0] && x[1] === y[1]);
  const sameOp = (x, y) => x === y || (x.k === y.k && x.c === y.c && (x.k === 'i' ? x.t === y.t && sameId(x.a, y.a) : JSON.stringify(x.r) === JSON.stringify(y.r)));
  function news1(done, ops) {      // what is new: [{a, op, n, m}], n and m: how much of the operation is already in the text. null: something else has changed
    const out = []; for (const a of done.keys()) if (!ops[a]) return null;
    for (const a of Object.keys(ops)) {
      const l = ops[a], d = done.get(a) || {ops: [], last: null}, k = d.ops.length; if (l.length < k || l.length - k > 150) return null;
      for (let i = 0; i < k - 1; i++) if (l[i] !== d.ops[i] && !sameOp(l[i], d.ops[i])) return null;
      if (k) {      // the last one may have grown
        const op = l[k - 1], s = d.last, was = d.ops[k - 1]; if (op.k !== was.k || op.c !== was.c) return null;
        if (op.k === 'i') { if (op.t.length < s.n || !sameId(op.a, was.a) || (op !== was && op.t.slice(0, s.n) !== was.t.slice(0, s.n))) return null; if (op.t.length > s.n) { if (/[\udc00-\udfff]/.test(op.t[s.n])) return null; out.push({a, op, n: s.n, m: s.m}); } }
        else { const R = op.r, e = R[s.n - 1]; if (R.length < s.n || (e && e[2] < s.m) || (op !== was && JSON.stringify(R.slice(0, s.n - 1)) !== JSON.stringify(was.r.slice(0, s.n - 1))) || (op !== was && e && !sameId(e, was.r[s.n - 1]))) return null; if (R.length > s.n || (e && e[2] > s.m)) out.push({a, op, n: s.n, m: s.m}); }
      }
      for (let i = k; i < l.length; i++) out.push({a, op: l[i], n: 0, m: 0});
    }
    return out.length > 150 ? null : out.sort((x, y) => (x.op.c - y.op.c) || (x.a < y.a ? -1 : x.a > y.a ? 1 : 0));
  }
  function grow(F, ops) {
    const N = F && F.done && news1(F.done, ops); if (!N) return null; if (!N.length) return F;
    const {byId, miss} = F, nodes = F.nodes.slice(), n0 = nodes.length; let lo = n0, tail = n0; const touch = i => { if (i < lo) lo = i; const r = nodes.length - 1 - i; if (r < tail) tail = r; };
    for (const {a, op, n, m} of N) if (op.k === 'i') {
      const c = op.c + m, at = m ? [c - 1, a] : op.a, p = at ? byId.get(at[0] + '|' + at[1]) : null; if (at && !p) { if (m) return null; miss.add(at[0] + '|' + at[1]); continue; }
      const me = {c, a}; if (p && cmpId(p, me) >= 0) return null; let k = p ? p.i + 1 : 0; while (k < nodes.length && cmpId(nodes[k], me) > 0) k++;
      const run = Array.from(op.t.slice(n)).map((ch, j) => ({c: c + j, a, ch, next: null, dead: false, i: k + j}));
      for (const x of run) { const id = x.c + '|' + a; if (byId.has(id) || miss.has(id)) return null; } for (const x of run) byId.set(x.c + '|' + a, x);
      if (run.length < 5000) nodes.splice(k, 0, ...run); else { const z = nodes.splice(k); for (const x of run) nodes.push(x); for (const x of z) nodes.push(x); }
      for (let i = k + run.length; i < nodes.length; i++) nodes[i].i = i;
      if (k < lo) lo = k; tail = Math.min(tail, nodes.length - k - run.length);
    }
    for (const {op, n, m} of N) if (op.k === 'd') for (let q = Math.max(0, n - 1); q < op.r.length; q++) { const [c0, a0, cnt] = op.r[q]; for (let k = n && q === n - 1 ? m : 0; k < cnt; k++) { const id = (c0 + k) + '|' + a0, x = byId.get(id); if (!x) { if (miss.size > 1e5) return null; miss.add(id); } else if (!x.dead) { x.dead = true; touch(x.i); } } }
    const done = doneOf(ops); if (lo >= nodes.length && nodes.length === n0) return {...F, done};
    // before `lo` and in the last `tail` characters nothing has changed
    const hi = nodes.length - tail, oh = n0 - tail, v0 = lo ? F.pref[lo - 1] : 0, v1 = oh ? F.pref[oh - 1] : 0, mid = [], pref = new Int32Array(nodes.length);
    pref.set(F.pref.subarray(0, lo)); for (let i = lo; i < hi; i++) { if (!nodes[i].dead) mid.push(nodes[i]); pref[i] = v0 + mid.length; }
    const dv = v0 + mid.length - v1; for (let i = hi, j = oh; j < n0; i++, j++) pref[i] = F.pref[j] + dv;
    const vis = F.vis.slice(0, v0).concat(mid, F.vis.slice(v1)), off = new Int32Array(vis.length + 1); off.set(F.off.subarray(0, v0 + 1)); let t = '';
    mid.forEach((x, i) => { t += x.ch; off[v0 + i + 1] = off[v0 + i] + x.ch.length; }); const u1 = F.off[v1], du = off[v0 + mid.length] - u1; for (let i = v0 + mid.length + 1, j = v1 + 1; j < F.off.length; i++, j++) off[i] = F.off[j] + du;
    return {nodes, vis, pref, idx: idxOf(byId, 0, nodes.length), off, text: F.text.slice(0, F.off[v0]) + t + F.text.slice(u1), byId, miss, odd: false, done};
  }
  const maxCtr = ops => { let m = 0; for (const a of Object.keys(ops)) { const l = ops[a]; for (let i = l.length - 1; i >= Math.max(0, l.length - 3); i--) m = Math.max(m, opEnd(l[i])); } return m; };
  // UTF-16 offset <-> index among the visible characters
  function offToIdx(B, o) { let lo = 0, hi = B.off.length - 1; while (lo < hi) { const m = (lo + hi) >> 1; if (B.off[m] < o) lo = m + 1; else hi = m; } return lo; }
  // the position of a (maybe deleted) character as a visible index: how many visible characters come before it
  function visBefore(B, id) { const i = B.idx.get(id[0] + '|' + id[1]); if (i == null) return null; return B.pref[i] - (B.nodes[i].dead ? 0 : 1); }
  function visAfter(B, id) { const k = id[0] + '|' + id[1], i = B.idx.get(k); return i == null ? (B.headKey === k ? 0 : null) : B.pref[i]; }
  const textOf = (B, a, b) => B.text.slice(B.off[a], B.off[b]);

  /* ------------------------------------------------------------- tabs: separate pages of one document, as in Google Docs
     A tab begins with a line of its own, <!-- tab: Name -->, inside the one shared text: typing together, merging, comments,
     versions and the copies of members with an older PaperShelf keep working as before. The text before the first such
     line is the first tab. The editor shows one tab at a time: R.F is the whole text, R.B the tab on screen (the same
     fields as build(), with the offsets of the tab). */
  const AL_MARK = /^\s*\{(left|center|right|justify)\}(?: (?![ \t]))?/;
  const MARKS_G = /^((?:#{1,6}[ \t]+|[ \t]*(?:[-*+]|\d+[.)])[ \t]+|>[ \t]?)?)[ \t]*(?:\{list:\w+\}[ \t]*(?:\{(?:left|center|right|justify)\})?|\{(?:left|center|right|justify)\})|(?<=\(img:[0-9a-f]{16}\))()\{\d{1,3}%[^{}\n]{0,60}\}|()\{panels:[\w %]+\}|^()<!-- (?:page break|page numbers: [1iI](?: from \d{1,5})?|references|(?:contents(?: [1-4])?|list of (?:figures|tables|abbreviations))(?: (?:without|size|width): [^\n>]+)?|box: [\w ]+|\/box|\/?landscape) -->[ \t]*$/gm, MARK_RE = new RegExp(MARKS_G.source, 'm');
  const noMarks = t => String(t || '').replace(MARKS_G, '$1');
  const ALIGNS = [['left', 'Align left'], ['center', 'Centre'], ['right', 'Align right'], ['justify', 'Justify: both margins straight']];
  const svgI = d => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const CROP_ICON = svgI('M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14');
  const PLACES = [['center', 'By itself, in the middle: the caption is as wide as the page'], ['left', 'On the left, with the text around it: the caption is as wide as the picture'], ['right', 'On the right, with the text around it: the caption is as wide as the picture'], ['in', 'In a line of the text, like a word']];
  const TPLACES = [['center', 'By itself, in the middle'], ['left', 'On the left, with the text around it: the caption and the note are as wide as the table'], ['right', 'On the right, with the text around it: the caption and the note are as wide as the table']];
  const placeIcon = k => svgI({center: 'M4 4h16M8 8h8v8H8zM4 20h16', left: 'M4 6h8v8H4zM15 6h5M15 10h5M15 14h5M4 18h16', right: 'M12 6h8v8h-8zM4 6h5M4 10h5M4 14h5M4 18h16', in: 'M4 5h16M4 19h16M3 12h4M17 12h4M9.5 9h5v6h-5z'}[k]);
  const alIcon = k => svgI({left: 'M4 6h16M4 10h10M4 14h16M4 18h10', center: 'M4 6h16M7 10h10M4 14h16M7 18h10', right: 'M4 6h16M10 10h10M4 14h16M10 18h10', justify: 'M4 6h16M4 10h16M4 14h16M4 18h16'}[k === 'dec' ? 'right' : k]);
  const OL_ICON = svgI('M4 6h11M8 11h11M8 16h11M4 20h7'), BOX_ICON = svgI('M6 5h12a2.5 2.5 0 0 1 2.5 2.5v9A2.5 2.5 0 0 1 18 19H6a2.5 2.5 0 0 1-2.5-2.5v-9A2.5 2.5 0 0 1 6 5zM7.5 10h9M7.5 14h6'), LD_ICON = svgI('M3 6h18v12H3zM7 10h10M7 14h6'), PB_ICON = svgI('M6 9V4h12v5M6 15v5h12v-5M3 12h3M9 12h2M14 12h2M19 12h2'), LAY_ICON = svgI('M5 4h14v16H5zM8 8h8M8 11h8M8 14h5');
  const TAB_RE = /^<!-- tab: (.*?) -->$/;
  const tabName = s => String(s || '').replace(/<!--|-->/g, '').replace(/\s+/g, ' ').trim().slice(0, 80);
  const tabLine = name => `<!-- tab: ${tabName(name) || 'Untitled tab'} -->`;
  // [{key, name, m: where its line starts (-1: the first tab, without a line), le: where that line ends, s/e: the tab's own text, bad: its line has no text line after it}]
  function parseTabs(F) {
    const text = F.text, out = []; let ls = 0;
    for (;;) {
      let le = text.indexOf('\n', ls); if (le < 0) le = text.length;
      if (text.charCodeAt(ls) === 60) { const m = TAB_RE.exec(text.slice(ls, le)); if (m) { const v = F.vis[offToIdx(F, ls)]; out.push({key: v.c + '|' + v.a, name: m[1].trim(), m: ls, le, s: Math.min(le + 1, text.length)}); } }
      if (le >= text.length) break; ls = le + 1;
    }
    if (!out.length || out[0].m > 0) out.unshift({key: 'main', name: '', m: -1, le: -1, s: 0});
    out.forEach((t, i) => { const nx = out[i + 1]; t.e = nx ? nx.m - 1 : text.length; t.bad = t.m >= 0 && (t.le >= text.length || t.s > t.e); if (t.s > t.e) t.e = t.s; });
    return out;
  }
  const hasTabs = R => !!(R && R.tabs && (R.tabs.length > 1 || R.tabs[0].m >= 0));
  const tabLabel = t => t.name || (t.m < 0 ? 'Main' : 'Untitled tab');
  // one tab out of the whole text; head: the character just before the tab (text typed at the very start of the tab hangs on it)
  function sliceB(F, t) {
    const vs = offToIdx(F, t.s), ve = t.bad ? vs : offToIdx(F, t.e), key = n => n.c + '|' + n.a;
    const ns = vs > 0 ? F.idx.get(key(F.vis[vs - 1])) + 1 : 0, ne = ve < F.vis.length ? F.idx.get(key(F.vis[ve])) : F.nodes.length;
    const nodes = F.nodes.slice(ns, Math.max(ns, ne)), vis = F.vis.slice(vs, Math.max(vs, ve)), pref = new Int32Array(nodes.length), off = new Int32Array(vis.length + 1), o0 = F.off[vs];
    for (let i = 0; i < pref.length; i++) pref[i] = F.pref[ns + i] - vs; for (let i = 0; i < off.length; i++) off[i] = F.off[vs + i] - o0;
    const text = F.text.slice(o0, o0 + off[vis.length]), idx = idxOf(F.byId, ns, nodes.length);
    const h = vs > 0 ? F.vis[vs - 1] : null;
    return {nodes, vis, pref, idx, off, text, head: h ? [h.c, h.a] : null, headKey: h ? key(h) : null, tab: t.key, bad: t.bad};
  }
  // the tab on screen: the one I was on (found again by where it was, if its line was rewritten), else the first
  function viewOf(F, remember = true) {
    const R = D.R, tabs = parseTabs(F); R.tabs = tabs;
    let t = tabs.find(x => x.key === D.tab);
    if (!t && D.tab && D.tabIn) { const k = F.idx.get(D.tabIn); if (k != null && !F.nodes[k].dead) t = tabAtOff(tabs, F.off[F.pref[k] - 1]); }      // its line is new (a tab moved by someone): the tab that has its text
    if (!t && D.tab && D.tab !== 'main' && D.tabAt != null) t = tabs.find(x => x.m >= 0 && Math.abs(x.m - D.tabAt) < 3);
    t = t || tabs[0];
    if (remember) { D.tab = t.key; D.tabAt = t.m; const v = t.e > t.s ? F.vis[offToIdx(F, t.s)] : null; D.tabIn = v ? v.c + '|' + v.a : null; }
    return hasTabs(R) ? sliceB(F, t) : F;
  }
  const curTab = () => { const ts = D.R?.tabs || []; return ts.find(t => t.key === D.tab) || ts[0]; };
  const tabAtOff = (tabs, o) => { let r = tabs[0]; for (const t of tabs) if (t.m >= 0 && t.m <= o) r = t; return r; };
  // the tab a comment is in (null: its text is gone)
  function cmTab(c) {
    const R = D.R, F = R.F; if (!hasTabs(R)) return R.tabs?.[0]?.key || 'main';
    if (!c.anchor) return R.tabs[0].key;
    const p = c.ins ? visAfter(F, c.anchor[1]) : visBefore(F, c.anchor[0]); if (p == null) return null;
    return tabAtOff(R.tabs, F.off[Math.min(p, F.vis.length)]).key;
  }
  const inTab = c => !hasTabs(D.R) || cmTab(c) === curTab().key;
  const seeAll = () => D.mode === 'preview' && D.allTabs && !D.view;      // Preview with every tab, one after the other: there is no "this tab"
  // the whole text without the tab lines (to count words)
  const stripTabs = t => String(t || '').split('\n').filter(l => !TAB_RE.test(l)).join('\n');

  /* ------------------------------------------------------------- local editing */
  const nowIso = () => new Date().toISOString().replace(/\.\d+Z$/, 'Z');
  const clean = t => String(t).replace(/\r\n?/g, '\n').replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/g, '�')
    .replace(/[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g, '�');
  function pushOp(op) {
    if (op.r) op = {...op, r: op.r.map(x => x.slice())};      // its own copy: a growing deletion must not change what Undo remembers
    const R = D.R, log = R.ops[R.ok] || (R.ops[R.ok] = []), last = log[log.length - 1], unsent = log.length - 1 >= Math.max(R.sent, R.fl || 0);   // an operation already on its way never grows
    if (unsent && last && last.k === 'i' && op.k === 'i' && !op.p && !last.p && op.a && op.a[0] === opEnd(last) && op.a[1] === R.ok && op.c === R.max + 1 && R.max === opEnd(last) && last.t.length + op.t.length < 9000) {
      last.t += op.t; last.at = op.at; R.max = opEnd(last); return;               // typing: one operation grows
    }
    if (unsent && last && last.k === 'd' && op.k === 'd' && last.r.length + op.r.length < 380) {
      for (const r of op.r) { const l = last.r[last.r.length - 1]; if (l && l[1] === r[1] && l[0] + l[2] === r[0]) l[2] += r[2]; else last.r.push(r); }
      last.at = op.at; return;                                                       // backspacing: one operation grows
    }
    log.push(op); R.max = Math.max(R.max, opEnd(op));
  }
  // new text: a long one (pasted) goes in pieces, each after the previous (the group's copy takes at most 20000 characters at a time)
  function pushIns(op) {
    const ch = op.t.length > 9000 ? Array.from(op.t) : null; if (!ch) return pushOp(op);
    for (let k = 0; k < ch.length; k += 9000) pushOp({...op, c: op.c + k, a: k ? [op.c + k - 1, D.R.ok] : op.a, t: ch.slice(k, k + 9000).join('')});
  }
  // turn "the text became newText" into operations (common start and end are kept)
  function editTo(newText, pasted) {
    const R = D.R, B = R.B, old = B.text; newText = clean(newText);
    if (old === newText) return false;
    let p = 0; const n = Math.min(old.length, newText.length);
    while (p < n && old.charCodeAt(p) === newText.charCodeAt(p)) p++;
    if (p && /[\ud800-\udbff]/.test(old[p - 1])) p--;
    let s = 0; while (s < n - p && old.charCodeAt(old.length - 1 - s) === newText.charCodeAt(newText.length - 1 - s)) s++;
    if (s && /[\udc00-\udfff]/.test(old[old.length - s])) s--;
    const i0 = offToIdx(B, p), i1 = offToIdx(B, old.length - s), ins = newText.slice(p, newText.length - s);
    const entry = {del: [], ins: []};      // what this edit did, by character ids: it is what Undo takes back
    if (i1 > i0) {
      const r = [];
      for (let i = i0; i < i1; i++) { const x = B.vis[i], l = r[r.length - 1]; if (l && l[1] === x.a && l[0] + l[2] === x.c) l[2]++; else r.push([x.c, x.a, 1]); }
      entry.del = r.slice(0, 399); pushOp({k: 'd', c: R.max + 1, r: entry.del, at: nowIso()});
    }
    if (ins) { const a = i0 ? [B.vis[i0 - 1].c, B.vis[i0 - 1].a] : (B.head || null); entry.ins.push({c: R.max + 1, a: R.ok, n: Array.from(ins).length}); pushIns({k: 'i', c: R.max + 1, a, t: ins, at: nowIso(), ...(pasted && ins.length >= 20 ? {p: 1} : {})}); }
    rebuild(); schedule(); if (!D.histBusy) recordHist(entry); return true;
  }
  // several small changes at once ([{at, del, ins}], offsets in the text, in order): each stays where it is, so the text in between keeps its writers and its comments. One step of Undo.
  function editMany(edits) {
    const R = D.R, B = R.B, en = {del: [], ins: []}; if (!edits.length) return false;
    const id = i => i ? [B.vis[i - 1].c, B.vis[i - 1].a] : (B.head || null);
    for (const x of edits) {
      const i0 = offToIdx(B, x.at), i1 = offToIdx(B, x.at + (x.del || 0));
      if (i1 > i0) { const r = []; for (let i = i0; i < i1; i++) { const v = B.vis[i], l = r[r.length - 1]; if (l && l[1] === v.a && l[0] + l[2] === v.c) l[2]++; else r.push([v.c, v.a, 1]); } pushOp({k: 'd', c: R.max + 1, r, at: nowIso()}); en.del.push(...r.map(q => q.slice())); }
      if (x.ins) { const c = R.max + 1; pushIns({k: 'i', c, a: id(i0), t: x.ins, at: nowIso()}); en.ins.push({c, a: R.ok, n: Array.from(x.ins).length}); }
    }
    rebuild(); schedule(); recordHist(en); D.hist.undo[D.hist.undo.length - 1].t = 0; return true;
  }
  /* ---- Undo / Redo of MY changes (by character, so other people's changes in between stay) */
  function recordHist(entry) {
    const h = D.hist || (D.hist = {undo: [], redo: []}), now = Date.now(), g = h.undo[h.undo.length - 1], last = g && g.e[g.e.length - 1];
    h.redo.length = 0;
    if (g && now - g.t < 900 && last && ((!entry.del.length && !last.del.length) || (!entry.ins.length && !last.ins.length))) { g.e.push(entry); g.t = now; }   // typing / backspacing in one go = one step
    else { h.undo.push({t: now, e: [entry]}); if (h.undo.length > 300) h.undo.shift(); }
    updUndoBtns(); if (!D.numBusy) numSoon(true);
  }
  function updUndoBtns() {
    const sr = D.R && sugRich(), h = (sr ? sugHist() : D.hist) || {undo: [], redo: []}, on = !!D.can && (sr || D.mode === 'write') && !D.view;
    const u = $('#dx-undo', D.host), r = $('#dx-redo', D.host); if (u) u.disabled = !on || !h.undo.length; if (r) r.disabled = !on || !h.redo.length;
  }
  function invertEntry(en) {
    const R = D.R, inv = {del: [], ins: []}, inTab = o => { const t = hasTabs(R) ? curTab() : null; if (!t) caret = o; else if (o >= t.s && o <= t.e) caret = o - t.s; }; let caret = null;      // in the whole document: a step may have changed other tabs too
    // a character brought back is a new one: older steps, which know it by its first id, find it here
    const al = D.hist.alias || (D.hist.alias = new Map()), now = (c, a) => { let k = c + '|' + a; while (al.has(k)) k = al.get(k); const p = k.indexOf('|'); return [+k.slice(0, p), k.slice(p + 1)]; };
    for (const {c, a, n} of en.ins) {                       // take back what was typed: delete the characters that are still there
      const B = R.F, r = [];
      for (let j = 0; j < n; j++) { const [c1, a1] = now(c + j, a), i = B.idx.get(c1 + '|' + a1); if (i == null || B.nodes[i].dead) continue; const l = r[r.length - 1]; if (l && l[1] === a1 && l[0] + l[2] === c1) l[2]++; else r.push([c1, a1, 1]); }
      if (r.length) { const at = visBefore(B, [r[0][0], r[0][1]]); pushOp({k: 'd', c: R.max + 1, r, at: nowIso()}); rebuild(); inv.del.push(...r); inTab(R.F.off[Math.min(at, R.F.vis.length)]); }
    }
    if (en.del.length) {                                     // bring back what was deleted, where it was
      const B0 = R.F, idxs = [];
      for (const [c, a, n] of en.del) for (let j = 0; j < n; j++) { const i = B0.idx.get(now(c + j, a).join('|')); if (i != null && B0.nodes[i].dead) idxs.push(i); }
      idxs.sort((x, y) => x - y);
      const runs = []; for (const i of idxs) { const l = runs[runs.length - 1]; if (l && l[l.length - 1] + 1 === i) l.push(i); else runs.push([i]); }
      const ids = runs.map(run => run.map(i => ({c: B0.nodes[i].c, a: B0.nodes[i].a, ch: B0.nodes[i].ch})));
      for (const run of ids) {
        const B = R.F, k = B.idx.get(run[0].c + '|' + run[0].a) - 1;      // right after its neighbour, also a deleted one: two marks side by side come back in their order
        const anchor = k >= 0 ? [B.nodes[k].c, B.nodes[k].a] : (B.head || null), text = run.map(x => x.ch).join(''), c = R.max + 1;
        pushOp({k: 'i', c, a: anchor, t: text, at: nowIso()}); rebuild();
        run.forEach((x, j) => al.set(x.c + '|' + x.a, (c + j) + '|' + R.ok));
        const n = Array.from(text).length; inv.ins.push({c, a: R.ok, n}); inTab(R.F.off[visAfter(R.F, [c + n - 1, R.ok]) ?? 0]);
      }
    }
    return {entry: inv, caret};
  }
  function undo(redo) {
    const R = D.R, h = D.hist; if (!R || !h || !D.can || D.view || D.composing) return;
    if (sugRich()) return sugUndo(redo);
    const ta = $('#dx-text', D.host); if (!ta || D.mode !== 'write') return;
    const from = redo ? h.redo : h.undo, to = redo ? h.undo : h.redo, g = from.pop();
    if (!g) { toast(redo ? 'Nothing to redo.' : 'Nothing to undo.'); return; }
    D.histBusy = true; let caret = null; const inv = [];
    try { for (let k = g.e.length - 1; k >= 0; k--) { const r = invertEntry(g.e[k]); if (r.entry.del.length || r.entry.ins.length) inv.push(r.entry); if (r.caret != null) caret = r.caret; } }
    finally { D.histBusy = false; }
    if (inv.length) to.push({t: 0, e: inv}); else { updUndoBtns(); return undo(redo); }   // nothing of it was left (somebody removed it already): go on to the step before
    numSoon(false); schedule(); ta.value = R.B.text; autosize(ta); if (caret != null && ta.rich) { const k = ta.mathAt(caret); if (k && caret > k.f) caret = k.t; }      // not inside a formula: it would show how it is written
    if (caret != null) ta.setSelectionRange(caret, caret); ta.focus({preventScroll: true});
    paintSide(); remoteSoon(); updUndoBtns(); D.sel = selection();
  }
  function rebuild(upto) { const R = D.R; R.F = (upto == null && grow(R.F, R.ops)) || build(R.ops, upto); R.B = viewOf(R.F); R.max = Math.max(R.max || 0, maxCtr(R.ops)); if (D.auth) paintMirror(); }
  // a change to the whole text (all the tabs): grant and journal sections, restoring a version, adding or moving tabs
  function editFull(next, pasted) { const R = D.R; R.B = R.F; const ok = editTo(next, pasted); if (!ok) R.B = viewOf(R.F); return ok; }

  /* ------------------------------------------------------------- talking to the server */
  const setStatus = s => { D.status = s; const el = $('#dx-status', D.host); if (el) { el.textContent = {saved: 'Saved', saving: 'Saving…', offline: 'Not saved yet, retrying…', read: 'Read only'}[s] || ''; el.className = 'dx-status ' + s; } };
  // the words reach the others late (live.py says so): it is written next to "Saved" for as long as it lasts. Typing never waits for any of this
  function late(x) {
    const now = Date.now(); if (x) { D.lateX = x; D.lateT = now; } else if (D.lateX && now - D.lateT > 3000) D.lateX = null;      // (it does not come and go)
    const el = $('#dx-late', D.host), y = D.lateX; if (!el) return; el.hidden = !y; if (!y) return;
    const s = y.s < 60 ? `${y.s < 10 ? y.s : 5 * Math.round(y.s / 5)} s` : `${Math.round(y.s / 60)} min`, why = {off: 'No internet', limit: 'GitHub is busy', net: 'Slow internet'}[y.why] || 'Slow sync', t = `${why}: live sync ${y.why === 'off' ? 'paused' : `about ${s} late`}`;
    if (el._t === t) return; el._t = t; $('span', el).textContent = t;
    el.title = (y.why === 'off' ? 'The others will see your latest words, and you theirs, when the connection is back.' : y.why === 'limit' ? `GitHub, which brings the words from one computer to the other, accepts fewer changes at the moment: the others see yours about ${s} after you write them. It gets faster by itself.` : `The connection is slow: the others see your words about ${s} after you write them.`) + ' Your text is saved on this computer, and you can keep writing as usual.';
  }
  function schedule() {
    setStatus('saving'); clearTimeout(D.flushT);
    const wait = D.R ? activeAuthors() : [], far = wait.some(a => !Direct.linked(a));      // somebody who gets the words through GitHub: sooner
    D.flushT = setTimeout(flush, far ? 250 : 1000);
    if (!D.firstEdit) D.firstEdit = Date.now();
    if (Date.now() - D.firstEdit > (far ? 1200 : 4000)) { clearTimeout(D.flushT); flush(); }
    sendSoon();
  }
  async function flush() {
    const R = D.R; if (!R || D.flushing) return;
    const log = R.ops[R.ok] || []; if (log.length <= R.sent) { setStatus('saved'); return; }
    D.flushing = true; D.firstEdit = 0;
    const sendTo = log.length, from = R.sent, payload = JSON.parse(JSON.stringify(log.slice(from))); R.fl = sendTo;
    try {
      const r = await api(`${base()}/${q(D.id)}/ops`, {method: 'POST', body: {from, ops: payload}});
      R.sent = Math.max(R.sent, sendTo); R.have[R.ok] = r.n; D.resend = 0;
      D.flushing = false;
      if ((R.ops[R.ok] || []).length > R.sent) { schedule(); } else setStatus('saved');
    } catch (err) {
      D.flushing = false;
      if (err.data && typeof err.data.n === 'number') {
        const n = err.data.n;
        if (n >= from && n <= log.length && n !== from) { R.sent = n; R.have[R.ok] = n; flush(); return; }  // the answer got lost: they are stored
        if (n < from && (D.resend || 0) < 3) {   // the group's copy is shorter than ours (an older state came back): our whole log is still here, so write it again instead of losing it
          D.resend = (D.resend || 0) + 1; R.sent = n; R.have[R.ok] = n; flush(); return;
        }
        toast(`Your copy of this document was out of date, so it has been reloaded. The last few seconds of typing may need to be written again.${err.message ? ' (' + err.message + ')' : ''}`, 'error', 9000);
        await openDoc(D.id, {keep: true}); return;
      }
      setStatus('offline'); clearTimeout(D.flushT); D.flushT = setTimeout(flush, 5000);
    }
  }

  function absorb(r) {
    const R = D.R; let changed = false;
    for (const [a, o] of Object.entries(r.ops || {})) {
      if (a === R.ok) { if (o.n > (R.ops[a] || []).length) { R.ops[a] = (R.ops[a] || []).slice(0, o.from).concat(o.ops); R.sent = R.ops[a].length; changed = true; } R.have[a] = Math.max(R.have[a] || 0, o.n); continue; }
      if (o.ops.length) {      // what the group's copy says is final; what came directly after it stays
        const F = R.full[a] || []; R.have[a] = o.n;
        arrived(a, F.slice(0, o.from).concat(o.ops, F.length > o.n ? F.slice(o.n) : []), 1100);
      }
    }
    const ck = x => JSON.stringify([x.refstyle, (x.papers || []).map(p => [p.label, p.cite, p.title])]), sameCites = ck(R) === ck(r);
    R.title = r.title; R.arch = r.arch; R.gone = r.gone; R.canDelete = r.can_delete;
    { const keep = new Map(), dels = new Set();      // the suggestions I am typing right now are newer than what the server sent
      for (const [id, qq] of D.sq) { if (qq.del) dels.add(id); else if (qq.dirty || !qq.created) { const c = (R.comments || []).find(x => x.id === id); if (c) keep.set(id, c); } }
      const out = r.comments.filter(c => !dels.has(c.id)).map(c => keep.get(c.id) || c);
      keep.forEach((c, id) => { if (!r.comments.some(x => x.id === id)) out.push(c); });
      R.comments = out; overlay(); }
    R.pres = (r.pres || []).map(p => withCur(p)); R.left = r.left || []; R.v = r.v; R.snaps = r.snaps; R.images = r.images || []; for (const i of R.images) ASPECT.set(i.id, i.r); R.papers = r.papers; R.kind = r.kind; R.people = r.people; D.can = r.can_write;
    refListSoon();      // a detail corrected in the library changes only the list
    if (!sameCites) { const ta = $('#dx-text', D.host); if (ta?.rich) setTimeout(() => { if (ta.isConnected && !D.composing) ta.repaint(); }, 0); if (D.side === 'cite' && D.host) setTimeout(() => { if (D.R !== R) return; D.refsKey = null; if ((D.cq || '').trim()) findPapers(); paintSideSoon(); refsSoon(); }, 0); }
    if (JSON.stringify(R.refstyle || null) !== JSON.stringify(r.refstyle || null)) { R.refstyle = r.refstyle; changed = true; D.subKey = null; }
    if (r.sub && JSON.stringify(R.sub || null) !== JSON.stringify(r.sub)) { R.sub = r.sub; if (!D.sdDirty) D.sd = null; }
    if (r.lay && !layWait && JSON.stringify(R.lay || {}) !== JSON.stringify(r.lay)) { R.lay = r.lay; changed = true; setTimeout(() => { if (D.R === R && D.host) tblTools(); }, 0); }
    if (r.credit) R.credit = r.credit;
    return changed;
  }
  /* ---- letter by letter. What the others write is in R.full (the group's copy, and after it what came directly from them and is not in it yet);
     R.ops, what the text is made of, follows it a few letters at a time, so that also a line that GitHub brought in one go is seen being written.
     R.shown[a] = {i, n}: the first i operations are on the screen, and n steps of the next one. */
  const opSize = op => op.k === 'i' ? op.t.length : op.r.length;
  function opPart(op, n) {
    if (op.k === 'd') return {...op, r: op.r.slice(0, n)};
    if (/[\ud800-\udbff]/.test(op.t[n - 1])) n--;      // never half of an emoji
    return n > 0 ? {...op, t: op.t.slice(0, n)} : null;
  }
  function arrived(a, list, ms) {
    const R = D.R, was = R.full[a] || [], s = R.shown[a] || (R.shown[a] = {i: 0, n: 0, end: 0}), last = was[s.i - 1], now = list[s.i - 1];
    if (last && now && !s.n && opSize(now) > opSize(last)) { s.i--; s.n = opSize(last); }      // the operation being typed has grown
    if (s.i > list.length) { s.i = list.length; s.n = 0; }
    R.full[a] = list; let left = -s.n; for (let i = s.i; i < list.length; i++) left += opSize(list[i]);
    s.new = true; s.end = left > 400 || document.visibilityState !== 'visible' ? 0 : performance.now() + Math.min(ms, left * 35); play();
  }
  let playT = 0;
  function play() { if (!playT && D.R && !D.composing) playT = setTimeout(playStep, 0); }
  function playStep() {
    playT = 0; const R = D.R; if (!R || D.composing) return;      // (it goes on when the character is there)
    const t0 = performance.now(), gap = D.playGap || 33; let more = false, any = false;
    for (const [a, s] of Object.entries(R.shown)) {
      const F = R.full[a]; if (!F || !(s.new || s.i < F.length)) continue; s.new = false; any = true;
      let left = -s.n; for (let i = s.i; i < F.length; i++) left += opSize(F[i]);
      let k = s.end <= t0 ? left : Math.min(left, Math.ceil(left * Math.min(1, gap / (s.end - t0)))); const from = s.i;
      while (s.i < F.length) { const n = opSize(F[s.i]) - s.n; if (k < n) { s.n += k; break; } k -= n; s.i++; s.n = 0; }
      const part = s.n && s.i < F.length ? opPart(F[s.i], s.n) : null, out = F.slice(0, s.i); if (part) out.push(part); R.ops[a] = out;
      if (s.i < F.length) more = true;
      if (au(a) !== R.me) for (const op of out.slice(from)) {
        const f = (D.fresh || (D.fresh = [])).find(f => f.a === a && f.op.c === op.c);
        if (!f) D.fresh.push({a, op, t: Date.now()}); else if (opSize(f.op) !== opSize(op)) { f.op = op; f.t = Date.now(); }
      }
    }
    if (!any) return;
    applyRemote(true);
    // a very long document, or a page that must be drawn again as a whole: fewer, larger steps
    const cost = performance.now() - t0; D.playGap = Math.max(edMode() ? 33 : 400, Math.min(600, cost * 2.5));
    if (cost > 8 && Date.now() - (D.typedAt || 0) < 700) D.playGap = Math.max(D.playGap, Math.min(1000, cost * 8));      // while I type, my letters come first: theirs arrive in fewer steps
    if (more) playT = setTimeout(playStep, D.playGap);
  }

  /* ---- the direct line with those who have this document open (direct.js). hi: what I have of yours; o: what I write (from operation f; the first s
     are finished, the last one may still grow); c: my cursor; s: the suggestions I am writing. Everybody speaks only for themselves. */
  D.lines = new Map(); D.rsug = new Map();      // person -> {from: the operations they already have (null: not known yet), cur, at…}; their suggestions being written
  const idOk = x => Array.isArray(x) && x.length === 2 && Number.isInteger(x[0]) && x[0] >= 0 && typeof x[1] === 'string' && x[1].length < 60;
  const opOk = op => !!op && typeof op === 'object' && Number.isInteger(op.c) && op.c > 0 && op.c < 1e10 && (op.k === 'i' ? typeof op.t === 'string' && !!op.t && op.t.length <= 40000 && (op.a == null || idOk(op.a))
    : op.k === 'd' && Array.isArray(op.r) && op.r.length > 0 && op.r.length <= 400 && op.r.every(x => Array.isArray(x) && x.length === 3 && idOk(x.slice(0, 2)) && Number.isInteger(x[2]) && x[2] > 0 && x[2] <= 2e6));
  const opIn = op => op.k === 'i' ? {k: 'i', c: op.c, a: op.a ? [op.a[0], op.a[1]] : null, t: clean(op.t), at: String(op.at || '').slice(0, 30), ...(op.p ? {p: 1} : {})} : {k: 'd', c: op.c, r: op.r.map(x => x.slice()), at: String(op.at || '').slice(0, 30)};
  const withCur = p => { const l = D.lines.get(p.k); return l?.cur && Direct.linked(p.k) && String(l.cur.at) >= String(p.at || '') ? {...p, a: l.cur.a, at: l.cur.at} : p; };
  const hello = k => { const l = D.lines.get(k); if (l && D.R) { l.hi = Date.now(); Direct.send(k, {t: 'hi', d: D.id, n: (D.R.have[k] || 0)}); } };
  let sayT = 0; const sendSoon = () => { if (!sayT && D.lines.size) sayT = setTimeout(sayNow, 25); };
  const curNow = () => { const h = here(); return h ? {a: h.a, at: h.at} : null; };
  function sayNow() {
    sayT = 0; const R = D.R; if (!R || !D.lines.size) return;
    const log = R.ops[R.ok] || [], done = Math.max(R.sent, Math.min(R.fl || 0, log.length)), c = curNow();
    for (const [k, l] of D.lines) {
      if (l.from == null) continue; let f = Math.min(l.from, log.length), ok = true;
      while (ok && f < log.length) {      // in pieces, when it is a lot
        let e = f, n = 0; while (e < log.length && (e === f || n + opSize(log[e]) < 40000) && e - f < 1500) n += log[e].k === 'i' ? log[e].t.length + 60 : 60 + log[e].r.length * 40, e++;
        const s = Math.min(e, done); ok = Direct.send(k, {t: 'o', d: D.id, f, s, o: log.slice(f, e), c}); if (ok) { l.from = Math.max(f, s); f = e; }
      }
      l.said = JSON.stringify(c);
    }
  }
  function sayRsug(id) { if (!D.lines.size) return; (D.sugSay || (D.sugSay = new Set())).add(id); if (!D.sugSayT) D.sugSayT = setTimeout(() => {
    D.sugSayT = 0; const ids = [...D.sugSay]; D.sugSay.clear(); if (!D.R) return;
    const L = ids.slice(0, 40).map(id => { const c = sugOf(id); return c && c.rep != null ? {id, rep: c.rep, ins: !!c.ins, anchor: c.anchor, quote: c.quote || '', created: c.created} : {id, del: 1}; });
    for (const k of D.lines.keys()) Direct.send(k, {t: 's', d: D.id, l: L, at: nowIso()});
  }, 40); }
  // the suggestions that somebody is writing, over what the group's copy says of them (until it says the same)
  function overlay() {
    const R = D.R; if (!R || !D.rsug.size) return;
    for (const [id, x] of D.rsug) {
      const c = R.comments.find(y => y.id === id);
      if (Date.now() - x.t > 60000 || (c && (au(c.by) !== au(x.k) || c.state !== 'open' || c.at > x.at)) || D.sq.has(id)) { D.rsug.delete(id); continue; }
      if (x.del) { if (c) R.comments = R.comments.filter(y => y.id !== id); }
      else if (c) Object.assign(c, {rep: x.rep, ins: x.ins, anchor: x.anchor, quote: x.quote});
      else R.comments.push({id, body: '', by: au(x.k), name: peopleName(x.k), mine: au(x.k) === R.me, created: x.created, at: x.at, parent: null, state: 'open', rep: x.rep, ins: x.ins, anchor: x.anchor, quote: x.quote});
    }
  }
  // what came directly is stored here too, once it is finished: GitHub brings it again later
  function keepSoon(k) { const l = D.lines.get(k); if (l && !l.keepT) l.keepT = setTimeout(() => { l.keepT = 0; keepNow(k, l); }, 800); }
  async function keepNow(k, l) {
    const R = D.R, F = R?.full[k]; if (!F || D.lines.get(k) !== l) return; const from = R.have[k] || 0, to = Math.min(l.done || 0, F.length, from + 1500); if (to <= from) return;
    try {
      const r = await api(`${base()}/${q(D.id)}/peer`, {method: 'POST', body: {key: k, from, ops: F.slice(from, to)}}); if (D.R !== R) return;
      R.have[k] = Math.max(R.have[k] || 0, Math.min(r.n, to)); if (R.v === r.v0 && r.v === r.v0 + 1) R.v = r.v;      // that change is the one I made: nothing to ask for
      if (r.n >= to && (l.done || 0) > to) keepSoon(k);
    } catch (err) { /* GitHub will bring it */ }
  }
  function heard(k, m, p) {
    const R = D.R, l = D.lines.get(k); if (!R || !l || m.d !== D.id || R.gone) return;
    if (m.t === 'hi') { if (Number.isInteger(m.n) && m.n >= 0) { l.from = m.n; if (D.can) { sayNow(); for (const c of mineSug()) if (D.sq.get(c.id)?.dirty) sayRsug(c.id); } } return; }
    if (m.c && (m.c.a == null || idOk(m.c.a)) && typeof m.c.at === 'string') {
      l.cur = {a: m.c.a || null, at: m.c.at.slice(0, 30)}; const i = R.pres.findIndex(x => x.k === k), P = {n: p.name, reader: !!p.reader, ...(R.pres[i] || {}), k, on: true, ...l.cur};
      if (i < 0) R.pres.push(P); else R.pres[i] = P; if (m.t === 'c') remoteSoon();
    }
    if (p.reader) return;                 // who only reads changes nothing
    if (m.t === 'o' && Array.isArray(m.o) && Number.isInteger(m.f) && m.f >= 0 && m.o.length <= 2000 && m.o.every(opOk)) {
      const F = R.full[k] || [], have = R.have[k] || 0;
      if (m.f > F.length) { if (Date.now() - (l.hi || 0) > 1000) hello(k); return; }      // something before it is missing: again from what I have
      if (m.f + m.o.length <= have) return;
      const at = Math.max(m.f, have); arrived(k, F.slice(0, at).concat(m.o.slice(at - m.f).map(opIn)), 130);
      if (Number.isInteger(m.s)) { l.done = Math.max(l.done || 0, Math.min(m.s, R.full[k].length)); if (l.done > have) keepSoon(k); }
    } else if (m.t === 's' && Array.isArray(m.l)) {
      for (const x of m.l.slice(0, 40)) {
        if (!x || !/^[0-9a-f]{16}$/.test(x.id) || (!x.del && !(typeof x.rep === 'string' && x.rep.length <= 20000 && (x.anchor == null || (Array.isArray(x.anchor) && x.anchor.length === 2 && x.anchor.every(idOk)))))) continue;
        D.rsug.set(x.id, {k, t: Date.now(), at: String(m.at || '').slice(0, 30), del: !!x.del, rep: x.del ? '' : clean(x.rep), ins: !!x.ins, anchor: x.anchor || null, quote: String(x.quote || '').slice(0, 400), created: String(x.created || '').slice(0, 30)});
      }
      if (D.sugPaint) return; D.sugPaint = requestAnimationFrame(() => { D.sugPaint = 0; if (!D.R) return; overlay(); if (edMode() && !sugRich()) { remoteSoon(); sideLazy(); } else if (sugRich()) applyRemote(true); else { clearTimeout(D.sugPageT); D.sugPageT = setTimeout(() => D.R && applyRemote(true), 300); } });
    }
  }
  Direct.handle({open: k => { D.lines.set(k, {from: null, cur: null, done: 0}); hello(k); if (D.R) paintNow(); }, close: k => { D.lines.delete(k); if (D.R && D.host) { schedLeft(); paintNow(); } }, msg: heard});
  const schedLeft = () => { if ((D.R.ops[D.R.ok] || []).length > D.R.sent) schedule(); };      // the line fell: what they may have missed goes the other way
  setInterval(() => {      // the cursor, when it moves without writing
    if (!D.lines.size || !D.R || document.visibilityState !== 'visible') return; const c = curNow(), j = JSON.stringify(c); if (!c) return;
    for (const [k, l] of D.lines) if (l.from != null && l.said !== j && Direct.send(k, {t: 'c', d: D.id, c})) l.said = j;
  }, 150);
  async function setRefStyle(id) {
    try { await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {style: id}}); await pull(); D.view = null; paint(); }
    catch (err) { toast(err.message, 'error'); }
  }
  async function pull() {
    if (!D.R || !D.host || !document.body.contains(D.host)) return stopPoll();
    if (D.pulling) { D.pullMore = true; return; }        // one at a time; what arrives meanwhile is asked for right after
    D.pulling = true;
    try { do { D.pullMore = false; await pullOnce(); } while (D.pullMore && D.R); } finally { D.pulling = false; }
  }
  async function pullOnce() {
    try {
      const r = await api(`${base()}/${q(D.id)}/sync`, {method: 'POST', body: {have: D.R.have}});
      if (!D.R || r.id !== D.id) return;
      const changed = absorb(r);
      if (changed) applyRemote(); else paintNow();
      if (r.sync_error) $('#dx-net', D.host)?.setAttribute('title', r.sync_error);
    } catch (err) { /* offline: try again later */ }
  }
  // Live tells when there is something new (see live.js), usually within a second or two of its arrival; this is the slower round that also keeps the group up to date
  function news(v) { if (D.R && !D.R.gone && v !== D.R.v) pull(); }
  // what this window shows: the document and the character my cursor is after (null: no document on the screen)
  function here() {
    const R = D.R; if (!R || !D.id || R.gone || !D.host || !document.body.contains(D.host) || D.host.offsetParent === null) return null;
    if (!D.view && R.B) {
      const B = R.B, S = edMode() ? selection() : null; let a = null;
      if (S && S.a > 0 && S.a <= B.vis.length) a = [B.vis[S.a - 1].c, B.vis[S.a - 1].a]; else if (B.head) a = B.head;
      const key = D.id + JSON.stringify(a); if (key !== D.hereKey) { D.hereKey = key; D.hereA = a; D.hereAt = nowIso(); }
    }
    return {sid: D.sid, did: D.id, a: D.hereA || null, at: D.hereAt || nowIso()};
  }
  function startPoll() {
    stopPoll(); D.pollOn = true;
    const tick = async () => {
      if (!D.pollOn) return;
      if (document.visibilityState === 'visible' && D.host && D.host.offsetParent !== null && D.R && !D.R.gone) { presSend(); await pull(); }
      if (!D.pollOn) return;
      D.poll = setTimeout(tick, document.visibilityState !== 'visible' ? 30000 : D.R && (activeAuthors().length || document.body.classList.contains('ref-open')) ? 2500 : 7000);
    };
    D.poll = setTimeout(tick, 3500);
    D.onvis = () => { if (document.visibilityState === 'visible' && D.R && !D.R.gone) pull(); };
    document.addEventListener('visibilitychange', D.onvis);
  }
  function stopPoll() { D.pollOn = false; clearTimeout(D.poll); D.poll = null; if (D.onvis) document.removeEventListener('visibilitychange', D.onvis); D.onvis = null; }

  /* ------------------------------------------------------------- list of documents */
  async function loadList() {
    try { const r = await api(base()); D.list = r.docs; D.can = r.can_write; }
    catch (err) { D.list = []; toast(err.message, 'error'); }
  }
  function cardHtml(d) {
    return `<div class="dx-cardw">${d.can_delete && D.can ? `<button class="dx-cdel" data-dx-del="${esc(d.id)}" title="Delete document" aria-label="Delete document">${ic('trash')}</button>` : ''}<button class="dx-card" data-dx-open="${esc(d.id)}">
          <span class="dx-card-t">${esc(d.title)}</span>
          <span class="dx-card-m">${num(d.words)} word${d.words === 1 ? '' : 's'}${d.updated ? ` · edited ${esc(ago(d.updated))}` : ''}</span>
          <span class="dx-card-f"><span class="dx-who">${(d.authors.length ? d.authors : [d.by_name]).slice(0, 5).map(n => av(n, n, 20)).join('')}</span>
            ${typeof Live !== 'undefined' ? Live.stack(D.sid, d.id, 20) : ''}${d.open ? `<span class="dx-badge" title="Open comments and suggestions">${ic('chat')}${d.open}</span>` : ''}</span></button></div>`;
  }
  function listHtml() {
    const all = D.list || [], live = all.filter(d => !d.gone), gone = all.filter(d => d.gone);
    const shown = live.filter(d => D.showArch ? d.arch : !d.arch), nArch = live.filter(d => d.arch).length;
    return `<div class="dx-list">
      <div class="dx-lhead"><div><h3>Documents</h3><p class="muted small">Write together: everyone types at the same time and nothing is overwritten. Comment, suggest changes, cite the group's papers, export to Word.</p></div><span class="grow"></span>
        ${nArch ? `<button class="btn small" data-dx="toggle-arch">${D.showArch ? 'Back to documents' : `Archived (${nArch})`}</button>` : ''}
        ${D.can ? `<button class="btn primary" data-dx="new">${ic('plus')}New document</button>` : ''}</div>
      ${shown.length ? `<div class="dx-cards">${shown.map(cardHtml).join('')}</div>`
        : `<div class="lab-empty"><div class="big">${ic('file', 30)}</div><h3>${D.showArch ? 'Nothing archived' : 'No documents yet'}</h3>
            <p class="muted">${D.can ? 'Start a manuscript, a grant proposal, meeting minutes or a literature review. Everyone in the group can write in it, at the same time.' : 'The editors of this group have not written a document yet.'}</p></div>`}
      ${gone.length && !D.showArch ? `<h4 class="dx-h dx-goneh">Deleted from the group, still on your computer</h4><p class="muted small">These documents are no longer shared or updated. Export what you need, then remove them from this computer.</p>
        <div class="dx-cards">${gone.map(d => `<div class="dx-card gone"><button class="dx-gopen" data-dx-open="${esc(d.id)}"><span class="dx-card-t">${esc(d.title)}</span><span class="dx-card-m">${num(d.words)} words · deleted by ${esc(d.by_name)}</span></button>
          <button class="btn small" data-dx-purge="${esc(d.id)}">${ic('trash')}Remove from this computer</button></div>`).join('')}</div>` : ''}
      ${D.can ? '' : '<p class="muted small">You are a reader of this group: you can read and export documents, not write.</p>'}
    </div>`;
  }
  const TEMPLATES = {
    blank: '',
    paper: '# Title\n\n## Abstract\n\n## Introduction\n\n## Methods\n\n## Results\n\n## Discussion\n\n## References\n',
    review: '# Title\n\n## Why this review\n\n## What we looked for\n\n## What the papers say\n\n## Gaps and open questions\n\n## Next steps\n',
    minutes: '# Meeting minutes\n\n**Date:** \n**Present:** \n\n## Agenda\n\n- \n\n## Decisions\n\n- \n\n## To do\n\n- [ ] \n',
    grant: '# Title\n\n## Aims\n\n## Background\n\n## Approach\n\n## Timeline\n\n## Team and resources\n',
  };
  function newDialog() {
    const m = modal(`<h3>New document</h3>
      <label class="fld"><span>Title</span><input class="input" id="dx-nt" maxlength="150" placeholder="e.g. Manuscript: effects of X on Y"></label>
      <label class="fld"><span>Who can see it</span><select class="input" id="dx-nwho"><option value="${esc(D.sid)}">This group</option></select></label>
      <label class="fld"><span>Start from</span><select class="input" id="dx-ntpl"><option value="blank">Empty page</option><option value="ms">Scientific manuscript for a journal…</option><option value="paper">Research paper (Abstract … References)</option>
        <option value="gr">Grant proposal for a funding scheme (MSCA, ERC, Horizon Europe, NSF, NIH…)…</option><option value="review">Literature review</option><option value="minutes">Meeting minutes</option></select></label>
      <div id="dx-gr" hidden>
        <label class="fld"><span>Funding scheme</span><select class="input" id="dx-gsel"></select></label>
        <label class="fld"><span>Start from <small class="muted">(optional)</small></span><span class="dx-row"><input type="file" id="dx-gfile" accept=".docx,.dotx,.pdf,.odt,.txt,.md"><small class="muted">an existing draft (Word, PDF, OpenDocument, text): its text is put under the scheme’s headings</small></span></label>
        <label class="dx-mopt"><input type="checkbox" id="dx-gopt" checked> Also add the sections that are only recommended or needed in some cases</label>
        <label class="dx-mopt" id="dx-gtabsl" hidden><input type="checkbox" id="dx-gtabs" checked> <span>One tab for each part <span class="muted small" id="dx-gtabsn"></span><br><small class="muted">Each part on its own page of the document; Word and PDF put them together, each part on a new page.</small></span></label>
        <div id="dx-gplan" class="dx-mplan"></div>
      </div>
      <div id="dx-ms" hidden>
        <label class="fld"><span>Type of paper</span><select class="input" id="dx-mtype"><option value="">Not sure yet (empty page)</option></select></label>
        <label class="fld"><span>Journal <small class="muted">(optional)</small></span><input class="input" id="dx-mj" list="dx-mjl" placeholder="e.g. Nature Communications, PLOS ONE, eLife" autocomplete="off"><datalist id="dx-mjl"></datalist></label>
        <label class="fld"><span>Layout of</span><select class="input" id="dx-mstyle"><option value="">Standard layout (no journal)</option></select></label>
        <label class="dx-mopt"><input type="checkbox" id="dx-mopt"> Also add the optional sections</label>
        <div id="dx-mplan" class="dx-mplan"></div>
      </div>
      <p class="muted small" id="dx-nwhy">Everyone in the group can read and edit it. Nothing leaves the group: the text travels like the rest of the group's data.</p>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="dx-ncreate">Create</button></div>`);
    setTimeout(() => $('#dx-nt', m.el).focus(), 40);
    // where the document lives: a group (everybody in it reads and writes) or only me (a group of one, “My writing”)
    let groups = [];
    const whyWho = () => {
      const v = $('#dx-nwho', m.el).value, g = groups.find(x => x.id === v);
      $('#dx-nwhy', m.el).textContent = v === '__me' ? 'Private: only you can see it. PaperShelf keeps it in “My writing”, a group with you as its only member; you can invite someone later if you want.'
        : g && g.members <= 1 ? `Private: only you can see it (you are the only member of “${g.name}”). If you invite someone to this group later, they will see it too.`
        : `Everyone in “${g ? g.name : 'the group'}”${g ? ` (${g.members} members)` : ''} can read and edit it. Nothing leaves the group: the text travels like the rest of the group's data.`;
    };
    api('/api/docs/recent').then(r => {
      groups = (r.groups || []).filter(x => x.can_write && x.kind !== 'doc'); const solo = groups.some(x => x.members <= 1);
      const sel = $('#dx-nwho', m.el); if (!sel) return;
      sel.innerHTML = groups.sort((a, b) => (a.members <= 1) - (b.members <= 1)).map(x => `<option value="${esc(x.id)}" ${x.id === D.sid ? 'selected' : ''}>${x.members <= 1 ? 'Only me' + (x.name !== 'My writing' ? ` (${esc(x.name)})` : '') : `${esc(x.name)} (${x.members} members)`}</option>`).join('') + (solo ? '' : '<option value="__me">Only me (private)</option>');
      whyWho();
    }).catch(() => {});
    $('#dx-nwho', m.el).onchange = whyWho;
    const ms = () => $('#dx-ntpl', m.el).value === 'ms', gr = () => $('#dx-ntpl', m.el).value === 'gr';
    const gplan = async () => {
      const box = $('#dx-gplan', m.el);
      try {
        const r = await api('/api/grants/plan?scheme=' + encodeURIComponent($('#dx-gsel', m.el).value));
        const pn = [...new Set(r.sections.map(x => x.part).filter(Boolean))];
        $('#dx-gtabsl', m.el).hidden = pn.length < 2; $('#dx-gtabsn', m.el).textContent = pn.length > 1 ? `(${pn.length} tabs)` : '';
        const lim = r.parts.filter(p => p.pages).map(p => `${esc(p.name)}: ${p.pages} page${p.pages > 1 ? 's' : ''}`).join(' · ');
        box.innerHTML = `<b>${esc(r.name)}</b>${r.funder ? ` <small class="muted">${esc(r.funder)}</small>` : ''}
          <ol class="dx-mseq dx-gseq">${r.sections.map(x => `<li class="${x.req === 'required' ? '' : 'dx-optsec'} dx-gl${x.lvl}">${esc(x.title)}${x.req === 'required' ? '' : ' <small class="muted">' + (x.req === 'optional' ? 'only if needed' : 'recommended') + '</small>'}${x.pages ? ` <small class="muted">· about ${x.pages} p.</small>` : ''}</li>`).join('')}</ol>
          ${lim ? `<p class="small"><b>Page limits</b>: ${lim}</p>` : ''}<p class="small">${esc(r.format.text)}.</p>
          ${r.deadline ? `<p class="small dx-free">${esc(r.deadline)}</p>` : ''}
          ${r.links.length ? `<p class="small">Official: ${r.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join(' · ')}</p>` : ''}
          <p class="muted small">As stated in the official templates checked in ${esc(r.checked)}: compare with your call before you submit.</p>`;
      } catch { box.innerHTML = ''; }
    };
    const plan = async () => {
      const box = $('#dx-mplan', m.el), st = $('#dx-mstyle', m.el).value, ty = $('#dx-mtype', m.el).value, keep = ty;
      try {
        const jn = $('#dx-mj', m.el).value.trim(), r = await api('/api/submission/plan?style=' + encodeURIComponent(st) + '&type=' + encodeURIComponent(ty) + '&journal=' + encodeURIComponent(jn));
        const sel = $('#dx-mtype', m.el); sel.innerHTML = '<option value="">Not sure yet (empty page)</option>' + r.types.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join(''); sel.value = r.types.some(x => x.id === keep) ? keep : (keep ? '' : '');
        if (!sel.value) { box.innerHTML = '<p class="muted small">Choose the type of paper to see its sections. “Not sure yet” gives an empty page; you can choose the type later in the <b>Submit</b> tab.</p>'; return; }
        box.innerHTML = `<b>${esc(r.name)}${st ? '' : ' – standard layout'}</b><ol class="dx-mseq">${r.sections.map(s => `<li class="${s.req === 'required' ? '' : 'dx-optsec'}">${esc(s.title)}${s.req === 'required' ? '' : ' <small class="muted">optional</small>'}${s.words ? ` <small class="muted">· up to ${s.words} words</small>` : ''}</li>`).join('')}</ol>
          ${r.free ? `<p class="small dx-free">${esc(r.free)}</p>` : (st ? '<p class="muted small">Whether a first submission may be in free format is not recorded here: check the instructions.</p>' : '')}
          ${r.links.length ? `<p class="small">Official instructions: ${r.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join(' · ')}</p>` : ''}
          ${jn ? `<p class="small">${searchLink(jn)}</p>` : ''}
          ${r.limits && (r.limits.words || r.limits.figures) ? `<p class="small">Typical limits: ${[r.limits.words ? r.limits.words.toLocaleString() + ' words' : '', r.limits.figures ? r.limits.figures + ' figures' : ''].filter(Boolean).join(', ')} (type them in <b>Length</b> to track them).</p>` : ''}
          <p class="muted small">Typical requirements of this journal family and paper type, not the exact instructions: check the official page before you submit.</p>`;
      } catch { box.innerHTML = ''; }
    };
    const sync = async () => {
      $('#dx-ms', m.el).hidden = !ms(); $('#dx-gr', m.el).hidden = !gr();
      if (gr()) { await grantSchemes(); const g = $('#dx-gsel', m.el); if (!g.options.length) g.innerHTML = schemeOptions('msca-pf'); gplan(); }
      if (ms()) {
        if (!D.styles) { try { D.styles = (await api('/api/ref-styles')).styles || []; } catch { D.styles = []; } }
        const s = $('#dx-mstyle', m.el); if (s.options.length < 2) s.innerHTML += (D.styles || []).map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('');
        plan();
      }
    };
    $('#dx-ntpl', m.el).onchange = sync; $('#dx-gsel', m.el).onchange = gplan; $('#dx-mtype', m.el).onchange = plan; $('#dx-mstyle', m.el).onchange = () => { $('#dx-mj', m.el).dataset.guess = ''; plan(); };
    $('#dx-mj', m.el).oninput = async e => {
      const v = e.target.value.trim(); clearTimeout(m.pt); m.pt = setTimeout(plan, 500); if (v.length < 3) return;
      try { const r = await api('/api/ref-styles?journal=' + encodeURIComponent(v)); $('#dx-mjl', m.el).innerHTML = r.journals.map(x => `<option value="${esc(x.journal)}">${esc(x.name)}</option>`).join(''); if (r.guess) { $('#dx-mstyle', m.el).value = r.guess; plan(); } } catch { /* ignore */ }
    };
    const go = async () => {
      const b = $('#dx-ncreate', m.el); setBusy(b, true, 'Creating…');
      try {
        const title = $('#dx-nt', m.el).value.trim() || 'Untitled document', body = {title, text: TEMPLATES[$('#dx-ntpl', m.el).value] || ''};
        if (gr()) {
          const sc = $('#dx-gsel', m.el).value, f = $('#dx-gfile', m.el).files[0];
          let text = `# ${title}\n`;
          if (f) {
            const fd = new FormData(); fd.append('file', f); fd.append('scheme', sc);
            const r = await api('/api/grants/import', {method: 'POST', form: fd}); text = r.text;
            if (!$('#dx-nt', m.el).value.trim()) body.title = (text.match(/^# (.+)$/m) || [])[1] || title; else text = text.replace(/^# .*$/m, `# ${title}`);
            toast(`${f.name}: ${r.found} of the ${r.total} sections recognised. Missing ones were added as empty headings.`, 'ok', 7000);
          }
          const t = await api('/api/grants', {method: 'POST', body: {text, scheme: sc, action: 'sections', required_only: !$('#dx-gopt', m.el).checked, tabs: !$('#dx-gtabsl', m.el).hidden && $('#dx-gtabs', m.el).checked}});
          body.text = t.text; body.grant = sc;
        }
        if (ms()) {
          const st = $('#dx-mstyle', m.el).value, ty = $('#dx-mtype', m.el).value;
          if (ty) { const t = await api('/api/submission', {method: 'POST', body: {text: `# ${title}\n`, style: st, action: 'sections', required_only: !$('#dx-mopt', m.el).checked, sub: {atype: ty, journal: $('#dx-mj', m.el).value.trim()}}}); body.text = t.text; body.atype = ty; }
          else body.text = '';
          body.journal = $('#dx-mj', m.el).value.trim();
          body.style = st;
        }
        let sid = $('#dx-nwho', m.el).value || D.sid;
        if (sid === '__me') { await Vault.before('Your documents'); const g = await api('/api/shares', {method: 'POST', body: {name: 'My writing'}}); sid = g.share.id; if (typeof loadLibrary === 'function') loadLibrary(); }
        const r = await api(`/api/shares/${q(sid)}/docs`, {method: 'POST', body});
        if (sid !== D.sid) { stopPoll(); D.sid = sid; D.id = null; D.R = null; D.can = true; }
        D.list = r.docs; m.close(); if (body.grant) D.side = 'grant'; await openDoc(r.id);
      } catch (err) { toast(err.message, 'error'); setBusy(b, false); }
    };
    $('#dx-ncreate', m.el).onclick = go; $('#dx-nt', m.el).onkeydown = e => { if (e.key === 'Enter') go(); };
  }

  /* ------------------------------------------------------------- the editor */
  async function openDoc(id, {keep = false} = {}) {
    if (D.ext.has(D.sid + '/' + id) && !D.standalone) { toast('This document is open in another window. Write there, or close that window first.'); return; }
    stopPoll(); clearTimeout(D.flushT); if (box && box.did !== id) closeBox(true);
    try {
      const r = await api(`${base()}/${q(id)}`);
      if (!keep || id !== D.id) { D.tab = null; D.tabAt = null; D.tabIn = null; D.tabState = {}; D.allTabs = false; D.cmOpen = new Set(); D.ed = null; D.edDraft = ''; }
      if (id !== D.id) { D.refsHtml = ''; D.refsKey = null; refsSeq++; Fd.close(false); }
      D.id = id; D.composing = false; D.late = false; D.rsug.clear(); D.gRes = null; D.gKey = null; D.gOpen = null; D.can = r.can_write; D.sq = new Map(); D.mode = keep ? D.mode : 'write'; D.view = null; D.selCm = null;
      D.hist = {undo: [], redo: []};
      D.R = {me: r.me, ok: r.ok || r.me, ops: {}, have: {}, full: {}, shown: {}, sent: 0, max: 0, B: null, title: r.title, arch: r.arch, gone: r.gone, canDelete: r.can_delete, byName: r.by_name, comments: [], snaps: [], papers: [], people: [], text0: ''};
      for (const [a, o] of Object.entries(r.ops)) { D.R.ops[a] = o.ops; D.R.have[a] = o.n; if (a !== D.R.ok) { D.R.full[a] = o.ops; D.R.shown[a] = {i: o.ops.length, n: 0, end: 0}; } }
      D.R.sent = (D.R.ops[D.R.ok] || []).length; absorb({...r, ops: {}}); rebuild();
      if (D.standalone) document.title = r.title + ' – PaperShelf';
      paint(); D.fresh = []; if (!r.gone) { startPoll(); setTimeout(pull, 600); for (const k of Direct.links()) if (D.lines.has(k)) hello(k); }
      if (!box) draftBack();
    } catch (err) { toast(err.message, 'error'); D.id = null; await loadList(); paintList(); }
  }
  function closeDoc() {
    chipsOff(); Fd.close(false);
    flushAll().finally(() => { stopPoll(); D.id = null; D.R = null; D.view = null; hideBubble(); closeBox(true); if (D.onBack) { const f = D.onBack; D.onBack = null; D.host = null; f(); return; } loadList().then(paintList); });
  }
  async function flushNow() { clearTimeout(D.flushT); for (let i = 0; i < 3 && D.R && ((D.R.ops[D.R.ok] || []).length > D.R.sent || D.flushing); i++) { if (!D.flushing) await flush(); else await new Promise(r => setTimeout(r, 300)); } }

  // writers get well-separated colours (the n-th writer: golden-angle steps around the colour wheel)
  const auHue = a => { a = String(a).split('~')[0]; const ids = [...new Set([...(D.R.people || []).map(p => p.id), ...Object.keys(D.R.ops).map(k => k.split('~')[0])])].sort(); const i = Math.max(0, ids.indexOf(a)); return Math.round((i * 137.508 + 150) % 360); };
  function au(a) { return String(a).split('~')[0]; }   // the person behind an operation log ('name~computer')
  function peopleName(a) { a = au(a); return (D.R.people.find(p => p.id === a) || {}).name || (D.R.pres || []).find(p => p.n && au(p.k) === a)?.n || a; }
  const presOf = a => (D.R.pres || []).find(p => p.k === a);
  function lastAt(a) {      // when somebody last wrote or moved the cursor (their own clock)
    const log = D.R.ops[a] || [], op = log[log.length - 1], p = presOf(a);
    return Math.max(op ? Date.parse(op.at) || 0 : 0, p ? Date.parse(p.at) || 0 : 0);
  }
  const typingNow = a => { const log = D.R.ops[a] || [], op = log[log.length - 1]; return !!op && Date.now() - Date.parse(op.at) < 10000; };
  function activeAuthors(ms = 150000) {
    const R = D.R, out = [];
    for (const a of new Set([...Object.keys(R.ops), ...(R.pres || []).map(p => p.k)])) {
      if (a === R.ok || au(a) === R.me) continue;
      if (presOf(a)?.on) { out.push(a); continue; }                       // the document is on their screen right now
      if ((R.pres || []).some(p => p.on && au(p.k) === au(a)) || ((R.left || []).includes(au(a)) && !typingNow(a))) continue;      // on another computer, or gone somewhere else
      const t = lastAt(a); if (t && Date.now() - t < ms) out.push(a);
    }
    return out;
  }
  // where somebody is (cursor) or wrote last: a visible index in the text
  function lastSpot(a, B = D.R.B) {
    const log = D.R.ops[a] || [], op = log[log.length - 1], p = presOf(a);
    if (p && p.reader) return null;                       // somebody who only reads has no cursor
    const behind = op && p?.a && !B.idx.has(p.a[0] + '|' + p.a[1]) && D.R.F.idx.get(p.a[0] + '|' + p.a[1]) == null;      // the cursor is after letters that are still being written here
    if (p && !behind && (!op || Date.parse(p.at) >= Date.parse(op.at))) return p.a ? (visAfter(B, p.a) ?? (B.tab ? null : 0)) : (B.head ? null : 0);   // in a tab: only when they are in that tab
    if (!op) return null;
    if (op.k === 'i') { const n = Array.from(op.t).length; return visAfter(B, [op.c + n - 1, a]); }
    return op.r.length ? visBefore(B, [op.r[0][0], op.r[0][1]]) : null;
  }
  function sectionAt(idx) {
    const B = D.R.B, head = B.text.slice(0, B.off[Math.min(idx, B.vis.length)]).split('\n').reverse().find(l => /^#{1,6}\s/.test(l));
    return head ? head.replace(/^#+\s*/, '').trim().slice(0, 40) : '';
  }
  /* ---- the menus of the toolbar. They open inside it, so their buttons work like the ones of the bar (data-fmt, data-al, data-tbl…) */
  const LIST_ICON = svgI('M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01');
  const DG_ICON = svgI('M4 4h7v5H4zM13 15h7v5h-7zM7.5 9v8.500H13');
  const IX_ICON = svgI('M4 6h10M4 12h7M4 18h10M19 6h1M16 12h4M19 18h1');
  const TAB_ICON = svgI('M4 8h16v11H4zM4 8V5h7v3');
  const TAB_TIP = 'Add a tab: a separate page of this document, for a section, a part of a proposal or someone&#39;s contribution, as in Google Docs. Word and PDF put the tabs together, each on a new page.';
  const tmBtn = (k, inner, title, cls = '', hidden = false) => `<span class="dx-tm" data-tmbox="${k}" ${hidden ? 'hidden' : ''}><button data-tm="${k}" class="${cls}" title="${title}" aria-label="${title}" aria-haspopup="menu" aria-expanded="false">${inner}<i class="ar">▾</i></button></span>`;
  const STYLES = [['h0', 'Normal text'], ['h1', 'Heading 1'], ['h2', 'Heading 2'], ['h3', 'Heading 3'], ['h4', 'Heading 4'], ['quote', 'Quote']];
  // the types of lists: kind : type : what follows the number (the marks {list:…} are in notes.js)
  const LISTS = [['ul::', '•', 'Dots'], ['ul:circle:', '○', 'Circles'], ['ul:square:', '▪', 'Squares'], ['ul:dash:', '–', 'Dashes'], ['ul:arrow:', '→', 'Arrows'], ['ul:check:', '✓', 'Check marks'],
    ['ol::.', '1.', '1. 2. 3.'], ['ol:a:.', 'a.', 'a. b. c.'], ['ol:i:.', 'i.', 'i. ii. iii.'], ['ol:I:.', 'I.', 'I. II. III.'], ['ol::)', '1)', '1) 2) 3)'], ['ol:a:)', 'a)', 'a) b) c)'], ['ol:i:)', 'i)', 'i) ii) iii)'], ['ol:A:.', 'A.', 'A. B. C.']];
  const TM = {      // [attributes, icon, label, shortcut or note]
    style: () => STYLES.map(([k, l]) => [`data-fmt="${k}"`, '', `<span class="st-${k}">${l}</span>`, /^h[1-4]$/.test(k) ? '#'.repeat(+k[1]) : k === 'quote' ? '&gt;' : '']),
    more: () => [['data-fmt="sup"', 'x<sup>2</sup>', 'Superscript', MOD + '+.'], ['data-fmt="sub"', 'x<sub>2</sub>', 'Subscript', MOD + '+,'], ['data-fmt="strike"', '<s>S</s>', 'Strikethrough'], ['data-fmt="code"', '<code>&lt;/&gt;</code>', 'Code']],
    align: () => ALIGNS.map(([k, l]) => [`data-al="${k}"`, alIcon(k), l]),
    list: () => [['', '', 'Bulleted list', '-'], ...LISTS.filter(x => x[0].startsWith('ul')), ['', '', 'Numbered list', '1.'], ...LISTS.filter(x => x[0].startsWith('ol')), ['data-lt="task"', '☐', 'Checklist', '- [ ]']].map(x => /^(ul|ol):/.test(x[0]) ? [`data-lt="${x[0]}" aria-label="${x[2]}"`, x[1], '', '', x[2]] : x),
    // what goes in the text; the pages and the lists made from the document have menus of their own
    insert: () => [['', '', 'Pictures'], ['data-fmt="image"', ic('image'), 'Picture…', 'or paste it'], ['data-dx="panels"', '<b>AB</b>', 'Figure with panels…', '', 'Choose two or more pictures: they go side by side, as A, B, C, with one caption'], ['data-dx="collage"', '<b>▦</b>', 'Collage of pictures…', '', 'Several pictures put together, each with its own shape. Then each one can be resized by itself'], ['data-fmt="diagram"', DG_ICON, 'Diagram…', '', 'Draw a flowchart or a scheme with shapes and arrows. It goes in the document as a picture, and can be opened again and changed'],
      ['', '', 'Tables'], ['data-fmt="table"', ic('table'), 'Table'], ['data-dx="blocks"', ic('table'), 'Tables for a proposal…', '', 'Work packages, deliverables, milestones, risks, person-months, budget with its totals, time plan: ready to fill in'],
      ['', '', 'In the text'], ['data-fmt="math"', '<i class="mx-ic">∑</i>', 'Formula…', MOD + '+Alt+E', 'A mathematical formula: with buttons, or written in LaTeX. Click one in the text to change it'], ['data-fmt="link"', ic('link'), 'Link…', '', 'To a figure, a table, a section or something supplementary of this document, or to a web address'], ['data-dx="footnote"', '<b>a<sup>1</sup></b>', 'Footnote…', MOD + '+Alt+F', 'A note at the foot of the page, with its number']],
    pages: () => [['data-dx="page-break"', PB_ICON, 'Page break'], ['data-dx="page-nums"', '<b>i·1</b>', 'Page numbers from here…', '', 'Begin a new page with other numbers: from 1 again, or as i, ii, iii'], ['data-dx="landscape"', LD_ICON, 'Landscape page', '', 'Turns the table or the figure with the cursor, or the selected text, on a page on its side: more room for something wide. Again: back upright'], ...(!D.R.gone && !hasTabs(D.R) ? [['data-dx="tab-add"', TAB_ICON, 'New tab', '', TAB_TIP]] : []),
      ['', '', 'Whole document'], ['data-dx="layout-open"', LAY_ICON, 'Margins, paper, numbers…', '', 'Opens Layout: margins, paper, where the page numbers go, line numbers']],
    index: () => [['', '', 'Made from the document'], ['data-dx-ix="contents"', LIST_ICON, 'Table of contents', '', 'The index of the document, made from its headings: always up to date, each line is a link'], ['data-dx-ix="list of figures"', ic('image'), 'List of figures', '', 'Made from the captions, as “Figure 1. Its title”'], ['data-dx-ix="list of tables"', ic('table'), 'List of tables', '', 'Made from the captions, as “Table 1. Its title”'], ['data-dx-ix="list of abbreviations"', '<b>Ab</b>', 'List of abbreviations', '', 'Made from the text: each one that is explained like “event-related potentials (ERPs)”'], ...(D.mode === 'write' ? [['data-dx="refs-here"', ic('books'), 'Bibliography here', '', 'Put the bibliography at the cursor: the list of the papers cited in the whole document, always up to date'],
      ['', '', 'Numbers'], ['data-dx="renum"', '<b>1·2</b>', 'Renumber figures and tables', '', 'Numbers the captions again in the order of the text, from 1, together with every “Fig. 2” in the text']] : [])],
    table: () => [['data-tbl="select"', '▦', 'Select the whole table', `${MOD}+A`, 'All its cells: then the size, the font, bold, the colors or the alignment change everywhere at once'], ['data-tbl="addrow"', '+', 'Row below'], ['data-tbl="addcol"', '+', 'Column after'], ['data-tbl="delrow"', '−', 'Delete this row'], ['data-tbl="delcol"', '−', 'Delete this column'], ['data-tbl="merge-right"', '⇥', 'Merge with the cell on the right'], ['data-tbl="merge-down"', '⤓', 'Merge with the cell below'], ['data-tbl="split"', '', 'Split the merged cell'], ['data-tbl="sum"', 'Σ', 'Total of the column', '', 'In this cell: the sum of the numbers above it, always up to date'], ['data-tbl="sumrow"', 'Σ', 'Total of the row', '', 'In this cell: the sum of the numbers on its left, from the second column'], ['data-tbl="al-dec"', '1.0', 'Line up the decimal points', '', 'The numbers of this column go one under the other, on the decimal point'], ['data-tbl="fmt"', '', 'Line up the columns'], ['data-dx-cap="tab"', ic('pen'), 'Caption…', '', 'The name, the title and the explanation of the table, over it'], ['data-tbl="auto"', '↔', 'Automatic sizes', '', 'Drag the borders of the table to resize its columns and rows. This gives them their automatic sizes back'], ['data-tbl="deltable"', ic('trash'), 'Delete the table']],
    pic: () => [...[25, 50, 75, 100].map(w => [`data-imw="${w}"`, '', `${w}% of the text`]), ['data-imw="0"', '', 'Its own size'], ['data-dx="pic-crop"', CROP_ICON, 'Crop…', '', 'Show only a part of the picture. The rest is kept, and can come back'], ...(isDg(imgAt($('#dx-text', D.host))?.id) ? [['data-dx="dg-edit"', DG_ICON, 'Edit the diagram…']] : []), ['data-dx-cap="fig"', ic('pen'), 'Caption…', '', 'The name, the title and the explanation of the picture, under it']],
    view: () => [['data-dx="authors"', ic('users'), 'Who wrote what', D.auth ? '✓' : ''], ['data-dx="pasted"', ic('clipboard'), 'Pasted text', D.pasted ? '✓' : '', 'Text that came in by pasting or dropping, as reported by each writer&#39;s own PaperShelf'], ...((D.mode === 'write' || (D.mode === 'suggest' && D.can)) && typeof Rich !== 'undefined' && Rich ? [['data-dx="marks"', '<b>**</b>', 'Formatting marks', plainBox() ? '✓' : '', 'Show the formatting marks (**bold**, # title) in the text, as it is saved. Off: you see the formatting itself.']] : []), ...($('.dx-words', D.host)?.offsetParent ? [] : [['data-dx="count"', ic('note'), 'Word count']])],
  };
  // under its button; where there is no room on the right, its right side stays on the one of the button. Never out of the bars or the window.
  function placePop(pop, btn) {
    const b = btn.getBoundingClientRect(), st = $('#dx-stick', D.host)?.getBoundingClientRect(), lim = Math.min(innerWidth - 8, st ? st.right : innerWidth), y = b.bottom + 6;
    pop.style.cssText = 'left:0;top:0;right:auto'; const p = pop.getBoundingClientRect(); let x = b.left; if (x + p.width > lim) x = Math.max(8, Math.min(b.right, lim) - p.width);
    pop.style.cssText = `left:${Math.round(x - p.left)}px;top:${Math.round(y - p.top)}px;right:auto;max-height:${Math.max(160, Math.round(innerHeight - y - 12))}px`;
  }
  /* the drop-downs that are not lists of commands (TM): colors, size, font, layout, words, export… One at a time: a second click on the button,
     Esc or a click elsewhere closes it. keep: it stays open after a choice. */
  let popNow = null, byKey = false;
  document.addEventListener('click', e => { byKey = e.detail === 0; }, true);      // opened with the keyboard: the focus goes in it
  function popOff(focus) {
    tmOff(); const P = popNow; popNow = null; if (!P) return; const had = P.pop.contains(document.activeElement);
    P.pop.remove(); P.btn.setAttribute('aria-expanded', 'false'); if (focus && had) ($('#dx-text', D.host) || P.btn).focus({preventScroll: true});
  }
  function popOpen(btn, cls, label, html, {keep, dialog} = {}) {
    const was = popNow?.btn === btn && popNow.pop.isConnected; popOff(); refsOff(); const st = $('#dx-stick', D.host); if (was || !st) return null;
    const pop = document.createElement('div'); pop.className = 'dx-pop ' + cls; pop.setAttribute('role', dialog ? 'dialog' : 'group'); pop.setAttribute('aria-label', label); pop.innerHTML = html;
    st.appendChild(pop); popNow = {pop, btn}; btn.setAttribute('aria-expanded', 'true'); placePop(pop, btn);
    if (byKey) setTimeout(() => pop.querySelector('button:not([disabled]), select:not([disabled]), input')?.focus(), 0);
    pop.addEventListener('mousedown', e => { if (!e.target.closest('input, select, label')) e.preventDefault(); });      // the selection in the text stays
    pop.addEventListener('click', e => { if (!keep && e.target.closest('button')) setTimeout(() => { if (popNow?.pop === pop) popOff(); }, 0); });      // after the click has done its work
    pop.addEventListener('keydown', e => {
      if (!/^(Arrow|Home|End)/.test(e.key) || e.target.matches('input, select')) return; const L = [...pop.querySelectorAll('button:not([disabled])')], i = L.indexOf(document.activeElement), to = {ArrowDown: i + 1, ArrowRight: i + 1, ArrowUp: i - 1, ArrowLeft: i - 1, Home: 0, End: L.length - 1}[e.key];
      if (L.length) { e.preventDefault(); e.stopPropagation(); L[(to + L.length) % L.length].focus(); }
    });
    return pop;
  }
  document.addEventListener('mousedown', e => { if (popNow && !popNow.pop.contains(e.target) && !popNow.btn.contains(e.target)) popOff(); }, true);
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && popNow?.pop.isConnected) { e.preventDefault(); e.stopImmediatePropagation(); popOff(true); } }, true);
  window.addEventListener('resize', () => {
    if (popNow?.pop.isConnected) placePop(popNow.pop, popNow.btn); if (!D.host) return;
    const t = $('.dx-tmpop', D.host), rp = $('#dx-refpop', D.host), rb = $('#dx-refbtn', D.host); if (t) placePop(t, t.parentElement.querySelector('[data-tm]')); if (rp && rb) placePop(rp, rb);
  });
  const TM_KEEP = /^(table|pic)$/;      // these stay open: more than one row or column at a time
  function tmOff(focus) {
    const p = $('.dx-tmpop', D.host); if (!p) return; const b = p.parentElement.querySelector('[data-tm]'); p.remove(); b.setAttribute('aria-expanded', 'false'); if (focus) b.focus();
  }
  const listMenu = item => TM.list().map((x, i, A) => !x[0] ? `<div class="tm-h">${x[2]}<small>${x[3]}</small></div><div class="tm-row" role="group" aria-label="${x[2]}">` : item(x) + (x[2] || (A[i + 1][0] && !A[i + 1][2]) ? '' : '</div>')).join('');
  function tmOpen(btn, keyb) {      // keyb: opened with the keyboard
    const k = btn.dataset.tm, was = btn.getAttribute('aria-expanded') === 'true'; popOff(); if (was) return;
    const pop = document.createElement('div'); pop.className = 'dx-pop dx-tmpop tm-' + k; pop.setAttribute('role', 'menu'); pop.setAttribute('aria-label', btn.title);
    const item = ([at, i, l, note, tip]) => !at ? `<div class="tm-h" role="presentation">${l}</div>` : `<button role="menuitem" ${at} ${tip ? `title="${tip}"` : ''}><span class="mi">${i}</span><span>${l}</span>${note ? `<small>${note}</small>` : ''}</button>`;
    pop.innerHTML = (k === 'list' ? listMenu(item) : TM[k]().map(item).join(''))
      + (k === 'view' && !$('.dx-tools .dx-gend .dx-zoom', D.host)?.offsetParent ? '<div class="dx-zoomrow"><span>Zoom</span><span class="dx-zoom" role="group" aria-label="Zoom"><button data-dx-zoom="-1" aria-label="Zoom out">−</button><button data-dx-zoom="0" class="dx-zoom-v" title="Back to 100%">100%</button><button data-dx-zoom="1" aria-label="Zoom in">+</button></span></div>' : '');
    btn.parentElement.appendChild(pop); btn.setAttribute('aria-expanded', 'true'); if (k === 'view') paintZoom(); else tblTools();
    placePop(pop, btn);
    pop.addEventListener('mousedown', e => e.preventDefault());      // the selection in the text stays
    pop.addEventListener('click', e => { const b = e.target.closest('button'); if (b && !TM_KEEP.test(k) && !b.dataset.dxZoom) setTimeout(tmOff, 0); });      // after the click has done its work
    btn.parentElement.onkeydown = e => {
      if (!pop.isConnected) return; if (e.key === 'Escape' || e.key === 'Tab') { e.preventDefault(); e.stopPropagation(); return tmOff(true); }
      const L = [...pop.querySelectorAll('button')].filter(b => !b.hidden), i = L.indexOf(document.activeElement), to = {ArrowDown: i + 1, ArrowUp: i - 1, ...(k === 'list' ? {ArrowRight: i + 1, ArrowLeft: i - 1} : {}), Home: 0, End: L.length - 1}[e.key];
      if (to != null) { e.preventDefault(); e.stopPropagation(); L[to < 0 ? L.length - 1 : to % L.length].focus(); }
    };
    if (keyb) pop.querySelector('button:not([hidden])')?.focus();
  }
  document.addEventListener('mousedown', e => { if (D.host && !e.target.closest?.('.dx-tm')) tmOff(); }, true);
  // what the closed menus show: the style and the alignment of the line, and the menus of the table or the picture with the cursor
  function paintMenus(ta, al, inTable, inPic) {
    const v = ta.value, L = v.slice(v.lastIndexOf('\n', ta.selectionStart - 1) + 1).split('\n', 1)[0].replace(/^(\{(left|center|right|justify)\})/, ''), h = /^(#{1,4})\s/.exec(L)?.[1].length || 0, st = h ? 'h' + h : /^>/.test(L) ? 'quote' : 'h0';
    const sv = $('#dx-st-v', D.host), t = STYLES.find(x => x[0] === st)[1]; if (sv && sv.textContent !== t) sv.textContent = t;
    $$('.tm-style [data-fmt]', D.host).forEach(b => b.classList.toggle('on', b.dataset.fmt === st));
    const av = $('#dx-al-v', D.host); if (av && al && av.dataset.k !== al) { av.dataset.k = al; av.innerHTML = alIcon(al); }
    $('[data-tm="list"]', D.host)?.classList.toggle('on', /^\s*([-*+]|\d+[.)])\s/.test(L));
    const lt = listItem(L)?.type; $$('.tm-list [data-lt]', D.host).forEach(b => { b.classList.toggle('on', b.dataset.lt === lt); });
    let ch = false; for (const [k, on] of [['table', inTable], ['pic', inPic]]) { const b = $(`[data-tmbox="${k}"]`, D.host); if (b && b.hidden === !!on) { if (!on && $('.dx-tmpop', b)) tmOff(); b.hidden = !on; ch = true; } }
    if (ch) fitTools();
  }
  /* the bar stays on one line: in a narrower window the names of Outline and View and the zoom go first (it moves into View), then the number
     of pages, then the other names and the word count. Insert, Pages and Contents keep theirs to the last, so that what is in them can be found.
     Only in a very small one the groups go on a second line, each in one piece. */
  let toolsRO = null, toolsW = 0;
  function fitBar() {      // the bar with the title: the names next to the icons go before a button falls on a second line
    const el = D.host && $('.dx-bar', D.host); if (!el || !el.offsetWidth) return; const A = [...el.children].filter(x => x.offsetWidth && !x.matches('.grow, .dx-now, .dx-status, .dx-late'));
    for (let n = 0; n <= 3; n++) { el.className = 'dx-bar' + [1, 2, 3].filter(x => x <= n).map(x => ' fit' + x).join(''); if (A[A.length - 1].getBoundingClientRect().top - A[0].getBoundingClientRect().top < 12) break; }
  }
  function fitTools() {
    fitBar();
    const el = D.host && $('#dx-tools', D.host); if (!el || !el.offsetWidth) return; 
    const fit = n => { el.className = 'dx-tools' + [1, 2, 3, 4, 5].filter(x => x <= n).map(x => ' fit' + x).join(''); return el.offsetHeight; }, least = fit(5) + 6;
    for (let n = 0; n <= 5; n++) if (fit(n) <= least) break;      // where one line is not enough anyway, the names that fit on the same lines stay
  }
  function watchTools() {
    toolsRO?.disconnect(); const el = $('#dx-tools', D.host); if (!el) return; fitTools(); toolsW = el.offsetWidth; if (typeof ResizeObserver === 'undefined') return;
    toolsRO = new ResizeObserver(() => { if (el.offsetWidth !== toolsW) { toolsW = el.offsetWidth; fitTools(); fitStick(); } }); toolsRO.observe(el);
  }
  function paint() {
    if (!D.host) return; chipsOff(); dropBox();
    const R = D.R, W = D.can, findBack = Fd.again();
    root().innerHTML = `<div class="dx m-${D.mode}"><div class="dx-stick" id="dx-stick">
      <div class="dx-bar">
        ${D.standalone ? '' : `<button class="btn small" data-dx="back" title="All documents">${ic('caret')}<span>Documents</span></button>`}
        <input class="dx-title" id="dx-title" value="${esc(R.title)}" maxlength="150" ${W ? '' : 'readonly'} aria-label="Title">
        <span class="dx-status ${D.status}" id="dx-status">${W ? 'Saved' : 'Read only'}</span>
        <span class="dx-late" id="dx-late" role="status" hidden>${ic('alert')}<span></span></span>
        <span class="dx-now" id="dx-now"></span>
        <span class="grow"></span>
        ${D.standalone ? '' : `<button class="btn small dx-ibtn" id="dx-libbtn" data-dx="split" title="Your library next to the text, in the same panel as Comments and Cite">${ic('books')}<span>Library</span></button><button class="btn small dx-ibtn" data-dx="window" title="Open this document in its own window, to keep the library in the main one">${ic('export')}<span>New window</span></button>`}
        ${D.standalone || typeof Shares === 'undefined' ? '' : `<button class="btn small" data-dx="share" title="Who can see this document, and how to share it with someone">${ic((R.people || []).length > 1 ? 'users' : 'user')}<span>${(R.people || []).length > 1 ? (ownShare() ? `Shared with ${(R.people || []).length - 1}` : `Group · ${(R.people || []).length}`) : 'Private · Share'}</span></button>`}
        <span class="dx-menu"><button class="btn small" data-dx="export-menu" title="Export" aria-label="Export" aria-haspopup="menu" aria-expanded="false">${ic('download')}<span>Export</span></button></span>
        ${W || R.canDelete ? `<span class="dx-menu"><button class="btn small" data-dx="more-menu" title="More" aria-label="More" aria-haspopup="menu" aria-expanded="false">⋯</button></span>` : ''}
      </div>
      ${R.gone ? `<div class="dx-gonebar">${ic('alert')}<span><b>${esc(R.byName)}</b> deleted this document for the group. It is no longer shared or updated: this copy stays on your computer only.</span><span class="grow"></span><button class="btn small" data-dx-exp="docx">Export</button><button class="btn small danger" data-dx="purge">Remove from this computer</button></div>` : ''}
      <div class="dx-tools" id="dx-tools" role="toolbar" aria-label="Formatting"><span class="dx-g"><button class="dx-olbtn" id="dx-olbtn" data-dx="outline" aria-expanded="false" title="Outline: the headings of the document, to see its structure and jump to a section">${OL_ICON}<span class="lb0">Outline</span></button>${W && edMode() ? `<button data-dx="undo" id="dx-undo" title="Undo (${MOD}+Z): takes back your last changes, not the ones of others" disabled>↶</button><button data-dx="redo" id="dx-redo" title="Redo (${MOD}+Shift+Z)" disabled>↷</button></span><span class="dx-sep"></span>
        <span class="dx-g">${tmBtn('style', '<span id="dx-st-v">Normal text</span>', 'Style of the line: normal text, headings, quote', 'dx-stbtn')}<button data-dx="fn-menu" class="dx-fnbtn" title="Font: of the selected text or of the whole document, also in Word and PDF" aria-label="Font" aria-haspopup="true" aria-expanded="false"><span id="dx-fn-v">${docFont() || 'Default'}</span><i class="ar">▾</i></button><span class="dx-size" role="group" aria-label="Size of the text"><button data-dx="sz-down" title="Smaller: the selected text, or the word with the cursor (${MOD}+Shift+,)" aria-label="Smaller size">A−</button><button data-dx="sz-menu" aria-expanded="false" title="Size of the text in points, also in Word and PDF" aria-haspopup="true"><span id="dx-sz-v">12</span><i class="ar">▾</i></button><button data-dx="sz-up" title="Larger: the selected text, or the word with the cursor (${MOD}+Shift+.)" aria-label="Larger size">A+</button></span></span><span class="dx-sep"></span>
        <span class="dx-g"><button data-fmt="bold" title="Bold (${MOD}+B)"><b>B</b></button><button data-fmt="italic" title="Italic (${MOD}+I)"><i>I</i></button><button data-fmt="under" title="Underline (${MOD}+U)"><u>U</u></button>${tmBtn('more', '', 'Superscript, subscript, strikethrough and code', 'dx-car')}<span class="dx-split"><button data-dx="hl-last" title="Highlight the selected text in this color">${HL_ICON}<i id="dx-hlbar" style="background:${COL[lastCol('hl')]}"></i></button><button data-dx="hl-menu" aria-expanded="false" class="dx-car" title="Highlight colors" aria-label="Highlight colors">▾</button></span><span class="dx-split"><button data-dx="tc-last" title="Write the selected text in this color"><b>A</b><i id="dx-tcbar" style="background:${TEXT_COLORS[lastCol('tc')]}"></i></button><button data-dx="tc-menu" aria-expanded="false" class="dx-car" title="Text colors" aria-label="Text colors">▾</button></span><button data-dx="box-menu" id="dx-bxbtn" aria-haspopup="dialog" aria-expanded="false" title="Box: a contour around the selected words or the whole paragraph, to make them stand out" aria-label="Box around the text">${BOX_ICON}<i class="ar">▾</i></button></span><span class="dx-sep"></span>
        <span class="dx-g">${tmBtn('align', `<span id="dx-al-v">${alIcon('left')}</span>`, 'Alignment')}${tmBtn('list', LIST_ICON, 'Lists: bullets, numbers, letters, Roman numerals, checklist')}<button data-dx="layout" aria-haspopup="dialog" aria-expanded="false" title="Layout of the whole document: justified text, font, size, line spacing, margins, paper, page and line numbers" aria-label="Layout">${LAY_ICON}<span class="lb1">Layout</span><i class="ar">▾</i></button>${refsBtn()}</span><span class="dx-sep"></span>
        <span class="dx-g">${tmBtn('insert', `${ic('plus')}<span class="lb2">Insert</span>`, 'Insert a picture, a diagram, a table, a formula, a link or a footnote')}${tmBtn('pages', `${PB_ICON}<span class="lb2">Pages</span>`, 'Pages: page break, page numbers from a point on, landscape page, tabs')}${tmBtn('index', `${IX_ICON}<span class="lb2">Contents</span>`, 'Contents: table of contents, lists of figures, tables and abbreviations, bibliography, numbers of the figures')}${tmBtn('table', `${ic('table')}<span class="lb3">Table</span>`, 'Rows and columns of the table with the cursor', 'dx-ctx', true)}${tmBtn('pic', `${ic('image')}<span class="lb3">Size</span>`, 'Width of the picture with the cursor', 'dx-ctx', true)}</span><span class="dx-sep dx-incap"></span>
        <span class="dx-g dx-incap"><button data-fmt="cite" title="Cite a paper of your library" aria-label="Cite">${ic('book')}<span class="lb3">Cite</span></button><button data-fmt="comment" title="Comment on the selected text, or suggest another wording for it (${MOD}+Alt+M)" aria-label="Comment">${ic('chat')}<span class="lb3">Comment</span></button></span>` : `${refsBtn()}</span>`}
        <span class="dx-g dx-gend">${W && !edMode() && !R.gone && !hasTabs(R) ? `<button class="dx-count" data-dx="tab-add" title="${TAB_TIP}">${ic('plus')}<span>Tab</span></button>` : ''}<button class="dx-findbtn" data-dx="find" title="Find in this document (${MOD}+F)" aria-label="Find in this document">${Find.LENS}</button><button class="dx-count dx-words" data-dx="count" aria-haspopup="dialog" aria-expanded="false" title="Words, characters and pages of the document, and words of the text you have selected"><span id="dx-count-t">– words</span><span id="dx-count-p"></span></button><span class="dx-zoom" role="group" aria-label="Zoom"><button data-dx-zoom="-1" title="Zoom out" aria-label="Zoom out">−</button><button data-dx-zoom="0" class="dx-zoom-v" title="Zoom, only on this screen: click to go back to 100%. The document, Word and PDF don't change.">100%</button><button data-dx-zoom="1" title="Zoom in" aria-label="Zoom in">+</button></span>${tmBtn('view', `${ic('eye')}<span class="lb0">View</span>`, 'What you see on this screen: who wrote what, formatting marks, zoom', 'dx-vwbtn')}</span></div><div class="dx-leg" id="dx-leg" hidden></div><div id="dx-tabsbar">${tabsBarHtml()}</div></div>
      <div class="dx-main"><nav class="dx-ol" id="dx-ol" aria-label="Outline of the document" hidden></nav><div class="dx-page" id="dx-page"></div>${D.split ? '' : '<aside class="dx-side" id="dx-side"></aside>'}</div>
      <div class="dx-float" id="dx-float"></div></div>`;
    applyZoom(); watchTools(); paintPage(); paintSide(); paintNow(); fitStick(); countSoon(); if (D.refsOpen) refsOpen(); findBack();
  }
  /* ---- the tab bar: one page per section, contribution or part, all in the same document */
  function tabsBarHtml() {
    const R = D.R, W = D.can && !R.gone, multi = hasTabs(R);
    if (!multi) return '';
    const cur = curTab(), open = new Map(), here = new Map();
    if (multi) {
      for (const c of R.comments) if (!c.parent && c.state === 'open') { const k = cmTab(c); if (k) open.set(k, (open.get(k) || 0) + 1); }
      for (const a of activeAuthors(90000)) { const sp = lastSpot(a, R.F); if (sp == null) continue; const k = tabAtOff(R.tabs, R.F.off[Math.min(sp, R.F.vis.length)]).key; (here.get(k) || here.set(k, []).get(k)).push(a); }
    }
    return `<div class="dx-tabs${multi ? '' : ' solo'}" role="tablist" aria-label="Tabs of this document">${multi ? R.tabs.map((t, i) => {
      const on = t.key === cur.key, n = open.get(t.key), ppl = here.get(t.key) || [];
      return `<span class="dx-tab ${on ? 'on' : ''}"${W ? ' draggable="true"' : ''}><button role="tab" aria-selected="${on}" data-dx-tab="${esc(t.key)}" title="${on && W ? 'Double-click to rename. Drag to move it.' : W ? `${esc(tabLabel(t))}. Drag to move it.` : esc(tabLabel(t))}">${esc(tabLabel(t))}${n ? `<span class="lab-n" title="${n} open comment${n > 1 ? 's' : ''}">${n}</span>` : ''}${ppl.slice(0, 3).map(a => `<i class="dx-tabwho" style="--c:${auHue(a)}" title="${esc(peopleName(a))} is in this tab"></i>`).join('')}</button>${on && W ? `<button class="dx-tabmore" data-dx="tab-menu" data-i="${i}" title="Rename, move or delete this tab" aria-label="Tab options">⋯</button>` : ''}</span>`;
    }).join('') : ''}${W ? `<button class="dx-tabadd" data-dx="tab-add" title="Add a tab: a separate page of this document">+</button>` : ''}</div>`;
  }
  function paintTabs() { const el = $('#dx-tabsbar', D.host); if (el && D.R) { el.innerHTML = el._h = tabsBarHtml(); fitStick(); } }
  // the tabs as one text again: the first tab may have no line of its own; every tab line is followed by a line break
  const joinTabs = parts => parts.map((p, i) => (p.line != null ? p.line + '\n' : (i ? tabLine('Main') + '\n' : '')) + p.body).join('\n');
  const tabParts = () => { const R = D.R, F = R.F; return R.tabs.map(t => ({key: t.key, line: t.m >= 0 ? F.text.slice(t.m, t.le) : null, body: F.text.slice(t.s, t.e)})); };
  function selectTab(key, {focus = true} = {}) {
    const R = D.R; if (!R) return;
    const ta = $('#dx-text', D.host);
    (D.tabState || (D.tabState = {}))[D.tab] = {sel: ta ? [ta.selectionStart, ta.selectionEnd] : null, top: scroller().scrollTop, hist: D.hist};
    D.tab = key; D.tabAt = null; R.B = viewOf(R.F); D.selCm = null; D.sel = null; D.view = null; D.refsHtml = ''; D.refsKey = null; refsSeq++; hideBubble(); closePop();
    if (D.side === 'comments') { const sb = $('.dx-sbody', D.host); if (sb) sb.scrollTop = 0; }      // the comments of the new tab, from the first
    const st = D.tabState[R.B.tab || D.tab] || {}; D.hist = st.hist || {undo: [], redo: []};
    if (R.B.bad && D.can && !R.gone) repairTab();
    paint();
    const t2 = $('#dx-text', D.host);
    if (t2 && st.sel) { try { t2.setSelectionRange(Math.min(st.sel[0], t2.value.length), Math.min(st.sel[1], t2.value.length)); } catch (e) { /* ignore */ } }
    if (t2 && focus && D.can) t2.focus({preventScroll: true});
    scroller().scrollTop = st.top || 0; presSoon();
  }
  // a tab line with no line after it (someone typed right after it, or an older copy merged it so): give it its line break back
  function repairTab() { const R = D.R, t = curTab(); if (!t || !t.bad) return; editFull(R.F.text.slice(0, t.le) + '\n' + R.F.text.slice(t.le)); }
  async function addTab() {
    const R = D.R; if (!R || !D.can) return;
    const name = tabName(await window.askText('New tab', {label: 'A separate page of this document: a section, a part of a proposal, or the contribution of one person. In Word and PDF each tab starts on a new page.', placeholder: 'Name of the tab', value: `Tab ${R.tabs.length + 1}`, ok: 'Add tab'}));
    if (!name) return;
    await new Promise(r => setTimeout(r, 0));      // the Enter that closed the window must not be typed in the new tab
    if (D.mode === 'suggest') await flushAll();
    const parts = tabParts();
    if (!hasTabs(R) && !parts[0].body.trim()) parts.splice(0, 1);       // an empty document: the new tab is the first one
    parts.push({line: tabLine(name), body: '', isNew: true});            // at the end, as in Google Docs (Move left puts it elsewhere)
    const k = parts.findIndex(p => p.isNew); editFull(joinTabs(parts));
    selectTab((R.tabs[k] || R.tabs[R.tabs.length - 1]).key); toast(`Tab “${name}” added.`);
  }
  // a copy of a tab right after it, with its open suggestions accepted: the tab itself keeps them, so one is the version with the changes and the other the clean one
  async function copyTab(i) {
    const R = D.R; if (!R || !D.can || R.gone) return; await flushAll();
    let text; try { text = (await api(`${base()}/${q(D.id)}/review?rev=clean`)).text; } catch (err) { toast(err.message, 'error'); return; }
    if (D.R !== R) return; const body = splitTabsText(text)[i]?.body.replace(/\n+$/, ''), t = R.tabs[i]; if (body == null || !t) return;
    const sg = openTop().some(c => c.rep != null && cmTab(c) === t.key), has = n => R.tabs.some(x => tabLabel(x) === n), first = `${tabLabel(t)} (${sg ? 'clean' : 'copy'})`; let name = first; for (let k = 2; has(name); k++) name = `${first} ${k}`;
    const parts = tabParts(); parts.splice(i + 1, 0, {line: tabLine(tabName(name)), body}); if (!editFull(joinTabs(parts))) return;
    const to = R.tabs[i + 1]; if (to) selectTab(to.key); toast(sg ? `“${name}” has every suggestion accepted. “${tabLabel(R.tabs[i])}” keeps them.` : `“${name}” added.`);
  }
  async function renameTab(i) {
    const R = D.R, t = R.tabs[i]; if (!t || !D.can) return;
    const name = tabName(await window.askText('Rename tab', {value: tabLabel(t), ok: 'Rename'})); if (!name || name === t.name) return;
    const F = R.F, was = D.tab === t.key;
    const ed = ixRenamed(t.name, name).concat(t.m < 0 ? {at: 0, del: 0, ins: tabLine(name) + '\n'} : {at: t.m + 10, del: t.le - t.m - 14, ins: name}).sort((x, y) => x.at - y.at);
    R.B = F; if (!editMany(ed)) { R.B = viewOf(F); return; }
    if (t.m < 0) { if (was) { D.tab = R.tabs[0].key; } }
    R.B = viewOf(R.F);
    paint();
  }
  async function deleteTab(i) {
    const R = D.R, t = R.tabs[i]; if (!t || !D.can || R.tabs.length < 2) return;
    const words = countOf(R.F.text.slice(t.s, t.e)).words;
    if (words && !await confirmBox(`Delete the tab “${tabLabel(t)}”?`, `Its text (${words.toLocaleString()} word${words === 1 ? '' : 's'}) is removed for everybody. It stays in the History: a saved version can bring it back.`, {ok: 'Delete tab', danger: true})) return;
    const cuts = ixRenamed(t.name, null).filter(x => x.at < (t.m < 0 ? 0 : t.m) || x.at > t.e); if (cuts.length) { R.B = R.F; editMany(cuts); R.B = viewOf(R.F); }
    const parts = tabParts(); parts.splice(i, 1);
    editFull(joinTabs(parts)); selectTab(R.tabs[Math.max(0, i - 1)].key); toast('Tab deleted.');
  }
  // moving a tab to another place: the tabs are text, so the smaller side is taken out and written again on the other side
  // (the tab itself, or the tabs it jumps over). Tabs where someone else is working are kept still when possible, so their text
  // and cursor stay where they are; comments in the text that is written again lose their place.
  const moveTab = (i, dir) => moveTabTo(i, i + dir);
  async function moveTabTo(i, j) {
    const R = D.R, n = R.tabs.length; if (!D.can || R.gone || i === j || i < 0 || j < 0 || i >= n || j >= n) return;
    if (D.mode === 'suggest') await flushAll();
    const parts = tabParts();
    const busy = new Set(); for (const a of activeAuthors(90000)) { const sp = lastSpot(a, R.F); if (sp != null) busy.add(tabAtOff(R.tabs, R.F.off[Math.min(sp, R.F.vis.length)]).key); }
    const cost = (a, b) => { let c = 0; for (let k = a; k <= b; k++) c += parts[k].body.length + 40 + (busy.has(R.tabs[k].key) ? 1e7 : 0); return c; };
    const [a, b] = i < j ? (cost(i, i) <= cost(i + 1, j) ? [i, i] : [i + 1, j]) : (cost(i, i) <= cost(j, i - 1) ? [i, i] : [j, i - 1]);
    const ord = [...Array(n).keys()]; ord.splice(j, 0, ...ord.splice(i, 1));
    const cms = R.comments.filter(c => !c.parent && c.state === 'open' && (k => k >= a && k <= b)(R.tabs.findIndex(t => t.key === cmTab(c)))).length;
    if (cms && !await confirmBox('Move the tab?', `To move it, the text of ${a === b ? `“${tabLabel(R.tabs[a])}”` : `${b - a + 1} tabs`} is written again in its new place: ${cms} open comment${cms > 1 ? 's' : ''} will no longer point to the text.`, {ok: 'Move'})) return;
    const cur = Math.max(0, R.tabs.findIndex(t => t.key === D.tab)), curTo = ord.indexOf(cur), keep = cur < a || cur > b ? D.tab : null;
    // two precise changes, so every other tab keeps its characters (and the other person's cursor and their typing in it)
    const T = R.tabs, st = k => T[k].m >= 0 ? T[k].m : 0, blk = parts.slice(a, b + 1), ed = [];
    const del = a > 0 ? {at: T[a - 1].e, del: T[b].e - T[a - 1].e} : {at: 0, del: T[b].e + 1 - 0};
    if (ord.indexOf(a) > a) {            // the block goes after the tab y
      const y = ord[ord.indexOf(a) - 1];
      ed.push(del, {at: T[y].e, ins: '\n' + joinTabs(blk.map((p, k) => k || p.line != null ? p : {...p, line: tabLine('Main')}))});
    } else {                             // the block goes before the tab y
      const y = ord[ord.indexOf(b) + 1], main = T[y].m < 0;
      ed.push({at: st(y), ins: joinTabs(blk) + '\n' + (main ? tabLine('Main') + '\n' : '')}, del);
    }
    R.B = R.F; if (!editMany(ed)) { R.B = viewOf(R.F); return; }
    selectTab(keep && R.tabs.some(t => t.key === keep) ? keep : (R.tabs[curTo] || R.tabs[0]).key, {focus: false});
  }
  // dragging a tab along the bar: a line shows where it goes
  function tabDrag(host) {
    let from = -1;
    const spans = () => [...host.querySelectorAll('.dx-tabs .dx-tab')];
    const mark = (el, side) => { for (const s of spans()) s.classList.remove('drop-l', 'drop-r'); if (el) el.classList.add(side ? 'drop-r' : 'drop-l'); };
    const target = e => { const el = e.target.closest?.('.dx-tabs .dx-tab'); if (!el) return null; const r = el.getBoundingClientRect(), right = e.clientX > r.left + r.width / 2, k = spans().indexOf(el); return {el, right, to: k + (right ? 1 : 0)}; };
    host.addEventListener('dragstart', e => {
      const el = e.target.closest?.('.dx-tabs .dx-tab'); if (!el || !D.can || !D.R || D.R.gone) return;
      from = spans().indexOf(el); el.classList.add('dragging');
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/x-papershelf-tab', String(from));
    });
    host.addEventListener('dragover', e => {
      if (from < 0) return; const t = target(e); if (!t) return mark(null);
      e.preventDefault(); e.dataTransfer.dropEffect = 'move';
      mark(t.to === from || t.to === from + 1 ? null : t.el, t.right);
    });
    host.addEventListener('dragleave', e => { if (from >= 0 && !e.relatedTarget?.closest?.('.dx-tabs')) mark(null); });
    host.addEventListener('drop', e => {
      if (from < 0) return; const t = target(e); if (!t) return; e.preventDefault();
      const i = from, j = t.to > i ? t.to - 1 : t.to; mark(null);
      if (i !== j) moveTabTo(i, j);
    });
    host.addEventListener('dragend', () => { from = -1; mark(null); for (const s of spans()) s.classList.remove('dragging'); });
  }
  function tabMenu(btn) {
    const i = +btn.dataset.i, R = D.R, n = R.tabs.length;
    popOpen(btn, 'dx-tabpop', 'Tab', `<button data-dx-tabop="rename" data-i="${i}">Rename…</button>${i > 0 ? `<button data-dx-tabop="left" data-i="${i}">Move left</button>` : ''}${i < n - 1 ? `<button data-dx-tabop="right" data-i="${i}">Move right</button>` : ''}<button data-dx-tabop="copy" data-i="${i}" title="A copy of this tab next to it, with its open suggestions accepted">Make a clean copy</button>${n > 1 ? `<button class="danger" data-dx-tabop="delete" data-i="${i}">Delete tab…</button>` : ''}`);
  }
  // who is in the document, next to its title
  function paintPeople() {
    const el = $('#dx-now', D.host); if (!el || !D.R) return;
    const act = activeAuthors(), my = myPara(), h = act.slice(0, 3).map(a => {
      const typing = typingNow(a), sp = lastSpot(a), sec = sp == null ? '' : sectionAt(sp), at = whereIs(a, my);
      return `<button type="button" class="dx-live ${at?.near ? 'warn' : typing ? 'typing' : ''}" ${at ? `data-dx-pres="${at.off}"` : ''} title="${at ? 'Go to where they are: ' : ''}${esc(peopleName(a))}${typing ? ' is writing' : presOf(a)?.on ? (presOf(a).reader ? ' is reading this document' : ' has this document open') : ' was here a moment ago'}${Direct.linked(a) ? ' (direct connection: each letter arrives at once)' : ''}"><span class="dx-live-p">${av(au(a), peopleName(a), 22)}</span><span class="dx-live-t"><b>${esc(peopleName(a).split(' ')[0])}</b>${at?.near ? ' is writing in your paragraph' : typing ? ' is writing' : presOf(a)?.reader ? ' is reading' : ' is here'}${sec ? ` · ${esc(sec)}` : ''}</span></button>`;
    }).join('') + (act.length > 3 ? `<span class="muted small">+${act.length - 3}</span>` : '');
    if (el._h !== h) { el._h = h; el.innerHTML = h; }
  }
  function paintNow() {
    if (!$('#dx-now', D.host) || !D.R) return;
    if (!$('.dx-tabpop', D.host) && $('#dx-tabsbar', D.host)?._h !== tabsBarHtml()) paintTabs();      // (written again only when it changes: a click must find its button)
    paintFloat(); outlineSoon(); refListSoon();
  }
  /* ---- always at hand, bottom of the page: the Preview switch. Who is working where is in the bar at the top (it warns when it is your paragraph) */
  const paraRange = (text, off) => { const a = text.lastIndexOf('\n\n', off - 1), b = text.indexOf('\n\n', off); return [a < 0 ? 0 : a + 2, b < 0 ? text.length : b]; };
  const myPara = () => { const B = D.R.B, ta = $('#dx-text', D.host); return ta && D.mode === 'write' && ta.value === B.text ? paraRange(B.text, ta.selectionStart) : null; };
  function whereIs(a, my) {
    const B = D.R.B, sp = lastSpot(a); if (sp == null) return null;
    const off = B.off[Math.min(sp, B.vis.length)] ?? 0;
    return {off, near: !!my && paraRange(B.text, off)[0] === my[0] && (typingNow(a) || Date.now() - lastAt(a) < 30000)};
  }
  function placeFloat() {
    const el = $('#dx-float', D.host), pg = $('#dx-page', D.host); if (!el || !pg) return;
    const r = pg.getBoundingClientRect(); el.style.right = Math.max(12, window.innerWidth - r.right + 12) + 'px';
  }
  function paintFloat() {
    const el = $('#dx-float', D.host); if (!el || !D.R) return;
    updUndoBtns(); paintPeople();
    if (D.view) { el.innerHTML = ''; return; }
    const mine = myPara(), by = mine && activeAuthors(90000).find(a => whereIs(a, mine)?.near), warn = by ? peopleName(by).split(' ')[0] : '';
    const key = warn ? warn + (mine ? mine[0] : '') : ''; if (key && key !== D.warned) toast(`${warn} is writing in this paragraph. Your edits will merge, but you may want to wait or move on.`); D.warned = key;
    const W = D.can, prev = D.mode === 'preview' || (D.mode === 'marks' && W);
    const bar = `<div class="dx-modebar">${prev ? '' : `<div class="seg dx-modes" role="group" aria-label="How you write"><button data-dx-mode="write" class="${D.mode === 'write' ? 'on' : ''}" title="${W ? 'Write directly in the document' : 'Read the document'}">${W ? 'Edit' : 'Read'}</button>${W ? `<button data-dx-mode="suggest" class="${D.mode === 'suggest' ? 'on' : ''}" title="Keep writing in the document: every change you make is recorded as a suggestion that the others can accept or reject">Suggest</button>` : ''}${W ? '' : `<button data-dx-mode="marks" class="${D.mode === 'marks' ? 'on' : ''}" title="Read with comments and suggestions in the text">Review</button>`}</div>`}<button class="dx-fab ${prev ? 'on' : ''}" data-dx="fab" title="${prev ? 'Back to the text you were editing' : 'See the formatted document (tables, pictures, citations)'} (${MOD}+Alt+P${D.mode === 'preview' ? ' or Esc' : ''})">${prev ? (D.can ? 'Back to editing' : 'Back to the text') : 'Preview'}</button></div>`;
    if (el._h !== bar || !el.firstChild) { el._h = bar; el.innerHTML = bar; }
    placeFloat(); remoteLayer();
  }
  function scroller() { for (let e = D.host; e && e !== document.body; e = e.parentElement) { const o = getComputedStyle(e).overflowY; if (o === 'auto' || o === 'scroll') return e; } return document.scrollingElement; }
  /* ---- the writing box: Rich (rich.js) shows the formatting, a plain <textarea> shows the marks (** and #). Both answer to the same names. */
  const inTx = t => !!t?.closest?.('#dx-text'), theTx = t => t.closest('#dx-text');
  const plainBox = () => { if (typeof Rich === 'undefined' || !Rich) return true; try { return localStorage.getItem('papershelf-marks') === '1'; } catch (e) { return !!D.marksOn; } };
  function dropBox() { capChipOff(); objOff(); linkTipOff(); const ta = $('#dx-text', D.host); if (ta?.rich) ta.destroy(); }
  function richBox(parent, C) {
    const W = D.can;
    return Rich.create(parent, {text: C ? C.text : D.R.B.text, struck: C?.struck, readOnly: !W, placeholder: W ? 'Start writing…  Use the toolbar for titles, bold and lists, and [@ to cite a paper.' : '', img: id => `${base()}/${q(D.id)}/images/${id}`,
      cites: citeLabels, refs: () => refListSoon(0), html: md => boxStyled(Notes.md(md, {spaces: true, mathml: true})).replace(/calc\(([\d.]+) \* var\(--dx-pt, 1pt\)\)/g, '$1pt'), onKey, onPaste, onDrop, onCite: openCite, onMath: formula, named: namedIn, onSelect: () => { if (D.R) { D.sel = selection(); if (objP.kind === 'tab' && $('#dx-text', D.host)?.wholeTable?.()) objOff(); citeNowSoon(); refsSoon(300); capSoon(); railSoon(); } }, resize: () => D.mode === 'write', onSize: () => { paintSideSoon(); tblTools(); }, top: () => $('#dx-stick', D.host)?.getBoundingClientRect().height || 0,
      notesUp: () => { const t = hasTabs(D.R) ? curTab() : null; return t?.s > 0 ? (Notes.noteMarks(D.R.F.text.slice(0, t.s)).match(/\ue013/g) || []).length : 0; }, onNote: noteBox, onPages: pageNumsBox, slot: () => SLOT_IN});
  }
  // what a citation looks like in the text: numbered over the whole document, as in Preview. Map: where it is -> {t, title, bad}
  // Citations side by side share one parenthesis, as in Preview: [@a] [@b] is (A, 2020; B, 2019). from, to: only the ones in that piece.
  function citeLabels(toks, text = '', from = 0, to = Infinity) {
    const R = D.R, out = new Map(); if (!R || !toks.length) return out;
    const C = citer(), t = R.refstyle?.numbered && hasTabs(R) ? curTab() : null; if (t && t.s > 0) resolveWith(R.F.text.slice(0, t.s), C);
    let p0 = 0; const notes = s => { if (s.includes('^[')) for (const m of s.matchAll(Notes.NOTE_RE)) resolveWith(m[1], C); };      // the citations inside a footnote have their number too
    for (const k of toks) {
      notes(text.slice(p0, k.f)); p0 = k.t; const g = k.raw[0] === '[' ? k.raw.slice(1, -1) : null, x = g == null ? C.bare(k.raw.slice(1)) : C.group(g); if (x == null) continue;
      const ps = (g == null ? [{key: k.raw.slice(1)}] : citeSegs(g)).map(y => y.key && C.by.get(y.key)), known = ps.filter(Boolean);
      out.set(k.f, {t: x, n: ps.length, title: known.map(p => p.title).join(' · '), bad: known.length < ps.length});
    }
    const num = !!R.refstyle?.numbered, br = num ? R.refstyle.br || ['[', ']'] : ['(', ')'];
    toks.forEach((k, i) => {
      const n = toks[i + 1], a = out.get(k.f), b = n && out.get(n.f); if (!a || !b || !k.gone !== !n.gone || k.raw[0] !== '[' || !n.raw.startsWith('[@') || k.f < from || n.t > to) return;
      const gap = text.slice(k.t, n.f); if (!/^[ \t]*[;,]?[ \t]*$/.test(gap)) return;
      const p = gap.search(/[;,]/); if (p >= 0) a.skip = k.t + p + 1;      // a sign typed between the two: not shown, the parenthesis has its own
      a.t = a.t.slice(0, -br[1].length) + (num ? ',' : ';'); b.t = (/[ \t]$/.test(gap) ? '' : ' ') + b.t.slice(br[0].length);
    });
    return out;
  }
  async function toggleMarks() {
    const on = !plainBox(), ta = $('#dx-text', D.host), sel = ta && [ta.selectionStart, ta.selectionEnd]; D.marksOn = on; try { localStorage.setItem('papershelf-marks', on ? '1' : '0'); } catch (e) { /* ignore */ }
    if (D.mode === 'suggest') { D.sel = ta ? selection() : D.sel; return flushAll().then(() => { D.focusSrc = true; paint(); }); }
    if (D.mode !== 'write') return gotoMode('write');
    const y = ta && sel ? spotY(ta, sel[0]) : 0; paint(); const t2 = $('#dx-text', D.host); if (!t2) return;
    if (sel) t2.setSelectionRange(sel[0], sel[1]); t2.focus({preventScroll: true}); D.sel = selection(); tblTools();
    settle(() => { scroller().scrollTop += spotY(t2, sel[0]) - y; });
  }
  /* a change that a button makes in the box: edits [{at, del, ins}], in order, with places counted before the change; then the cursor or the selection.
     Rich tells of it like of something typed, so the same buttons work while editing and while suggesting. */
  function put(ta, ed, a, b, ev) {
    if (ta.rich) { ta.focus({preventScroll: true}); ta.user(ed, a == null ? null : [a, b ?? a], ev); }
    else { if (editMany(ed)) ta.value = D.R.B.text; autosize(ta); paintMirror(); remoteSoon(); if (a != null) ta.setSelectionRange(a, b ?? a); ta.focus({preventScroll: true}); }
    D.sel = selection();
  }
  function setText(ta, out, a, b, ev) {      // the same with the whole new text
    if (ta.rich) return put(ta, diffEdits(ta.value, out), a, b, ev);
    ta.value = out; ta.setSelectionRange(a, b ?? a); ta.focus(); editTo(out, /paste/.test(ev || '')); autosize(ta); D.sel = selection();
  }
  function diffEdits(v, out) {      // what changes: line by line when the lines are the same number
    const one = (x, y, at) => { if (x === y) return []; const n = Math.min(x.length, y.length); let p = 0, k = 0; while (p < n && x[p] === y[p]) p++; while (k < n - p && x[x.length - 1 - k] === y[y.length - 1 - k]) k++; return [{at: at + p, del: x.length - k - p, ins: y.slice(p, y.length - k)}]; };
    const A = v.split('\n'), B = out.split('\n'); if (A.length !== B.length) return one(v, out, 0);
    let o = 0; const ed = []; A.forEach((l, i) => { ed.push(...one(l, B[i], o)); o += l.length + 1; }); return ed;
  }
  // the height on the screen of a place of the text; scrolling that is corrected once the box has measured its lines
  const spotY = (ta, p) => ta.rich ? ta.spot(p).top : ta.getBoundingClientRect().top + (measure(ta, [{s: p, e: p}])[0][0]?.y || 0);
  function settle(fn) { fn(); const ta = $('#dx-text', D.host); if (ta?.rich) requestAnimationFrame(() => requestAnimationFrame(() => { if (ta.isConnected) fn(); })); }
  function richMarks(ta) {      // comments, suggestions, cursors, fresh words and writers, drawn inside the text
    const R = D.R, B = R && R.B; if (!B || D.composing || !boxOk(ta)) return; const C = ta.comp, at = i => C ? C.at(i) : B.off[i], till = i => C ? C.at(i, true) : B.off[i];
    if (D.fresh) D.fresh = D.fresh.filter(f => Date.now() - f.t < FRESH_MS);
    const out = [], now = Date.now();
    if (D.auth) { let i = 0; const n = B.vis.length; while (i < n) { let j = i + 1; while (j < n && B.vis[j].a === B.vis[i].a) j++; out.push({s: at(i), e: till(j), cls: 'dx-aut', style: `--c:${auHue(B.vis[i].a)}`}); i = j; } }
    if (D.pasted) { const P = pastedFlags(B), n = P.length; for (let i = 0; i < n; i++) if (P[i]) { let j = i + 1; while (j < n && P[j]) j++; out.push({s: at(i), e: till(j), cls: 'dx-paste'}); i = j; } }
    for (const f of D.fresh || []) {
      const op = f.op, age = (now - f.t) / 1000;
      if (op.k === 'i') { const n = Array.from(op.t).length, s0 = visBefore(B, [op.c, f.a]), e0 = visAfter(B, [op.c + n - 1, f.a]); if (!D.auth && s0 != null && e0 != null && e0 > s0) out.push({s: at(s0), e: till(e0), cls: 'dx-newt', style: `--c:${auHue(f.a)};animation-delay:-${Math.floor(age / 5) * 5}s`}); }
      else if (op.r && op.r.length && age < 12) { const p = visBefore(B, [op.r[0][0], op.r[0][1]]); if (p != null) out.push({at: at(p), key: 'del' + op.c + f.a, cls: 'dx-rdel', style: `--c:${auHue(f.a)}`}); }
    }
    for (const a of activeAuthors(90000)) { const sp = lastSpot(a); if (sp != null) out.push({at: at(Math.min(sp, B.vis.length)), key: 'cur' + a, cls: 'dx-rcur' + (typingNow(a) ? ' typing' : ''), style: `--c:${auHue(a)}`, name: peopleName(a).split(' ')[0]}); }
    for (const c of R.comments) {
      if (c.parent || c.state !== 'open' || !c.anchor || c.ins || (C && c.rep != null)) continue;
      const a = visBefore(B, c.anchor[0]), b = visAfter(B, c.anchor[1]); if (a == null || b == null || b <= a) continue;
      out.push({s: at(a), e: till(b), cls: 'dx-rm ' + (D.selCm === c.id ? 'sel' : c.rep != null ? 'sg' : 'cm')});
    }
    const wr = boxSpan(); if (wr) out.push({s: at(wr[0]), e: till(wr[1]), cls: 'dx-rm sel'});      // the text a comment is being written about
    if (C) for (const [n, it] of C.items.entries()) {
      const id = it.kind === 'ins' ? it.id : it.ids[0]; if (!id || it.t <= it.f) continue; const sel = it.kind === 'ins' ? id === D.selCm : it.ids.includes(D.selCm);
      if (ta.unseen(it.f, it.t)) out.push({line: it.f, cls: 'dx-chg' + (it.kind === 'ins' || C.items[n + 1]?.kind === 'ins' ? '' : ' del') + (sel ? ' sel' : ''), ref: id});      // a new title, list…: no words of its own to show
      else out.push({s: it.f, e: it.t, cls: (it.kind === 'ins' ? 'dx-ins' + (it.mine ? ' mine' : '') : 'dx-t dx-del') + (sel ? ' sel' : ''), ref: id});
    }
    ta.mark(out); pickShow(ta);
  }
  /* ---- other people's cursors and their latest changes, drawn over the text box (Edit mode); the changes fade after a few seconds */
  const FRESH_MS = 45000;      // what others just wrote stays in their color for this long, then fades back to normal
  function measure(ta, items) {     // items: [{s, e}] sorted, not overlapping (offsets in ta.value) -> the rectangles of each, relative to the text box
    if (ta.rich) { const o = ta.getBoundingClientRect(); return items.map(it => ta.rects(it.s, it.e).map(r => ({x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height}))); }
    let m = D.mirror; if (!m) { m = D.mirror = document.createElement('div'); m.setAttribute('aria-hidden', 'true'); document.body.appendChild(m); }
    const cs = getComputedStyle(ta);
    m.style.cssText = `position:absolute;left:-99999px;top:0;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;word-break:${cs.wordBreak};box-sizing:border-box;border:0;width:${ta.clientWidth}px;padding:${cs.paddingTop} ${cs.paddingRight} ${cs.paddingBottom} ${cs.paddingLeft};font-family:${cs.fontFamily};font-size:${cs.fontSize};font-weight:${cs.fontWeight};font-style:${cs.fontStyle};letter-spacing:${cs.letterSpacing};line-height:${cs.lineHeight};tab-size:${cs.tabSize};text-indent:${cs.textIndent}`;
    m.textContent = ''; const text = ta.value, spans = []; let pos = 0;
    for (const it of items) { m.append(text.slice(pos, it.s)); const sp = document.createElement('span'); sp.textContent = text.slice(it.s, it.e); m.append(sp); spans.push(sp); pos = it.e; }
    const o = m.getBoundingClientRect(), lh = parseFloat(cs.lineHeight) || parseFloat(cs.fontSize) * 1.5;
    return spans.map(sp => { const rs = [...sp.getClientRects()].map(r => ({x: r.left - o.left, y: r.top - o.top, w: r.width, h: r.height || lh})); if (!rs.length) rs.push({x: sp.offsetLeft, y: sp.offsetTop, w: 0, h: lh}); return rs; });
  }
  function remoteLayer() {
    const host = D.host, ta = $('#dx-text', host), pg = $('#dx-page', host); let lay = $('#dx-rem', host);
    if (ta?.rich) { lay && lay.remove(); if (edMode() && !D.view) richMarks(ta); return; }
    const R = D.R, B = R && R.B;
    if (!ta || !pg || !B || D.mode !== 'write' || D.view || ta.value !== B.text) { lay && lay.remove(); if (D.recent?.length) { D.recent = []; paintMirror(); } return; }
    if (D.fresh) D.fresh = D.fresh.filter(f => Date.now() - f.t < FRESH_MS);
    const marks = [];     // {s, e, kind, a, age}
    for (const f of D.fresh || []) {
      const op = f.op, age = (Date.now() - f.t) / 1000;
      if (op.k === 'i') { const n = Array.from(op.t).length, s0 = visBefore(B, [op.c, f.a]), e0 = visAfter(B, [op.c + n - 1, f.a]); if (s0 != null && e0 != null && e0 > s0) marks.push({s: B.off[s0], e: B.off[e0], kind: 'add', a: f.a, age}); }
      else if (op.r && op.r.length && age < 12) { const p = visBefore(B, [op.r[0][0], op.r[0][1]]); if (p != null) marks.push({s: B.off[p], e: B.off[p], kind: 'del', a: f.a, age}); }
    }
    D.recent = marks.filter(m => m.kind === 'add' && m.e > m.s).map(m => ({s: m.s, e: m.e, a: m.a, age: m.age})); paintMirror();
    for (const a of activeAuthors(90000)) { const sp = lastSpot(a); if (sp != null) { const o = B.off[Math.min(sp, B.vis.length)]; marks.push({s: o, e: o, kind: 'cur', a, age: 0}); } }
    // comments and suggestions: marked in the text you are editing, the one you opened stronger
    const cmr = {cm: [], sg: [], sel: []};
    for (const c of R.comments) {
      if (c.parent || c.state !== 'open' || !c.anchor) continue;
      const a = visBefore(B, c.anchor[0]), b = visAfter(B, c.anchor[1]); if (a == null || b == null || b <= a) continue;
      (D.selCm === c.id ? cmr.sel : c.rep != null ? cmr.sg : cmr.cm).push({s: B.off[a], e: B.off[b]});
    }
    const wr = boxSpan(); if (wr) cmr.sel.push({s: B.off[wr[0]], e: B.off[wr[1]]});
    const hls = []; { HL_RE.lastIndex = 0; let m; while ((m = HL_RE.exec(B.text))) hls.push({s: m.index, e: m.index + m[0].length, c: m[1] || 'yellow'}); }
    if (!marks.length && !cmr.cm.length && !cmr.sg.length && !cmr.sel.length && !hls.length) { lay && lay.remove(); return; }
    const hlHtml = hls.length ? measure(ta, hls).map((rs, i) => rs.map(r => `<i class="hl hl-${hls[i].c}" style="left:${r.x}px;top:${r.y}px;height:${r.h}px;width:${r.w}px"></i>`).join('')).join('') : '';
    const merge = list => { const out = []; for (const x of list.sort((p, q) => p.s - q.s)) { const l = out[out.length - 1]; if (l && x.s <= l.e) l.e = Math.max(l.e, x.e); else out.push({s: x.s, e: x.e}); } return out; };
    const cmHtml = Object.entries(cmr).map(([k, list]) => { const iv = merge(list); return iv.length ? measure(ta, iv).map(rs => rs.map(r => `<i class="${k}" style="left:${r.x}px;top:${r.y}px;height:${r.h}px;width:${r.w}px"></i>`).join('')).join('') : ''; }).join('');
    // measure in one pass: ranges first (clipped so that they do not overlap), then every cursor/deletion point
    const rng = marks.filter(m => m.kind === 'add').sort((x, y) => x.s - y.s || x.e - y.e), items = []; let end = 0;
    for (const m of rng) { const s0 = Math.max(m.s, end); if (m.e > s0) { items.push({s: s0, e: m.e, m}); end = m.e; } }
    const pts = marks.filter(m => m.kind !== 'add').sort((x, y) => x.s - y.s);
    const rects = new Map();
    measure(ta, items).forEach((rs, i) => rects.set(items[i].m, rs));
    pts.forEach(p => { const r = measure(ta, [{s: p.s, e: p.s}])[0]; rects.set(p, r); });
    const par = ta.offsetParent || pg;       // the layer lives where the textarea's offsets are measured from (the wrapper of the colour layer)
    if (!lay) { lay = document.createElement('div'); lay.id = 'dx-rem'; lay.className = 'dx-rem'; }
    if (lay.parentNode !== par) par.appendChild(lay);
    lay.style.cssText = `left:${ta.offsetLeft + ta.clientLeft}px;top:${ta.offsetTop + ta.clientTop}px;width:${ta.clientWidth}px;height:${ta.offsetHeight}px`;
    lay.innerHTML = hlHtml + cmHtml + marks.map(m => (rects.get(m) || []).map((r, i) => {
      const c = `--c:${auHue(m.a)};left:${r.x}px;top:${r.y}px;height:${r.h}px;`;
      if (m.kind === 'add') return '';       // what others wrote is shown as colored text (see paintMirror), not as a highlight
      if (m.kind === 'del') return `<i class="del" style="${c}animation-delay:-${m.age.toFixed(2)}s"></i>`;
      return `<i class="cur ${typingNow(m.a) ? 'typing' : ''}" style="${c}" data-n="${esc(peopleName(m.a).split(' ')[0])}"></i>`;
    }).join('')).join('');
  }
  function caretComment(ta) {      // the cursor is inside a commented piece of text: show that comment in the panel
    const R = D.R, B = R && R.B; if (!B || !boxOk(ta) || ta.selectionStart !== ta.selectionEnd) return;
    const p = fromBox(ta, ta.selectionStart); let hit = null;
    if (ta.comp) { const it = ta.comp.items.find(x => (x.kind === 'ins' || x.struck) && x.f <= ta.selectionStart && ta.selectionStart <= x.t && x.t > x.f); hit = it ? it.id || it.ids[0] : null; }
    if (!hit) for (const c of R.comments) { if (c.parent || c.state !== 'open' || !c.anchor) continue; const a = visBefore(B, c.anchor[0]), b = visAfter(B, c.anchor[1]); if (a != null && b != null && b > a && B.off[a] <= p && p <= B.off[b]) { hit = c.id; break; } }
    if (hit === (D.selCm || null) || (!hit && !D.selCm)) return;
    if (!hit && D.selCm) { D.selCm = null; paintSide(); return; }
    if (D.side === 'cite' && citeAt(ta)) { D.selCm = hit; remoteSoon(); return; }      // a citation is being changed in Cite: it stays open
    D.selCm = hit; D.side = 'comments'; paintSide(); $(`.dx-c[data-cm="${CSS.escape(hit)}"]`, D.host)?.scrollIntoView({block: 'nearest', behavior: 'smooth'});
  }
  const remoteSoon = () => { if (D.remT) return; D.remT = requestAnimationFrame(() => { D.remT = 0; if (D.R) { remoteLayer(); placeBox(); } }); };
  const scTop = sc => sc === document.scrollingElement ? 0 : sc.getBoundingClientRect().top;      // where the scrolling area begins on the screen (the page itself: 0)
  function scrollRatio() { const sc = scroller(), m = sc.scrollHeight - sc.clientHeight; return m > 0 ? sc.scrollTop / m : 0; }
  async function gotoMode(mode) {
    const host = D.host, ratio = scrollRatio();
    if (mode === 'preview' && D.mode !== 'preview') D.prevMode = D.mode;
    D.sel = selection(); if (D.mode === 'suggest') await flushAll(); D.mode = mode; D.view = null; D.focusSrc = mode === 'suggest'; const S = D.sel; paint();
    if (mode === 'write') { const ta = $('#dx-text', host); if (ta) { ta.focus({preventScroll: true}); const o = D.R.B.off, n = D.R.B.vis.length; if (S && S.b <= n) { ta.setSelectionRange(o[S.a], o[S.b]); D.sel = selection(); tblTools(); } } } else if (mode === 'suggest') tblTools();
    const sc = scroller(), m = sc.scrollHeight - sc.clientHeight; sc.scrollTop = Math.max(0, ratio * m);
  }
  const togglePreview = () => gotoMode(D.mode === 'marks' && D.can ? 'write' : D.mode === 'preview' ? (D.prevMode && D.prevMode !== 'preview' && (D.can || D.prevMode !== 'suggest') ? D.prevMode : D.can ? 'write' : 'marks') : 'preview');
  function jumpToOffset(off) {
    const ta = $('#dx-text', D.host);
    if (ta && ta.rich && edMode()) return settle(() => { const sc = scroller(); sc.scrollTop = Math.max(0, sc.scrollTop + ta.spot(inBox(ta, off)).top - scTop(sc) - sc.clientHeight / 3); });
    if (ta && D.mode === 'write') { const r = ta.getBoundingClientRect(), len = Math.max(1, ta.value.length); const sc = scroller(); sc.scrollTop = Math.max(0, sc.scrollTop + r.top - scTop(sc) + (off / len) * r.height - sc.clientHeight / 3); return; }
    const fl = $('.dx-flag', D.host); if (fl) fl.scrollIntoView({block: 'center', behavior: 'smooth'});
  }
  /* ---- outline: the headings of the document, next to the text (over it when there is no room); a click goes there */
  // [{s, e, lvl, text}] in the order of the text: the same headings as Preview (none inside code)
  function headingsOf(text) {
    const out = [], lines = text.split('\n'); let at = 0, code = false;
    lines.forEach((l, i) => {
      if (/^\s*```/.test(l)) code = !code;
      else if (!code) {
        const m = /^(#{1,6})\s+(.*)$/.exec(l), table = m && l.includes('|') && /^\s*\|?\s*:?-+:?\s*(\|\s*:?-+:?\s*)+\|?\s*$/.test(lines[i + 1] || '');
        if (m && !table) out.push({s: at, e: at + l.length, lvl: m[1].length, text: headText(m[2])});
      }
      at += l.length + 1;
    });
    return out;
  }
  // a heading without its marks: alignment, bold, colors, links, citations
  const headText = t => Maths.plain(t).replace(AL_MARK, '').replace(/!\[([^\]]*)\]\([^)]*\)(\{\d{1,3}%[^{}\n]{0,60}\})?/g, '$1').replace(/\[([^\]]*)\]\([^)]*\)/g, '$1').replace(/\s*\[[^\]\n]*@[^\]\n]*\]/g, '')
    .replace(/<\/?(?:u|su[bp])>|==(\{(green|blue|pink|orange|yellow)\})?|\{(red|orange|green|blue|purple|grey|gray)\}|\{\/\}|\{[\d.]+pt\}|\{(?:font|box|panels):[\w %]+\}|\{\/(?:pt|font|box)\}|\*\*|~~|`/g, '').replace(/(^|[^\w*])[*_](\S(?:.*?\S)?)[*_](?![\w*])/g, '$1$2').replace(/\s+#+\s*$/, '').trim();
  const olWanted = () => { try { return localStorage.getItem('papershelf-outline') === '1'; } catch (e) { return !!D.olOn; } };
  const olShown = () => !D.view && (D.olSide ? olWanted() : !!D.olPop);
  // every tab with its headings; the tab on screen from the text in the editor
  function outlineData() {
    const R = D.R, cur = curTab();
    return R.tabs.map(t => ({key: t.key, name: tabLabel(t), cur: t.key === cur.key, hs: headingsOf(t.key === cur.key ? R.B.text : R.F.text.slice(t.s, t.e))}));
  }
  // folded sections, on this computer: {document: [ids]}; a heading's id is that of its first character, so it stays folded while the text around it changes
  const olFolds = () => { try { return JSON.parse(localStorage.getItem('papershelf-outline-folds') || '{}') || {}; } catch (e) { return D.olFoldMem || {}; } };
  function saveFolds(set) {
    const all = olFolds(); delete all[D.id]; if (set.size) all[D.id] = [...set];
    const ks = Object.keys(all); ks.slice(0, Math.max(0, ks.length - 60)).forEach(k => delete all[k]);
    D.olFoldMem = all; try { localStorage.setItem('papershelf-outline-folds', JSON.stringify(all)); } catch (e) { /* ignore */ }
    paintOutline();
  }
  // every tab and heading: its id, whether something is under it, and the entry that stands for it when it is folded away
  function outlineTree(T) {
    const R = D.R, multi = hasTabs(R), shut = new Set(olFolds()[D.id] || []);
    return T.map(t => {
      const B = t.cur ? R.B : R.F, at = t.cur ? 0 : R.tabs.find(x => x.key === t.key).s, tid = 'tab:' + t.key, tabShut = multi && shut.has(tid), up = [];
      const hs = t.hs.map((x, i) => {
        while (up.length && up[up.length - 1].lvl >= x.lvl) up.pop();
        const n = B.vis[offToIdx(B, at + x.s)], id = n ? n.c + '|' + n.a : '', by = up.find(u => u.shut);
        let kids = false; for (let j = i + 1; j < t.hs.length && t.hs[j].lvl > x.lvl; j++) if (t.hs[j].text) { kids = true; break; }
        const h = {id, i, lvl: x.lvl, text: x.text, kids, shut: !!x.text && kids && shut.has(id), show: tabShut ? -1 : by ? by.i : i}; up.push(h); return h;
      });
      return {id: tid, key: t.key, name: t.name, cur: t.cur, kids: multi && hs.some(h => h.text), shut: tabShut, hs};
    });
  }
  function foldOutline(id, to) {      // to: true folds, false opens, nothing: the other way
    const set = new Set(olFolds()[D.id] || []), fold = to ?? !set.has(id); if (fold === set.has(id)) return;
    fold ? set.add(id) : set.delete(id); saveFolds(set);
  }
  const olParents = () => (D.olTree || []).flatMap(t => t.hs.filter(h => h.text && h.kids));
  const olAllShut = () => { const P = olParents(); return P.length ? P.every(h => h.shut) : (D.olTree || []).some(t => t.kids && t.shut); };
  function foldAll() { saveFolds(new Set(olAllShut() ? [] : [...(olFolds()[D.id] || []), ...olParents().map(h => h.id)])); }      // the main sections stay, or everything opens
  let olT = 0; const outlineSoon = () => { clearTimeout(olT); olT = setTimeout(() => { if (D.host && D.R && document.contains(D.host)) paintOutline(); }, 120); };
  function placeOutline() {      // beside the text when it leaves enough room for writing, otherwise over it
    const main = $('.dx-main', D.host), dx = $('.dx', D.host); if (!main || !dx || !D.R) return;
    D.olSide = (!D.split || D.mode === 'preview') && window.innerWidth > 1000 && main.clientWidth >= 1020;
    const on = olShown(), was = dx.className, btn = $('#dx-olbtn', D.host), nav = $('#dx-ol', D.host);
    dx.classList.toggle('ol-side', on && D.olSide); dx.classList.toggle('ol-over', on && !D.olSide); nav.hidden = !on;
    btn.classList.toggle('on', on); btn.setAttribute('aria-expanded', on); btn.hidden = !!D.view;
    if (was !== dx.className) { const ta = $('#dx-text', D.host); if (ta) autosize(ta); remoteSoon(); placeFloat(); if (on) paintOutline(); }      // the text has another width now
  }
  function paintOutline() {
    placeOutline(); const el = $('#dx-ol', D.host); if (!el || el.hidden) return;
    const T = outlineData(), multi = hasTabs(D.R), any = T.some(t => t.hs.length); D.olData = T; D.olPos = null;
    const tree = D.olTree = outlineTree(T), allShut = olAllShut(), foldable = tree.some(t => t.kids || t.hs.some(x => x.kids));
    const fold = (x, name) => x.kids ? `<button class="dx-ol-f" data-dx-olf="${esc(x.id)}" aria-expanded="${!x.shut}" aria-label="${x.shut ? 'Show' : 'Hide'} what is under ${esc(name)}" title="${x.shut ? 'Show' : 'Hide'} the ${x.key ? 'sections of this tab' : 'subsections'}">${ic('caret')}</button>` : '';
    const h = `<div class="dx-ol-h"><b>Outline</b><span class="grow"></span>${foldable ? `<button class="dx-ol-all" data-dx="outline-all" title="${allShut ? 'Show all the subsections' : 'Show only the main sections'}">${allShut ? 'Expand all' : 'Collapse all'}</button>` : ''}<button data-dx="outline" title="Hide the outline" aria-label="Hide the outline">×</button></div><div class="dx-ol-l">${tree.map(t => {
      const min = Math.min(...t.hs.map(x => x.lvl));
      return (multi ? `<div class="dx-ol-r">${fold(t, t.name)}<button class="dx-ol-tab ${t.cur ? 'on' : ''}" data-dx-ol="${esc(t.key)}|-1" title="${esc(t.name)}"><span>${esc(t.name)}</span></button></div>` : '')
        + t.hs.map(x => x.text && x.show === x.i ? `<div class="dx-ol-r l${Math.min(4, x.lvl - min + 1)}">${fold(x, x.text)}<button class="dx-ol-i" data-dx-ol="${esc(t.key)}|${x.i}" title="${esc(x.text)}"><span>${esc(x.text)}</span></button></div>` : '').join('');
    }).join('')}${any ? '' : `<p class="muted small">No headings yet. ${D.can ? 'Start a line with <code>#</code>, <code>##</code>, <code>###</code> or <code>####</code>, or choose a heading in the toolbar: the sections appear here.' : 'The sections appear here when the document has headings.'}</p>`}</div>`;
    if (el.dataset.h !== h) { const top = $('.dx-ol-l', el)?.scrollTop ?? D.olTop ?? 0, f = el.contains(document.activeElement) ? document.activeElement : null, fk = f && (f.dataset.dxOlf ? `[data-dx-olf="${CSS.escape(f.dataset.dxOlf)}"]` : f.dataset.dxOl ? `[data-dx-ol="${CSS.escape(f.dataset.dxOl)}"]` : f.dataset.dx ? `[data-dx="${f.dataset.dx}"]` : ''); el.innerHTML = h; el.dataset.h = h; $('.dx-ol-l', el).scrollTop = top; if (fk) $(fk, el)?.focus({preventScroll: true}); D.olMark = null; }
    markOutline();
  }
  // where the headings on screen are: [{key, i, y, h}], y from the top of the text's page
  function headingSpots() {
    const pg = $('#dx-page', D.host), T = D.olData || outlineData(), cur = T.find(t => t.cur); if (!pg || !cur) return [];
    const o = pg.getBoundingClientRect().top, B = D.R.B, ta = $('#dx-text', pg), src = $('#dx-src', pg);
    if (ta) { const y0 = ta.getBoundingClientRect().top - o; return measure(ta, ta.rich ? cur.hs.map(x => ({s: inBox(ta, x.e), e: inBox(ta, x.e)})) : cur.hs).map((r, i) => ({key: cur.key, i, y: y0 + r[0].y, h: r[0].h})); }
    if (src) {
      const spans = [...src.querySelectorAll('.dx-t[data-a]')]; let k = 0; const out = [];
      cur.hs.forEach((x, i) => {
        const a = offToIdx(B, x.s); while (k < spans.length && +spans[k].dataset.b <= a) k++;
        const sp = spans[k], n = sp?.firstChild; if (!n) return;
        const r = document.createRange(), p = Math.max(0, Math.min(B.off[a] - B.off[+sp.dataset.a], n.length - 1)); r.setStart(n, p); r.setEnd(n, Math.min(n.length, p + 1));
        const b = r.getBoundingClientRect(); out.push({key: cur.key, i, y: b.top - o, h: b.height});
      });
      return out;
    }
    const parts = [...pg.querySelectorAll('.dx-tabpart')];
    return (parts.length ? T : [cur]).flatMap((t, k) => {
      const box = parts.length ? parts[k] : $('.dx-prev', pg); if (!box) return [];
      const els = [...box.querySelectorAll('h3, h4, h5, h6')].filter(e => !e.closest('blockquote')), out = [];
      if (parts.length) { const b = box.getBoundingClientRect(); out.push({key: t.key, i: -1, y: b.top - o, h: 24}); }
      t.hs.forEach((_x, i) => { const b = els[i]?.getBoundingClientRect(); if (b) out.push({key: t.key, i, y: b.top - o, h: b.height}); });
      return out;
    });
  }
  // the section at the top of the window is marked in the outline
  function markOutline() {
    const el = $('#dx-ol', D.host), pg = $('#dx-page', D.host); if (!el || el.hidden || !pg) return;
    let key = D.olPin;
    if (!key) {
      const w = pg.clientWidth + 'x' + pg.scrollHeight; if (!D.olPos || D.olPos.w !== w) D.olPos = {w, l: headingSpots()};
      const line = ($('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0) + 60 - pg.getBoundingClientRect().top; let hit = null;
      for (const p of D.olPos.l) if (p.y <= line) hit = p;
      key = hit ? hit.key + '|' + hit.i : '';
    }
    if (key) { const k = key.lastIndexOf('|'), h = D.olTree?.find(t => t.key === key.slice(0, k))?.hs[+key.slice(k + 1)]; if (h) key = key.slice(0, k + 1) + h.show; }      // folded away: the section it is under
    if (key === D.olMark) return; D.olMark = key;
    el.querySelectorAll('.dx-ol-i.on').forEach(b => { b.classList.remove('on'); b.removeAttribute('aria-current'); });
    const b = key && $(`.dx-ol-i[data-dx-ol="${CSS.escape(key)}"]`, el); if (!b) return;
    b.classList.add('on'); b.setAttribute('aria-current', 'location');
    const l = $('.dx-ol-l', el), r = b.getBoundingClientRect(), q0 = l.getBoundingClientRect(); if (r.top < q0.top) l.scrollTop -= q0.top - r.top + 30; else if (r.bottom > q0.bottom) l.scrollTop += r.bottom - q0.bottom + 30;
  }
  let olRaf = 0;
  function outlineScroll(e) {
    const l = e.target?.classList?.contains('dx-ol-l'); if (l) { D.olTop = e.target.scrollTop; return; }
    if (olRaf || !D.R || !D.host || !document.contains(D.host)) return;
    olRaf = requestAnimationFrame(() => { olRaf = 0; if (!D.R || !D.host) return; if (D.olPin && Date.now() - D.olPinT > 250) D.olPin = null; markOutline(); });
  }
  function toggleOutline() {
    if (D.olSide) { D.olOn = !olWanted(); try { localStorage.setItem('papershelf-outline', D.olOn ? '1' : '0'); } catch (e) { /* ignore */ } } else D.olPop = !D.olPop;
    placeOutline();
  }
  function closeOutlinePop() { D.olPop = false; placeOutline(); }
  async function gotoHeading(key, i) {
    if (D.olPop) closeOutlinePop();
    const all = !!$('.dx-tabpart', D.host);
    if (!all && key !== curTab().key) { if (D.mode === 'suggest') await flushAll(); if (!D.R.tabs.some(t => t.key === key)) return; selectTab(key, {focus: false}); }
    D.olData = outlineData();
    const pg = $('#dx-page', D.host), sc = scroller(), ta = $('#dx-text', D.host), x = D.olData.find(t => t.key === key)?.hs[i];
    if (ta && D.can) { ta.focus({preventScroll: true}); const at = x ? inBox(ta, x.e) : 0; ta.setSelectionRange(at, at); D.sel = selection(); presSoon(); }      // ready to write there
    const p = headingSpots().find(s => s.key === key && s.i === i);
    if (!p && i >= 0) return;
    const y = p ? p.y : 0; sc.scrollTop = Math.max(0, sc.scrollTop + pg.getBoundingClientRect().top - scTop(sc) + y - ($('#dx-stick', D.host)?.offsetHeight || 0) - 14);
    D.olPin = key + '|' + i; D.olPinT = Date.now(); D.olMark = null; paintOutline();
    if (p) { $('.dx-olflash', pg)?.remove(); const f = document.createElement('i'); f.className = 'dx-olflash'; f.style.cssText = `top:${p.y - 3}px;height:${p.h + 6}px`; f.addEventListener('animationend', () => f.remove()); pg.appendChild(f); }
  }
  /* ---- find in the document (find.js): the lens in the toolbar, or Ctrl/⌘ + F */
  const Fd = Find.create({
    page: () => D.host && $('#dx-page', D.host), stick: () => D.host && $('#dx-stick', D.host), scroller, top: () => scTop(scroller()), measure,
    plain: () => { const ta = $('#dx-text', D.host); return ta && !ta.rich ? ta : null; },
    whole: on => { if (D.host) $('#dx-text', D.host)?.whole?.(on); },
    caret() {      // where I am: the cursor in the text, or what is selected in the page
      const ta = $('#dx-text', D.host); if (ta && !ta.rich) return ta.selectionStart; if (ta) { const x = ta.view.domAtPos(ta.selectionStart); return x.node.nodeType === 3 ? {node: x.node, off: x.offset} : null; }
      const s = getSelection(); if (!s.rangeCount) return null; const r = s.getRangeAt(0); return r.startContainer.nodeType === 3 && $('#dx-page', D.host)?.contains(r.startContainer) ? {node: r.startContainer, off: r.startOffset} : null;
    },
    others() {      // the tabs that are not on screen, as Preview shows them
      const R = D.R; if (!R || !hasTabs(R) || seeAll() || D.view) return []; const src = autoRefs(R.F.text), res = resolveCites(oneRefs(src)), P = splitTabsText(res.text), k = curTab().key;
      return R.tabs.map((t, i) => ({key: t.key, name: tabLabel(t), html: P[i] && t.key !== k ? prevWrap('', mdHtml(P[i].body), res.used, i === R.tabs.length - 1, src) : ''})).filter(t => t.html);
    },
    // replacing: only in the text that can be written
    say: (t, ok) => toast(t, ok ? 'ok' : 'info'),
    canReplace: () => !!D.R && !!D.can && !D.view && edMode() && !!$('#dx-text', D.host),
    spot(r) {      // a range of the page -> where it is in the text, or null: a citation, the list of references, a number that is drawn, something already struck out
      const ta = $('#dx-text', D.host), fixed = n => { const e = n.parentElement?.closest('[contenteditable="false"], .dx-r-cite, .dx-r-refs, .dx-r-bul, .dx-r-pb'); return !ta.contains(n) || (e && ta.contains(e) && e !== ta); };
      if (!ta?.rich || fixed(r.startContainer) || fixed(r.endContainer)) return null; const a = ta.view.posAtDOM(r.startContainer, r.startOffset), b = ta.view.posAtDOM(r.endContainer, r.endOffset);
      return b <= a || ta.struckIn(a + 1, b - 1) || ta.value.slice(a, b).includes('\n') ? null : [a, b];
    },
    replace(L) {      // [[from, to, words]], in order: one step of Undo -> how many
      const ta = $('#dx-text', D.host), S = D.mode === 'write' && D.hist?.undo; if (S?.length) S[S.length - 1].t = 0; let n = L.length;
      if (ta.rich) n = ta.replaceIn(L); else if (editMany(L.map(([a, b, s]) => ({at: a, del: b - a, ins: s})))) { ta.value = D.R.B.text; autosize(ta); paintMirror(); remoteSoon(); }
      if (S?.length) S[S.length - 1].t = 0; D.sel = selection(); return n;
    },
    async go(key) { if (D.mode === 'suggest') await flushAll(); if (D.R?.tabs.some(t => t.key === key)) selectTab(key, {focus: false}); },
    done(at) {      // closed: what was found is selected, ready to be changed
      const ta = D.host && $('#dx-text', D.host), src = D.host && $('#dx-src[contenteditable]', D.host); if (!D.R) return;
      if (ta) {
        if (Array.isArray(at)) ta.setSelectionRange(at[0], at[1]);
        else if (at?.startContainer.isConnected && ta.contains(at.startContainer) && !at.startContainer.parentElement.closest('.dx-r-refs')) { const a = ta.view.posAtDOM(at.startContainer, at.startOffset), b = ta.view.posAtDOM(at.endContainer, at.endOffset); ta.setSelectionRange(a, Math.max(a, b)); }
        if (D.can) ta.focus({preventScroll: true}); D.sel = selection(); tblTools(); return;
      }
      src?.focus({preventScroll: true}); if (at?.startContainer?.isConnected) { const s = getSelection(); s.removeAllRanges(); s.addRange(at.cloneRange()); }
    }
  });
  const findHere = () => !!(D.R && D.host && document.contains(D.host) && $('#dx-page', D.host)?.getClientRects().length) && !$('.modal-wrap') && !(typeof Reader !== 'undefined' && Reader.isOpen()) && !(typeof Help !== 'undefined' && Help.isOpen());
  function findOpen(rep) {      // some words selected in the text are what one looks for
    popOff(); hideBubble(); closePop(); const f = document.activeElement, ta = $('#dx-text', D.host), s = ta && !ta.rich ? (f === ta ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : '') : $('#dx-page', D.host).contains(getSelection().anchorNode) ? String(getSelection()) : '', t = s.trim();
    Fd.open(t && t.length <= 120 && !/\n/.test(t) ? t : '', rep === true);
  }
  document.addEventListener('keydown', e => {      // before the text and the browser
    if (e.isComposing || e.altKey) return; const mod = e.metaKey || e.ctrlKey, is = (k, c) => e.key.toLowerCase() === k || (e.code === c && !/^[a-z]$/i.test(e.key));
    if (is('h', 'KeyH') && (e.metaKey ? e.shiftKey : e.ctrlKey && !e.shiftKey) && findHere()) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) findOpen(true); return; }
    if (mod && !e.shiftKey && is('f', 'KeyF') && findHere()) { e.preventDefault(); e.stopPropagation(); if (!e.repeat) findOpen(); return; }
    if (!Fd.on() || !findHere()) return;
    if ((mod && is('g', 'KeyG')) || (e.key === 'F3' && !mod)) { e.preventDefault(); e.stopPropagation(); Fd.step(e.shiftKey ? -1 : 1); }
    else if (e.key === 'Escape' && !Fd.has(e.target) && !D.pop && !popNow && !box && !$('.dx-pop', D.host) && (e.target === document.body || e.target.closest?.('#dx-page'))) { e.preventDefault(); e.stopPropagation(); Fd.close(); }
  }, true);
  /* ---- zoom: how large the text of the documents is on this screen (kept on this computer, never written in the document) */
  const ZOOMS = [75, 90, 100, 110, 125, 150, 175, 200];
  const zoomNow = () => { let z = D.zoom; if (!z) { try { z = +localStorage.getItem('papershelf-doczoom'); } catch (e) { /* ignore */ } } return ZOOMS.includes(z) ? z : 100; };
  function applyZoom() {
    const z = zoomNow(), pg = $('#dx-page', D.host); if (!pg) return;
    pg.style.setProperty('--dx-z', z / 100); setPt();
    paintZoom(); fitSheet();
  }
  function paintZoom() {
    const z = zoomNow(); $$('.dx-zoom-v', D.host).forEach(v => { v.textContent = z + '%'; });
    D.host.querySelectorAll('[data-dx-zoom]').forEach(b => { const k = +b.dataset.dxZoom; if (k) b.setAttribute('aria-disabled', k < 0 ? z === ZOOMS[0] : z === ZOOMS[ZOOMS.length - 1]); });
  }
  // one point of the document on this screen (--dx-pt): the normal text is 16 px large here, whatever its size in points; in page view points are points
  const basePt = () => sheetFormat()?.pt || D.R?.lay?.pt || 12;
  function setPt() { const pg = $('#dx-page', D.host); if (!pg || !D.R) return; const v = `calc(${+(16 / basePt()).toFixed(4)}px * var(--dx-z, 1))`; if (pg.style.getPropertyValue('--dx-pt') !== v) pg.style.setProperty('--dx-pt', v);
    const f = docFont(); if (f) pg.style.setProperty('--dx-font', FONTS[f]); else pg.style.removeProperty('--dx-font');
    // the layout of the whole document, while writing too: justified text, first-line indent, line spacing (a funder's page format has its own)
    const L = D.R.lay || {}, sp = !sheetFormat() && L.spacing ? String(+(1.2 * L.spacing).toFixed(3)) : '', key = [!!L.align, !!L.indent, sp, f, L.cap, L.gap].join(); if (pg.dataset.lay === key) return;
    pg.dataset.lay = key; pg.classList.toggle('ed-just', !!L.align); pg.classList.toggle('ed-ind', !!L.indent); pg.classList.toggle('cap-text', L.cap === 'text' || !!sheetFormat()); pg.classList.toggle('cap-band', L.cap === 'band' && !sheetFormat()); for (const k of ['no', 'l', 'xl']) pg.classList.toggle('gap-' + k, gapOf(L) === k); if (sp) pg.style.setProperty('--dx-lh', sp); else pg.style.removeProperty('--dx-lh');
    const ta = $('#dx-text', pg); if (ta?.rich) { ta.view.requestMeasure(); remoteSoon(); } else if (ta) autosize(ta); }
  const docFont = () => { const f = sheetFormat() ? '' : D.R?.lay?.font; return FONTS[f] ? f : ''; };      // the font chosen for the whole document; with a funder's page format it is the funder's
  // the pages of the page view are enlarged as a picture, so that their lines and their number stay the same
  function fitSheet() {
    const box = $('#dx-sheetbox', D.host), sh = $('#dx-sheet', D.host); if (!box || !sh) return;
    const cs = getComputedStyle(box.parentElement), z0 = zoomNow() / 100, fit = (box.parentElement.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight)) / sh.offsetWidth, z = z0 > 1 ? z0 * Math.min(1, fit) : Math.min(z0, fit);      // 100%: the whole width of the sheet is seen, also in a narrow panel
    sh.style.transform = z === 1 ? '' : `scale(${z})`;
    box.style.width = sh.offsetWidth * z + 'px'; box.style.height = sh.offsetHeight * z + 'px';
  }
  // what is at the top of the window now -> a function that says where it is afterwards (both from the top of the screen)
  function readingPoint() {
    const pg = $('#dx-page', D.host), ta = $('#dx-text', pg), y = Math.max($('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0, scTop(scroller())) + 8, b = pg.getBoundingClientRect();
    if (b.top >= y) return null;      // the beginning of the document is on screen: nothing to keep
    if (ta) {      // the line of text (up to its line break) and how far down it
      const starts = [0]; for (let i = ta.value.indexOf('\n'); i >= 0; i = ta.value.indexOf('\n', i + 1)) starts.push(i + 1);
      const at = () => measure(ta, starts.map(s => ({s, e: s}))).map(r => r[0].y), l = at(), t = y - ta.getBoundingClientRect().top;
      let k = 0; while (k + 1 < l.length && l[k + 1] <= t) k++;
      const end = a => k + 1 < a.length ? a[k + 1] : ta.offsetHeight, f = Math.min(1, Math.max(0, (t - l[k]) / Math.max(1, end(l) - l[k])));
      return {y, now: () => { const a = at(); return ta.getBoundingClientRect().top + a[k] + f * (end(a) - a[k]); }};
    }
    const el = $('#dx-src', pg) || $('.dx-prev', pg) || pg, x = el.getBoundingClientRect().left + 12;
    const c = document.caretPositionFromPoint ? document.caretPositionFromPoint(x, y) : document.caretRangeFromPoint?.(x, y), n = c && (c.offsetNode || c.startContainer), o = c ? c.offset ?? c.startOffset : 0;
    if (n?.nodeType === 3 && n.length && el.contains(n)) {
      const r = document.createRange(), p = Math.min(o, n.length - 1); r.setStart(n, p); r.setEnd(n, p + 1);
      const top = r.getBoundingClientRect().top; return {y: top, now: () => r.getBoundingClientRect().top};
    }
    const f = (y - b.top) / b.height; return {y, now: () => { const q0 = pg.getBoundingClientRect(); return q0.top + f * q0.height; }};
  }
  function setZoom(dir) {      // -1 smaller, 1 larger, 0 back to 100%
    const z = zoomNow(), to = dir ? ZOOMS[ZOOMS.indexOf(z) + dir] : 100; if (!to || to === z || !D.R) return;
    const keep = readingPoint(), ta = $('#dx-text', D.host);
    D.zoom = to; try { localStorage.setItem('papershelf-doczoom', to); } catch (e) { /* ignore */ }
    chipsOff(true); closePop(); hideBubble(); applyZoom(); if (ta) autosize(ta);
    if (keep) scroller().scrollTop += keep.now() - keep.y;
    D.olPos = null; markOutline(); remoteSoon();
  }
  /* where my cursor is, told to the group (only inside the group) so that the others can keep away from my paragraph */
  function presSend() {
    if (!D.R || !D.can || D.R.gone || D.view || document.visibilityState !== 'visible') return;
    const B = D.R.B, S = selection(); let a = null;
    if (S && S.a > 0 && S.a <= B.vis.length) a = [B.vis[S.a - 1].c, B.vis[S.a - 1].a]; else if (B.head) a = B.head;
    const key = JSON.stringify(a), now = Date.now();
    if (key === D.presKey && now - D.presAt < 25000) return;
    if (now - D.presAt < 3000) { presSoon(); return; }
    D.presKey = key; D.presAt = now; api(`${base()}/${q(D.id)}/presence`, {method: 'POST', body: {a}}).catch(() => {});
  }
  function presSoon() { clearTimeout(D.presT); D.presT = setTimeout(presSend, 1200); }

  // ---- the page itself: textarea (write), coloured source (review) or formatted text (preview)
  const rangeTxt = nums => { const n = [...new Set(nums)].sort((x, y) => x - y), out = []; for (let i = 0; i < n.length;) { let j = i; while (j + 1 < n.length && n[j + 1] === n[j] + 1) j++; out.push(j === i ? String(n[i]) : j === i + 1 ? `${n[i]}, ${n[j]}` : `${n[i]}\u2013${n[j]}`); i = j + 1; } return out.join(', '); };
  // [@a], [@a; @b], [see @a, p. 4], [-@a] and a bare @a in the text: same rules as the server export (docexport.py)
  function citeSegs(g) {
    return g.split(/;|,(?=\s*-?@)/).map(x => x.trim()).filter(Boolean).map(seg => { const m = /^([^@]*?)(-?)@([A-Za-z0-9]+)(?:[ \t]*,?[ \t]*([^@]*))?$/.exec(seg); return m ? {pre: m[1].trim(), neg: !!m[2], key: m[3], loc: (m[4] || '').trim().replace(/^[,;\s]+|[,;\s]+$/g, '')} : {pre: seg, key: null}; });
  }
  // the citations of one document, in the order they come: group('@a; @b'), bare('a') -> what is written in their place (null: not a citation)
  // links: each paper is marked for links.js: \ue010 its number \ue011 what is shown \ue012
  function citer(links) {
    const by = new Map((D.R.papers || []).map(p => [p.label, p])), used = [], rs = D.R.refstyle || {}, br = rs.br || ['[', ']'];
    const num = p => { if (!used.includes(p)) used.push(p); return used.indexOf(p) + 1; }, L = (p, t) => links ? `\ue010${num(p)}\ue011${t}\ue012` : t;
    const yr = p => p.cite.slice(p.cite.lastIndexOf(', ') + 2), au = p => p.cite.slice(0, p.cite.lastIndexOf(', '));
    const group = g => {
      const segs = citeSegs(g);
      if (!/^\s*-?@/.test(g) && !segs.some(s => s.key && by.has(s.key))) return null;
      if (rs.numbered) {
        const items = [], bad = []; let plain = true;
        for (const s of segs) { const p = s.key && by.get(s.key); if (!p) { bad.push(s.key ? (s.pre || s.key) + '?' : s.pre); continue; } if (s.pre || s.loc) plain = false; items.push({n: num(p), pre: s.pre, loc: s.loc}); }
        const body = plain ? [...(items.length ? [rangeTxt(items.map(i => i.n)).replace(/\d+/g, n => L(used[n - 1], n))] : []), ...bad] : [...items.map(i => [i.pre, L(used[i.n - 1], i.n + (i.loc ? ', ' + i.loc : ''))].filter(Boolean).join(' ')), ...bad];
        return br[0] + body.join(', ') + br[1];
      }
      return '(' + segs.map(s => { const p = s.key && by.get(s.key); if (!p) return s.key ? (s.pre || s.key) + '?' : s.pre; if (!used.includes(p)) used.push(p); return (s.pre ? s.pre + ' ' : '') + L(p, (s.neg ? yr(p) : p.cite) + (s.loc ? ', ' + s.loc : '')); }).join('; ') + ')';
    };
    const bare = key => { const p = by.get(key); if (!p) return null; if (rs.numbered) return L(p, au(p) + ' ' + br[0] + num(p) + br[1]); if (!used.includes(p)) used.push(p); return L(p, au(p) + ' (' + yr(p) + ')'); };
    return {by, used, group, bare};
  }
  function resolveWith(text, C) {
    let out = Notes.noteMarks(text).replace(/<!-- \/?authors -->[ \t]*\n?/g, '').replace(/\][ \t]*[;,]?[ \t]*\[@/g, '; @').replace(/\[([^\]\n]{0,60}?-?@[^\]\n]{1,2000})\](?!\()/g, (m, g) => C.group(g) ?? m);
    out = out.replace(/(^|[^\w@.\-\/])@([A-Za-z][A-Za-z0-9]*)(?![\w@])/g, (m, pre, key) => { const x = C.bare(key); return x == null ? m : pre + x; });
    return {text: out, used: C.used};
  }
  const resolveCites = text => resolveWith(text, citer());
  const mdHtml = t => (typeof Notes !== 'undefined' && Notes.md) ? Notes.md(t, {spaces: true}) : esc(t).replace(/\n/g, '<br>');
  // a text cut at its tab lines: [{name, body}] (the same tabs as parseTabs)
  function splitTabsText(text) {
    const lines = String(text).split('\n'), out = [];
    let cur = null;
    for (const l of lines) { const m = TAB_RE.exec(l); if (m) { if (cur) out.push(cur); cur = {name: m[1].trim(), line: true, body: []}; } else { if (!cur) cur = {name: '', line: false, body: []}; cur.body.push(l); } }
    if (cur) out.push(cur);
    return out.map(p => ({name: p.name, body: p.body.join('\n')}));
  }
  // the formatted text: the tab on screen, or (all) every tab one after the other. Citations are numbered over the whole document.
  // The links and the lists (contents, figures, tables) are made on the whole document (links.js), also when only one tab is shown.
  // a title is never written twice (the same rules are in docexport.py): the name of a tab over the same title, "References" under a title of the writer's own
  const REFS_WORDS = Links.REFS;
  const titleKey = t => String(t || '').replace(/\ue044[^\ue045]*\ue045|\{[^{}\n]*\}|<[^<>\n]*>|[\ue040-\ue05f]/g, '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim().replace(/^\d+(?: \d+)* (?=\D)/, '');
  const refsTitle = t => REFS_WORDS.test(titleKey(t)), sameTitle = (a, b) => !!titleKey(a) && (titleKey(a) === titleKey(b) || (refsTitle(a) && refsTitle(b)));
  const firstLine = t => t.split('\n').find(l => l.trim() && !Notes.PN_RE.test(l)) || '', noPn = t => t.split('\n').filter(l => !Notes.PN_RE.test(l)).join('\n');
  // without a place for the bibliography, a tab called References with nothing in it (or only its title) is the place
  function autoRefs(text) {
    if (hasRefs(text)) return text; const lines = text.split('\n');
    for (let i = 0; i < lines.length; i++) {
      const m = TAB_RE.exec(lines[i]); if (!m || !refsTitle(m[1])) continue;
      let e = i + 1; while (e < lines.length && !TAB_RE.test(lines[e])) e++; const b = noPn(lines.slice(i + 1, e).join('\n')).trim();
      if (!b || (!b.includes('\n') && refsTitle(b))) { lines.splice(e, 0, '', '<!-- references -->'); return lines.join('\n'); }
    }
    return text;
  }
  const tabsOnly = (text, only) => { const P = splitTabsText(text); return only.map(k => P[k]).filter(Boolean).map(p => `<!-- tab: ${p.name} -->\n${p.body}`).join('\n'); };
  // only: the places of the tabs that go in one file. It is formatted as a document of its own: its citations, references, links and lists are those of its text.
  function previewHtml(B, title, {all = false, heads = true, sheet = false, only = null, rev = null} = {}) {      // rev: the text saved for review (revText)
    const R = D.R, TX = rev ? rev.text : R.F.text, multi = hasTabs(R) && B !== D.view?.B, one = multi && !all && !only, i = multi ? Math.max(0, R.tabs.findIndex(t => t.key === curTab().key)) : 0;
    const src = multi ? autoRefs(only ? tabsOnly(TX, only) : TX) : rev ? TX : B.text;
    const res = resolveWith(oneRefs(src), citer(true)), tabH = (p, k) => (one ? tabHeads() : heads) && (p.name || (only ? only[k] : k)) && !sameTitle(p.name, firstLine(p.body)) ? `<div class="dx-tabh">${esc(p.name || 'Main')}</div>` : '';
    const body = multi ? splitTabsText(res.text).map((p, k) => `<section class="dx-tabpart" data-tab="${esc(p.name)}">${tabH(p, k)}${mdHtml(p.body)}</section>`).join('') : mdHtml(res.text);
    const box = document.createElement('template'); box.innerHTML = prevWrap(title, body, res.used, true, src, sheet, multi && (one ? tabHeads() : heads));
    const art = box.content.firstElementChild, back = rev ? reviewDom(art, rev) : null, fns = footnotes(art), I = Links.apply(art, {auto: R.lay?.lnk !== 'off'}); if (back) back(); if (!only && !rev) D.linkIx = I;
    if (R.lay?.lnk === 'plain') art.classList.add('lnk-plain');
    if (fns) { fns.remove(); art.querySelectorAll('.dx-fnr > a').forEach(a => { a.textContent = a.parentNode.dataset.n; }); }
    if (one) {      // on pages, a later tab begins its page as in the PDF: without the title
      let k = 0; for (const c of [...art.children]) {
        if (c.matches('.dx-tabpart')) { if (k++ === i) { const h = c.firstElementChild, x = h?.nextElementSibling; if (h?.matches('.dx-tabh')) { h.remove(); if (x?.matches('.dx-refs')) { const t = document.createElement('h2'); t.id = h.id; t.textContent = 'References'; x.before(t); } if (x?.matches('.dx-ix') && !x.querySelector('.dx-ixh')) x.insertAdjacentHTML('afterbegin', `<div class="dx-ixh">${Links.IX_NAME[x.dataset.ix]}</div>`); } c.replaceWith(...c.childNodes); } else c.remove(); }
        else if (k ? !lastTab() : sheet && i) c.remove();
      }
    }
    if (fns) { const has = new Set([...art.querySelectorAll('.dx-fnr')].map(e => e.dataset.n)); [...fns.children].forEach(e => { if (!has.has(e.dataset.n)) e.remove(); }); if (fns.children.length) art.appendChild(fns); }
    pnMarks(art); return art.outerHTML;
  }
  // the notes, ^[words] in the text: a number where each one is, and the notes one after the other, numbered over the whole document. Without pages they are at the end; on pages at the foot of theirs (footPages)
  function footnotes(art) {
    const L = [...art.querySelectorAll('.dx-fnn')]; if (!L.length) return null; const box = document.createElement('div'); box.className = 'dx-fns';
    L.forEach((e, i) => {
      const n = i + 1, s = document.createElement('sup'), d = document.createElement('span'); s.className = 'dx-fnr'; s.dataset.n = n; s.innerHTML = `<a href="#${Links.ID}fn-${n}"></a>`;
      d.className = 'fnl'; d.id = `${Links.ID}fn-${n}`; d.dataset.n = n; d.innerHTML = `<sup>${n}</sup> `; const c = e.querySelector('ins.dx-ri, del.dx-rd')?.cloneNode(false); d.append(...e.childNodes); e.replaceWith(s); if (c) { s.replaceWith(c); c.append(s); } box.appendChild(d);
    });
    art.appendChild(box); return box;
  }
  /* page numbers from a point on (Notes.PN_SRC). Only between the paragraphs of the text: in a box or on a landscape page the line is a page break. Where a page begins anyway (the beginning
     of the text or of a tab, after a page break) it doesn't begin another one */
  function pnMarks(art) {
    for (const e of art.querySelectorAll('.dx-pn')) {
      if (e.parentNode !== art && !e.parentNode.matches('.dx-tabpart')) { e.classList.remove('dx-pn'); continue; }
      let p = e.previousElementSibling; while (p?.matches('.dx-empty')) p = p.previousElementSibling;
      if (!p || p.matches('h1, .dx-tabh, .dx-pb, .dx-pn, .dx-land')) { e.classList.remove('dx-pb'); e.classList.add('dx-pn0'); }
    }
  }
  /* the bibliography goes at the end of the document, or where a line with only <!-- references --> is (one place: the first).
     Under a title of the writer's own ("Bibliography") it has no title. */
  const REFS_G = /^<!-- references -->[ \t]*$/gm, hasRefs = t => t.search(REFS_G) >= 0;
  const oneRefs = t => { let n = 0; return t.replace(REFS_G, m => n++ ? '' : m); };
  // heads: the names of the tabs are titles too
  function ownHead(t, heads = false) {
    const i = t.search(REFS_G), l = (i < 0 ? t : t.slice(0, i)).split('\n').reverse().find(x => x.trim()) || '', m = TAB_RE.exec(l);
    return m ? heads && !!m[1].trim() && (i >= 0 || refsTitle(m[1])) : refsTitle(l) || (i >= 0 && /^#{1,6}\s/.test(l));
  }
  const IX_G = new RegExp(`^${Links.IX_SRC}[ \\t]*$`, 'gm'), hasIx = t => t.search(IX_G) >= 0, hasPn = t => new RegExp(`^${Notes.PN_SRC}[ \\t]*$`, 'm').test(t);
  const lastTab = () => { const T = D.R.tabs || []; return !hasTabs(D.R) || curTab().key === T[T.length - 1].key; };
  function prevWrap(title, bodyHtml, used, atEnd = true, whole = D.R.F.text, sheet = false, heads = false) {
    const refs = refOrder(used), list = refs.length ? refList(refs.map(p => `<li data-ref="${used.indexOf(p) + 1}">${refHtml(p)}</li>`)) : '', HERE = '<div class="dx-refhere"></div>';
    if (hasRefs(whole)) { bodyHtml = bodyHtml.split(HERE).join(list && (ownHead(whole, heads) ? '' : '<h2>References</h2>') + list); atEnd = false; }
    const withImgs = h => h.replace(/<img class="dx-img" data-img="([0-9a-f]{16})"/g, (_m, id) => `<img class="dx-img" src="${location.origin}${base()}/${q(D.id)}/images/${id}" data-img="${id}"`);
    const L = D.R.lay || {}, own = sheet ? '' : `${L.font ? `font-family:${FONTS[L.font]};` : ''}${L.spacing ? `line-height:${1.2 * L.spacing};` : ''}`;      // on a sheet: sheetCss
    return `<article class="dx-prev${L.align ? ' lay-just' : ''}${L.indent ? ' lay-ind' : ''}${sheetFormat() || L.cap === 'text' ? ' cap-text' : L.cap === 'band' ? ' cap-band' : ''}${gapOf(L) ? ' gap-' + gapOf(L) : ''}${lookCls(L)}"${own ? ` style="${own}"` : ''}>${title ? `<h1>${esc(title)}</h1>` : ''}${withImgs(bodyHtml)}${atEnd && list ? `${ownHead(whole, heads) ? '' : '<h2>References</h2>'}${list}` : ''}</article>`;
  }
  const refOrder = used => D.R.refstyle?.numbered ? used.slice() : used.slice().sort((a, b) => a.ref.toLowerCase().localeCompare(b.ref.toLowerCase()));
  // numbers only when the citations are numbers; a list ordered by name has a hanging indent, as in APA
  const refList = li => D.R.refstyle?.numbered ? `<ol class="dx-refs">${li.join('')}</ol>` : `<ul class="dx-refs by-name">${li.join('')}</ul>`;
  const refHtml = p => Links.urls(esc(p.ref)) + ((p.issues || []).length ? ` <span class="dx-rwarn small" title="${esc(p.issues.map(i => i.msg).join('; '))}">check: ${esc(p.issues.filter(i => i.sev === 'miss').map(i => (RC_LABEL[i.f] || i.f).toLowerCase()).join(', ') || 'details')}</span>` : '');
  // the reference list under the text while writing: the same as in Preview, only to look at. It is made from the citations, so it is corrected in the library
  let refListT = null;
  function refListSoon(ms = 350) { autoSoon(ms); clearTimeout(refListT); refListT = setTimeout(paintRefList, ms); }
  function paintRefList() {
    const pg = D.host && $('#dx-page', D.host); if (!pg || !D.R) return;
    const edit = !D.view && (D.mode === 'write' || D.mode === 'suggest'), F = hasTabs(D.R) ? autoRefs(D.R.F.text) : D.R.F.text, auto = F !== D.R.F.text, refs = edit ? refOrder(resolveCites(F).used) : [], W = D.can && D.mode === 'write';
    const t = hasTabs(D.R) ? curTab() : null, placed = hasRefs(F), here = auto ? !!t && F.search(REFS_G) >= t.s && D.R.tabs.every(x => x.s <= t.s || F.search(REFS_G) < x.s) : placed && hasRefs(D.R.B.text) && !(t && t.s > 0 && hasRefs(F.slice(0, t.s)));
    const html = (head, btn) => `<div class="dx-erh">${head ? '<h2>References</h2>' : ''}<span class="muted small">${ic('lock')}Written from your citations${D.can ? '. To correct one, edit the paper in your library' : ''}</span>${W ? btn : ''}</div>`
      + refList(refs.map(p => `<li>${refHtml(p)}${D.can ? ` <button class="linklike small" data-dx-reflib="${esc(p.key)}" title="Open this paper in your library and correct its details: the reference follows">Edit in library</button>` : ''}</li>`));
    const fill = (el, h) => { if (el._h !== h) { el.innerHTML = h; el._h = h; } };
    paintIx(pg); const boxes = [...pg.querySelectorAll('.dx-r-refs:not(.dx-r-ix)')];      // in its place in the text (rich.js draws an empty box there)
    boxes.forEach((e, i) => { e.classList.add('dx-prev'); fill(e, i || !here ? '<span class="muted small">The bibliography is shown only in its first place.</span>' : refs.length ? html(!ownHead(F), '<button class="btn small" data-dx="refs-end" title="Take it away from here: it goes back to the end of the document">Move to the end</button>')
      : '<span class="muted small">The bibliography will be here: cite a paper and it appears.</span>'); });
    // or under the text: at the end of the document, so with several tabs only under the last one
    let el = $('#dx-edrefs', pg); if (!refs.length || boxes.length || (placed ? !here : !lastTab())) { el?.remove(); return; }
    if (!el) { el = document.createElement('section'); el.id = 'dx-edrefs'; el.className = 'dx-prev dx-edrefs'; el.setAttribute('aria-label', 'References'); pg.appendChild(el); }
    fill(el, html(!ownHead(F), placed && !auto ? '' : '<button class="btn small" data-dx="refs-here" title="Show it where the cursor is, in this tab, instead of at the end">Put it at the cursor</button>'));
  }
  // the contents and the lists of figures and tables while writing: as they will be, only to look at
  let ixT = 0;
  function paintIx(pg) {
    const L = [...pg.querySelectorAll('.dx-r-ix')]; if (!L.length || !D.R) return; previewHtml(D.R.B, '', {all: true, heads: tabHeads()}); const I = D.linkIx, W = D.can && D.mode === 'write', N = D.ixN?.id === D.id ? D.ixN.N : {};
    const own = [...D.R.B.text.matchAll(IX_G)].map(m => /(?:^|\n)#{1,6}[ \t]+[^\n]*\n\s*$/.test(D.R.B.text.slice(0, m.index)));
    L.forEach((e, i) => {
      const k = e.dataset.ix, n = +e.dataset.n || 3, off = Links.offTabs(e.dataset.off), X = Links.list(I, k, n, e.dataset.off), what = k === 'list of figures' ? ['figure', 'under it', 'Figure 1. Its title'] : ['table', 'above it', 'Table 1. Its title'], T = W && hasTabs(D.R) ? D.R.tabs : [], o = {size: +e.dataset.sz || 100, width: +e.dataset.wd || 100, pos: e.dataset.ps};
      const pick = (key, label, vals, v, tip) => `<label class="small" title="${tip}">${label} <select class="input" data-dx-ixo="${i}" data-k="${key}">${vals.map(([x, t]) => `<option value="${x}" ${x === v ? 'selected' : ''}>${t}</option>`).join('')}</select></label>`, pct = (L, v) => [...new Set([...L, v])].sort((a, b) => a - b).map(x => [x, x + '%']);
      const look = W ? pick('size', 'Text', pct([60, 70, 80, 90, 100, 110, 125, 150], o.size), o.size, 'The size of the text of this list') + pick('width', 'Width', pct([30, 40, 50, 60, 70, 80, 90, 100], o.width), o.width, 'How much of the width of the page this list takes') + (o.width < 100 ? pick('pos', 'Position', [['', 'Left'], ['center', 'Centre'], ['right', 'Right']], o.pos || '', 'Where it is in the page') : '') : '';
      const wrap = x => `<div class="dx-ixl" style="${Links.ixCss(o)}">${x}</div>`;
      const none = hasTabs(D.R) && D.R.tabs.every(t => off.includes(t.name)) ? 'No tab is selected.' : k === 'contents' ? 'The headings of the document will be here (Heading 1, Heading 2… in the toolbar).' : `Nothing yet: write a caption for each ${what[0]}, in a line ${what[1]}, that begins like “${what[2]}”.`;
      if (k === 'list of abbreviations') { const h = `<div class="dx-erh">${own[i] ? '' : `<h2>${Links.IX_NAME[k]}</h2>`}<span class="muted small">${ic('lock')}Written from the text</span>${look}</div>${I.abbr.length ? wrap(I.abbr.map(x => `<div class="dx-abr"><b>${esc(x.abbr)}</b><span>${esc(x.long)}</span></div>`).join('')) : '<span class="muted small">Nothing yet: explain an abbreviation the first time, like “event-related potentials (ERPs)”.</span>'}`; e.classList.add('dx-prev'); if (e._h !== h) { e.innerHTML = h; e._h = h; } return; }
      const h = `<div class="dx-erh">${own[i] ? '' : `<h2>${Links.IX_NAME[k]}</h2>`}<span class="muted small">${ic('lock')}Written from the ${k === 'contents' ? 'headings' : 'captions'}</span>${W && k === 'contents' ? `<label class="small">Levels <select class="input" data-dx-ixn="${i}">${[1, 2, 3, 4].map(x => `<option ${x === n ? 'selected' : ''}>${x}</option>`).join('')}</select></label>` : ''}${look}</div>`
        + (T.length ? `<div class="dx-ixtabs" role="group" aria-label="Tabs in this list"><span>Tabs</span>${T.map((t, j) => `<label><input type="checkbox" data-dx-ixt="${i}" data-i="${j}" ${off.includes(t.name) ? '' : 'checked'}> ${esc(tabLabel(t))}</label>`).join('')}${k === 'contents' && (off.includes(Links.NO_NAMES) || I.toc.some(x => x.tab)) ? `<label class="nm" title="The names of the tabs as entries of the list. Without them it has only the headings written in the text"><input type="checkbox" data-dx-ixh="${i}" ${off.includes(Links.NO_NAMES) ? '' : 'checked'}> Show tab names</label>` : ''}</div>` : '')
        + (X.length ? wrap(X.map(x => `<div class="dx-ixr l${x.lvl || 0}" data-go="${esc(x.id)}" title="Go there"><span class="t">${x.label ? `<b>${esc(x.label)}.</b> ` : ''}${esc(x.text)}</span><i class="d"></i><span class="n">${N[x.id] || ''}</span></div>`).join('')) : `<span class="muted small">${none}</span>`);
      e.classList.add('dx-prev'); if (e._h !== h) { const f = document.activeElement, at = e.contains(f) && f.dataset.dxIxt ? f.dataset.i : null, hd = e.contains(f) && f.dataset.dxIxh != null; e.innerHTML = h; e._h = h; if (at != null) $(`[data-dx-ixt][data-i="${at}"]`, e)?.focus({preventScroll: true}); else if (hd) $('[data-dx-ixh]', e)?.focus({preventScroll: true}); }
    });
    // the page numbers: counted a moment after the last change
    clearTimeout(ixT); const id = D.id; ixT = setTimeout(async () => {
      if (D.id !== id || !D.R || D.composing || !pg.isConnected || !$('.dx-r-ix', pg)) return;
      try { const m = await measurePages(); if (!m || D.id !== id || !pg.isConnected) return; const N2 = ixNums(m), was = D.ixN; if (was?.id === id && JSON.stringify(was.N) === JSON.stringify(N2)) return; D.ixN = {id, N: N2}; D.pgMs = Math.max(D.pgMs || 0, m.ms); paintIx(pg); } catch (e) { /* without numbers */ }
    }, Math.min(8000, Math.max(300, (D.pgMs || 0) * 12)));
  }
  const ixLine = (k, n, off, o) => `<!-- ${k}${n && +n !== 3 ? ' ' + n : ''}${Links.offText(off)}${Links.ixText(o)} -->`, ixOpt = m => ({size: m[4], width: m[5], pos: m[6]});      // m: a match of IX_G
  // the levels, the tabs, the size and the width of a list, from its box in the text
  function ixChange(el) {
    const ta = $('#dx-text', D.host), tabs = el.dataset.dxIxt, hd = el.dataset.dxIxh, op = el.dataset.dxIxo, m = ta && D.can && [...ta.value.matchAll(IX_G)][+(tabs ?? hd ?? op ?? el.dataset.dxIxn)]; if (!m) return;
    let off = Links.offTabs(m[3]); if (tabs != null) { const T = D.R.tabs, name = T[+el.dataset.i]?.name; if (name == null) return; off = off.filter(x => x !== name && (x === Links.NO_NAMES || T.some(t => t.name === x))); if (!el.checked) off.push(name); }
    if (hd != null) { off = off.filter(x => x !== Links.NO_NAMES); if (!el.checked) off.push(Links.NO_NAMES); }
    put(ta, [{at: m.index, del: m[0].length, ins: ixLine(m[1], el.dataset.dxIxn != null ? el.value : m[2], off, {...ixOpt(m), ...(op != null ? {[el.dataset.k]: el.value} : {})})}], null); refListSoon(0);
  }
  // a tab has a new name, or is gone (name null): the lists that leave it out follow. -> the changes in the whole text
  function ixRenamed(from, name) {
    if (D.R.tabs.filter(t => t.name === from).length > 1) return [];
    return [...D.R.F.text.matchAll(IX_G)].filter(m => Links.offTabs(m[3]).includes(from)).map(m => ({at: m.index, del: m[0].length, ins: ixLine(m[1], m[2], Links.offTabs(m[3]).filter(x => x !== from).concat(name == null ? [] : [name]), ixOpt(m))}));
  }
  // the lines that place the bibliography, with the empty lines after (or before) them: what to delete to take them away
  const refsCuts = v => [...v.matchAll(REFS_G)].map(m => { let a = m.index, b = a + m[0].length; const n = /^\n{0,2}/.exec(v.slice(b))[0].length; if (n) b += n; else a -= /\n{0,2}$/.exec(v.slice(0, a))[0].length; return {at: a, del: b - a, ins: ''}; });
  // "Bibliography": here, and nowhere else in the document; end: back to the end of the document
  function placeRefs(end = false) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can || D.mode !== 'write') { toast('Switch to Edit to place the bibliography.'); return; }
    const v = ta.value, was = hasRefs(D.R.F.text), cuts = refsCuts(v);
    if (end) put(ta, cuts, null);
    else {
      let p = ta.selectionStart || v.length; const T = Clip.tableAt(v, p); if (T) p = T.end;      // never inside a table or a line
      const nl = v.indexOf('\n', p); p = nl < 0 ? v.length : nl;
      if (cuts.some(c => p >= c.at && p <= c.at + c.del && !v.slice(c.at, p).replace(REFS_G, '').trim())) { toast('The bibliography is already here.'); return; }
      const bare = v.slice(0, p), pre = !bare.trim() ? '' : bare.endsWith('\n\n') ? '' : bare.endsWith('\n') ? '\n' : '\n\n', rest = v.slice(p), post = rest.startsWith('\n\n') ? '' : rest.startsWith('\n') ? '\n' : '\n\n';
      const ins = `${pre}<!-- references -->${post}`, before = cuts.filter(c => c.at < p).reduce((n, c) => n + c.del, 0);
      put(ta, [...cuts, {at: p, del: 0, ins}].sort((x, y) => x.at - y.at), p - before + ins.length);
    }
    if (hasTabs(D.R)) {      // the ones in the other tabs
      const F = D.R.F.text, me = curTab().key; let out = F;
      for (const t of [...D.R.tabs].reverse()) if (t.key !== me) for (const c of refsCuts(F.slice(t.s, t.e)).reverse()) out = out.slice(0, t.s + c.at) + out.slice(t.s + c.at + c.del);
      if (out !== F) { editFull(out); if (ta.value !== D.R.B.text) ta.value = D.R.B.text; }
    }
    paintSide(); refListSoon(0);
    toast(end ? 'The bibliography is at the end of the document again.' : was ? 'Bibliography moved here.' : 'The bibliography is here now, and follows your citations.');
  }
  // the paper of the library behind a reference; one that only someone else has is added, if you want. null: you said no
  async function refPaper(key, why, ok) {
    const ask = add => api(`${base()}/${q(D.id)}/refs/paper`, {method: 'POST', body: {key, add}}), r = await ask(false);
    if (r.id != null) return r.id;
    return await confirmBox('Add this paper to your library?', `Someone else cited it, and it is not in your library yet. ${why}`, {ok}) ? (await ask(true)).id : null;
  }
  async function editRef(key) {
    try { const id = await refPaper(key, 'Add it there to correct its details: the reference in this document follows.', 'Add and edit'); if (id != null) await editPaper(id); }
    catch (err) { toast(err.message, 'error'); }
  }
  async function showRef(key) {
    try { const id = await refPaper(key, 'Add it there to see all its details and read it.', 'Add and open'); if (id != null) await showPaper(id); }
    catch (err) { toast(err.message, 'error'); }
  }
  // all about a paper in the library panel, next to the text. The window of one document has no panel: there it opens over the right side
  async function showPaper(id) {
    try {
      if (D.standalone) { await loadLibrary(); state.editOpen = false; document.body.classList.add('ref-open'); openDetail(id); return; }
      if (edMode() && $('#dx-text', D.host)) D.sel = selection();
      setSplit(true);
      const f = $('#dx-lib iframe', D.host); if (!f) return;
      if (!f.contentWindow.showInPanel) await new Promise((ok, no) => { f.addEventListener('load', ok, {once: true}); setTimeout(() => no(new Error('The library is slow to open. Try again in a moment.')), 15000); });
      await f.contentWindow.showInPanel(id);
      const b = $('#dx-lib', D.host).getBoundingClientRect(); if (b.top > innerHeight - 120) $('#dx-lib', D.host).scrollIntoView({block: 'start', behavior: 'smooth'});      // narrow window: the panel is under the text
    } catch (err) { toast(err.message, 'error'); }
  }
  async function editPaper(id) {
    try { await flushAll(); await loadLibrary(); state.editOpen = true; document.body.classList.add('ref-open'); openDetail(id); $('#d-edit')?.scrollIntoView({block: 'start'}); startPoll(); }      // what is corrected there shows soon
    catch (err) { toast(err.message, 'error'); }
  }
  // comment highlights, suggestions (old text struck out, new text inserted), flags where others wrote
  function reviewItems(B) {
    const n = B.vis.length, hi = [], sug = [], ins = new Map();
    const multi = hasTabs(D.R), here = multi ? curTab().key : null;
    for (const c of D.R.comments) {
      if (c.parent) continue;
      const open = c.state === 'open'; if (!open && !(D.filter === 'all' && c.state !== 'rejected')) continue;
      if (multi && cmTab(c) !== here) continue;
      const isSug = c.rep != null;
      if (isSug && !open) continue;
      if (c.ins) {   // an insertion: the new text appears after the character it was written next to
        const pos = c.anchor ? visAfter(B, c.anchor[1]) : 0; if (pos == null) continue;
        (ins.get(pos) || ins.set(pos, []).get(pos)).push({id: c.id, rep: c.rep}); continue;
      }
      if (!c.anchor) continue;
      const a = visBefore(B, c.anchor[0]), b = visAfter(B, c.anchor[1]); if (a == null || b == null || b <= a) continue;
      (isSug ? sug : hi).push({id: c.id, a, b});
      if (isSug && c.rep) (ins.get(b) || ins.set(b, []).get(b)).push({id: c.id, rep: c.rep});
    }
    const flags = new Map();
    for (const a of activeAuthors(300000)) { const sp = lastSpot(a); if (sp != null) (flags.get(Math.min(sp, n)) || flags.set(Math.min(sp, n), []).get(Math.min(sp, n))).push(a); }
    return {hi, sug, ins, flags};
  }
  function marksHtml(B, edit = false) {
    const {hi, sug, ins, flags} = reviewItems(B), n = B.vis.length, cuts = new Set([0, n]), items = [];
    [...hi, ...sug].forEach(x => { cuts.add(x.a); cuts.add(Math.min(x.b, n)); });
    ins.forEach((_v, k) => cuts.add(Math.min(k, n))); flags.forEach((_v, k) => cuts.add(k));
    if (D.auth) for (let i = 1; i < n; i++) if (B.vis[i].a !== B.vis[i - 1].a) cuts.add(i);
    const pas = D.pasted ? pastedFlags(B) : null; if (pas) for (let i = 1; i < n; i++) if (pas[i] !== pas[i - 1]) cuts.add(i);
    const pts = [...cuts].sort((x, y) => x - y); let h = '';
    const mineOf = id => !!D.R.comments.find(c => c.id === id)?.mine;
    const extra = k => (ins.get(k) || []).map(x => { items.push({kind: 'ins', id: x.id, text: x.rep, mine: mineOf(x.id)}); return `<ins class="dx-ins ${x.id === D.selCm ? 'sel' : ''} ${mineOf(x.id) ? 'mine' : ''}" data-i="${items.length - 1}" data-id="${esc(x.id)}" data-cmref="${esc(x.id)}">${esc(x.rep)}</ins>`; }).join('')
      + (flags.get(k) || []).map(a => `<span class="dx-flag ${typingNow(a) || Date.now() - lastAt(a) < 20000 ? '' : 'old'}" contenteditable="false" style="--c:${auHue(a)}" data-n="${esc(peopleName(a).split(' ')[0])}"></span>`).join('');
    for (let k = 0; k < pts.length; k++) {
      h += extra(pts[k]);
      const a = pts[k], b = pts[k + 1]; if (b == null || b <= a) continue;
      const cm = hi.filter(x => x.a <= a && x.b >= b).map(x => x.id), sg = sug.filter(x => x.a <= a && x.b >= b).map(x => x.id), all = [...sg, ...cm];
      const cls = ['dx-t', cm.length ? 'dx-cm' : '', sg.length ? 'dx-del' : '', all.includes(D.selCm) ? 'sel' : '', D.auth ? 'dx-au' : '', pas && pas[a] ? 'dx-paste' : ''].filter(Boolean).join(' ');
      items.push({kind: 'base', a, b, struck: sg.length > 0});
      h += `<span class="${cls}" data-i="${items.length - 1}" data-a="${a}" data-b="${b}" ${all.length ? `data-cmref="${all.map(esc).join(' ')}"` : ''} ${D.auth ? `style="--c:${auHue(B.vis[a].a)}" title="${esc(peopleName(B.vis[a].a))}"` : ''}>${esc(B.text.slice(B.off[a], B.off[b]))}</span>`;
    }
    D.items = items;
    return h || (edit ? '<span class="dx-empty">&#8203;</span>' : '<span class="muted">Empty document.</span>');
  }
  // characters that came in by pasting (or dropping) text, as reported by each writer's own PaperShelf
  function pastedFlags(B) {
    const rng = {}; for (const [a, log] of Object.entries(D.R.ops)) for (const o of log) if (o.k === 'i' && o.p) (rng[a] || (rng[a] = [])).push([o.c, o.c + o.t.length - 1]);
    return B.vis.map(x => !!rng[x.a] && rng[x.a].some(r => x.c >= r[0] && x.c <= r[1]));
  }
  // "Authors": every writer's text in their own color, also while writing (a layer behind the text box)
  function paintMirror() {
    const ta = $('#dx-text', D.host), m = $('#dx-mirror', D.host); paintLegend(); if (ta?.rich) return remoteSoon();
    if (!ta || !m) return;
    const v = ta.value, B = D.R?.B, same = !!B && B.text === v, n = v.length, big = n > 150000;
    const rec = same ? (D.recent || []) : [], hasTC = v.includes('{/}') || v.includes('{/pt}') || v.includes('{/font}') || v.includes('{/box}') || MARK_RE.test(v);
    const on = !big && (((D.auth || D.pasted) && same) || hasTC || rec.length);
    m.parentNode.classList.toggle('rich', !!on);
    if (!on) { m.innerHTML = ''; return; }
    const col = new Array(n).fill(''), tok = new Uint8Array(n), who = new Array(n).fill(null), fresh = new Array(n).fill(-1);
    const TCR = /(?<!==(?=\{(?:green|blue|orange)\}))\{(red|orange|green|blue|purple|grey|gray)\}([\s\S]+?)\{\/\}/g; let t;
    while ((t = TCR.exec(v))) { const o = t[1].length + 2, e = t.index + t[0].length; for (let k = t.index; k < t.index + o; k++) tok[k] = 1; for (let k = e - 3; k < e; k++) tok[k] = 1; for (let k = t.index + o; k < e - 3; k++) col[k] = TEXT_COLORS[t[1]]; }
    for (const x of v.matchAll(/\{(?:(?:[\d.]+|\/)pt|(?:font|box):[\w ]+|\/font|\/box)\}/g)) for (let k = x.index; k < x.index + x[0].length; k++) tok[k] = 1;
    for (const x of v.matchAll(MARKS_G)) for (let k = x.index + (x[1] || '').length; k < x.index + x[0].length; k++) tok[k] = 1;
    if (D.auth && same) for (let i = 0; i < B.vis.length; i++) { const x = B.vis[i], o = B.off[i]; for (let k = o; k < o + x.ch.length && k < n; k++) who[k] = x.a; }
    const pas = D.pasted && same ? new Uint8Array(n) : null; if (pas) pastedFlags(B).forEach((x, i) => { if (x) pas.fill(1, B.off[i], B.off[i] + B.vis[i].ch.length); });
    rec.forEach((r, i) => { for (let k = r.s; k < r.e && k < n; k++) fresh[k] = i; });
    let h = '', key = null, buf = '', st = '';
    const flush = () => { if (buf) h += `<span${st}>${esc(buf)}</span>`; buf = ''; };
    for (let k = 0; k < n; k++) {
      let kk, ss;
      if (tok[k]) { kk = 'tk'; ss = ' class="dx-tk"'; }
      else if (col[k]) { kk = 'c' + col[k]; ss = ` style="color:${col[k]}"`; }
      else if (who[k] != null) { kk = 'a' + who[k]; ss = ` class="dx-aut" style="--c:${auHue(who[k])}"`; }
      else if (fresh[k] >= 0) { const r = rec[fresh[k]]; kk = 'f' + fresh[k]; ss = ` class="dx-newt" style="--c:${auHue(r.a)};animation-delay:-${r.age.toFixed(1)}s"`; }
      else { kk = ''; ss = ''; }
      if (pas && pas[k]) { kk += '+p'; ss = ss.includes('class="') ? ss.replace('class="', 'class="dx-paste ') : ' class="dx-paste"' + ss; }
      if (kk !== key) { flush(); key = kk; st = ss; }
      buf += v[k];
    }
    flush(); m.innerHTML = h + '&#8203;';
  }
  function paintLegend() {
    const el = $('#dx-leg', D.host); if (!el) return;
    const on = (D.auth || D.pasted) && D.mode !== 'marks' && D.mode !== 'preview' && D.R;
    el.hidden = !on; el.innerHTML = on ? legendHtml().replace('dx-legend', 'dx-legend dx-legend-bar') : '';
    $('[data-tm="view"]', D.host)?.classList.toggle('on', !!D.auth || !!D.pasted || ((D.mode === 'write' || D.mode === 'suggest') && plainBox())); fitStick();
  }
  function legendHtml() {
    const R = D.R, counts = {}; R.B.vis.forEach(n => { counts[n.a] = (counts[n.a] || 0) + 1; });
    const tot = R.B.vis.length || 1, pn = D.pasted ? pastedFlags(R.B).filter(Boolean).length : 0;
    return `<div class="dx-legend">${D.pasted ? `<span class="dx-pnote"><i class="dx-paste-sw"></i>Pasted: ${Math.round(100 * pn / tot)}% of the text</span>` : ''}${!D.auth ? '' : Object.entries(counts).sort((a, b) => b[1] - a[1]).map(([a, n]) => `<span><i style="background:hsl(${auHue(a)} 62% 52%)"></i>${esc(peopleName(a))} ${Math.round(100 * n / tot)}%</span>`).join('')}</div>`;
  }
  function paintPage() {
    const pg = $('#dx-page', D.host); if (!pg) return;
    const R = D.R, W = D.can; outlineSoon(); refListSoon(); dropBox();
    if (D.view) {   // looking at an older version
      const B = D.view.B;
      pg.innerHTML = `<div class="dx-viewbar"><span>${ic('clock')} You are looking at <b>${esc(D.view.label)}</b>. Nothing was changed.</span><span class="grow"></span>
        ${W ? '<button class="btn small primary" data-dx="restore">Restore this version</button>' : ''}<button class="btn small" data-dx="leave-view">Back to the current text</button></div>
        <div class="dx-src dx-readonly">${esc(B.text).replace(/^&lt;!-- tab: (.*?) --&gt;$/gm, '<span class="dx-tabsep">$1</span>') || '<span class="muted">Empty at that point.</span>'}</div>`;
      return;
    }
    if (D.mode === 'write' && !plainBox()) { pg.innerHTML = '<div class="dx-tawrap dx-richwrap"></div>'; richBox(pg.firstChild); pg.insertAdjacentHTML('beforeend', RAILW); railSoon(); remoteSoon(); }
    else if (D.mode === 'write') {
      pg.innerHTML = `<div class="dx-tawrap"><div class="dx-mirror" id="dx-mirror" aria-hidden="true"></div><textarea id="dx-text" class="dx-text" spellcheck="true" ${W ? '' : 'readonly'} placeholder="${W ? 'Start writing…  Use # for headings, **bold**, - for lists, [@Smith2020] to cite a paper.' : ''}" aria-label="Document text"></textarea></div>`;
      const ta = $('#dx-text', pg); ta.value = R.B.text; autosize(ta); paintMirror();
    } else if (D.mode === 'suggest' && W) {
      const bar = `<div class="dx-sugbar">${ic('pen')}<span><b>Suggesting.</b> Write and delete as usual: your changes show in the text as suggestions (deleted text struck out, new text in green) and the others can accept or reject them.</span></div>`;
      if (!plainBox()) {
        pg.innerHTML = bar + '<div class="dx-tawrap dx-richwrap dx-sugrich"></div>'; D.C = composite(); D.items = D.C.items; const ta = richBox(pg.lastChild, D.C); ta.comp = D.C; richMarks(ta); pg.insertAdjacentHTML('beforeend', RAILW); railSoon(); remoteSoon();
        if (D.focusSrc) { D.focusSrc = false; const S = D.sel, n = R.B.vis.length; ta.focus({preventScroll: true}); const x = D.C.at(Math.min(S?.a ?? n, n)); ta.setSelectionRange(x, S?.b > S?.a ? D.C.at(Math.min(S.b, n), true) : x); D.sel = selection(); }
        paintLegend(); return;
      }
      pg.innerHTML = bar + `<div class="dx-src dx-suggest" id="dx-src" contenteditable="true" spellcheck="true" role="textbox" aria-multiline="true" aria-label="Document text (suggesting)">${marksHtml(R.B, true)}</div>`;
      if (D.focusSrc) { D.focusSrc = false; placeCaret(D.caret || {base: R.B.vis.length}); }
    } else if (D.mode === 'marks') {
      pg.innerHTML = `${D.auth || D.pasted ? legendHtml() : ''}<div class="dx-src" id="dx-src">${marksHtml(R.B)}</div>`;
    } else {
      const pv = pageView(), LF = layFormat(), SF = sheetFormat(), spc = ownSpacing(), paper = D.R.lay?.paper === 'letter' ? 'US Letter' : 'A4';
      if (isGrant() && !D.gRes) grantCheck('pv');
      const spcs = [['', 'Default'], ['1', 'Single'], ['1.5', '1.5'], ['2', 'Double']].map(([v, l]) => `<option value="${v}" ${v === spc ? 'selected' : ''}>${l}</option>`).join('');
      pg.innerHTML = `<div class="dx-pvbar">${hasTabs(R) ? `<label class="dx-chk" title="Show every tab, one after the other, as the exported document has them"><input type="checkbox" id="dx-alltabs" ${D.allTabs ? 'checked' : ''}> All tabs</label>` : ''}<label class="dx-chk" title="Show the document on separate pages, as in the PDF"><input type="checkbox" id="dx-pv" ${pv ? 'checked' : ''}> Page view (${SF ? 'funder’s format' : paper})</label>${W ? `<button class="btn small" data-dx="layout" title="Layout of the whole document: justified text, font, size, line spacing, margins, paper, page and line numbers">Layout…</button>` : ''}
        ${pv && !SF && !LF.sp ? `<label class="dx-chk">Line spacing <select id="dx-spc" class="input">${spcs}</select></label>` : ''}
        ${pv && W ? `<label class="dx-chk" title="Page numbers, also in Word and PDF. Where they go is in Layout"><input type="checkbox" id="dx-pnum" ${R.lay?.pnum === 'none' ? '' : 'checked'}> Page numbers</label><label class="dx-chk" title="A number next to each line, also in Word and PDF. More choices in Layout"><input type="checkbox" id="dx-lnum" ${R.lay?.lnum ? 'checked' : ''}> Line numbers</label>` : ''}
        ${pv ? `<span class="muted small">${SF ? esc(SF.text) : `${paper}, ${LF.t / 10} cm margins, ${LF.pt} pt`}. Pages as in the PDF; ${SF ? 'Word or LaTeX' : 'Word'} may break a line earlier or later.</span>` : ''}</div>
        ${pv ? `<style>${sheetCss()}</style><div class="dx-sheetwrap"><div class="dx-sheetbox" id="dx-sheetbox"><div class="dx-sheet" id="dx-sheet">${previewHtml(R.B, R.title, {all: D.allTabs, heads: tabHeads(), sheet: true})}</div></div></div>` : previewHtml(R.B, R.title, {all: D.allTabs})}<div class="dx-rail" id="dx-rail" aria-hidden="true"><div class="dx-railt"><i><b></b></i></div></div>${pv ? '<div class="dx-rail dx-rail2" id="dx-rail2" aria-hidden="true" hidden><div class="dx-railp"><s></s><i></i></div></div>' : ''}`;
      if (pv) markPages(); else indexPages(); railSoon();
    }
    paintLegend();
  }
  const pageView = () => { try { return localStorage.getItem('papershelf-pages') !== '0'; } catch (e) { return true; } };
  const setPageView = on => { try { localStorage.setItem('papershelf-pages', on ? '1' : '0'); } catch (e) { /* ignore */ } };
  // line spacing chosen in the page view, for a document whose layout has none ('': the usual one)
  const ownSpacing = () => { let v = D.spacing; if (v == null) try { v = localStorage.getItem('papershelf-spacing'); } catch (e) { /* ignore */ } return ['1', '1.5', '2'].includes(v) ? v : ''; };
  const tabHeads = () => { try { return !!JSON.parse(localStorage.getItem('papershelf-wordopts') || '{}').tabhead; } catch (e) { return false; } };
  /* The style of a page, the same for the page view and for the PDF (doExport): only so do the lines, and the pages, break in the same places.
     "all: revert" keeps the style of the app out of the sheet. A rule changed here changes both. */
  const LINK_COLOR = '#1f4e9e';      // the same in docexport.py
  /* The look of headings, tables, code and lines in a finished document, for the page view, the PDF and Preview without pages. The choices of Layout are classes of the article (lookCls):
     hd-sm, hd-blue, hd-line (headings), tb-grid, tb-zebra (tables), ps-no, ps-s, ps-l (space between paragraphs), tt-center (title). The same in docexport.py for Word */
  const PAGE_LOOK = `h1{font-size:1.8em;line-height:1.25;margin:0 0 .6em;text-wrap:balance} h2{font-size:var(--dx-h3,1.4em);line-height:1.3;margin:1.36em 0 .35em} h3{font-size:var(--dx-h3,1.4em);line-height:1.3;margin:1.36em 0 .35em} h4{font-size:var(--dx-h4,1.2em);line-height:1.35;margin:1.33em 0 .35em} h5{font-size:var(--dx-h5,1.05em);line-height:1.4;margin:1.33em 0 .35em} h6{font-size:1em;line-height:1.4;margin:1.3em 0 .35em}
h2,h3,h4,h5,h6{color:var(--dx-hc,inherit);text-wrap:balance} h2,h3{border-bottom:var(--dx-hl,0 none);padding-bottom:var(--dx-hp,0)} h3+h4,h4+h5,h5+h6{margin-top:.6em}
p{margin:var(--dx-ps,1em) 0} h2+p,h3+p,h4+p,h5+p,h6+p{margin-top:0} :not(li)>ul,:not(li)>ol{margin-top:var(--dx-ps,1em);margin-bottom:var(--dx-ps,1em)}
pre{margin:1.1em 0;padding:.7em .9em;border-radius:5px;background:var(--dx-soft,#f3f4f6);font-size:.86em;line-height:1.45;white-space:pre-wrap;overflow-wrap:anywhere;-webkit-print-color-adjust:exact;print-color-adjust:exact} pre code{background:none;padding:0;font-size:1em}
hr{border:0;border-top:1px solid var(--dx-line,#bbb);margin:1.6em 0}`;
  const TABLES = `.dx-prev:not(.tb-grid) table{border-collapse:separate;border-spacing:0} .dx-prev:not(.tb-grid) td{border:0 solid var(--dx-hair,#ddd);border-bottom-width:1px} .dx-prev:not(.tb-grid) th{border:0 solid;border-bottom-width:1px;background:none} .dx-prev:not(.tb-grid) thead tr:first-child th{border-top-width:2px} .dx-prev:not(.tb-grid) :not(.again)+tr.again th{border-top-width:2px} .dx-prev:not(.tb-grid) tbody tr:last-child td{border-bottom:2px solid currentColor} .dx-prev:not(.tb-grid) tbody td.tl{border-bottom:2px solid currentColor} .dx-prev:not(.tb-grid) th[colspan]{text-align:center}
.dx-prev:not(.tb-grid) tr>.tg:not(:last-child){border-right:1px solid var(--dx-line,#bbb)}
.dx-prev.tb-zebra td{border-bottom-width:0} .dx-prev.tb-zebra tbody tr:nth-child(even of :not(.dx-gap)) td{background:var(--dx-soft,#f3f4f6);-webkit-print-color-adjust:exact;print-color-adjust:exact}
.dx-prev.hd-sm{--dx-h3:1.1em;--dx-h4:1em;--dx-h5:1em} .dx-prev.hd-blue{--dx-hc:var(--dx-blue,${LINK_COLOR})} .dx-prev.hd-line{--dx-hl:1px solid var(--dx-line,#bbb);--dx-hp:.18em} .dx-prev.ps-no{--dx-ps:0em} .dx-prev.ps-s{--dx-ps:.4em} .dx-prev.ps-l{--dx-ps:1.5em} .dx-prev.tt-center>h1{text-align:center}`;
  const lookCls = L => sheetFormat() ? ' tb-grid' : [['hd', L.hd], ['tb', L.tbl], ['ps', L.psp], ['tt', L.ttl]].map(([k, v]) => v ? ` ${k}-${v}` : '').join('');      // a funder's format keeps its own
  { const st = document.createElement('style'), bare = PAGE_LOOK.replace(/([^{}]*)(\{[^}]*\})/g, (_, sel, body) => sel.trim().split(',').map(x => `.dx-prev ${x.trim()}`).join(',') + body);      // for Preview without pages
    st.textContent = bare + TABLES + '.dx-prev{--dx-soft:color-mix(in srgb,currentColor 7%,transparent);--dx-line:color-mix(in srgb,currentColor 35%,transparent);--dx-hair:color-mix(in srgb,currentColor 16%,transparent)} .dx-prev.hd-blue{--dx-blue:var(--accent)} .dx-sheet .dx-prev{--dx-soft:#f3f4f6;--dx-line:#bbb;--dx-hair:#ddd;--dx-blue:' + LINK_COLOR + '}'; document.head.appendChild(st); }
  function sheetCss() {
    const SF = sheetFormat(), F = SF || layFormat(), sp = F.sp || +ownSpacing(), lh = SF ? 1.15 : sp ? +(1.2 * sp).toFixed(3) : 1.5;
    const rules = `{color:#111;font:${F.pt}pt/${lh} ${F.font};text-rendering:geometricPrecision;-webkit-text-size-adjust:none}
.dx-prev{font:inherit;color:inherit;max-width:none;margin:0;orphans:2;widows:2;overflow-wrap:break-word}
:where(.dx-prev :not(.katex):not(.katex *)){all:revert;box-sizing:border-box}
h1,h2,h3,h4,h5,h6{break-after:avoid}
${SF ? 'h1{font-size:1.45em;margin:0 0 .4em} h2{font-size:1.3em;margin:.8em 0 .3em} h3{font-size:1.3em;margin:.8em 0 .3em} h4{font-size:1.12em;margin:.8em 0 .3em} h5{font-size:1.02em;margin:.6em 0 .25em} h6{font-size:1.02em;margin:.6em 0 .25em} p{margin:0 0 .35em}'
    : PAGE_LOOK}
${SF ? PAGE_LOOK.slice(PAGE_LOOK.indexOf('pre{')) : ''}
h6{font-style:italic} h6 em{font-style:normal}
ol.rom{padding-left:3em} li.task{list-style:none;margin-left:-1.35em}
table{border-collapse:collapse;margin:.8em 0;font-variant-numeric:tabular-nums} th{text-align:left} tr{break-inside:avoid} td,th{border:1px solid #888;padding:4px 9px;vertical-align:top} th{background:#eee} th.tg,td.tg{border-right-width:2px}
${TABLES}
blockquote{border-left:3px solid #ccc;margin-left:0;padding-left:14px;color:#444} code{background:#f2f2f2;padding:0 3px} .dx-rwarn{color:#b4541a;font-size:12px}
sup,sub{font-size:.72em;line-height:0} mark{color:inherit} mark.hl-green{background:#bff0c2} mark.hl-blue{background:#bfe0ff} mark.hl-pink{background:#ffc9e3} mark.hl-orange{background:#ffd3a1}
.dx-refs li{margin:.3em 0} .dx-refs.by-name{list-style:none;padding-left:2em} .dx-refs.by-name li{text-indent:-2em}
.dx-tabh{font-size:1.5em;font-weight:bold;margin:.2em 0 .6em} .dx-tabpart~.dx-tabpart{break-before:page}
.lay-just p,.lay-just li,.lay-just blockquote{text-align:justify} .lay-ind p{text-indent:.75cm} .lay-ind blockquote p,.lay-ind p.al-center,.lay-ind p.al-right{text-indent:0}
.dx-prev .al-left{text-align:left} .dx-prev .al-center{text-align:center} .dx-prev .al-right{text-align:right} .dx-prev .al-justify{text-align:justify}
.dx-fns{display:none} .fn-end>.dx-fns{display:block;margin-top:1.5em;padding-top:.5em;border-top:1px solid #999} .fnl,.fnb,.fnf{display:block} .fnl{font-size:.83em;line-height:1.35;margin:.15em 0 0;text-align:left;text-indent:0;white-space:pre-wrap} .fnb{padding-top:.4em;break-inside:avoid} .fnb::before{content:'';display:block;width:30%;border-top:1px solid #888;margin-bottom:.25em}
.dx-prev .dx-fnr a{color:inherit;text-decoration:none} .dx-fng{display:block;text-indent:0;break-inside:avoid;font-weight:normal;font-style:normal;color:#111} .dx-fng.fl{float:left;width:100%} tr.dx-fng{display:table-row} tr.dx-fng td{vertical-align:bottom}
.dx-prev p,.dx-prev li{white-space:pre-wrap;tab-size:3em} .dx-ind{display:inline-block;white-space:pre;text-indent:0} .dx-empty+*{margin-top:0}
.dx-img{display:block;max-width:100%;height:auto;max-height:${F.h - F.t - F.b - 1}mm;object-fit:contain;break-inside:avoid} .al-center .dx-img{margin-left:auto;margin-right:auto} .al-right .dx-img{margin-left:auto}
.dx-pb{break-after:page;height:0} .dx-pb::after{content:none} .dx-pn0{display:none}
.dx-land{border:0;margin:0;padding:0} .dx-land::before{content:none} .dx-lp{display:block;break-before:page;break-after:page;break-inside:avoid;margin:0} .dx-lp.end{break-after:auto} .dx-lp .dx-pb{break-after:column} .dx-lc{display:block;transform-origin:0 0;text-align:left} .dx-lw .dx-img{max-height:var(--lh)} .dx-lh{visibility:hidden}
${Object.keys(TEXT_COLORS).map(c => `.bx-${c}{--bx:${TEXT_COLORS[c]};--bxf:color-mix(in srgb,${TEXT_COLORS[c]} 10%,#fff)}`).join(' ')}
.dx-box{margin:.9em 1px;padding:.7em 1em;border:1.5px solid var(--bx);break-inside:avoid;-webkit-print-color-adjust:exact;print-color-adjust:exact} .dx-box>:first-child{margin-top:0} .dx-box>:last-child{margin-bottom:0}
.dx-ibox{padding:0 .3em;border:1.5px solid var(--bx);box-decoration-break:clone;-webkit-box-decoration-break:clone;-webkit-print-color-adjust:exact;print-color-adjust:exact}
.bx-fill{background:var(--bxf)} .dx-box.bx-round{border-radius:10px} .dx-box.bx-oval{border-radius:50%/1.5em;padding:1.4em 1.4em} .dx-box.bx-bar{border-width:0 0 0 4px;padding:.4em 1em} .dx-ibox.bx-round{border-radius:.35em} .dx-ibox.bx-oval{border-radius:1em;padding:0 .5em}
.dx-prev a{color:${LINK_COLOR}} .dx-prev.lnk-plain a{color:inherit}
${Links.CSS}`;
    return rules.replace(/([^{}]*)(\{[^}]*\})/g, (_, sel, body) => sel.trim().split(',').map(x => `#dx-sheet ${x.trim()}`.trim()).join(',') + body);
  }
  /* The page view: separate sheets. The browser itself says where the pages end: for a moment the text is set in columns as large as the inside of a page,
     which break by the same rules as printed pages; then the text is one column again, with a gap (.dx-gap) at each of those places and a sheet behind each page. */
  const PGUT = 26, CGAP = 200;      // px between two sheets, and between two columns while measuring
  function pageBreaks(art, W) {
    const x0 = art.getBoundingClientRect(), out = [], rg = document.createRange();
    const col = r => Math.max(0, Math.floor((r.left - x0.left + CGAP / 2) / (W + CGAP))), add = (n, i, r) => out.push({n, i, c: col(r), y: r.top - x0.top});
    const ch = (t, i) => { for (; i < t.length; i++) { rg.setStart(t, i); rg.setEnd(t, i + 1); const r = [...rg.getClientRects()].find(q0 => q0.width || q0.height); if (r) return {i, r}; } return null; };
    const walk = (node, c) => {      // c: the page where we are -> the page where the node ends
      for (const n of [...node.childNodes]) {
        if (n.nodeType === 3) {
          if (!n.data.trim()) continue;
          rg.selectNodeContents(n); const rs = [...rg.getClientRects()].filter(r => r.width || r.height); if (!rs.length) continue;
          const end = col(rs[rs.length - 1]);
          for (let from = 0; c < end;) {      // the first character on a later page
            let lo = from, hi = n.length - 1; while (lo < hi) { const m = (lo + hi) >> 1, x = ch(n, m); if (!x || col(x.r) > c) hi = m; else lo = m + 1; }
            const x = ch(n, lo); if (!x || col(x.r) <= c) break;
            add(n, x.i, x.r); c = col(x.r); from = x.i;
          }
        } else if (n.nodeType === 1) {
          const tag = n.tagName; if (tag === 'BR' || n.matches('.dx-pb, .dx-fng, .dx-prev:not(.fn-end) > .dx-fns')) continue;
          const r = [...n.getClientRects()].find(q0 => q0.height); if (!r) continue;
          if (tag === 'IMG' || n.classList.contains('dx-lp') || n.classList.contains('dx-ind') || n.classList.contains('dx-math')) { if (col(r) > c) { add(n, 0, r); c = col(r); } }
          else if (tag === 'TR') { if (col(r) > c) { add(n, 0, r); c = col(r); } c = Math.max(c, ...[...n.children].map(td => walk(td, c))); }
          else c = Math.max(c, walk(n, c));
        }
      }
      return c;
    };
    return {n: walk(art, 0) + 1, at: out};
  }
  // the gap before a place of the text; its height comes later
  function pageGap(art, {n, i}) {
    const mk = (tag, cls) => { const e = document.createElement(tag); e.className = 'dx-gap ' + cls; e.setAttribute('aria-hidden', 'true'); return e; };
    const first = e => { for (let p = e.previousSibling; p; p = p.previousSibling) if (p.nodeType === 1 || p.data.trim()) return false; return true; };
    if (n.nodeType === 3 && n.data.slice(0, i).trim()) { const e = mk('span', 'fl'); n.splitText(i).before(e); return e; }
    let e = n; while (e.parentNode !== art && !/^T[DH]$/.test(e.parentNode.tagName) && first(e)) e = e.parentNode;
    if (e.tagName === 'TR' || /^T(HEAD|BODY)$/.test(e.tagName)) {
      const tr = e.tagName === 'TR' ? e : e.rows[0], g = mk('tr', 'row'), td = document.createElement('td'); td.colSpan = 99; g.appendChild(td); tr.before(g);
      return td;
    }
    const block = e.nodeType === 1 && !/^inline/.test(getComputedStyle(e).display), g = mk('span', block ? 'bl' : 'fl'); e.before(g); return g;
  }
  // the inside of a page in px. W: the browser prints on a whole number of pixels and scales the page to the paper, so a little more fits in the height too
  function pageBox() {
    const F = sheetFormat() || layFormat(), mm = 96 / 25.4, W0 = (F.w - F.l - F.r) * mm, W = Math.ceil(W0), PH = F.h * mm;
    return {F, mm, W, H: (F.h - F.t - F.b) * mm * W / W0, PH, step: PH + PGUT, top: F.t * mm};
  }
  function unpage(art, feet) {      // the text as it was before paginate; feet: the notes stay at the foot of their pages
    if (!feet) art.querySelectorAll('.dx-lp').forEach(e => { if (e.land) e.replaceWith(e.land); else e.remove(); });
    art.querySelectorAll(feet ? '.dx-gap' : '.dx-gap, .dx-fng').forEach(e => { if (!e.closest('.dx-lp')) e.remove(); }); art.normalize();
    art.querySelectorAll('table, tr').forEach(e => { if (e.closest('.dx-lp')) return; e.style.breakBefore = e.style.breakInside = ''; e.classList.remove('again'); });
    if (!feet) art.querySelectorAll('.dx-keep').forEach(k => { if (k.closest('.dx-lp')) return; k.classList.remove('long'); k.style.breakBefore = ''; k.querySelectorAll('.dx-pans, .dx-pic, .dx-img').forEach(e => { if (e._w != null) { e.setAttribute('style', e._w); e._w = null; } }); });
    else art.querySelectorAll('.dx-keep').forEach(k => { k.style.breakBefore = ''; });
    art.classList.remove('dx-paged');
  }
  // sets the text in columns as large as a page and says how many there are (n), what begins each one (at) and where every line of text is (lines). The columns stay: unpage or the caller takes them away
  /* landscape pages: what is in a .dx-land is set in columns as large as a page on its side; each of them becomes a block (.dx-lp) as large as an upright page, with the text turned to be read
     from the right. The pages of the document stay all of the same size: the PDF says that these are to be shown turned (doclinks.pdfs), Preview shows them upright, smaller (markPages) */
  function landPages(art, W, H) {
    const h = Math.floor(H) - 1; let no = 0;
    for (const e of [...art.querySelectorAll('.dx-land')]) {
      const p = document.createElement('article'), w = document.createElement('div'); p.className = art.className.replace('dx-paged', ''); w.className = 'dx-lw'; w.style.setProperty('--lh', W + 'px'); w.append(...e.cloneNode(true).childNodes); p.append(w);
      const N = [...w.querySelectorAll('.dx-fnr')].map(r => art.querySelector(`:scope > .dx-fns > [data-n="${r.dataset.n}"]`)?.cloneNode(true)).filter(Boolean); if (N.length) { const b = document.createElement('span'); b.className = 'fnb'; b.append(...N); w.append(b); }      // its notes stay with it
      e.before(p); const hide = e.style.display; e.style.display = 'none'; p.style.cssText = `position:absolute;width:${h}px`; for (const t of w.querySelectorAll('table')) for (let k = 0, z = 1; k < 3 && t.offsetWidth > h + 1 && z > .6; k++) t.style.fontSize = (z = Math.max(.6, z * (h / t.offsetWidth) - .01)).toFixed(3) + 'em';      // too wide also for this page: smaller letters
      p.style.position = 'absolute'; const {n} = paginate(p, h, W), css = p.style.cssText.replace(/position:\s*absolute;?/, ''), cls = p.className, x0 = p.getBoundingClientRect().left, All = [...w.querySelectorAll('*')];
      const on = All.map(x => new Set([...x.getClientRects()].filter(r => r.width || r.height).flatMap(r => { const a = Math.floor((r.left - x0 + CGAP / 2) / (h + CGAP)), b = Math.floor((r.right - 1 - x0 + CGAP / 2) / (h + CGAP)); return Array.from({length: Math.max(1, b - a + 1)}, (_, k) => a + k); }))), seen = new Set(), out = [];
      for (let k = 0; k < n; k++) {
        const c = w.cloneNode(true), lp = document.createElement('div'), lc = document.createElement('div'); lp.className = 'dx-lp'; lp.id = `dxld${no}`; lc.className = 'dx-lc'; lp.style.height = h + 'px'; lc.style.cssText = `width:${h}px;height:${W}px;overflow:hidden;transform:translateY(${h}px) rotate(-90deg)`;
        c.querySelectorAll('thead').forEach(x => { x.style.display = 'table-row-group'; });      // printing would repeat it once more
        [...c.querySelectorAll('*')].forEach((x, i) => { const here = !on[i].size || on[i].has(k); if (!here) { x.classList.add('dx-lh'); x.classList.remove('dx-ra', 'dx-rn'); } if (x.id) { if (!here || seen.has(x.id)) x.removeAttribute('id'); else seen.add(x.id); } });
        c.style.cssText += n > 1 ? `;${css};${k ? `margin-left:${-k * (h + CGAP)}px` : ''}` : `;width:${h}px`; if (n > 1) c.className = 'dx-lw ' + cls.replace(/dx-prev|fn-end/g, ''); lc.append(c); lp.append(lc); lp.insertAdjacentHTML('beforeend', `<a href="#dxld${no}" style="position:absolute;color:transparent;font-size:1px" aria-hidden="true" tabindex="-1">.</a>`); out.push(lp); no++;
      }
      p.remove(); e.style.display = hide; out[0].land = e; e.replaceWith(...out);
      { let x = out[n - 1].nextSibling; while (x && (x.nodeType !== 1 ? !x.data?.trim() : x.matches('.dx-fns'))) x = x.nextSibling; if (!x) out[n - 1].classList.add('end'); }      // nothing after it: no empty page
    }
  }
  /* a picture at a side of the text that has no room at the foot of a page goes at the top of the next one, and the browser goes on filling the page before it. Here what comes first must
     also be written first: a picture among the words moves to the word that begins that page; one by itself (with its caption) begins the page together with its paragraph */
  function floatBreaks(art, W) {
    art.querySelectorAll('.dx-brk').forEach(e => e.remove()); for (const h of art.querySelectorAll('.dx-fl0')) { if (h.pic) h.replaceWith(h.pic); else h.remove(); } art.normalize();
    const col = e => { const r = [...e.getClientRects()].find(y => y.height); return r ? Math.floor((r.left - art.getBoundingClientRect().left + CGAP / 2) / (W + CGAP)) : -1; }, span = cls => { const s = document.createElement('span'); s.className = cls; return s; };
    for (const e of art.querySelectorAll('.dx-figf, .dx-pic.left, .dx-pic.right')) {
      if (e.closest('.dx-lp, td, th, .dx-fns')) continue; const fig = e.matches('.dx-figf'), t = span('dx-prb'), nx = fig && e.nextElementSibling; if (fig && !nx) continue; if (fig) nx.prepend(t); else e.before(t); const a = col(t), c = col(e); t.remove(); if (a < 0 || c <= a) continue;
      if (fig) { e.before(span('dx-brk')); continue; }
      e.style.display = 'none'; const b = pageBreaks(art, W).at.find(x => x.c === c); e.style.display = ''; if (!b || b.n.closest?.('table, .dx-lp') || b.n.parentElement.closest('table, .dx-math')) continue;
      const h = span('dx-fl0'); h.pic = e; e.before(h); if (b.n.nodeType === 3) b.n.splitText(b.i).before(e); else if (b.n.matches('p, li')) b.n.prepend(e); else b.n.before(e);
    }
  }
  /* a picture or a table with its caption is on one page (.dx-keep, links.js). A picture that fills the page leaves room for its caption: it gets smaller. A table longer than a page goes
     on, and then the caption is with the rows next to it */
  function keepFit(art, W, H) {
    const K = [...art.querySelectorAll('.dx-keep')].filter(k => !k.closest('.dx-land, .dx-lp')); if (!K.length) return; art.style.cssText = `width:${W}px`;
    for (const k of K) {
      let up = 0; for (let x = k.firstElementChild; x; x = x.firstElementChild) up = Math.max(up, parseFloat(getComputedStyle(x).marginTop) || 0);      // the space before it is there too on the first page and after a page break
      const high = () => k.getBoundingClientRect().height + up + 1; if (high() <= H) continue; const e = k.querySelector('.dx-tbl') ? null : k.querySelector('.dx-pans, .dx-pic.own') || k.querySelector('.dx-img'); let full = true;
      if (e) { e._w = e.getAttribute('style') || ''; const w0 = e.parentNode.getBoundingClientRect().width || W; for (let i = 0; i < 4 && (full = high() > H); i++) { const r = e.getBoundingClientRect(), to = H - (high() - r.height) - 2; if (to < H * .25) break; const img = e.matches('.dx-img'), q = img && e.naturalHeight ? e.naturalWidth / e.naturalHeight : r.width / r.height; e.style.width = (100 * Math.min(r.width, q * to) / w0).toFixed(2) + '%'; if (img) { e.style.height = 'auto'; e.style.maxHeight = Math.floor(to) + 'px'; } } full = high() > H; if (full) { e.setAttribute('style', e._w); e._w = null; } }
      k.classList.toggle('long', full);
    }
  }
  const capAbove = t => { const k = t.closest('.dx-keep.long'), c = k?.firstElementChild; return c?.matches('.dx-cap') ? k : t; };      // what goes on the next page with a table
  function paginate(art, W, H) {
    unpage(art); landPages(art, W, H); keepFit(art, W, H);
    art.style.cssText = `width:${W}px;height:${H}px;columns:auto;column-width:${W}px;column-gap:${CGAP}px;column-fill:auto`; art.classList.add('dx-paged');
    floatBreaks(art, W); let {n, at} = pageBreaks(art, W); const done = new Set(), foot = footPages(art, W, H);
    for (let k = 0; k < 900; k++) {      // a table that goes on: printed pages repeat its header row, columns do not
      const b = at.find(x => { const t = x.n.tagName === 'TR' && x.n.closest('table'), up = t && x.n.previousElementSibling; return t && t.tHead && !t.tHead.contains(x.n) && !x.n.classList.contains('again') && !up?.classList.contains('again') && (up || !capAbove(t).style.breakBefore); });
      const p = foot?.next(done); if (p != null && (!b || p < b.c)) { done.add(p); foot.set(p, at); ({n, at} = pageBreaks(art, W)); continue; }      // the notes of a page take room from its text, so the pages after it change
      if (!b) break;
      const t = b.n.closest('table'), hh = [...t.tHead.rows].reduce((h, x) => h + x.offsetHeight, 0);
      if (!b.n.previousElementSibling) capAbove(t).style.breakBefore = 'column';      // not even one row under the header: the header goes with it
      else if (hh > H / 4) { b.n.classList.add('again'); continue; }      // too tall a header is not repeated
      else [...t.tHead.rows].forEach((x, i) => { const c = x.cloneNode(true); c.classList.add('dx-gap', 'again'); if (!i) c.style.breakBefore = 'column'; c.setAttribute('aria-hidden', 'true'); b.n.before(c); });
      if ([...b.n.getClientRects()].reduce((h, r) => h + r.height, 0) > H - hh) b.n.style.breakInside = 'auto';      // a row longer than a page
      ({n, at} = pageBreaks(art, W));
    }
    const lines = lineNums() ? textLines(art, W) : [], x0 = art.getBoundingClientRect().left;      // parts: the pages and the lines before each tab
    const parts = [...art.querySelectorAll('.dx-tabpart')].map(p => ({page: Math.max(0, Math.floor(((p.getClientRects()[0]?.left ?? x0) - x0 + CGAP / 2) / (W + CGAP))), line: lines.filter(l => p.compareDocumentPosition(l.n) & 2).length}));
    const pg = r => Math.max(0, Math.floor((r.left - x0 + CGAP / 2) / (W + CGAP)));      // marks: the page where other numbers begin
    const marks = [...art.querySelectorAll('.dx-pn')].map(e => { let x = e.nextElementSibling; while (x && (x.matches('.dx-fns') || !x.getClientRects().length)) x = x.nextElementSibling; return {page: x ? pg(x.getClientRects()[0]) : n, fmt: e.dataset.pn, from: e.dataset.from ? +e.dataset.from : null}; });
    return {n, at, lines, parts, marks};
  }
  /* the notes at the foot of the pages. For a moment a space as high as the notes of a page is put at its top: where the page ends then, its notes go, in a block (.dx-fng) that fills what
     is left of the page. The PDF gets the same blocks, so its pages end in the same places. next(): the first page with notes still to be placed; set(): places them. null: there are none */
  function footPages(art, W, H) {
    const box = $(':scope > .dx-fns', art); if (!box) return null; art.classList.remove('fn-end'); const refs = [...art.querySelectorAll('.dx-fnr')].filter(e => !e.closest('.dx-lp')), x0 = () => art.getBoundingClientRect().left;
    const col = e => { const r = [...e.getClientRects()].find(q0 => q0.height); return r ? Math.max(0, Math.floor((r.left - x0() + CGAP / 2) / (W + CGAP))) : -1; }, on = p => refs.filter(e => col(e) === p), by = new Map([...box.children].map(e => [e.dataset.n, e]));
    const probe = document.createElement('div'); probe.className = art.className.replace('dx-paged', ''); probe.style.cssText = `position:absolute;visibility:hidden;width:${W}px;left:0;top:0`; art.parentNode.appendChild(probe);
    const inner = L => { const d = document.createElement('span'); d.className = 'fnb'; for (const e of L) d.appendChild(by.get(e.dataset.n).cloneNode(true)); return d; }, high = L => { if (!L.length) return 0; probe.replaceChildren(inner(L)); return Math.ceil(probe.firstChild.offsetHeight); };
    if (Math.max(...[...by.values()].map(e => high([{dataset: {n: e.dataset.n}}]))) > H * .5) { probe.remove(); art.classList.add('fn-end'); return null; }      // a note as long as half a page: they all go at the end
    probe.replaceChildren();
    return {
      next(done) { let p = null; for (const e of refs) { const c = col(e); if (c >= 0 && !done.has(c) && (p == null || c < p)) p = c; } if (p == null) probe.remove(); return p; },
      set(p, at) {
        let L = on(p), h = high(L); let from = at.find(x => x.c === p), sp, tb0 = null; while (from?.n.matches?.('.again.dx-gap')) from = {n: from.n.nextElementSibling, i: 0};      // under the header row that is repeated
        if (p && from) { sp = pageGap(art, from); const nx = sp.nextElementSibling; if (nx?.matches('.dx-tabpart')) nx.prepend(sp); else if (nx?.matches('table, .dx-keep') && nx.style.breakBefore) { tb0 = nx; sp.style.breakBefore = 'column'; nx.style.breakBefore = ''; } } else { sp = document.createElement('span'); sp.className = 'dx-gap bl'; art.prepend(sp); }
        sp.style.height = h + 'px'; let L2 = on(p);
        if (L2.length < L.length) { const h2 = high(L2); sp.style.height = h2 + 'px'; if (on(p).length !== L2.length) sp.style.height = h + 'px'; L = L2; }      // the line of the last ones went on to the next page
        let b = pageBreaks(art, W).at.find(x => x.c === p + 1), g;
        if (b) {
          const tr = b.n.tagName === 'TR' && b.n, tb = tr && tr.closest('table');
          if (tb && tb.tHead && !tb.tHead.contains(tr) && (() => { const u = tr.previousElementSibling; return !u && tr.parentNode === tb.tBodies[0]; })()) b = {n: capAbove(tb), i: 0};      // not a header alone: the table goes on the next page
          let e = b.n; if (!(e.nodeType === 3 && e.data.slice(0, b.i).trim())) { while (e.parentNode !== art && ![...(function* () { for (let q = e.previousSibling; q; q = q.previousSibling) yield q; })()].some(q => q.nodeType === 1 || q.data.trim())) e = e.parentNode; const pb = e.previousElementSibling; if (pb?.matches('.dx-pb')) b = {n: pb, i: 0}; }      // before a page break, not after it
          g = pageGap(art, b);
        } else { g = document.createElement('span'); g.className = 'dx-gap bl'; box.before(g); }
        (sp.closest('tr.dx-gap') || sp).remove(); if (tb0) tb0.style.breakBefore = 'column'; const o = g.closest('tr.dx-gap') || g; o.classList.replace('dx-gap', 'dx-fng'); if (o.nodeName === 'TR') g.style.cssText = 'border:0;padding:0'; g.style.height = '0px';
        const y = g.getBoundingClientRect(), c = Math.max(0, Math.floor((y.left - x0() + CGAP / 2) / (W + CGAP))), top = y.top - art.getBoundingClientRect().top; if (L.length) g.appendChild(inner(L));
        const own = L.length ? high(L) : 0; g.style.height = ''; g.insertAdjacentHTML('afterbegin', `<span class="fnf" style="height:${c === p ? Math.max(0, Math.floor(H - top - 2 - own)) : 0}px"></span>`);
      }
    };
  }
  // the lines of text of the columns: page c, y and height h inside it, and the text node n (its rectangle top, left) where the line begins. As in Word, tables have none
  function textLines(art, W) {
    const o = art.getBoundingClientRect(), rg = document.createRange(), out = []; let L = null;
    const walk = node => { for (const n of node.childNodes) {
      if (n.nodeType === 1) { if (!/^(TABLE|IMG|BR)$/.test(n.tagName) && !n.matches('.dx-math, .dx-fng, .dx-fns, .dx-fnr, .dx-lp, .dx-figf')) walk(n); continue; }
      if (n.nodeType !== 3 || !n.data.trim()) continue;
      rg.selectNodeContents(n);
      for (const r of rg.getClientRects()) {
        if (!r.width || !r.height) continue; const c = Math.max(0, Math.floor((r.left - o.left + CGAP / 2) / (W + CGAP))), y = r.top - o.top;
        if (L && L.c === c && Math.min(L.y + L.h, y + r.height) - Math.max(L.y, y) > Math.min(L.h, r.height) / 2) { if (r.height > L.h) { L.y = y; L.h = r.height; } continue; }      // the same line: bold, a superscript…
        out.push(L = {c, y, h: r.height, n, top: r.top, left: r.left});
      }
    } };
    walk(art); return out;
  }
  // line numbers of the document: 'all' one after the other, 'page' again from 1 on every page; with 5 only 5, 10, 15…
  const lineNums = () => { const m = /^(all|page)(5?)$/.exec(D.R?.lay?.lnum || ''); return m ? {page: m[1] === 'page', by: m[2] ? 5 : 1} : null; };
  function numberLines(lines, from = 0) {      // -> [[line, number]], only the ones to write
    const N = lineNums(); let k = N?.page ? 0 : from, c = -1; if (!N) return [];
    return lines.map(l => { if (N.page && l.c !== c) { c = l.c; k = 0; } return [l, ++k]; }).filter(x => x[1] % N.by === 0);
  }
  /* The same pages without showing them, to count them while writing and to write the line numbers in the PDF.
     -> {n, parts: [{page, line}], what comes before each tab, html} */
  async function measurePages({all = true, print = false, only = null, rev = null} = {}) {
    if (only && only.length === D.R.tabs.length) only = null; const mk = rev ? 'review' : only ? 'files' : all;
    if (isGrant() && !D.gRes) { await grantCheck('pv'); if (!D.gRes) return null; }
    const css = sheetCss(), html = previewHtml(D.R.B, D.R.title, {all, heads: tabHeads(), sheet: true, only, rev}), key = [D.id, css, lineNums()?.by, html].join('\n'), M = D.pgMem || (D.pgMem = {}), was = M[mk];
    if (was?.key === key && !print) return was;
    const {W, H} = pageBox(), box = document.createElement('div'); box.className = 'dx-measure'; box.setAttribute('aria-hidden', 'true'); box.inert = true;
    box.innerHTML = `<style>${css}${rev ? revCss() : ''}</style><div class="dx-sheet" id="dx-sheet">${html}</div>`; document.body.appendChild(box);
    try {
      const wait = [...box.querySelectorAll('img')].map(i => i.decode().catch(() => {})); if (wait.length) await Promise.race([Promise.all(wait), new Promise(r => setTimeout(r, 6000))]);
      if (html.includes('class="dx-math')) { void box.offsetWidth; await Promise.race([document.fonts.ready, new Promise(r => setTimeout(r, 3000))]); }      // the letters of the formulas
      const t0 = performance.now(), art = $('.dx-prev', box), {n, at, lines, parts, marks} = paginate(art, W, H), x0 = art.getBoundingClientRect().left;
      const ixp = {}; art.querySelectorAll('.dx-ixe .n').forEach(e => { const id = e.dataset.p, to = art.querySelector('#' + CSS.escape(Links.ID + id)), r = to && [...to.getClientRects()].find(q0 => q0.height); if (r) ixp[id] = Math.max(0, Math.floor((r.left - x0 + CGAP / 2) / (W + CGAP))) + 1; });
      const out = {key, n, parts, marks, where: print || only || rev ? null : pageWords(art, at), ixp, ms: performance.now() - t0};      // ixp: the place (from 1) of the page of each entry of the lists; the number to write is that of pageLabel or of fileLabels
      if (print) { const put = rev?.comments.length ? sideNotes(box, art, rev, only, W, H) : null; markLines(lines); put?.(); unpage(art, true); art.removeAttribute('style'); if (!art.classList.contains('fn-end')) $(':scope > .dx-fns', art)?.remove(); out.html = art.outerHTML; } else M[mk] = out;
      return out;
    } finally { box.remove(); }
  }
  /* Where the pages begin in the text that is being written. What is formatted and its source differ by their marks, so they are compared by their letters only: text is all the letters of the
     pages, off[k] how many come before the page k. What PaperShelf writes itself (the lists, the references, the title, the header rows that are repeated) is left out */
  const LET = /[^\p{L}\p{N}]+/gu, OWN_TEXT = '.dx-ix, .dx-refs, .dx-fns, .dx-fnr, .dx-gap, .dx-tabh, .dx-prev > h1, .dx-lp + .dx-lp';
  function pageWords(art, at) {
    const first = new Map(); for (const b of at) if (!first.has(b.c)) first.set(b.c, b); const by = new Map([...first].map(([c, b]) => [b.n, [...([...first].filter(x => x[1].n === b.n))]])), off = [0], w = document.createTreeWalker(art, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT, {acceptNode: n => { const h = by.get(n); if (h && n.nodeType === 1) for (const [c] of h) off[c] = len; return n.nodeType === 1 && n.matches(OWN_TEXT) ? (mark(n), NodeFilter.FILTER_REJECT) : NodeFilter.FILTER_ACCEPT; }}), out = []; let len = 0;
    const mark = e => { for (const [n, h] of by) if (n !== e && e.contains(n)) for (const [c] of h) off[c] = len; };      // a page that begins in what is left out
    for (let n; (n = w.nextNode());) if (n.nodeType === 3) { for (const [c, b] of by.get(n) || []) off[c] = len + n.data.slice(0, b.i).replace(LET, '').length; const t = n.data.replace(LET, ''); out.push(t); len += t.length; }
    return {text: out.join(''), off};
  }
  // -> the place in src (a text with its marks) where each of the n pages begins
  function pagePlaces({text, off}, n, src) {
    const pos = []; let s = ''; { const clean = src.replace(Notes.NOTE_RE.global ? Notes.NOTE_RE : new RegExp(Notes.NOTE_RE.source, 'g'), m => ' '.repeat(m.length)).replace(/<!--.*?-->|\]\([^)\n]*\)|\{[^{}\n]*\}/g, m => ' '.repeat(m.length)); for (const m of clean.matchAll(/[\p{L}\p{N}]+/gu)) { for (let i = 0; i < m[0].length; i++) pos.push(m.index + i); s += m[0]; } }
    const at = [0]; let a = 0, b = 0;      // the last page found: in text, and in s
    for (let k = 1; k < n; k++) {
      const o = off[k] ?? off.slice(k).find(x => x != null) ?? text.length, guess = b + o - a; let hit = null;
      for (const skip of [0, 25, 60, 120, 240]) {
        const q0 = text.substr(o + skip, 24); if (q0.length < 12) break; const g = guess + skip, far = 1500 + (o - a) / 4; let best = -1;
        for (let p = s.indexOf(q0, Math.max(b, g - far)); p >= 0 && p <= g + far; p = s.indexOf(q0, p + 1)) { if (best < 0 || Math.abs(p - g) < Math.abs(best - g)) best = p; else if (p > g) break; }
        if (best >= 0) { hit = Math.max(b, best - skip); break; }
      }
      if (hit != null) { a = o; b = hit; } const p = pos[Math.min(pos.length - 1, hit ?? guess)] ?? 0, l = src.lastIndexOf('\n', p - 1) + 1; at.push(/[\p{L}\p{N}]/u.test(src.slice(l, p)) ? p : l);      // with the marks at the beginning of its line
    }
    return at;
  }
  // the numbers written in the text itself, for the PDF: each one hangs in the margin of its line. It goes before the first space of the line, where it can't change how the line breaks
  function markLines(lines) {
    const rg = document.createRange();
    const at = (n, i) => { for (; i < n.length; i++) { rg.setStart(n, i); rg.setEnd(n, i + 1); const r = [...rg.getClientRects()].find(x => x.width); if (r) return r; } return null; };
    const from = (n, l) => { let lo = 0, hi = n.length - 1; while (lo < hi) { const m = (lo + hi) >> 1, r = at(n, m); if (!r || r.left > l.left + pageBox().W + CGAP / 2 || (r.top >= l.top - 1 && r.left >= l.left - 1)) hi = m; else lo = m + 1; } return lo; };
    const todo = numberLines(lines).map(([l, k]) => {
      const i = from(l.n, l), t = l.n.data; let j = i; while (j < t.length && /\s/.test(t[j])) j++; while (j < t.length && !/\s/.test(t[j])) j++;
      const r = at(l.n, Math.max(i, j - 1)); return {n: l.n, j: r && Math.abs(r.top - l.top) < 2 ? j : i + 1, k};      // a word longer than the line: after its first letter
    });
    for (const {n, j, k} of todo.reverse()) { const e = document.createElement('span'); e.className = 'dx-ln'; e.innerHTML = `<i>${k}</i>`; n.splitText(j).before(e); }
  }
  /* ---- a document saved for review (review.py): the text comes from there with some tokens in it, for the comments (\ue040 n … \ue041 n), what is new (\ue042 … \ue043), what was removed
     (\ue044 … \ue045) and the lines that are all new or all removed (\ue046, \ue047). reviewDom turns them into elements, before the links are made; what was removed comes back after them
     (the function it gives), so that it is never a heading of the contents or the caption of a figure. */
  const REV_COLOR = {new: '#1a7f37', gone: '#b42318', only: '#c00000', note: '#8a5a00'}, CM_GAP = 26, CM_W = 236;      // px: the space between the text and the comments, and how wide they are
  const revNum = s => +[...s].map(c => c.charCodeAt(0) - 0xe050).join('') || 0;
  function revCss() {
    const p = '-webkit-print-color-adjust:exact;print-color-adjust:exact', C = REV_COLOR;
    return `#dx-sheet ins.dx-ri{color:${C.new};text-decoration:underline;text-decoration-thickness:1px} #dx-sheet .rv-color ins.dx-ri{color:${C.only};text-decoration:none} #dx-sheet del.dx-rd{color:${C.gone};text-decoration:line-through} #dx-sheet ins.dx-ri a,#dx-sheet del.dx-rd a,#dx-sheet a ins.dx-ri{color:inherit}
#dx-sheet ins.dx-ri img{outline:2px solid ${C.new};outline-offset:2px} #dx-sheet .rv-color ins.dx-ri img{outline-color:${C.only}} #dx-sheet del.dx-rd img{outline:2px solid ${C.gone};opacity:.45}
#dx-sheet ins.dx-ri .dx-math:not(.dsp){border-bottom:1px solid ${C.new}} #dx-sheet .rv-color ins.dx-ri .dx-math{border:0} #dx-sheet del.dx-rd .dx-math{background:linear-gradient(${C.gone},${C.gone}) center/100% 1px no-repeat;${p}} #dx-sheet .dx-rc>.dx-math{background-color:#fff0c2;${p}}
#dx-sheet .dx-rc{background:#fff0c2;${p}} #dx-sheet .dx-rn{position:absolute;text-indent:0;white-space:nowrap;text-decoration:none} #dx-sheet .dx-rn b{display:block;transform:translate(.5pt,-3.5pt);padding:0 1.5pt;border-radius:2pt;background:${C.note};color:#fff;font:bold 5pt/7pt Arial,sans-serif;${p}}
#dx-sheet .dx-rn.top b{transform:none}
#dx-sheet .dx-rs{position:absolute;display:block;box-sizing:border-box;left:${pageBox().W + CM_GAP}px;width:${CM_W}px;break-inside:avoid;text-indent:0;text-align:left;white-space:normal;overflow-wrap:anywhere;font:normal 7.5pt/1.35 Arial,Helvetica,sans-serif;letter-spacing:0;color:#222}
#dx-sheet .dx-rs>span{display:block;padding:3pt 5pt;border-left:2pt solid ${C.note};background:#fdf8ec;${p}} #dx-sheet .dx-rs.sm{font-size:6.3pt} #dx-sheet .dx-rs i,#dx-sheet .dx-rl i{font-style:normal;color:#777} #dx-sheet .dx-rs q,#dx-sheet .dx-rl q{display:block;quotes:none;white-space:pre-wrap} #dx-sheet .dx-rs em,#dx-sheet .dx-rl em{display:block;font-style:normal;margin:2pt 0 0 6pt}
#dx-sheet .dx-rs u,#dx-sheet .dx-rl u{display:inline-block;min-width:8pt;padding:0 1.5pt;margin-right:3pt;border-radius:2pt;background:${C.note};color:#fff;font:bold 6pt/8.5pt Arial,sans-serif;text-align:center;text-decoration:none;${p}}
#dx-sheet .dx-rl{break-before:page;font:normal 9pt/1.4 Arial,Helvetica,sans-serif} #dx-sheet .dx-rl p{margin:0 0 8pt}`;
  }
  function reviewDom(art, rev) {
    const RX = /([\ue040-\ue047])([\ue050-\ue059]*)/g, nodes = [], w = document.createTreeWalker(art, NodeFilter.SHOW_TEXT | NodeFilter.SHOW_ELEMENT); let st = '', hidden = []; const open = new Set();
    for (let n; (n = w.nextNode());) if (!n.parentElement.closest('.dx-math') && (n.nodeType === 3 || n.tagName === 'IMG' || n.matches('.dx-math'))) nodes.push(n);      // a formula is one piece
    const mk = (tag, cls) => { const e = document.createElement(tag); e.className = cls; return e; };
    const dress = x => { let e = x; if (open.size) { const c = mk('span', 'dx-rc'); c.append(e); e = c; } if (st) { const c = mk(st, st === 'ins' ? 'dx-ri' : 'dx-rd'); if (st === 'del') c.setAttribute('aria-hidden', 'true'); c.append(e); e = c; } return e; };
    if (rev.mode === 'color') art.classList.add('rv-color');
    for (const n of nodes) {
      if (n.nodeType === 1 && n.tagName !== 'IMG') { if (st || open.size) { const h = document.createTextNode(''); n.replaceWith(h); h.replaceWith(dress(n)); } continue; }
      if (n.nodeType === 1) { if (open.size) n.classList.add('dx-rcp'); continue; }
      const s = n.data; if (!/[\ue040-\ue05f]/.test(s)) { if ((st || open.size) && (s.trim() || (s && !s.includes('\n') && !/^(ARTICLE|SECTION|DIV|TABLE|THEAD|TBODY|TR|UL|OL|BLOCKQUOTE)$/.test(n.parentElement.tagName)))) { const h = document.createTextNode(''); n.replaceWith(h); h.replaceWith(dress(n)); } continue; }
      const out = []; let p = 0; const text = t => { if (t) out.push(st || open.size ? dress(document.createTextNode(t)) : t); };
      for (const m of s.matchAll(RX)) {
        text(s.slice(p, m.index)); p = m.index + m[0].length; const k = m[1], v = revNum(m[2]);
        if (k === '\ue040') { open.add(v); const a = mk('span', 'dx-ra'); a.dataset.c = v; out.push(a); }
        else if (k === '\ue041') { open.delete(v); const a = mk('span', 'dx-rn'); a.dataset.c = v; a.setAttribute('aria-hidden', 'true'); out.push(a); }
        else if (k === '\ue042') st = 'ins'; else if (k === '\ue044') st = 'del'; else if (k === '\ue043' || k === '\ue045') st = '';
        else { const P = n.parentElement?.closest('p'); for (const img of P ? P.querySelectorAll('img') : []) { const c = mk(k === '\ue046' ? 'ins' : 'del', k === '\ue046' ? 'dx-ri' : 'dx-rd'); img.before(c); c.append(img); } }
      }
      text(s.slice(p)); n.replaceWith(...out);
    }
    const maths = [...art.querySelectorAll('del.dx-rd .dx-math')].map(e => [e, e.getAttribute('aria-label'), e.dataset.tag]); maths.forEach(([e]) => { e.setAttribute('aria-label', ''); delete e.dataset.tag; });
    for (const e of art.querySelectorAll('del.dx-rd')) { const t = document.createTreeWalker(e, NodeFilter.SHOW_TEXT); for (let n; (n = t.nextNode());) { hidden.push([n, n.data]); n.data = ''; } }
    return () => { hidden.forEach(([n, t]) => { n.data = t; }); maths.forEach(([e, l, g]) => { e.setAttribute('aria-label', l); if (g != null) e.dataset.tag = g; }); };
  }
  /* the comments at the side of the page, each at the height of its words, one under the other when they are near. The place comes from the text set in columns (paginate). The ones that
     do not fit in their page go in a list at the end. -> a function that writes them in the text, called when nothing has to be measured any more */
  function sideNotes(box, art, rev, only, W, H) {
    const x0 = art.getBoundingClientRect(), by = new Map(rev.comments.map(c => [c.n, c])), used = [], GAP = 6, spots = new Map();
    for (const e of art.querySelectorAll('.dx-ra')) { const c = by.get(+e.dataset.c), th = e.closest('thead'); if (!c || e.closest('.again') || spots.has(c.n)) continue; spots.set(c.n, e); used.push({c, e, th}); }
    const lost = rev.comments.filter(c => !spots.has(c.n) && (!only || only.includes(c.tab)));      // without a place in the text: at the top of the first page
    const day = d => { const t = new Date(d); return isNaN(t) ? '' : t.toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}); };
    const html = (c, no) => `<u>${no}</u><b>${esc(c.name)}</b> <i>${esc(day(c.date))}</i><q>${esc(c.words)}</q>${c.replies.map(r => `<em><b>${esc(r.name)}</b> <i>${esc(day(r.date))}</i><q>${esc(r.body)}</q></em>`).join('')}`;
    const list = [...lost.map(c => ({c, e: null})), ...used].map((x, i) => {
      const s = document.createElement('span'); s.className = 'dx-rs'; s.setAttribute('aria-hidden', 'true');      // out of the headings: the bookmarks of the PDF are made from them
      let host = x.e; if (!host) { host = document.createElement('span'); art.firstElementChild?.prepend(host); } else if (host.closest('.dx-lp')) { const lp = host.closest('.dx-lp'); host = document.createElement('span'); lp.prepend(host); } else if (x.th) { host = document.createElement('span'); (x.th.closest('.dx-tbl') || x.th.closest('table').parentElement).prepend(host); }      // a header is printed again on each page: not its comments
      host.append(s); return {...x, s, no: i + 1};
    });
    for (const x of list) {      // y0: where the comment would be by itself; the page is the one of its words
      x.y0 = x.s.getBoundingClientRect().top - x0.top;
      const q0 = document.createElement('span'); q0.textContent = '\u200b'; x.s.before(q0); const r = q0.getBoundingClientRect(); q0.remove(); x.p = Math.max(0, Math.floor((r.left - x0.left + CGAP / 2) / (W + CGAP))); x.y = Math.max(0, Math.min(H - 10, r.top - x0.top)); }
    art.querySelectorAll('.dx-rn').forEach(e => e.classList.toggle('top', e.getBoundingClientRect().top - x0.top < 6));      // on the first line of a page a raised number would be printed on the page before too
    const probe = document.createElement('div'); probe.style.cssText = `position:absolute;left:0;top:0;width:${W}px`; $('#dx-sheet', box).append(probe);
    const tall = (x, sm) => { const e = document.createElement('span'); e.className = 'dx-rs' + (sm ? ' sm' : ''); e.style.top = '0'; e.innerHTML = `<span>${html(x.c, x.no)}</span>`; probe.append(e); const h = e.getBoundingClientRect().height; e.remove(); return h; };
    const pages = Map.groupBy ? Map.groupBy(list, x => x.p) : list.reduce((m, x) => m.set(x.p, [...(m.get(x.p) || []), x]), new Map()), rest = [];
    for (let L of pages.values()) {
      L.sort((a, b) => a.y - b.y || a.no - b.no); let sm = false; const sum = () => L.reduce((t, x) => t + (x.h = tall(x, sm)) + GAP, -GAP);
      if (sum() > H) { sm = true; while (L.length && sum() > H) rest.push(L.pop()); }
      let end = 0; for (const x of L) { x.top = Math.max(x.y, end); end = x.top + x.h + GAP; x.sm = sm; }
      let max = H; for (const x of [...L].reverse()) { x.top = Math.min(x.top, max - x.h); max = x.top - GAP; }
    }
    probe.remove(); rest.sort((a, b) => a.no - b.no);
    return () => {
      for (const x of list) {
        if (rest.includes(x)) x.s.remove(); else { x.s.innerHTML = `<span>${html(x.c, x.no)}</span>`; x.s.classList.toggle('sm', !!x.sm); x.s.style.marginTop = (x.top - x.y0).toFixed(1) + 'px'; }
        art.querySelectorAll(`.dx-rn[data-c="${x.c.n}"]`).forEach(e => { e.innerHTML = `<b>${x.no}</b>`; });
      }
      if (rest.length) { const d = document.createElement('div'); d.className = 'dx-rl'; d.innerHTML = `<p><b>More comments</b> <i>(there was no room for them at the side of their page)</i></p>` + rest.map(x => `<p>${html(x.c, x.no)}</p>`).join(''); art.append(d); }
    };
  }
  const PNUM = {'': ['bottom', 'center'], br: ['bottom', 'right'], tc: ['top', 'center'], tr: ['top', 'right']};
  const pageNum = () => { const L = D.R.lay || {}; return L.pnum === 'none' ? null : {at: PNUM[L.pnum || ''] || PNUM[''], tot: !!L.ptot}; };
  // the number written on a page of the whole document (p: 0, 1, 2…; parts and n: from measurePages) and the total that goes with it. With "from 1 in each tab" both are those of its tab
  const tabRestart = () => !!D.R.lay?.ptab && hasTabs(D.R);
  const pageLabel = (p, m) => { if (!m.segs) m.segs = numSegs(m, tabRestart() ? m.parts.map((_, i) => i).slice(1) : []); return segLabel(m.segs, p); };
  const segLabel = (S, p) => { const s = S.findLast(x => x.page <= p) || S[0]; return {num: p - s.page + s.from + 1, seg: s.page, fmt: s.fmt, no: Notes.pageNo(p - s.page + s.from + 1, s.fmt), tot: Notes.pageNo(s.run.base + s.run.n, s.fmt)}; };
  /* where the page numbers begin again or are written in another way: at the tabs of `restart` (places in m.parts) and at the marks in the text.
     -> [{page, tab or mk (the tab or the mark that begins there), fmt: 1, i or I, from: the number before its first one, run: {i, base: the number before the first one of all, n: how many pages have these numbers}}]
     go: {run, fmt, runs}, when the numbers of another file may go on here */
  function numSegs(m, restart, go = {}) {
    const S = [{page: 0, set: null, fmt: go.fmt || '1'}], runs = go.runs || [];
    for (const x of [...restart.map(i => ({page: m.parts[i].page, tab: i, set: 1, fmt: '1'})), ...m.marks.map((x, mk) => ({page: x.page, mk, set: x.from, fmt: x.fmt}))].filter(x => x.page < m.n || !x.page).sort((a, b) => a.page - b.page || (a.mk ?? -1) - (b.mk ?? -1))) {
      const s = S[S.length - 1]; if (x.page !== s.page) S.push(x); else { s.fmt = x.fmt; s.set = x.set ?? s.set; s.mk = x.mk; }
    }
    let run = go.run; S.forEach((s, k) => { if (!run || s.set != null) runs.push(run = {base: (s.set ?? 1) - 1, n: 0, i: runs.length}); s.run = run; s.from = run.base + run.n; run.n += (S[k + 1]?.page ?? m.n) - s.page; });
    return S;
  }
  const ixNums = m => Object.fromEntries(Object.entries(m?.ixp || {}).map(([k, p]) => [k, pageLabel(p - 1, m).no]));      // {id: number} for the lists of the whole document
  // the lists of Preview without Page view: the text has no pages here, but the numbers are those of the PDF
  function indexPages() {
    const art = $('.dx-prev', $('#dx-page', D.host)), id = D.id; if (!art || !$('.dx-ixe .n', art)) return;
    measurePages().then(m => { if (!m || !art.isConnected || D.id !== id) return; const N = ixNums(m); art.querySelectorAll('.dx-ixe .n').forEach(e => { e.textContent = N[e.dataset.p] || ''; }); }).catch(() => {});
  }
  function markPages() {
    const sh = $('#dx-sheet', D.host), art = sh && $('.dx-prev', sh); if (!art) return;
    const {F, mm, W, H, PH, step, top} = pageBox(), id = D.id, tab = curTab()?.key;
    const later = hasTabs(D.R) && !D.allTabs ? D.R.tabs.findIndex(t => t.key === tab) : 0;      // a later tab on its own: its numbers go on from the tabs before it, as in the PDF
    sh.style.cssText = `width:${F.w}mm;padding:${F.t}mm ${F.r}mm 0 ${F.l}mm`;
    let whole = later > 0 ? null : {n: 0, parts: []}, last = null;
    const numbers = () => {      // over the sheets: the number of each page and of each line
      const {n, lines} = last, P = pageNum(), g = $('.dx-nums', sh); if (!g || !whole) return;
      const {T, LD, sc} = last, side = up => up ? F.w - F.t * sc / 2 : F.b * sc / 2;
      if (whole.ixp) art.querySelectorAll('.dx-ixe .n').forEach(e => { const p = whole.ixp[e.dataset.p], t = p ? pageLabel(p - 1, whole).no : ''; if (e.textContent !== t) e.textContent = t; });
      const lb = k => later > 0 ? pageLabel((whole.parts[later]?.page || 0) + k, whole) : pageLabel(k, last), up = P?.at[0] === 'top';
      const all = P ? Array.from({length: n}, (_, k) => lb(k)) : []; D.pgL = all.some((x, k) => x.no !== String(k + 1)) ? all : null; railSoon();      // for the second cursor at the side: only when these numbers are not simply 1, 2, 3…
      g.innerHTML = (P ? Array.from({length: n}, (_, k) => [k, lb(k)]).map(([k, x]) => LD.has(k) ? `<b style="top:${T[k]}px;height:${F.w * mm * sc}px;margin:0;right:auto;left:${side(up)}mm;transform:translateX(-50%);writing-mode:vertical-rl;font-size:${10 * sc}pt;text-align:${P.at[1]};padding:${F.l * sc}mm 0 ${F.r * sc}mm">${x.no}${P.tot ? ' / ' + x.tot : ''}</b>` : `<b style="top:${T[k] + (up ? F.t * mm / 2 : PH - F.b * mm / 2)}px;text-align:${P.at[1]};padding:0 ${F.r}mm 0 ${F.l}mm">${x.no}${P.tot ? ' / ' + x.tot : ''}</b>`).join('') : '')
        + numberLines(lines, later > 0 ? whole.parts[later]?.line || 0 : 0).map(([l, k]) => `<u style="top:${(T[l.c] + top + l.y + .8 * (l.h - 10.67)).toFixed(1)}px;width:${F.l - 4}mm">${k}</u>`).join('');
    };
    const run = () => {
      sh.style.transform = ''; $('.dx-pgs', sh)?.remove();
      const {n, at, lines, parts, marks} = paginate(art, W, H), sc = F.w / F.h, LD = new Set(), x0 = art.getBoundingClientRect().left, T = [0];
      const lps = [...art.querySelectorAll('.dx-lp')]; for (const e of lps) LD.add(Math.max(0, Math.floor((e.getBoundingClientRect().left - x0 + CGAP / 2) / (W + CGAP))));
      const tall = k => LD.has(k) ? F.w * mm * sc : PH; for (let k = 0; k < n; k++) T.push(T[k] + tall(k) + PGUT); last = {n, lines, parts, marks, T, LD, sc}; D.pgL = null;
      art.classList.remove('dx-paged'); art.style.cssText = `width:${W}px`;
      for (const e of lps) { e.style.height = '10px'; e.firstChild.style.transform = `translate(${(F.b * sc - F.l) * mm}px,${(F.l * sc - F.t) * mm}px) scale(${sc})`; }
      const gaps = at.slice().reverse().map(b => { const e = b.n, g = pageGap(art, b); return {...b, g, u: e.nodeType === 3 ? (g.classList.contains('fl') && g.nextSibling?.nodeType === 3 ? g.nextSibling : e) : e}; }).reverse();
      const y0 = sh.getBoundingClientRect().top, rg = document.createRange();
      const now = b => { if (b.u.nodeType === 1) return b.u.getBoundingClientRect().top - y0; const t = b.u, k = Math.max(0, t.data.search(/\S/)); rg.setStart(t, k); rg.setEnd(t, k + 1); return rg.getBoundingClientRect().top - y0; };
      for (const b of gaps) for (let k = 0, h = 0; k < 3; k++) { const d = T[b.c] + top + b.y - now(b); if (Math.abs(d) < .1) break; h = Math.max(0, h + d); b.g.style.height = h + 'px'; }
      const pgs = document.createElement('div'); pgs.className = 'dx-pgs'; pgs.setAttribute('aria-hidden', 'true');
      pgs.innerHTML = Array.from({length: n}, (_, k) => { const b = LD.has(k - 1) ? 0 : F.b, t = LD.has(k) ? 0 : F.t; return `<i class="pg" style="top:${T[k]}px;height:${tall(k)}px"></i>${k ? `<i class="cut" style="top:${T[k] - PGUT - b * mm}px;height:${PGUT + (b + t) * mm}px;--b:${b}mm;--t:${t}mm"></i>` : ''}`; }).join('') + '<div class="dx-nums"></div>';
      sh.appendChild(pgs); sh.style.height = T[n] - PGUT + 'px'; numbers();
      D.pgN = {k: pagesKey(), n, step, T}; fitSheet(); D.olPos = null; paintPages(); railSoon();
    };
    run();
    if (!whole || $('.dx-ixe .n', art)) measurePages().then(m => { if (m && art.isConnected && D.id === id) { whole = m; numbers(); } }).catch(() => {});
    D.pvRo?.disconnect(); if (!window.ResizeObserver) return;
    let size = art.offsetHeight, wide = 0; const wrap = $('.dx-sheetwrap', D.host);
    D.pvRo = new ResizeObserver(() => { if (wrap.clientWidth !== wide) { wide = wrap.clientWidth; fitSheet(); D.olPos = null; railSoon(); } if (art.offsetHeight === size) return; clearTimeout(D.pvT); D.pvT = setTimeout(() => { if (!art.isConnected) return; run(); size = art.offsetHeight; }, 120); }); D.pvRo.observe(art); D.pvRo.observe(wrap);      // a picture or a font came in
  }
  /* ---- how many pages, next to the number of words. Preview has them on screen; while writing they are counted a moment after the last change */
  const pagesKey = () => D.id + '|' + (seeAll() ? '*' : curTab()?.key), onPages = () => D.mode === 'preview' && !D.view && !!$('#dx-sheet', D.host);
  let pagesT = 0, pagesRun = 0;
  function pagesSoon() {
    clearTimeout(pagesT); if (onPages() || !D.R || D.view) return paintPages();
    pagesT = setTimeout(async () => {
      if (!D.R || !D.host || !document.contains(D.host) || D.view || onPages() || pagesRun) return; if (D.composing) return pagesSoon();
      const k = pagesKey(); pagesRun = 1;
      try { const m = await measurePages({all: seeAll()}); if (m && D.R && pagesKey() === k && !onPages()) { D.pgN = {k, n: m.n}; D.pgMs = m.ms; paintPages(); await writePages(k, m); } } catch (e) { /* no number is better than a wrong one */ } finally { pagesRun = 0; }
      if (D.R && pagesKey() !== k) pagesSoon();
    }, Math.min(8000, Math.max(700, (D.pgMs || 0) * 12)));      // a long document is counted less often
  }
  // where the pages are in the text that is being written, with the numbers that they will carry: for the cursor at its side
  async function writePages(k, m) {
    const ta = $('#dx-text', D.host); if (!ta?.rich || !m.where || !edMode()) return; const src = ta.value, i = hasTabs(D.R) ? D.R.tabs.findIndex(t => t.key === curTab().key) : 0; let go = {};
    if (i > 0 && !tabRestart() && pageNum()) {      // a later tab: its numbers go on from the tab before. The whole document is counted again only when what comes before has changed
      const key = [D.id, i, sheetCss(), D.R.F.text.slice(0, D.R.tabs[i].s)].join('\n');
      if (D.tabAt?.key !== key) { const w = await measurePages(), p = w?.parts[i]?.page; D.tabAt = {key, l: p ? pageLabel(p - 1, w) : null}; if (w) D.pgMs = Math.max(D.pgMs, w.ms); if (!D.R || pagesKey() !== k || !ta.isConnected) return; }
      const l = D.tabAt.l; if (l) go = {fmt: l.fmt, run: {base: l.num, n: 0, i: 0}};
    }
    const S = pageNum() ? numSegs(m, [], go) : null; D.edP = {k, n: m.n, at: pagePlaces(m.where, m.n, src), L: Array.from({length: m.n}, (_, p) => S ? segLabel(S, p).no : String(p + 1))}; railSoon();
  }
  // the page (from 0) where the cursor is; when it is not on screen, the page that is
  function writingPage(ta) {
    const E = D.edP; if (!E || E.k !== pagesKey()) return -1; const sc = scroller(), top = $('#dx-stick', D.host)?.getBoundingClientRect().bottom || scTop(sc), low = scTop(sc) + sc.clientHeight; let p = ta.selectionStart;
    const y = ta.spot(p).top; if (y < top - 4 || y > low) { const b = ta.getBoundingClientRect(); p = ta.posAt(b.left + 20, Math.min(b.bottom - 4, Math.max(b.top + 4, top + (low - top) * .45))) ?? p; }
    return Math.max(0, E.at.findLastIndex(x => x <= p));
  }
  // the page in the middle of the window
  function pageNow() {
    const box = $('#dx-sheetbox', D.host), sh = $('#dx-sheet', D.host), P = D.pgN; if (!box || !P?.step) return 1; const sc = scroller(), {st, hi} = railRange(sc); if (st <= 2) return 1; if (st >= hi - 2) return P.n;
    const a = $('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0, y = a + (scTop(sc) + sc.clientHeight - a) * .45, z = box.offsetHeight / sh.offsetHeight || 1;
    return Math.min(P.n, Math.max(1, P.T.findLastIndex(t => t * z <= y - box.getBoundingClientRect().top) + 1));
  }
  function paintPages() {
    const el = $('#dx-count-p', D.host); if (!el || !D.R) return; const P = D.pgN, ok = P && P.k === pagesKey() && !D.view;
    const t = !ok ? '' : onPages() ? ` · page ${pageNow().toLocaleString()} of ${P.n.toLocaleString()}` : ` · ${P.n.toLocaleString()} page${P.n === 1 ? '' : 's'}`; if (el.textContent === t) return;
    const fit = el.textContent.length !== t.length; el.textContent = t; if (fit) fitTools();
  }
  /* ---- the cursor on the right of Preview: how far down the document I am. Always there, also where the computer hides its scroll bars; it can be dragged */
  function railRange(sc = scroller()) {      // st: how far it is scrolled, hi: where the end of the text is on screen
    const pg = $('#dx-page', D.host), max = sc.scrollHeight - sc.clientHeight, end = sc.scrollTop + pg.getBoundingClientRect().bottom - scTop(sc) - sc.clientHeight; return {st: sc.scrollTop, hi: Math.max(0, Math.min(max, end))};
  }
  let railRaf = 0, railT = 0;
  const RAILW = '<div class="dx-rail dx-railw none" id="dx-rail" aria-hidden="true" hidden><div class="dx-railt"><i><b></b><em></em></i></div></div>';      // the quiet one, while writing
  function railSoon(moved) {
    if (moved) { const r = $('#dx-rail', D.host); if (r) { r.classList.add('on'); clearTimeout(railT); railT = setTimeout(() => $('#dx-rail', D.host)?.classList.remove('on'), 1100); } }
    if (!railRaf) railRaf = requestAnimationFrame(() => { railRaf = 0; if (D.R && D.host && document.contains(D.host)) paintRail(); });
  }
  function paintRail() {
    const rail = $('#dx-rail', D.host); if (!rail) return; const sc = scroller(), {st, hi} = railRange(sc), tr = rail.firstChild, th = tr.firstChild, H = sc.clientHeight - ($('#dx-stick', D.host)?.offsetHeight || 0) - 96;
    rail.hidden = hi < 8 || H < 90; if (rail.hidden) return paintPages();
    const h = Math.max(38, H * sc.clientHeight / (hi + sc.clientHeight)), f = Math.min(1, Math.max(0, st / hi));
    tr.style.height = H + 'px'; th.style.height = h + 'px'; th.style.top = (H - h) * f + 'px';
    const ta = rail.matches('.dx-railw') && $('#dx-text', D.host);
    if (ta) { const p = writingPage(ta), E = D.edP; rail.classList.toggle('none', p < 0); if (p >= 0) { const no = E.L[p]; th.lastChild.textContent = no; th.firstChild.textContent = `${no === String(p + 1) ? '' : no + '  ·  '}page ${p + 1} of ${E.n}`; } return; }
    th.firstChild.textContent = onPages() && D.pgN ? `${pageNow()} / ${D.pgN.n}` : Math.round(f * 100) + '%'; paintPages(); paintRail2(H);
  }
  /* the second cursor: a small ruler with the numbers that are written on the pages (i, ii, iii, 1, 2, 3…). Each page has its part of the height; a click on it goes there */
  function paintRail2(H) {
    const rail = $('#dx-rail2', D.host), L = D.pgL, n = D.pgN?.n, ok = !!rail && onPages() && !!L && L.length === n && n > 1 && !$('#dx-rail', D.host).hidden; if (!rail) return;
    if (rail.hidden === ok) { rail.hidden = !ok; $('#dx-page', D.host).classList.toggle('rails2', ok); } if (!ok) return;
    const tr = rail.firstChild, [s, th] = tr.children, bh = H / n, key = [Math.round(H), n, ...L.map(x => x.no)].join(); tr.style.height = H + 'px';
    if (s._k !== key) {
      const step = [1, 2, 5, 10, 20, 50, 100, 200, 500].find(x => x * bh >= 15) || 1000, put = [], mid = k => (k + .5) * bh, free = k => put.every(x => Math.abs(mid(x) - mid(k)) >= 12);
      for (const k of [...L.keys()].filter(k => L[k].seg === k || !k)) if (free(k)) put.push(k);      // where each numbering begins comes first
      L.forEach((x, k) => { if (x.num % step === 0 && free(k)) put.push(k); });
      s.innerHTML = L.map((x, k) => k && x.seg === k ? `<hr style="top:${(k * bh).toFixed(1)}px">` : '').join('') + put.map(k => `<u style="top:${mid(k).toFixed(1)}px">${L[k].no}</u>`).join(''); s._k = key;
    }
    const p = pageNow() - 1; th.textContent = L[p].no; const y = Math.min(H - 9, Math.max(9, (p + .5) * bh)); th.style.top = y + 'px'; for (const u of s.querySelectorAll('u')) u.style.visibility = Math.abs(parseFloat(u.style.top) - y) < 14 ? 'hidden' : '';
  }
  function toPage(k) {      // the page k (from 0) at the top of the window, or a small one in the middle
    const box = $('#dx-sheetbox', D.host), sh = $('#dx-sheet', D.host), P = D.pgN; if (!box || !P?.T) return; const sc = scroller(), z = box.offsetHeight / sh.offsetHeight || 1, a = $('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0, {st, hi} = railRange(sc);
    const line = (scTop(sc) + sc.clientHeight - a) * .45, h = (P.T[k + 1] - P.T[k]) * z, y = st + box.getBoundingClientRect().top + P.T[k] * z - a - Math.max(8, line - h / 2);
    sc.scrollTop = k ? k === P.n - 1 ? Math.min(hi, y) : Math.min(hi - 3, y) : 0; railSoon(true);
  }
  function railDown(e) {
    const t2 = e.target.closest?.('.dx-railp');
    if (t2 && !e.button && D.pgN) {
      e.preventDefault(); let was = -1; const go = y => { const b = t2.getBoundingClientRect(), k = Math.min(D.pgN.n - 1, Math.max(0, Math.floor((y - b.top) / b.height * D.pgN.n))); if (k !== was) toPage(was = k); };
      const mv = x => go(x.clientY), up = () => { t2.classList.remove('drag'); for (const [n, f] of [['pointermove', mv], ['pointerup', up], ['pointercancel', up]]) t2.removeEventListener(n, f); };
      t2.setPointerCapture(e.pointerId); t2.classList.add('drag'); t2.addEventListener('pointermove', mv); t2.addEventListener('pointerup', up); t2.addEventListener('pointercancel', up); if (!e.target.matches('i')) go(e.clientY); return;
    }
    const tr = e.target.closest?.('.dx-railt'); if (!tr || e.button) return; e.preventDefault();
    const sc = scroller(), th = tr.firstChild, h = th.offsetHeight, on = th.contains(e.target), off = on ? e.clientY - th.getBoundingClientRect().top : h / 2;
    const to = y => { const {hi} = railRange(sc), b = tr.getBoundingClientRect(); sc.scrollTop = Math.min(1, Math.max(0, (y - off - b.top) / Math.max(1, b.height - h))) * hi; railSoon(true); };
    const mv = x => to(x.clientY), up = () => { tr.classList.remove('drag'); tr.removeEventListener('pointermove', mv); tr.removeEventListener('pointerup', up); tr.removeEventListener('pointercancel', up); };
    tr.setPointerCapture(e.pointerId); tr.classList.add('drag'); tr.addEventListener('pointermove', mv); tr.addEventListener('pointerup', up); tr.addEventListener('pointercancel', up); if (!on) to(e.clientY);
  }
  const autosize = ta => { if (ta.rich) return;      // the box is collapsed to measure it: keep the scroll position or the page jumps while typing
    const sc = scroller(), top = sc.scrollTop;
    ta.style.height = 'auto'; ta.style.height = Math.max(ta.scrollHeight + 4, 420) + 'px';
    if (sc.scrollTop !== top) sc.scrollTop = top;
  };

  // the character at the top of the window: what somebody else writes above it must not move what I am reading
  function firstSeen(ta, B) {
    const top = ($('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0) + 4, r = ta.getBoundingClientRect(); if (r.top >= top || !B.vis.length) return null;
    const p = ta.view.posAtCoords({x: r.left + 4, y: top}, false), i = Math.min(B.vis.length, Math.max(1, ta.comp ? ta.comp.idx(p) : offToIdx(B, p)));
    return {id: [B.vis[i - 1].c, B.vis[i - 1].a], y: ta.spot(ta.comp ? ta.comp.at(i) : B.off[i]).top};
  }
  // a remote change arrived: new text, keep the cursor where it was (by character, not by number)
  function applyRemote(light = false) {
    if (D.composing) { D.late = true; return; }      // an accent or a character being composed: the text stays as it is until it is there
    const R = D.R, old = R.B, side = () => light ? sideLazy() : paintSide(); numSoon(false);
    const ta = $('#dx-text', D.host), focus = ta && document.activeElement === ta;
    let selA = null, selB = null;
    if (ta && D.mode === 'write') {
      const s = offToIdx(old, ta.selectionStart), e = offToIdx(old, ta.selectionEnd);
      selA = s ? [old.vis[s - 1].c, old.vis[s - 1].a] : null; selB = e ? [old.vis[e - 1].c, old.vis[e - 1].a] : null;
    }
    if (ta?.comp && D.mode === 'suggest') {
      const C = ta.comp, keep = [ta.selectionStart, ta.selectionEnd].map(p => keepAt(C, p)), see = firstSeen(ta, old); rebuild(); if (D.view) { side(); paintNow(); return; }
      if (focus) showSug(...keep); else showSug(); if (see) scroller().scrollTop += ta.spot(inBox(ta, R.B.off[visAfter(R.B, see.id) ?? 0])).top - see.y; side(); paintNow(); return;
    }
    const caret = D.mode === 'suggest' ? captureCaret() : null, prevText = old.text; rebuild();
    if (D.view) { side(); paintNow(); return; }
    if (ta && D.mode === 'write') {
      if (ta.value !== R.B.text) {
        const sct = scroller(), sc = sct.scrollTop, top = ta.scrollTop, see = ta.rich ? firstSeen(ta, old) : null; ta.value = R.B.text; autosize(ta);
        const pos = id => id ? (visAfter(R.B, id) ?? 0) : 0;
        if (focus) { const a = R.B.off[pos(selA)], b = R.B.off[pos(selB)]; ta.setSelectionRange(a, Math.max(a, b)); }
        if (ta.rich) { if (see) sct.scrollTop += ta.spot(R.B.off[visAfter(R.B, see.id) ?? 0]).top - see.y; } else { ta.scrollTop = top; if (sct.scrollTop !== sc) sct.scrollTop = sc; }
      }
    } else if (prevText !== R.B.text || D.mode !== 'write') { if (D.mode === 'suggest' && $('#dx-src', D.host)) repaintSuggest(caret); else paintPage(); }
    side(); paintNow();
  }

  /* ------------------------------------------------------------- side panel */
  const TAB_TT = {comments: `Comment on the selected text, or suggest another wording for it (${MOD}+Alt+M)`, cite: 'Cite a paper of your library, or type [@ in the text'};
  const sideTab = (id, label, n) => `<button data-dx-side="${id}" class="${D.side === id ? 'on' : ''}" ${TAB_TT[id] ? `title="${TAB_TT[id]}"` : ''}>${label}${n ? `<span class="lab-n">${n}</span>` : ''}</button>`;
  const libTab = () => D.standalone ? '' : `<button data-dx-side="library" class="dx-libtab ${D.split && D.side === 'library' ? 'on' : ''}" title="${D.split ? 'Your library' : 'Open your library in a wide panel'}: read a paper, take notes, cite it in the text" aria-label="Library">${ic('books')}${D.split ? 'Library' : ''}</button>`;
  const closeTab = () => D.split ? '<button class="dx-sclose" data-dx="split-off" title="Make the panel small again and give the space to the text" aria-label="Close the wide panel">×</button>' : '';
  // the wide panel (D.split) holds the library and the tools of the document, one tab each. The library page stays loaded behind the tools: it keeps its place
  function paintPanel() {
    const lib = $('#dx-lib', D.host), tools = !!D.R && D.side !== 'library'; if (!D.split || !lib) return;
    lib.classList.toggle('tools', tools);
    if (!D.R) $('#dx-side', lib).innerHTML = `<div class="dx-stabs"><button class="dx-libtab on">${ic('books')}Library</button>${closeTab()}</div>`;
    try { $('iframe', lib)?.contentDocument?.body?.classList.toggle('can-cite', !!D.R && D.can && !D.R.gone); } catch (e) { /* still loading */ }
  }
  function paintSide() { paintSide1(); paintRefs(); }
  function paintSide1() {
    const el = $('#dx-side', D.host); if (!el) return; paintPanel(); if (!D.R) return;
    // while someone types in a field of the side panel (journal, affiliations, limits…) or has a menu open, do not rebuild it under their hands
    const ae = document.activeElement;
    if (ae && el.contains(ae) && ae.matches('select, #dx-rsj, #dx-saff, [data-sa], [data-lim], [data-glim], #dx-mj, [data-dx-rf]')) { D.sideLate = true; return; }
    if (D.side === 'submit' && isGrant()) D.side = 'grant'; else if (D.side === 'grant' && !isGrant()) D.side = 'submit';
    D.sideLate = false;
    const R = D.R, openN = R.comments.filter(c => !c.parent && c.state === 'open' && (seeAll() || inTab(c))).length;      // the ones of the tab on screen: the bar of the tabs has the others
    const keep = $('.dx-sbody', el)?.scrollTop || 0;
    const fa = document.activeElement, fk = fa && el.contains(fa) && fa.matches?.('input,textarea') && !fa.matches('[data-rbox], [data-ebox]') ? (fa.id ? '#' + fa.id : ['data-sa', 'data-sf', 'data-sr', 'data-lim'].map(k => fa.hasAttribute(k) ? `[${k}="${fa.getAttribute(k)}"][data-i="${fa.dataset.i ?? ''}"]`.replace('[data-i=""]', '') : '').find(Boolean)) : '', fsel = fk ? [fa.selectionStart, fa.selectionEnd] : null;
    const rb = document.activeElement?.matches?.('[data-rbox], [data-ebox]') ? document.activeElement : null, rbk = rb && (rb.dataset.ebox ? '[data-ebox]' : '[data-rbox]'), rbSel = rb ? [rb.selectionStart, rb.selectionEnd] : null;
    el.innerHTML = `<div class="dx-stabs">${libTab()}${sideTab('comments', 'Comments', openN)}${sideTab('cite', 'Cite', '')}${sideTab('media', 'Pictures', (R.images || []).length)}${isGrant() ? sideTab('grant', 'Grant', '') : sideTab('submit', 'Submit', '')}${sideTab('history', 'History', '')}${closeTab()}</div>
      ${D.side === 'library' ? '' : `<div class="dx-sbody">${D.side === 'grant' ? grantHtml() : D.side === 'submit' ? submitHtml() : D.side === 'cite' ? citeHtml() : D.side === 'history' ? historyHtml() : D.side === 'media' ? mediaHtml() : commentsHtml()}</div>`}`;
    const sb = $('.dx-sbody', el); if (sb) sb.scrollTop = keep;
    if (fk) { const nf = $(fk, el); if (nf) { nf.focus({preventScroll: true}); try { nf.setSelectionRange(fsel[0], fsel[1]); } catch { /* checkbox */ } } }
    if (rbSel) { const nb = $(rbk, el); if (nb) { nb.focus({preventScroll: true}); nb.setSelectionRange(rbSel[0], rbSel[1]); } }
    remoteSoon();
  }
  const dueTxt = d => d ? new Date(d + 'T12:00:00').toLocaleDateString(undefined, {day: 'numeric', month: 'short', year: 'numeric'}) : '';
  const asgOptions = sel => `<option value="">Nobody yet</option>` + (D.R.people || []).map(p => `<option value="${esc(p.id)}" ${p.id === sel ? 'selected' : ''}>${p.id === D.R.me ? 'Me' : esc(p.name)}</option>`).join('');
  function asgChip(c) {
    const a = c.assign, open = c.state === 'open', late = open && a.due && a.due < new Date().toISOString().slice(0, 10);
    const who = (a.people || []).length ? (a.people.map(p => p.me ? 'you' : esc(p.name)).join(', ')) : 'nobody yet';
    return `<div class="dx-asg-chip ${late ? 'late' : ''} ${open ? '' : 'done'}" title="Task in the calendar">${ic('calendar')}<span>For <b>${who}</b>${a.due ? ` · ${late ? 'overdue since' : 'due'} ${esc(dueTxt(a.due))}` : ''}${open ? '' : ' · done'}</span></div>`;
  }
  function asgDialog(cid) {
    const c = D.R.comments.find(x => x.id === cid); if (!c) return;
    const cur = new Set((c.assign?.to) || []);
    const m = modal(`<h3>${c.assign ? 'Edit task' : 'Make a task'}</h3>
      <p class="muted small">${esc(truncate(c.body || c.quote || 'This text', 140))}</p>
      <div class="dx-asg-who">${(D.R.people || []).map(p => `<label class="opt"><input type="checkbox" name="asg-who" value="${esc(p.id)}" ${cur.has(p.id) ? 'checked' : ''}> ${p.id === D.R.me ? 'Me' : esc(p.name)}</label>`).join('')}</div>
      <label class="small muted" for="asg-due">Deadline (optional)</label><input type="date" class="input" id="asg-due" value="${esc(c.assign?.due || '')}" style="margin-bottom:6px">
      <p class="muted small">It appears in the calendar of the group and in “Needs you” on the Home tab of the people it is for. It is done when the comment is resolved.</p>
      <div class="modal-actions">${c.assign ? '<button class="btn danger" id="asg-clear">Remove task</button>' : ''}<span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="asg-ok">Save</button></div>`);
    const send = async body => { m.close(); const r = await cmCall('POST', `/${q(cid)}/assign`, body); if (r) toast(body.to.length || body.due ? 'Task saved' : 'Task removed'); };
    $('#asg-ok', m.el).onclick = () => { const to = $$('[name=asg-who]:checked', m.el).map(x => x.value), due = $('#asg-due', m.el).value; if (!to.length && !due) { toast('Choose who it is for or a deadline.'); return; } send({to, due}); };
    const cl = $('#asg-clear', m.el); if (cl) cl.onclick = () => send({to: [], due: ''});
  }
  /* ---- words and characters, of everything and of the selection ---- */
  const stripMd = t => noMarks(t).replace(/\u2060/g, '').replace(/<br>/g, ' ').replace(/<\/?u>|\{\/?(red|orange|green|blue|purple|grey|gray|yellow|pink|pt|[\d.]+pt|(?:font|box)(?::[\w ]+)?)?\}/g, '').replace(/\[@[^\]]*\]/g, ' ').replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '').replace(/[*_`|~]/g, '').replace(/!?\[([^\]]*)\]\([^)]*\)/g, '$1');
  function countOf(raw) {
    const t = stripMd(Maths.plain(raw, () => ' x ')), words = (t.match(/[\p{L}\p{N}][\p{L}\p{N}'’\-.,]*/gu) || []).length;
    const chars = Array.from(String(raw || '').replace(/\n/g, ' ')).length, noSp = Array.from(t.replace(/\s/g, '')).length;
    return {words, chars, noSp, sentences: (t.match(/[^.!?\n]+[.!?]+(\s|$)/g) || []).length || (words ? 1 : 0),
            paras: t.split(/\n\s*\n/).filter(x => x.trim()).length, read: Math.max(words ? 1 : 0, Math.round(words / 230))};
  }
  function selectedText() {
    const ta = $('#dx-text', D.host);
    if (ta && ta.selectionEnd > ta.selectionStart) return ta.value.slice(ta.selectionStart, ta.selectionEnd);
    const sel = window.getSelection(), pg = $('#dx-page', D.host);
    if (sel && !sel.isCollapsed && pg && pg.contains(sel.anchorNode) && pg.contains(sel.focusNode)) return sel.toString();
    return '';
  }
  function docText() { const ta = $('#dx-text', D.host); return ta && !ta.comp ? ta.value : (D.R?.B?.text || ''); }
  let countT = 0;
  function countSoon() { railSoon(); clearTimeout(countT); countT = setTimeout(updateCount, 150); pagesSoon(); }
  function updateCount() {
    if (!D.host || !D.R) return; const el = $('#dx-count-t', D.host); if (!el) return;
    const every = seeAll(), all = countOf(every ? stripTabs(D.R.F.text) : docText()), sel = countOf(selectedText());
    D.lastSel = selectedText() || D.lastSel; const n = x => x.toLocaleString();
    if (D.side === 'grant') { clearTimeout(D.gT); D.gT = setTimeout(() => { if (!document.activeElement?.dataset?.glim && D.R) { D.gKey = null; paintSide(); } }, 900); }
    if (D.side === 'submit') { clearTimeout(D.subT); D.subT = setTimeout(() => { if (!document.activeElement?.dataset?.lim && D.R) { D.subKey = null; paintSide(); } }, 900); }
    el.textContent = (sel.words ? `${n(sel.words)} of ${n(all.words)} words` : `${n(all.words)} word${all.words === 1 ? '' : 's'}`) + (hasTabs(D.R) && !every ? ' in tab' : '');
    if (el.textContent.length !== el.dataset.n?.length) { el.dataset.n = el.textContent; fitTools(); }
  }
  function countMenu(btn) {
    const txt = selectedText(), sel = countOf(txt), n = x => x.toLocaleString(), multi = hasTabs(D.R), some = sel.words || sel.chars;
    const C = [...(multi ? [['All tabs', countOf(stripTabs(D.R.F.text))]] : []), [multi ? 'This tab' : 'Document', countOf(docText())], ...(some ? [['Selected', sel]] : [])];
    const R = [['Words', c => n(c.words)], ['Characters', c => n(c.chars)], ['Without spaces', c => n(c.noSp)], ['Sentences', c => n(c.sentences)], ['Paragraphs', c => n(c.paras)], ['Reading time', c => c.read ? '~' + c.read + ' min' : '–']];
    const pop = popOpen(btn, 'dx-wcpop', 'Word count', `<table><thead><tr><th><b>Word count</b></th>${C.map(c => `<th>${c[0]}</th>`).join('')}</tr></thead><tbody>${R.map(([l, f]) => `<tr><td>${l}</td>${C.map(c => `<td>${f(c[1])}</td>`).join('')}</tr>`).join('')}<tr><td>Pages</td>${C.map(c => `<td data-pgs="${c[0]}">${c[0] === 'Selected' ? '–' : '…'}</td>`).join('')}</tr></tbody></table>
      <p class="muted small">Citations and formatting marks are not counted.${some ? '' : ' Select some text to count it separately.'} Pages are those of Preview and PDF.</p>`, {keep: true, dialog: true});
    (async () => {      // one after the other
      for (const td of pop?.querySelectorAll('[data-pgs]') || []) { const k = td.dataset.pgs; if (k === 'Selected') continue; const m = await measurePages({all: k === 'All tabs'}).catch(() => null); if (!td.isConnected) return; td.textContent = m ? n(m.n) : '–'; }
    })();
  }
  function fitStick() {   // the side panel sticks right under the two bars
    if (!D.host) return; const st = $('#dx-stick', D.host), dx = $('.dx', D.host); if (st && dx) dx.style.setProperty('--dx-sh', st.offsetHeight + 'px');
    placeOutline();
  }
  window.addEventListener('resize', () => { if (D.host && document.contains(D.host)) fitStick(); });
  function commentsHtml() {
    const R = D.R, B = R.B, W = D.can;
    const top = R.comments.filter(c => !c.parent), kids = id => R.comments.filter(c => c.parent === id);
    const shown = top.filter(c => D.filter === 'all' || c.state === 'open');
    const nDone = top.length - top.filter(c => c.state === 'open').length;
    const multi = hasTabs(R), here = multi ? curTab().key : null;
    // my own words can be changed: the text of the card becomes a box
    const wasEdited = c => c.rep == null && Date.parse(c.at) - Date.parse(c.created) > 1500 ? `<span class="muted small" title="Changed ${esc(ago(c.at))}">edited</span>` : '';
    const words1 = c => W && c.mine && D.ed === c.id ? `<div class="dx-rbox"><textarea class="input" rows="3" aria-label="Edit your comment" data-ebox="${esc(c.id)}">${esc(D.edDraft || '')}</textarea><div class="dx-row"><button class="btn small primary" data-dx-edsave="${esc(c.id)}">Save</button><button class="btn small" data-dx-edcancel="1">Cancel</button></div></div>`
      : c.body ? `<div class="dx-c-b">${esc(c.body).replace(/\n/g, '<br>')}</div>` : '';
    const ownBtns = c => c.mine && W ? `${c.body && D.ed !== c.id ? `<button class="dx-x dx-ed" data-dx-ced="${esc(c.id)}" title="Edit" aria-label="Edit">${ic('pen')}</button>` : ''}<button class="dx-x" data-dx-cdel="${esc(c.id)}" title="Delete" aria-label="Delete">✕</button>` : '';
    const card = c => {
      const BB = multi ? R.F : B;
      const a = c.anchor ? visBefore(BB, c.anchor[0]) : null, b = c.anchor ? visAfter(BB, c.anchor[1]) : null, gone = c.ins ? (c.anchor && b == null) : c.anchor && (a == null || b == null || b <= a);
      const now = !gone && c.anchor ? textOf(BB, a, b) : '', sug = c.rep != null, sw = sug && !gone && !plainBox() ? sugWords(c, c.ins ? '' : now, BB) : null;
      return `<div class="dx-c ${c.state} ${D.selCm === c.id ? 'sel' : ''}" data-cm="${esc(c.id)}">
        <div class="dx-c-h">${av(c.by, c.name, 22)}<b>${esc(c.name)}</b><span class="muted small">${esc(ago(c.created))}</span>${wasEdited(c)}${sug ? '<span class="dx-tag">suggestion</span>' : ''}${c.state !== 'open' ? `<span class="dx-tag ${c.state}">${c.state}</span>` : ''}</div>
        ${sug ? `<button class="dx-sugline ${gone ? 'gone' : ''}" data-dx-goto="${esc(c.id)}" title="Show in the text">${sw?.fmt ? `<span class="muted small">Format</span> <ins>${esc(sw.fmt)}</ins>${!c.ins && words(now).trim() ? ` <span class="muted small">on</span> ${esc(truncate(words(now), 160))}` : ''}` : c.ins ? `<span class="muted small">Insert</span> <ins>${esc(truncate(sw ? sw.ins : c.rep, 300))}</ins>`
            : `<span class="muted small">${c.rep ? 'Replace' : 'Delete'}</span> <del>${esc(truncate(gone ? c.quote : sw ? sw.del : now, 160))}</del>${c.rep ? ` <span class="muted small">with</span> <ins>${esc(truncate(sw ? sw.ins : c.rep, 300))}</ins>` : ''}`}</button>`
          : c.anchor ? `<button class="dx-quote ${gone ? 'gone' : ''}" data-dx-goto="${esc(c.id)}" title="${gone ? 'The text was deleted' : 'Show in the text'}">${gone ? `<i>${esc(c.quote || 'Text deleted')}</i>` : esc(truncate(headText(now), 140))}</button>` : ''}
        ${words1(c)}
        ${c.assign ? asgChip(c) : ''}
        ${kids(c.id).map(k => `<div class="dx-reply"><div class="dx-c-h">${av(k.by, k.name, 18)}<b>${esc(k.name)}</b><span class="muted small">${esc(ago(k.created))}</span>${wasEdited(k)}${ownBtns(k)}</div>${words1(k)}</div>`).join('')}
        ${W && D.rep === c.id ? `<div class="dx-rbox"><textarea class="input" rows="2" placeholder="Write a reply…" data-rbox="${esc(c.id)}">${esc(D.repDraft || '')}</textarea><div class="dx-row"><button class="btn small primary" data-dx-rsend="${esc(c.id)}">Reply</button><button class="btn small" data-dx-rcancel="1">Cancel</button></div></div>` : ''}
        ${W ? `<div class="dx-c-a">
          ${c.state === 'open' && sug && !gone ? `<button class="btn small primary" data-dx-accept="${esc(c.id)}">${ic('check')}Accept</button><button class="btn small" data-dx-res="${esc(c.id)}|rejected">Reject</button>`
            : c.state === 'open' ? `<button class="btn small" data-dx-res="${esc(c.id)}|resolved">${ic('check')}Resolve</button>` : `<button class="btn small" data-dx-res="${esc(c.id)}|open">Reopen</button>`}
          <button class="btn small" data-dx-reply="${esc(c.id)}">Reply</button>${!sug ? `<button class="btn small" data-dx-asg="${esc(c.id)}" title="Give this to someone, with a deadline. It shows in the calendar.">${ic('calendar')}${c.assign ? 'Edit task' : 'Make a task'}</button>` : ''}${ownBtns(c)}</div>` : ''}
      </div>`;
    };
    // a document with tabs: the comments of the tab on screen, then the other tabs, closed, each with its number
    const parts = () => {
      const by = new Map(), all = seeAll(); for (const c of shown) { const k = cmTab(c) ?? ''; (by.get(k) || by.set(k, []).get(k)).push(c); }
      const head = (t, n) => `<h4 class="dx-ctab"><span class="dx-ctab-n" title="${esc(tabLabel(t))}">${esc(tabLabel(t))}</span><span class="lab-n">${n}</span></h4>`;
      if (all) return R.tabs.filter(t => by.has(t.key)).map(t => head(t, by.get(t.key).length) + by.get(t.key).map(card).join('')).join('') + (by.has('') ? lost(by.get('')) : '');
      const mine = by.get(here) || [], rest = R.tabs.filter(t => t.key !== here && by.has(t.key));
      return head(curTab(), mine.length) + (mine.map(card).join('') || `<p class="muted small dx-none">${top.some(c => cmTab(c) === here) ? 'Nothing open in this tab.' : 'No comments in this tab.'}</p>`)
        + (rest.length || by.has('') ? `<div class="dx-cother">Other tabs</div>${rest.map(t => fold(t.key, tabLabel(t), by.get(t.key), `<button class="dx-link dx-cgo" data-dx-tab="${esc(t.key)}">Go to this tab</button>`)).join('')}${by.has('') ? lost(by.get('')) : ''}` : '');
    };
    const fold = (key, name, cs, go) => { const on = D.cmOpen.has(key); return `<button class="dx-ctab other" data-dx-cmtab="${esc(key)}" aria-expanded="${on}" title="${on ? 'Hide' : 'Show'} the comments of ${esc(name)}">${svgI('M9 6l6 6-6 6')}<span class="dx-ctab-n">${esc(name)}</span><span class="lab-n">${cs.length}</span></button>${on ? `<div class="dx-cfold">${go}${cs.map(card).join('')}</div>` : ''}`; };
    const lost = cs => fold('', 'Text no longer in the document', cs, '');
    return `${W ? `<div class="dx-cnewbox"><div class="dx-row"><button class="btn small primary" data-dx="comment-add" title="Comment on the selected text, or on the word where the cursor is (${MOD}+Alt+M)">${ic('chat')}Comment</button><button class="btn small" data-dx="suggest-add" title="Propose new wording for the selected text">${ic('pen')}Suggest change</button></div></div>` : ''}
      <div class="dx-cfilter"><span class="muted small">${multi ? '' : `${shown.length} shown`}</span><span class="grow"></span>${nDone ? `<button class="dx-link" data-dx="toggle-filter">${D.filter === 'all' ? 'Hide' : 'Show'} ${nDone} done</button>` : ''}</div>${W && !R.gone && shown.some(c => c.rep != null && c.state === 'open' && cmTab(c) === curTab().key) ? '<button class="dx-link dx-ccopy" data-dx="clean-copy" title="A new tab with every suggestion of this one accepted. This tab keeps them">Clean copy in a new tab</button>' : ''}
      ${shown.length ? (multi ? parts() : shown.map(card).join('')) : `<p class="muted small dx-none">${top.length ? 'Nothing open. Everything is resolved.' : 'No comments yet. Select a piece of text, or click on a word, and press Comment.'}</p>`}`;
  }
  /* ------------------------------------------------------------- reference check: what a copy-editor would query */
  const RC_FILL = new Set(['year', 'title', 'journal', 'volume', 'issue', 'pages', 'publisher', 'doi']);
  const RC_LABEL = {year: 'Year', title: 'Title', journal: 'Journal', volume: 'Volume', issue: 'Issue', pages: 'Pages', publisher: 'Publisher', doi: 'DOI'};
  function checkHtml() {
    const rs = D.R.refstyle || {}; if (!rs.id) return '';
    const sn = (D.styles || []).find(x => x.id === rs.id)?.name || 'this style', used = resolveCites(D.R.F.text).used, bad = used.filter(p => (p.issues || []).length);
    D.rcOpen = D.rcOpen || new Set(); D.rcDraft = D.rcDraft || {}; D.sugg = D.sugg || {};
    if (!used.length) return `<div class="dx-rcheck"><div class="dx-row"><b>Reference check</b></div><p class="muted small">Cite a paper and it is checked for what ${esc(sn)} asks: year, volume, pages…</p></div>`;
    const row = p => {
      const open = D.rcOpen.has(p.key), sug = D.sugg[p.key] || {}, miss = p.issues.filter(i => i.sev === 'miss').length;
      const fields = p.issues.filter(i => RC_FILL.has(i.f));
      return `<div class="dx-ri ${miss ? 'miss' : 'hint'}"><button class="dx-ris" data-dx-rtoggle="${esc(p.key)}"><b>${esc(p.cite)}</b><span>${esc(truncate(p.title, 70))}</span>
          <small>${p.issues.map(i => `<i class="${i.sev}">${esc(i.msg)}</i>`).join('')}</small></button>
        ${open ? `<div class="dx-rif">${fields.map(i => { const dv = D.rcDraft[p.key + '|' + i.f]; const v = dv != null ? dv : (sug[i.f] || p.meta?.[i.f] || '');
            return `<label><span>${RC_LABEL[i.f]}${sug[i.f] && dv == null ? ' <em>suggested by Crossref, check it</em>' : ''}</span><input class="input" data-dx-rf="${esc(p.key + '|' + i.f)}" value="${esc(v)}" ${D.can ? '' : 'disabled'}></label>`; }).join('')}
          ${p.issues.some(i => i.f === 'initials' || i.f === 'authors') ? '<p class="muted small">Authors: correct them in your library (paper → Edit details → Authors); the reference here follows.</p>' : ''}
          ${D.can && fields.length ? `<button class="btn small primary" data-dx-rfill="${esc(p.key)}">Save</button>` : ''}</div>` : ''}</div>`;
    };
    return `<div class="dx-rcheck"><div class="dx-row"><b>Reference check</b><span class="grow"></span>${bad.length && D.can ? `<button class="btn small" data-dx="refcheck-online" title="Looks the DOI or title up on Crossref and suggests what is missing">${ic('search')}Check online</button>` : ''}</div>
      <p class="small ${bad.length ? 'dx-rwarn' : 'muted'}">${bad.length ? `${bad.length} of ${used.length} cited references need a look for ${esc(sn)}.` : `All ${used.length} cited references have what ${esc(sn)} asks.`}</p>
      ${bad.map(row).join('')}</div>`;
  }
  async function checkOnline() {
    const used = resolveCites(D.R.F.text).used.filter(p => (p.issues || []).length); if (!used.length) return;
    const btn = $('[data-dx="refcheck-online"]', D.host); if (btn) { btn.disabled = true; btn.textContent = 'Looking…'; }
    try {
      const r = await api(`${base()}/${q(D.id)}/refs/online`, {method: 'POST', body: {keys: used.map(p => p.key)}});
      D.sugg = {...(D.sugg || {}), ...r.suggestions}; Object.keys(r.suggestions).forEach(k => D.rcOpen.add(k));
      toast(r.error || (Object.keys(r.suggestions).length ? `Suggestions found for ${Object.keys(r.suggestions).length} reference(s). Check them before saving.` : 'Nothing more found online.'), r.error ? 'error' : 'info', 6000);
    } catch (err) { toast(err.message, 'error'); }
    paintSide();
  }
  async function fillRef(key) {
    const fields = {}; $$('[data-dx-rf]', D.host).forEach(i => { const [k, f] = i.dataset.dxRf.split('|'); if (k === key && i.value.trim()) fields[f] = i.value.trim(); });
    try { absorb(await api(`${base()}/${q(D.id)}/refs/fill`, {method: 'POST', body: {key, fields}})); Object.keys(D.rcDraft || {}).filter(k => k.startsWith(key + '|')).forEach(k => delete D.rcDraft[k]); delete (D.sugg || {})[key]; paintSide(); paintNow(); toast('Saved.', 'ok', 2000); }
    catch (err) { toast(err.message, 'error'); }
  }
  /* ---- References, on the bar: the style of the references of the whole document and what it still asks for. It stays open while one works in it. */
  const badRefs = () => (D.R.refstyle || {}).id ? resolveCites(D.R.F.text).used.filter(p => (p.issues || []).length).length : 0;
  const refsBtn = () => `<button id="dx-refbtn" data-dx="refset" aria-haspopup="dialog" aria-expanded="false" title="References of this document: their style, and what is missing in them"><b class="dx-refic">[1]</b><span class="lb1">References</span><span class="lab-n" hidden></span><i class="ar">▾</i></button>`;
  function refsetHtml() {
    const rs = D.R.refstyle || {id: ''}, ST = D.styles || [], SD = subDraft();
    const styleBox = `<div class="dx-rstyle"><div class="dx-row"><b>Reference style</b><span class="grow"></span><small class="muted" id="dx-rshint">${rs.id ? (rs.numbered ? 'Numbered citations' : 'Author, year') : 'Author, year (default)'}</small></div>
      ${D.can ? `<select class="input" id="dx-rs" aria-label="Reference style"><option value="">Default – author, year</option>${ST.map(x => `<option value="${esc(x.id)}" ${rs.id === x.id ? 'selected' : ''}>${esc(x.name)}${x.numbered ? ' (numbered)' : ''}</option>`).join('')}</select>
        <input class="input" id="dx-rsj" list="dx-rsjl" placeholder="…or type the journal you write for" autocomplete="off" aria-label="Journal" value="${esc((D.rsjFor === D.id && D.rsjText != null) ? D.rsjText : (SD.journal || ''))}"><datalist id="dx-rsjl"></datalist>` : `<div class="small">${esc(ST.find(x => x.id === rs.id)?.name || 'Default')}</div>`}</div>`;
    const placed = hasRefs(D.R.F.text), bib = `<div class="dx-rbib"><div class="dx-row"><b>Bibliography</b><span class="grow"></span><small class="muted">${placed ? 'Where you put it' : 'At the end of the document'}</small></div>
      ${D.mode === 'write' && D.can ? `<div class="dx-row"><button class="btn small" data-dx="refs-here" title="The list of the papers cited in the whole document goes where the cursor is in the text">${placed ? 'Move it to the cursor' : 'Add bibliography here'}</button>${placed ? '<button class="btn small" data-dx="refs-end">Back to the end</button>' : ''}</div>` : D.can ? '<p class="muted small">Go to Edit to put it somewhere else.</p>' : ''}</div>`;
    return `${styleBox}${bib}${checkHtml()}`;
  }
  function paintRefs() {
    const b = $('#dx-refbtn', D.host); if (!b || !D.R) return; const n = badRefs(), l = $('.lab-n', b), t = n ? String(n) : '';
    if (l.textContent !== t) { l.textContent = t; l.hidden = !n; l.title = `${n} cited reference${n > 1 ? 's need' : ' needs'} a look`; fitTools(); }
    const pop = $('#dx-refpop', D.host), ae = document.activeElement; if (!pop || (pop.contains(ae) && ae.matches('select, input'))) return;
    const top = pop.scrollTop; pop.innerHTML = refsetHtml(); pop.scrollTop = top;
  }
  function refsOff(focus) { D.refsOpen = false; const p = $('#dx-refpop', D.host); if (!p) return; p.remove(); const b = $('#dx-refbtn', D.host); b?.setAttribute('aria-expanded', 'false'); if (focus) b?.focus(); }
  function refsOpen(focus) {
    const b = $('#dx-refbtn', D.host), st = $('#dx-stick', D.host); if (!b || !st) return; popOff(); D.refsOpen = true;
    const pop = document.createElement('div'); pop.id = 'dx-refpop'; pop.className = 'dx-refpop'; pop.setAttribute('role', 'dialog'); pop.setAttribute('aria-label', 'References of this document'); pop.innerHTML = refsetHtml(); st.appendChild(pop);
    placePop(pop, b);
    b.setAttribute('aria-expanded', 'true'); if (focus) $('select, input, button', pop)?.focus();
  }
  document.addEventListener('keydown', e => { if (e.key === 'Escape' && D.host && $('#dx-refpop', D.host)) { e.preventDefault(); e.stopImmediatePropagation(); refsOff(true); } }, true);
  document.addEventListener('mousedown', e => { if (D.host && D.refsOpen && !e.target.closest?.('#dx-refpop, #dx-refbtn')) refsOff(); }, true);
  function citeHtml() {      // only the tools to find and cite a paper; the style of the references is in References, on the bar
    const P = D.R.papers || [];
    return `<input class="input" id="dx-cq" type="search" placeholder="Search by title, author, year or DOI" aria-label="Search papers" style="margin:0 0 8px" value="${esc(D.cq || '')}">
      <div id="dx-cnow">${citeNowHtml()}</div>
      <div id="dx-qres">${D.cqHtml || ''}</div>
      <div id="dx-cmore" ${cqOnly() && !selNow() ? 'hidden' : ''}>${D.can ? `<div class="dx-sugrefs"><div class="dx-row"><b>Fits what you are writing</b><span class="grow"></span><button class="btn small" data-dx="refs" title="Find papers that fit the sentence before the cursor">Suggest</button></div><div id="dx-sugrefs">${D.refsHtml || REFS_HINT}</div></div>` : ''}</div>
      <div id="dx-plist" ${cqOnly() ? 'hidden' : ''}>${P.map(p => paperHtml(p, 110)).join('') || '<p class="muted small dx-none">No papers cited or shared here yet. Type in the box above to search your library.</p>'}</div>
      <p class="muted small">Click a paper to put its citation in the text.</p>`;
  }
  // a paper of the document in the lists of Cite, with the way to its details
  const pencil = (at, cite) => `<button class="dx-pedit" ${at} title="Edit the details of this paper: authors, year, title…" aria-label="Edit the details of ${esc(cite)}">${ic('pen')}</button>`;
  const inLib = (at, cite) => `<button class="dx-pedit" ${at} title="Open this paper in your library${D.standalone ? '' : ', next to the text'}: abstract, notes, PDF…" aria-label="Open ${esc(cite)} in your library">${ic('books')}</button>`;
  const corner = h => `<div class="dx-cact">${h}</div>`;
  function paperHtml(x, n, more = '') {      // a click anywhere on it cites it; the pencil in the corner is for its details
    const key = x.key || (D.R.papers || []).find(p => p.label === x.label)?.key;
    return `<div class="dx-pw"><button class="dx-paper" draggable="true" data-dx-cite="${esc(x.label)}"><b>${esc(x.cite)}</b><span>${esc(truncate(x.title, n))}</span>${more}<code>[@${esc(x.label)}]</code></button>${D.can && key ? corner(inLib(`data-dx-refshow="${esc(key)}"`, x.cite) + pencil(`data-dx-reflib="${esc(key)}"`, x.cite)) : ''}</div>`;
  }
  const libHtml = (x, n, more = '') => `<div class="dx-pw"><button class="dx-paper lib" draggable="true" data-dx-addlib="${x.id}" title="${addTip()}"><b>${esc(x.cite)}</b><span>${esc(truncate(x.title, n))}</span>${more}</button>${corner(inLib(`data-dx-libshow="${x.id}"`, x.cite) + pencil(`data-dx-libedit="${x.id}"`, x.cite))}</div>`;
  /* ---- the citation with the cursor: its papers one by one at the top of Cite, each to be corrected or taken away by itself. Citations side by side
     are shown as one, so they are one here too. -> {f, t, toks: [{f, t, raw}], segs: [{k: its token, i: which one in it, key, pre, loc, p}]} */
  const CITE_G = /\[([^\]\n]{0,60}?-?@[^\]\n]{1,2000})\](?!\()|(?<![\w@.\-\/])@[A-Za-z][A-Za-z0-9]*(?![\w@])/g;
  function citeAt(ta, p = ta.selectionStart) {
    if (!D.R || !D.can || !edMode() || ta.selectionEnd !== p) return null;
    const v = ta.value, ls = v.lastIndexOf('\n', p - 1) + 1, nl = v.indexOf('\n', p), L = v.slice(ls, nl < 0 ? v.length : nl); if (!L.includes('@')) return null;
    const C = citer(), G = []; let last = null;
    for (const m of L.matchAll(CITE_G)) {
      const f = ls + m.index, k = {f, t: f + m[0].length, raw: m[0], in: m[1]}; if (ta.rich && ta.struckIn(k.f + 1, k.t - 1)) continue;
      if ((m[1] == null ? C.bare(m[0].slice(1)) : C.group(m[1])) == null) continue;
      if (last && last.toks[last.toks.length - 1].in != null && m[0].startsWith('[@') && /^[ \t]*[;,]?[ \t]*$/.test(v.slice(last.t, f))) { last.toks.push(k); last.t = k.t; } else G.push(last = {f, t: k.t, toks: [k]});
    }
    const X = G.filter(g => g.f <= p && p <= g.t).pop(); if (!X) return null;
    X.segs = X.toks.flatMap(k => (k.in == null ? [{key: k.raw.slice(1), pre: '', loc: ''}] : citeSegs(k.in)).map((s, i) => ({...s, k, i, p: s.key ? C.by.get(s.key) : null}))); return X;
  }
  const citeKey = X => X ? X.f + X.toks.map(k => k.raw).join(' ') : '';
  const pickNow = X => X && D.citePick?.at === citeKey(X) ? D.citePick.n : -1;      // the paper that was clicked, as long as the cursor is in that citation
  function citeNowHtml() {
    const ta = $('#dx-text', D.host), X = ta && citeAt(ta); if (!X) return ''; const on = pickNow(X), many = X.segs.length > 1;
    return `<section class="dx-cnow" aria-label="The citation you are on"><div class="dx-row"><b>This citation</b><span class="grow"></span><small class="muted">${many ? `${X.segs.length} papers` : ''}</small></div>
      ${X.segs.map((s, n) => `<div class="dx-cseg ${n === on ? 'on' : ''}" data-dx-cseg="${n}"><b>${esc(s.p ? s.p.cite : s.key ? '@' + s.key : s.pre)}</b>${s.p && (s.pre || s.loc) ? ` <small class="muted">${esc([s.pre, s.loc].filter(Boolean).join(' … '))}</small>` : ''}
        <span>${s.p ? esc(truncate(s.p.title, 110)) : s.key ? 'This paper is not in the document any more: remove it, then cite the right one.' : 'Text written in the citation'}</span>
        <div class="dx-cact">${s.p ? inLib(`data-dx-refshow="${esc(s.p.key)}"`, s.p.cite) + pencil(`data-dx-reflib="${esc(s.p.key)}"`, s.p.cite) : ''}<button class="dx-pedit" data-dx-cdrop="${n}" title="Take ${many ? 'only this paper' : 'it'} out of the text" aria-label="Take ${esc(s.p ? s.p.cite : s.key || s.pre)} out of the text">${ic('trash')}</button></div></div>`).join('')}
      ${D.mode === 'write' ? '<p class="muted small">To add another paper to this citation, choose it below.</p>' : ''}</section>`;
  }
  // with the marks in view (a plain box) the selection stays visible too while one works in the panel; the other box does it by itself (rich.js)
  function keepPlain(on) {
    $$('.dx-keepsel', D.host).forEach(x => x.remove()); const ta = $('#dx-text', D.host); if (!on || !ta || ta.rich || document.activeElement === ta || ta.selectionEnd <= ta.selectionStart) return;
    for (const r of measure(ta, [{s: ta.selectionStart, e: ta.selectionEnd}])[0] || []) { const i = document.createElement('i'); i.className = 'dx-keepsel'; i.style.cssText = `left:${ta.offsetLeft + r.x}px;top:${ta.offsetTop + r.y}px;width:${r.w}px;height:${r.h}px`; ta.parentNode.appendChild(i); }
  }
  let citeNowT = 0;
  function citeNowSoon() { if (D.side === 'cite' && !citeNowT) citeNowT = setTimeout(() => { citeNowT = 0; if (D.R && D.host) paintCiteNow(); }, 30); }
  function paintCiteNow() { const e = $('#dx-cnow', D.host); if (!e || D.side !== 'cite') return; const h = citeNowHtml(); if (e._h !== h) { e.innerHTML = h; e._h = h; } remoteSoon(); }
  function pickShow(ta) { const X = D.side === 'cite' && citeAt(ta), s = X && X.segs[pickNow(X)]; ta.pickCite(X ? X.toks.map(k => k.f) : [], s ? s.k.f : -1, s ? s.i : -1); }
  // a click on a citation in the text: Cite opens on it. i: which of its papers was clicked (-1: not known)
  function openCite(f, i) {
    const ta = $('#dx-text', D.host), X = ta && citeAt(ta); if (!X) return;
    D.citePick = i >= 0 && X.segs.length > 1 ? {at: citeKey(X), n: X.segs.findIndex(s => s.k.f === f && s.i === i)} : null;
    if (D.side !== 'cite') { D.side = 'cite'; paintSide(); } else paintCiteNow();
    const sb = $('#dx-side .dx-sbody', D.host); if (sb) sb.scrollTop = 0; refsSoon(150); remoteSoon();
  }
  // one paper out of a citation, the others stay
  function dropCite(ta, X, n) {
    const s = X?.segs[n]; if (!s) return; const k = s.k, v = ta.value, j = X.toks.indexOf(k), mates = X.segs.filter(x => x.k === k); let at, del, ins = '', to = X.t;
    if (mates.length > 1) {      // [@a; @b; @c]: with the sign next to it
      const cuts = [...k.in.matchAll(/;|,(?=\s*-?@)/g)].map(m => [m.index, m.index + 1]), P = []; let q = 0; for (const [a, b] of [...cuts, [k.in.length, k.in.length]]) { if (k.in.slice(q, a).trim()) P.push([q, a]); q = b; }
      const [a, b] = s.i ? [P[s.i - 1][1], P[s.i][1]] : [P[0][0], P[1][0] + /^\s*/.exec(k.in.slice(P[1][0]))[0].length]; at = k.f + 1 + a; del = b - a;
      if (D.mode === 'suggest') { ins = '[' + k.in.slice(0, a) + k.in.slice(b) + ']'; at = k.f; del = k.t - k.f; }      // a suggestion is read by itself: the whole citation, old and new
    } else if (X.toks.length > 1) { at = j < X.toks.length - 1 ? k.f : X.toks[j - 1].t; del = (j < X.toks.length - 1 ? X.toks[j + 1].f : k.t) - at; }
    else { const sp = /[ \t]/.test(v[k.f - 1] || '') && !/^[^\s.,;:!?)\]]/.test(v.slice(k.t)) ? 1 : 0; at = k.f - sp; del = k.t - at; to = k.t; }
    D.citePick = null; put(ta, [{at, del, ins}], X.segs.length > 1 ? to - del + ins.length : at); paintSide();
  }
  // Backspace after a citation of several papers (or Delete before it) takes one away, not all: the one that was clicked, or the nearest
  function citeBack(ta, dir) {
    const p = ta.selectionStart, X = ta.rich && citeAt(ta), on = pickNow(X); if (!X || X.segs.length < 2) return false;
    if (on >= 0) { dropCite(ta, X, on); return true; }
    const k = X.toks.find(x => (dir < 0 ? x.t : x.f) === p), S = X.segs.filter(s => s.k === k); if (S.length < 2) return false;
    dropCite(ta, X, X.segs.indexOf(S[dir < 0 ? S.length - 1 : 0])); if (dir > 0) ta.setSelectionRange(p, p); return true;
  }
  function sessions() {
    const R = D.R, all = [];
    for (const [a, log] of Object.entries(R.ops)) log.forEach(op => all.push({a, op}));
    all.sort((x, y) => (x.op.c - y.op.c) || (x.a < y.a ? -1 : 1));
    const out = []; let cur = null;
    for (const {a, op} of all) {
      const t = Date.parse(op.at) || 0;
      if (!cur || cur.a !== a || t - cur.t1 > 600000) { cur = {a, t0: t, t1: t, upto: opEnd(op), add: 0, del: 0}; out.push(cur); }
      cur.t1 = t; cur.upto = Math.max(cur.upto, opEnd(op));
      if (op.k === 'i') cur.add += Array.from(op.t).length; else cur.del += op.r.reduce((s, r) => s + r[2], 0);
    }
    return out.reverse().slice(0, 40);
  }
  function searchLink(jn) { return `<a href="https://duckduckgo.com/?q=${encodeURIComponent(jn + ' article types instructions for authors')}" target="_blank" rel="noopener noreferrer">Search the web for the article types of ${esc(jn)}</a> <small class="muted">(opens your browser; PaperShelf sends nothing)</small>`; }
  // ---- getting the manuscript ready for a journal: authors with affiliations, section check, missing sections ----
  const SUBICON = {ok: '✓', missing: '＋', order: '↕'};
  function subDraft() {
    if (!D.sd || D.sdId !== D.id) { D.sd = JSON.parse(JSON.stringify(D.R.sub || {authors: [], affils: []})); D.sdId = D.id; D.sdDirty = false; }
    return D.sd;
  }
  function submitHtml() {
    if (!D.gs && D.can) grantSchemes().then(() => { if (D.side === 'submit') paintSide(); });
    const R = D.R, rs = R.refstyle || {id: ''}, ST = D.styles || [], SD = subDraft(), W = D.can && D.mode === 'write' && !D.view;
    const res = D.subRes, key = rs.id + '|' + (SD.atype || '') + '|' + (R.B?.text || '').length;
    if (!res || D.subKey !== key) subCheck();
    const secs = (res?.sections || []);
    const list = secs.length ? secs.map(x => `<li class="dx-sec ${x.state}" title="${esc(x.note || '')}">${W && x.state === 'missing' ? `<button class="dx-secadd" data-sub="sec1" data-id="${esc(x.id)}" title="Add the ${esc(x.title)} section in its place">+</button>` : `<span class="dx-secic">${SUBICON[x.state]}</span>`}<span class="grow"><b>${esc(x.title)}</b>${x.req !== 'required' ? ' <small class="muted">optional</small>' : ''}${x.state === 'order' ? '<small class="muted"> – not in the journal’s order</small>' : x.state === 'missing' ? '<small class="muted"> – missing</small>' : ''}${x.words ? (x.n != null && x.state !== 'missing' ? `<small class="${x.n > x.words ? 'dx-over' : x.n >= x.words * .9 ? 'dx-near' : 'muted'}"> · ${x.n}/${x.words} words${x.n > x.words ? ` – ${x.n - x.words} too many` : ''}</small>` : `<small class="muted"> · up to ${x.words} words</small>`) : ''}</span></li>`).join('') : '<li class="muted small">Checking…</li>';
    const miss = secs.filter(x => x.state === 'missing').length, reqMiss = secs.filter(x => x.state === 'missing' && x.req === 'required').length;
    const roleBox = (a, i) => `<details class="dx-roles"><summary>Contributions${a.roles?.length ? ` (${a.roles.length})` : ''}</summary>${(R.credit || []).map(c => `<label><input type="checkbox" data-sr="${esc(c)}" data-i="${i}" ${(a.roles || []).includes(c) ? 'checked' : ''}> ${esc(c)}</label>`).join('')}</details>`;
    const rows = SD.authors.map((a, i) => `<div class="dx-sauth" data-i="${i}">
        <div class="dx-row">${Drag.grip('Drag to change the order')}<input class="input" data-sa="given" data-i="${i}" placeholder="Given name" value="${esc(a.given)}" aria-label="Given name"><input class="input" data-sa="family" data-i="${i}" placeholder="Family name" value="${esc(a.family)}" aria-label="Family name"></div>
        <div class="dx-row"><input class="input" data-sa="aff" data-i="${i}" placeholder="Affiliations, e.g. 1,2" value="${esc(a.affRaw ?? (a.aff || []).join(','))}" aria-label="Affiliation numbers"><input class="input" data-sa="orcid" data-i="${i}" placeholder="ORCID 0000-0000-0000-0000" value="${esc(a.orcid)}" aria-label="ORCID"></div>
        <div class="dx-row dx-flags"><label><input type="checkbox" data-sf="corr" data-i="${i}" ${a.corr ? 'checked' : ''}> Corresponding</label><label><input type="checkbox" data-sf="equal" data-i="${i}" ${a.equal ? 'checked' : ''}> Equal contribution</label><label><input type="checkbox" data-sf="lead" data-i="${i}" ${a.lead ? 'checked' : ''}> Lead contact</label>
          <span class="grow"></span><button class="btn small ghost" data-sub="del" data-i="${i}" title="Remove author">✕</button></div>
        ${roleBox(a, i)}</div>`).join('');
    const journal = D.can ? `<select class="input" id="dx-rs" aria-label="Target journal style"><option value="">No journal chosen</option>${ST.map(x => `<option value="${esc(x.id)}" ${rs.id === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>
        <input class="input" id="dx-rsj" list="dx-rsjl" placeholder="…or type the journal you write for" autocomplete="off" aria-label="Journal" value="${esc((D.rsjFor === D.id && D.rsjText != null) ? D.rsjText : (SD.journal || ''))}"><datalist id="dx-rsjl"></datalist>` : `<div class="small">${esc(ST.find(x => x.id === rs.id)?.name || 'No journal chosen')}</div>`;
    return `<div class="dx-sub">
      <div class="dx-rstyle"><div class="dx-row"><b>Target journal</b><button class="help-q" data-help="submit" title="How this works">?</button><span class="grow"></span><small class="muted" id="dx-rshint">${esc(res?.name || '')}</small></div>${journal}</div>
      ${(res?.types || []).length ? `<div class="dx-row"><b>Article type</b><span class="grow"></span></div>${D.can ? `<select class="input" id="dx-atype" aria-label="Article type"><option value="">${esc(res.types[0].name)}</option>${res.types.slice(1).map(x => `<option value="${esc(x.id)}" ${SD.atype === x.id ? 'selected' : ''}>${esc(x.name)}</option>`).join('')}</select>` : `<div class="small">${esc((res.types.find(x => x.id === (SD.atype || res.types[0].id)) || {}).name || '')}</div>`}` : ''}
      ${D.can ? `<div class="dx-row dx-tfind"><button class="btn small" data-sub="types">${ic('search')}${SD.custom?.types?.length ? 'Article types of this journal…' : 'Find article types online…'}</button>${SD.custom?.types?.length ? '<button class="btn small ghost" data-sub="untypes" title="Go back to the built-in types">Remove</button>' : ''}</div>${SD.custom?.types?.length ? `<p class="muted small">Types ${SD.custom.name ? 'of ' + esc(SD.custom.name) + ' ' : ''}saved by you${SD.custom.url ? ' from <a href="' + esc(SD.custom.url) + '" target="_blank" rel="noopener noreferrer">this page</a>' : ''}.</p>` : ''}` : ''}
      ${lengthHtml(res)}
      <div class="dx-row"><b>Sections</b><span class="grow"></span><button class="btn small ghost" data-sub="check">${ic('refresh')}Check again</button></div>
      <ul class="dx-seclist">${list}</ul>
      ${W && miss ? `<div class="dx-row"><button class="btn small primary" data-sub="sections">Add ${miss} missing section${miss > 1 ? 's' : ''}</button>${reqMiss && reqMiss < miss ? `<button class="btn small" data-sub="sections-req">Only the ${reqMiss} required</button>` : ''}</div><p class="muted small">Empty headings are put in the journal’s order, each with a note on what to write.</p>` : ''}
      ${!rs.id ? '<p class="muted small">Choose a journal to see which sections it usually asks for and in which order. Without one, a general research-article layout is used.</p>' : ''}
      ${SD.journal ? `<p class="small">${searchLink(SD.journal)}</p>` : ''}
      ${(res?.links || []).length ? `<p class="small"><b>Official instructions</b><br>${res.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join('<br>')}</p><p class="muted small">If a page has moved, search the journal’s site for “instructions for authors”.</p>` : ''}
      ${res?.free ? `<p class="small dx-free">${esc(res.free)}</p>` : ''}
      ${(res?.rules || []).length ? `<div class="dx-rules"><b>Usually asked by this journal</b><ul>${res.rules.map(t => `<li>${esc(t)}</li>`).join('')}</ul><p class="muted small">These are the typical requirements of the journal family, not its exact instructions. Check the current author guidelines before you submit.</p></div>` : ''}
      <div class="dx-row" style="margin-top:12px"><b>Authors and affiliations</b><span class="grow"></span>${D.can ? `<button class="btn small" data-sub="add">${ic('plus')}Author</button>` : ''}</div>
      ${D.can ? `<textarea class="input" id="dx-saff" rows="3" placeholder="Affiliations, one per line. The first line is number 1." aria-label="Affiliations">${esc(SD.affRaw ?? (SD.affils || []).join('\n'))}</textarea>` : (SD.affils || []).map((t, i) => `<div class="small">${i + 1}. ${esc(t)}</div>`).join('')}
      ${D.can ? rows : SD.authors.map(a => `<div class="small">${esc(a.given)} ${esc(a.family)}</div>`).join('')}
      ${D.can && (SD.authors.length || SD.affils.length) ? `<div class="dx-row"><button class="btn small primary" data-sub="save" ${D.sdDirty ? '' : 'disabled'}>Save authors</button>${W && SD.authors.length ? `<button class="btn small" data-sub="authors" title="Writes the author line, affiliations and markers under the title">Put on title page</button>` : ''}${W && SD.authors.some(a => a.roles?.length) ? `<button class="btn small" data-sub="contrib" title="Writes the author-contributions statement from the roles above">Contributions text</button>` : ''}</div>` : ''}
      <p class="muted small">Only names, affiliations and ORCID are kept, in this document. No e-mail address is stored: the corresponding author’s address is left as a placeholder to fill in. Nothing is sent anywhere.</p>
      ${D.can ? `<div class="dx-rules dx-gon"><b>Writing a grant proposal?</b><p class="small">Use the layout of the funder instead: sections, page limits in its format and suggestions from its evaluation criteria.</p>
        <div class="dx-row"><select class="input grow" id="dx-gon" aria-label="Funding scheme">${D.gs ? schemeOptions('msca-pf') : '<option value="generic">Loading…</option>'}</select><button class="btn small primary" data-gr="on">Use</button></div></div>` : ''}</div>`;
  }
  // ---- length: what the journal counts (words, figures, tables, references) against the limits the person types from the instructions
  const LIMS = [['words', 'Main text', 'words', 'main_words'], ['figures', 'Figures', '', 'figures'], ['tables', 'Tables', '', 'tables'], ['refs', 'References', '', 'refs']];
  function lengthHtml(res) {
    const c = res?.counts; if (!c) return '';
    const NL = !!(D.sd?.nolimit || res.nolimit), U = (D.sd?.limits) || {}, DEF = NL ? {} : (res.limits || {}), L = NL ? {} : {...DEF, ...U}, W = D.can && !NL;
    const rows = LIMS.map(([k, lab, unit, ck]) => {
      const n = c[ck], lim = L[k], cls = !lim ? '' : n > lim ? 'over' : n >= lim * .9 ? 'near' : 'ok';
      const msg = !lim ? '' : n > lim ? `${(n - lim).toLocaleString()} over` : `${(lim - n).toLocaleString()} left`;
      return `<div class="dx-lim ${cls}"><span class="dx-limlab">${lab}</span><span class="dx-limn">${n.toLocaleString()}</span>${W ? `<span class="dx-limof">of</span><input class="input dx-limin" type="number" min="0" data-lim="${k}" value="${U[k] || ''}" placeholder="${DEF[k] || 'limit'}" aria-label="${lab} limit">` : (lim ? `<span class="dx-limof">of ${lim.toLocaleString()}</span>` : '')}<small>${msg}${lim && !U[k] && DEF[k] ? ' · typical for this type' : ''}</small>${lim ? `<i class="dx-limbar"><b style="width:${Math.min(100, Math.round(n / lim * 100))}%"></b></i>` : ''}</div>`;
    }).join('');
    const tips = [];
    for (const [k, lab, unit, ck] of LIMS) { const lim = L[k], n = c[ck]; if (lim && n > lim) tips.push(k === 'words' ? `The main text is ${(n - lim).toLocaleString()} words over: shorten the longest sections, move details to the supplement or the Methods.` : k === 'refs' ? `${n - lim} reference${n - lim > 1 ? 's' : ''} too many: cite reviews instead of every single study, or merge overlapping ones.` : `${n - lim} ${lab.toLowerCase()} too many: combine panels into one figure or move some to the supplement.`); }
    for (const s of (res.sections || [])) if (s.words && s.n > s.words) tips.push(`${s.title} is ${s.n - s.words} words over its ${s.words}-word limit.`);
    return `<div class="dx-row" style="margin-top:12px"><b>Length</b><span class="grow"></span><small class="muted">${c.main_words.toLocaleString()} words, ${c.main_chars.toLocaleString()} characters in the main text</small></div>${rows}
      ${tips.length ? `<ul class="dx-tips">${tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      ${D.can && !res.nolimit ? `<label class="dx-mopt"><input type="checkbox" data-nolim ${NL ? 'checked' : ''}> This journal sets no length limit</label>` : ''}
      <p class="muted small">${NL ? (res.nolimit ? 'This journal states that it has no length limit; the counts are for your information.' : 'No limit: the counts are for your information.') : Object.keys(DEF).length ? 'The grey numbers are typical for this article type: type the exact ones if your journal differs (the link is below).' : 'No typical limits are known for this journal and type: type them from the journal’s instructions, or use <b>Find article types online</b> above to fetch them.'} The main text is counted without the abstract, the references, the statements at the end, picture links and citations; check how your journal counts.</p>`;
  }
  function saveLimits() {
    clearTimeout(D.limT);
    D.limT = setTimeout(() => api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub: {...(D.R.sub || {authors: [], affils: []}), limits: D.sd.limits || {}}}}).then(() => pull()).catch(err => toast(err.message, 'error')), 700);
  }
  function subKeep() { D.subKey = null; }
  async function subCheck() {
    const rs = D.R.refstyle || {id: ''}, key = rs.id + '|' + (D.sd?.atype || '') + '|' + (D.R.B?.text || '').length; D.subKey = key;
    try { const r = await api('/api/submission', {method: 'POST', body: {text: D.R.F.text, style: rs.id, sub: D.sd}}); if (D.side === 'submit' && D.subKey === key) { D.subRes = r; paintSide(); } }
    catch (err) { D.subKey = null; }
  }
  async function subAct(action, extra = {}) {
    const rs = D.R.refstyle || {id: ''};
    try {
      const r = await api('/api/submission', {method: 'POST', body: {text: D.R.F.text, style: rs.id, sub: D.sd, action, ...extra}});
      if (r.changed) { const ta = $('#dx-text', D.host); editFull(r.text); if (ta) { ta.value = D.R.B.text; autosize(ta); paintMirror(); } paintTabs(); paintNow(); toast(action === 'sections' ? (extra.only ? 'Section added.' : 'Missing sections added.') : action === 'authors' ? 'Authors put under the title.' : 'Contributions written.', 'ok'); }
      else toast(action === 'contrib' ? 'Nothing to write: give the authors some contribution roles first.' : 'Nothing to change.');
      D.subKey = null; paintSide();
    } catch (err) { toast(err.message, 'error'); }
  }
  async function subSave() {
    try { await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub: D.sd}}); D.sdDirty = false; D.sd = null; await pull(); paintSide(); toast('Authors saved.', 'ok'); }
    catch (err) { toast(err.message, 'error'); }
  }
  function subClick(t) {
    const b = t.closest('[data-sub]'); if (!b) return false;
    const a = b.dataset.sub, i = +b.dataset.i, SD = subDraft(), A = SD.authors;
    if (a === 'check') { D.subKey = null; paintSide(); }
    else if (a === 'sec1') subAct('sections', {only: b.dataset.id});
    else if (a === 'sections' || a === 'sections-req') subAct('sections', {required_only: a === 'sections-req'});
    else if (a === 'authors' || a === 'contrib') subAct(a);
    else if (a === 'save') subSave();
    else if (a === 'types') typesDialog();
    else if (a === 'untypes') saveCustom(null);
    else {
      if (a === 'add') A.push({given: '', family: '', aff: [], corr: false, equal: false, lead: false, orcid: '', roles: []});
      else if (a === 'del') A.splice(i, 1);
      D.sdDirty = true; paintSide();
    }
    return true;
  }
  async function saveCustom(c) {
    try {
      const sub = {...(D.R.sub || {authors: [], affils: []})}; if (c) sub.custom = c; else delete sub.custom;
      await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub: {...sub, atype: ''}}});
      D.sd = null; D.subKey = null; D.subRes = null; await pull(); paintSide(); toast(c ? 'Article types saved for this document.' : 'Built-in article types again.', 'ok');
    } catch (err) { toast(err.message, 'error'); }
  }
  const TBASE = [['article', 'Research article'], ['short', 'Short report'], ['methods', 'Methods / tools'], ['review', 'Review'], ['minireview', 'Short review'], ['case', 'Case report'], ['perspective', 'Perspective / opinion'], ['editorial', 'Editorial / commentary']];
  // find the article types of any journal: the journal name goes to OpenAlex, the page is read from the journal's own site; the person checks the result
  function typesDialog() {
    const SD = subDraft(), cur = SD.custom || {};
    let rows = (cur.types || []).map(t => ({...t})), src = {name: cur.name || SD.journal || '', url: cur.url || ''};
    const m = modal(`<h3>Article types of a journal</h3>
      <p class="muted small">PaperShelf looks the journal up in a public catalogue (OpenAlex) and reads the journal’s own “article types” page, as your browser would. Only the journal name you type is sent; nothing about you or your document. The result is a proposal: check it against the journal’s page, then edit it.</p>
      <div class="dx-row"><input class="input grow" id="tf-j" placeholder="Journal, e.g. Frontiers in Psychology" value="${esc(src.name)}"><button class="btn" id="tf-go">Search</button></div>
      <div class="dx-row"><input class="input grow" id="tf-u" placeholder="…or paste the web address of its article-types page" value="${esc(src.url)}"><button class="btn" id="tf-read">Read page</button></div>
      <div id="tf-msg" class="muted small" role="status"></div><div id="tf-list"></div><div id="tf-tab"></div>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="tf-save" disabled>Use these types</button></div>`, {wide: true});
    const msg = (t, err) => { const e = $('#tf-msg', m.el); e.textContent = t || ''; e.classList.toggle('dx-over', !!err); };
    const paintRows = () => {
      $('#tf-tab', m.el).innerHTML = `<div class="dx-trows"><div class="dx-trow dx-thead"><span>Type</span><span>Layout</span><span>Words</span><span>Fig.</span><span>Tab.</span><span>Refs</span><span>Abstr.</span><span></span></div>${rows.map((t, i) => `<div class="dx-trow" data-i="${i}">
        <input class="input" data-f="name" value="${esc(t.name || '')}" maxlength="70" aria-label="Type name"><select class="input" data-f="base" aria-label="Layout">${TBASE.map(([v, n]) => `<option value="${v}" ${t.base === v ? 'selected' : ''}>${n}</option>`).join('')}</select>
        ${['words', 'figs', 'tabs', 'refs', 'abs'].map(k => `<input class="input" type="number" min="0" data-f="${k}" value="${t[k] || ''}" aria-label="${k}">`).join('')}<button class="btn small ghost" data-del="${i}" title="Remove this type">✕</button></div>`).join('')}</div>
        <div class="dx-row"><button class="btn small" id="tf-add">${ic('plus')}Add a type</button><span class="grow"></span><small class="muted">Layout = which sections it gets. Empty = no limit.</small></div>`;
      $('#tf-save', m.el).disabled = !rows.some(t => (t.name || '').trim());
    };
    paintRows();
    $('#tf-tab', m.el).addEventListener('input', e => { const r = e.target.closest('[data-i]'), f = e.target.dataset.f; if (!r || !f) return; const t = rows[+r.dataset.i]; t[f] = ['name', 'base'].includes(f) ? e.target.value : (parseInt(e.target.value, 10) || 0); $('#tf-save', m.el).disabled = !rows.some(x => (x.name || '').trim()); });
    $('#tf-tab', m.el).addEventListener('click', e => { const d = e.target.closest('[data-del]'); if (d) { rows.splice(+d.dataset.del, 1); paintRows(); } if (e.target.closest('#tf-add')) { rows.push({name: '', base: 'article'}); paintRows(); } });
    const readPage = async url => {
      msg('Reading the page…'); $('#tf-list', m.el).innerHTML = '';
      try {
        const r = await api('/api/journal-types/read', {method: 'POST', body: {url}}); src.url = r.url; $('#tf-u', m.el).value = r.url;
        if (r.types.length) { rows = r.types; msg(`${r.types.length} article type${r.types.length > 1 ? 's' : ''} found. Check each against the page, correct what is wrong, add what is missing.`); }
        else msg('No article types with limits could be recognised on this page (many sites show them in a way a program cannot read). Open it in your browser and add the types below by hand.', true);
        paintRows();
      } catch (err) { msg(err.message, true); }
    };
    $('#tf-read', m.el).onclick = () => { const u = $('#tf-u', m.el).value.trim(); if (u) readPage(u); else msg('Paste the web address first.', true); };
    $('#tf-go', m.el).onclick = async () => {
      const j = $('#tf-j', m.el).value.trim(); if (j.length < 3) return msg('Type the journal name first.', true);
      src.name = j; msg('Searching…'); $('#tf-list', m.el).innerHTML = '';
      try {
        const r = await api('/api/journal-types/find?journal=' + encodeURIComponent(j));
        if (!r.journals.length) return msg('No journal with this name was found. Paste the address of its article-types page instead.', true);
        msg('Which journal is it?');
        $('#tf-list', m.el).innerHTML = r.journals.map((x, i) => `<button class="dx-ver" data-j="${i}"><span><b>${esc(x.name)}</b><small>${esc(x.publisher)}${x.issn ? ' · ISSN ' + esc(x.issn) : ''}${x.url ? '' : ' · no web address known'}</small></span></button>`).join('');
        $('#tf-list', m.el).onclick = async e => {
          const b = e.target.closest('[data-j]'), p = e.target.closest('[data-p]');
          if (p) return readPage(p.dataset.p);
          if (!b) return; const x = r.journals[+b.dataset.j]; src.name = x.name; if (!x.url) return msg('This journal has no known web address: paste the address of its article-types page above.', true);
          msg('Looking for the article-types page on the journal’s site…');
          try {
            const c = await api('/api/journal-types/find?url=' + encodeURIComponent(x.url));
            if (!c.pages.length) return msg('No article-types page was found on the journal’s home page. Open the journal site, find “article types” or “instructions for authors”, and paste that address above.', true);
            msg('Choose the page that lists the article types:');
            $('#tf-list', m.el).innerHTML = c.pages.map(pg => `<button class="dx-ver" data-p="${esc(pg.url)}"><span><b>${esc(pg.title)}</b><small>${esc(pg.url)}</small></span></button>`).join('');
          } catch (err) { msg(err.message + ' You can paste the address of the page above.', true); }
        };
      } catch (err) { msg(err.message, true); }
    };
    $('#tf-j', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') $('#tf-go', m.el).click(); });
    $('#tf-u', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') $('#tf-read', m.el).click(); });
    $('#tf-save', m.el).onclick = () => { const types = rows.filter(t => (t.name || '').trim()); m.close(true); saveCustom({name: src.name, url: src.url, types}); };
  }
  function subInput(e) {
    if (grantInput(e)) return;
    const el = e.target, SD = D.sd; if (!SD || !D.R) return;
    if (el.dataset.nolim != null && e.type === 'change') { SD.nolimit = el.checked; api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub: {...(D.R.sub || {authors: [], affils: []}), nolimit: el.checked}}}).then(() => pull()).catch(err => toast(err.message, 'error')); D.subKey = null; paintSide(); return; }
    if (el.dataset.lim) { if (e.type === 'change') el.blur(); SD.limits = {...(SD.limits || {}), [el.dataset.lim]: Math.max(0, parseInt(el.value, 10) || 0)}; saveLimits(); if (e.type === 'change') { D.subKey = null; paintSide(); } return; }
    if (el.id === 'dx-atype') { el.blur(); SD.atype = el.value; D.subKey = null; api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub: {...(D.R.sub || {authors: [], affils: []}), atype: el.value}}}).then(() => pull()).catch(err => toast(err.message, 'error')); paintSide(); return; }
    const i = +el.dataset.i;
    if (el.id === 'dx-saff') { SD.affRaw = el.value; SD.affils = el.value.split('\n').map(x => x.trim()).filter(Boolean); }
    else if (el.dataset.sa) { const a = SD.authors[i]; if (!a) return; if (el.dataset.sa === 'aff') { a.affRaw = el.value; a.aff = el.value.split(/[,\s]+/).map(Number).filter(n => n > 0); } else a[el.dataset.sa] = el.value; }
    else if (el.dataset.sf) SD.authors[i][el.dataset.sf] = el.checked;
    else if (el.dataset.sr) { const r = SD.authors[i].roles = SD.authors[i].roles || []; const k = r.indexOf(el.dataset.sr); if (el.checked && k < 0) r.push(el.dataset.sr); else if (!el.checked && k >= 0) r.splice(k, 1); }
    else return;
    D.sdDirty = true; const sv = $('[data-sub="save"]', D.host); if (sv) sv.disabled = false;
  }
  // ---- grant proposals: the layout of a funding scheme (MSCA, ERC, Horizon Europe, NSF, NIH…), page limits in the funder's format, suggestions from the evaluation criteria ----
  const isGrant = () => !!D.R?.sub?.grant?.scheme;
  async function grantSchemes() {
    if (!D.gs) { try { D.gs = await api('/api/grants/schemes'); } catch { D.gs = {schemes: [], regions: []}; } }
    return D.gs;
  }
  function schemeOptions(sel) {
    const G = D.gs || {schemes: [], regions: []};
    return G.regions.map(r => `<optgroup label="${esc(r.name)}">${G.schemes.filter(s => s.region === r.id).map(s => `<option value="${esc(s.id)}" ${s.id === sel ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</optgroup>`).join('');
  }
  const pg = n => n == null ? '' : (n < 0.95 ? n.toFixed(1) : n.toFixed(1).replace(/\.0$/, ''));
  function grantHtml() {
    const R = D.R, g = R.sub?.grant || {}, res = D.gRes, W = D.can && D.mode === 'write' && !D.view;
    const key = g.scheme + '|' + JSON.stringify(g.pages || {}) + '|' + (R.F?.text || '').length;
    if (!D.gs) grantSchemes().then(() => paintSide());
    if (!res || D.gKey !== key) grantCheck(key);
    if (!res) return '<p class="muted small">Checking…</p>';
    const S = res.scheme, secs = res.sections || [];
    const limIn = p => D.can ? `<input class="input dx-limin" type="number" min="0" step="0.5" data-glim="${esc(p.id)}" value="${(g.pages || {})[p.id] || ''}" placeholder="${p.typical || 'limit'}" aria-label="${esc(p.name)} page limit">` : (p.pages ? `<span class="dx-limof">of ${p.pages}</span>` : '');
    const parts = (res.parts || []).filter(p => p.pages || p.used != null).map(p => {
      const cls = p.state || '', n = p.used;
      return `<div class="dx-lim ${cls}"><span class="dx-limlab">${esc(p.name)}</span><span class="dx-limn">${n == null ? '–' : '≈ ' + pg(n)}</span>${p.pages || D.can ? `<span class="dx-limof">of</span>${limIn(p)}` : ''}<small>${p.pages && n != null ? (n > p.pages ? `${pg(n - p.pages)} page${n - p.pages >= 1.05 ? 's' : ''} over` : `${pg(p.pages - n)} left`) : p.pages ? '' : 'no limit'}${p.note ? ` · ${esc(p.note)}` : ''}</small>${p.pages && n != null ? `<i class="dx-limbar"><b style="width:${Math.min(100, Math.round(n / p.pages * 100))}%"></b></i>` : ''}</div>`;
    }).join('');
    const list = secs.map(x => {
      const adv = x.advice || [], open = D.gOpen === x.id;
      const pages = x.state !== 'missing' && x.empty ? `<small class="muted"> · to write${x.budget ? `, about ${pg(x.budget)} p.` : ''}</small>` : x.state !== 'missing' && x.pages != null ? `<small class="${x.budget && x.pages > x.budget * 1.35 ? 'dx-near' : 'muted'}"> · ≈ ${pg(x.pages)}${x.budget ? '/' + pg(x.budget) : ''} p.${x.maxchars ? ` · ${x.chars.toLocaleString()}/${x.maxchars.toLocaleString()} char.` : ''}</small>` : (x.budget ? `<small class="muted"> · about ${pg(x.budget)} p.</small>` : '');
      return `<li class="dx-sec ${x.state} dx-gl${x.lvl}" title="${esc(x.note || '')}">${W && x.state === 'missing' ? `<button class="dx-secadd" data-gr="sec1" data-id="${esc(x.id)}" title="Add this section in its place">+</button>` : `<span class="dx-secic">${SUBICON[x.state]}</span>`}
        <span class="grow"><button class="dx-glink" data-gr="open" data-id="${esc(x.id)}" aria-expanded="${open}"><b>${esc(x.title)}</b></button>${x.req !== 'required' ? ` <small class="muted">${x.req === 'optional' ? 'only if needed' : 'recommended'}</small>` : ''}${x.state === 'order' ? '<small class="muted"> – not in the template’s order</small>' : ''}${pages}
        ${adv.length ? `<span class="dx-gadv" title="Suggestions">${adv.length}</span>` : ''}
        ${open || adv.length ? `<ul class="dx-tips">${adv.map(t => `<li>${esc(t)}</li>`).join('')}${open ? [x.note, ...(x.tips || [])].filter(Boolean).map(t => `<li class="muted">${esc(t)}</li>`).join('') : ''}</ul>` : ''}</span></li>`;
    }).join('');
    const miss = secs.filter(x => x.state === 'missing').length, reqMiss = secs.filter(x => x.state === 'missing' && x.req === 'required').length;
    const crit = (S.criteria || []).map(c => `<li><b>${esc(c.name)}</b>${c.weight ? ` <span class="dx-gw">${c.weight}%</span>` : ''}<br><small class="muted">${esc(c.desc)}</small></li>`).join('');
    const nAdv = secs.reduce((a, x) => a + (x.advice || []).length, 0);
    return `<div class="dx-sub dx-grant">
      <div class="dx-rstyle"><div class="dx-row"><b>Funding scheme</b><button class="help-q" data-help="submit" title="How this works">?</button><span class="grow"></span><small class="muted">${esc(S.funder || '')}</small></div>
        ${D.can ? `<select class="input" id="dx-gscheme" aria-label="Funding scheme">${schemeOptions(S.id)}</select>` : `<div class="small">${esc(S.name)}</div>`}</div>
      ${S.deadline ? `<p class="small dx-free">${ic('clock')} ${esc(S.deadline)}</p>` : ''}
      <div class="dx-row" style="margin-top:12px"><b>Pages</b><span class="grow"></span><small class="muted">≈ ${pg(res.pages)} pages, ${res.words.toLocaleString()} words in all</small></div>
      ${parts || '<p class="muted small">Type the page limit of your call.</p>'}
      ${(res.tips || []).length ? `<ul class="dx-tips">${res.tips.map(t => `<li>${esc(t)}</li>`).join('')}</ul>` : ''}
      <p class="muted small">Pages are estimated in the funder’s format: ${esc(S.format.text)}. ${pageView() ? 'The page view shows the document in this format.' : '<button class="btn small ghost" data-gr="pv">Show the pages in this format</button>'} Export to Word in the same format to check the exact count.</p>
      <div class="dx-row"><b>Sections</b>${nAdv ? `<small class="muted">&nbsp;${nAdv} suggestion${nAdv > 1 ? 's' : ''}</small>` : ''}<span class="grow"></span><button class="btn small ghost" data-gr="check">${ic('refresh')}Check again</button></div>
      <ul class="dx-seclist">${list}</ul>
      <p class="muted small">Click a section to see what evaluators expect in it.</p>
      ${W && miss ? `<div class="dx-row"><button class="btn small primary" data-gr="sections">Add ${miss} missing section${miss > 1 ? 's' : ''}</button>${reqMiss && reqMiss < miss ? `<button class="btn small" data-gr="sections-req">Only the ${reqMiss} required</button>` : ''}</div><p class="muted small">Empty headings are put in the template’s order, each with a note on what to write and the usual length.</p>` : ''}
      <div class="dx-rules"><b>How it is evaluated</b><ul class="dx-gcrit">${crit}</ul>${S.scoring ? `<p class="small">${esc(S.scoring)}</p>` : ''}${S.duration ? `<p class="small">${esc(S.duration)}</p>` : ''}</div>
      ${(S.rules || []).length ? `<div class="dx-rules"><b>Good to know</b><ul>${S.rules.map(t => `<li>${esc(t)}</li>`).join('')}</ul></div>` : ''}
      ${(S.links || []).length ? `<p class="small"><b>Official pages and templates</b><br>${S.links.map(l => `<a href="${esc(l.url)}" target="_blank" rel="noopener noreferrer">${esc(l.label)}</a>`).join('<br>')}</p>` : ''}
      <p class="muted small">Sections, limits and criteria as stated in the official templates and guides checked in ${esc(S.checked)}. Calls change every year: compare with the documents of your call before you submit. Nothing about your text is sent anywhere.</p>
      ${W && !hasTabs(R) && new Set(secs.filter(x => x.state !== 'missing' && x.part).map(x => x.part)).size > 1 ? '<div class="dx-row"><button class="btn small" data-gr="tabs" title="Each part of the proposal on its own page of the document (a tab). Word and PDF put them together, each part on a new page.">One tab for each part</button></div>' : ''}
      ${D.can ? '<div class="dx-row"><button class="btn small ghost" data-gr="off">Not a grant proposal: back to the journal tools</button></div>' : ''}</div>`;
  }
  async function grantCheck(key) {
    D.gKey = key;
    try { const r = await api('/api/grants', {method: 'POST', body: {text: D.R.F.text, sub: D.R.sub}}); if (D.gKey === key) { const was = JSON.stringify(D.gRes?.scheme?.format || null); D.gRes = r; if (D.side === 'grant') paintSide(); if (pageView() && D.mode === 'preview' && was !== JSON.stringify(r.scheme.format)) paintPage(); } }
    catch (err) { D.gKey = null; }
  }
  async function grantAct(extra = {}) {
    try {
      const r = await api('/api/grants', {method: 'POST', body: {text: D.R.F.text, sub: D.R.sub, action: 'sections', ...extra}});
      if (r.changed) { const ta = $('#dx-text', D.host); editFull(r.text); if (extra.action === 'tabs') { paint(); toast(`${D.R.tabs.length} tabs, one for each part.`, 'ok'); } else { if (ta) { ta.value = D.R.B.text; autosize(ta); paintMirror(); } paintTabs(); paintNow(); toast(extra.only ? 'Section added.' : 'Missing sections added.', 'ok'); } }
      else toast('Nothing to change.');
      D.gKey = null; paintSide();
    } catch (err) { toast(err.message, 'error'); }
  }
  async function setGrant(grant) {
    try {
      const sub = {...(D.R.sub || {authors: [], affils: []})}; if (grant) sub.grant = grant; else delete sub.grant;
      await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub}});
      D.sd = null; D.gKey = null; D.gRes = null; D.subKey = null; D.side = grant ? 'grant' : 'submit'; await pull(); paintSide(); paintPage();
    } catch (err) { toast(err.message, 'error'); }
  }
  function grantClick(t) {
    const b = t.closest('[data-gr]'); if (!b) return false;
    const a = b.dataset.gr;
    if (a === 'check') { D.gKey = null; paintSide(); }
    else if (a === 'sec1') grantAct({only: b.dataset.id});
    else if (a === 'sections' || a === 'sections-req') grantAct({required_only: a === 'sections-req'});
    else if (a === 'open') { D.gOpen = D.gOpen === b.dataset.id ? null : b.dataset.id; paintSide(); }
    else if (a === 'pv') { setPageView(true); gotoMode('preview'); }
    else if (a === 'off') setGrant(null);
    else if (a === 'tabs') grantAct({action: 'tabs'});
    else if (a === 'on') grantSchemes().then(() => setGrant({scheme: $('#dx-gon', D.host)?.value || 'generic', pages: {}}));
    return true;
  }
  function grantInput(e) {
    const el = e.target; if (!D.R || !D.can) return false;
    if (el.id === 'dx-gscheme' && e.type === 'change') { el.blur(); setGrant({scheme: el.value, pages: {}}); return true; }
    if (el.dataset.glim != null) {
      if (e.type !== 'change') return true;
      const g = {...(D.R.sub?.grant || {}), pages: {...(D.R.sub?.grant?.pages || {})}}, v = parseFloat(el.value);
      if (v > 0) g.pages[el.dataset.glim] = v; else delete g.pages[el.dataset.glim];
      el.blur(); setGrant(g); return true;
    }
    return false;
  }
  // the page format of the document: the funder's (grant proposals) or A4 with 2.5 cm margins and 12 pt
  function sheetFormat() {
    const f = isGrant() && D.gRes?.scheme?.format;
    if (!f) return null;
    const [w, h] = f.paper === 'letter' ? [215.9, 279.4] : [210, 297], [t, r, b, l] = f.margins;
    return {w, h, t, r, b, l, pt: f.pt, font: f.family === 'sans' ? `"${f.font}", Arial, Helvetica, sans-serif` : `"${f.font}", Times, serif`, text: f.text};
  }
  function historyHtml() {
    const R = D.R, S = sessions();
    return `${D.can ? `<div class="dx-cnewbox"><div class="dx-row"><input class="input" id="dx-vl" maxlength="80" placeholder="Name this version (e.g. Submitted draft)"><button class="btn small" data-dx="snap">${ic('save')}Save</button></div></div>` : ''}
      ${R.snaps.length ? `<h4 class="dx-h">Saved versions</h4>${R.snaps.slice().reverse().map(s => `<button class="dx-ver" data-dx-ver="${s.upto}|${esc(s.label)}">${ic('save')}<span><b>${esc(s.label)}</b><small>${esc(s.name)} · ${esc(ago(s.created))}</small></span></button>`).join('')}` : ''}
      <h4 class="dx-h">Editing history</h4>
      ${S.length ? S.map(s => `<button class="dx-ver" data-dx-ver="${s.upto}|${esc(peopleName(s.a))}, ${esc(new Date(s.t1).toLocaleString(undefined, {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}))}">${av(s.a, peopleName(s.a), 22)}<span><b>${esc(peopleName(s.a))}</b><small>${esc(ago(new Date(s.t1).toISOString()))} · ${s.add ? '+' + num(s.add) : ''}${s.add && s.del ? ' ' : ''}${s.del ? '−' + num(s.del) : ''} characters</small></span></button>`).join('') : '<p class="muted small dx-none">Nothing written yet.</p>'}
      <p class="muted small">Click an entry to see the document as it was right after it. You can restore any version: it becomes a new edit, so nothing is lost.</p>`;
  }

  /* ------------------------------------------------------------- selection, formatting, comments */
  function selection() {
    const ta = $('#dx-text', D.host); if (!ta) return D.sel;
    const B = D.R.B, a = offToIdx(B, fromBox(ta, ta.selectionStart)), b = offToIdx(B, fromBox(ta, ta.selectionEnd));
    return {a, b, start: ta.selectionStart, end: ta.selectionEnd, ta};
  }
  const anchorFor = (B, a, b) => [[B.vis[a].c, B.vis[a].a], [B.vis[b - 1].c, B.vis[b - 1].a]];
  /* ---- layout: {center} (left, right, justify) at the start of a paragraph, heading, list item or quote; ![name](img:id){50%}; <!-- page break --> on its own line.
     They are part of the shared text, like the tabs. The layout of the whole document (R.lay) travels next to it, like the reference style. */
  function alignLines(v, s, e) {      // the blocks touched by the selection: [{at: where a mark goes, marks: [{at, n, k}]}]
    if (e > s && v[e - 1] === '\n') e--;
    const L = []; let o = 0; for (const t of v.split('\n')) { L.push({o, t}); o += t.length + 1; }
    const kind = t => !t.trim() ? '' : TAB_RE.test(t) || /^<!--.*-->\s*$/.test(t) || /^\s*(-{3,}|\*{3,}|```.*)\s*$/.test(t) || /^\s*\|/.test(t) ? 'x' : /^(#{1,6}\s|\s*([-*+]|\d+[.)])\s|>)/.test(t) ? 'b' : 'p';
    let a = L.findIndex(l => s <= l.o + l.t.length), b = L.findIndex(l => e <= l.o + l.t.length); if (b < 0) b = L.length - 1;
    const K = Notes.contLines(L.map(l => l.t)), par = i => !K[i] && kind(L[i].t) === 'p'; if (K[a]) { const one = a === b; a = K[a].i; if (one) b = a; }      // the other lines of an item are aligned with it
    if (par(a)) while (a > 0 && par(a - 1)) a--;
    if (par(b)) while (b < L.length - 1 && par(b + 1)) b++;
    const out = []; let run = null;
    for (let i = a; i <= b; i++) {
      if (K[i]) { run = null; continue; }
      const {o: at, t} = L[i], k = kind(t), pre = k === 'b' ? /^(#{1,6}\s+|\s*([-*+]|\d+[.)])\s+(?:\{list:\w+\}[ \t]*)?|>\s?)/.exec(t)?.[0].length || 0 : 0, m = AL_MARK.exec(t.slice(pre));
      if (k !== 'p') run = null;
      if (k === 'x' || (!k && a !== b)) continue;
      if (!run || k !== 'p') { const x = {at: at + pre, marks: []}; out.push(x); if (k === 'p') run = x; if (m) x.marks.push({at: at + pre, n: m[0].length, k: m[1]}); }
      else if (m) run.marks.push({at, n: m[0].length, k: m[1]});
    }
    return out;
  }
  const curAlign = ta => { const x = alignLines(ta.value, ta.selectionStart, ta.selectionStart)[0]; return x ? (x.marks[0]?.k || (D.R?.lay?.align === 'justify' && !/^#/.test(ta.value.slice(ta.value.lastIndexOf('\n', x.at - 1) + 1)) ? 'justify' : 'left')) : ''; };
  function align(k) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    const T = Clip.tableAt(ta.value, ta.selectionStart);
    if (T) { if (k === 'justify') return toast('Table columns can be aligned left, centre or right.', 'info'); return tblOp('al-' + k); }
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, X = alignLines(v, s, e), ed = [];
    if (!X.length) return toast('Put the cursor in a paragraph, a heading, a list or a table first.', 'info');
    if (s === e && curAlign(ta) === k && X[0].marks.length) k = '';      // the same button again takes it off
    for (const x of X) {
      const head = /^#/.test(v.slice(v.lastIndexOf('\n', x.at - 1) + 1)), dflt = !head && D.R.lay?.align === 'justify' ? 'justify' : 'left', want = !k || k === dflt ? '' : `{${k}}`;
      if (x.marks.length === 1 && x.marks[0].at === x.at && want === `{${x.marks[0].k}}`) continue;
      if (!x.marks.length) { if (want) ed.push({at: x.at, del: 0, ins: want}); continue; }
      const f = x.marks[0].at === x.at ? x.marks.shift() : null; if (f || want) ed.push({at: x.at, del: f ? f.n : 0, ins: want});
      for (const m of x.marks) ed.push({at: m.at, del: m.n, ins: ''});
    }
    const move = p => { let d = 0; for (const x of ed) { if (x.at > p) break; d += x.ins.length - Math.min(x.del, p - x.at); } return p + d; };
    const s2 = move(s), e2 = move(e);
    put(ta, ed, s2, Math.max(s2, e2)); paintSideSoon(); tblTools();
    let told = 1; try { told = localStorage.getItem('papershelf-altip'); localStorage.setItem('papershelf-altip', '1'); } catch (err) { /* ignore */ }
    if (!told && ed.length && !ta.rich) toast('The mark at the start of the paragraph sets its alignment: you see it applied in Preview, Word and PDF.', 'info', 7000);
  }
  function pageBreak() {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    const v = ta.value; let p = ta.selectionStart; const T = Clip.tableAt(v, p);
    if (T) p = T.end;      // never inside a table
    const pre = !p || v.slice(0, p).endsWith('\n\n') ? '' : v[p - 1] === '\n' ? '\n' : '\n\n', rest = v.slice(p), post = rest.startsWith('\n\n') ? '' : rest.startsWith('\n') ? '\n' : '\n\n';
    const t = `${pre}<!-- page break -->${post}`; put(ta, [{at: p, del: 0, ins: t}], p + t.length); paintSide();
  }
  /* page numbers from a point on. at: the line of a mark that is there already; nothing: where the cursor is, before its paragraph (after it, when the cursor is at its end) */
  function pageNumsBox(at = null) {
    const ta = $('#dx-text', D.host), id0 = D.id; if (!ta || !D.can) return; popOff();
    const v = ta.value, p0 = at ?? ta.selectionStart, ls = v.lastIndexOf('\n', p0 - 1) + 1, le = (v.indexOf('\n', p0) + 1 || v.length + 1) - 1, x = Notes.PN_RE.exec(v.slice(ls, le)), line = v.slice(ls, le);
    const L = v.split('\n'); let n0 = v.slice(0, p0).split('\n').length - 1; const inside = [...Notes.boxLines(L), ...Notes.landLines(L).map(([a, b]) => ({a, b}))].some(b => b.a < n0 && n0 < b.b);
    if (!x && inside) return toast('Put the cursor outside the box or the landscape page: the page numbers can’t change inside one.', 'error');
    let p = ls; const T = Clip.tableAt(v, p0); if (T) p = T.start ?? T.end; else if (p0 === le && line.trim() && !/^#{1,6}\s/.test(line)) p = le; else if (line.trim()) while (p > 0 && /\S/.test(v.slice(v.lastIndexOf('\n', p - 2) + 1, p - 1)) && !/^(?:#{1,6}\s|<!--)/.test(v.slice(v.lastIndexOf('\n', p - 2) + 1, p - 1)) && !/^#{1,6}\s/.test(line)) p = v.lastIndexOf('\n', p - 2) + 1;
    const top = !v.slice(0, x ? ls : p).trim(), first = !hasTabs(D.R) || curTab().key === D.R.tabs[0].key || tabRestart(), before = !top && first && !hasPn(v.slice(0, x ? ls : p)), f0 = x ? x[1] : top ? 'i' : '1', n = x ? x[2] || '' : '1';
    const m = modal(`<h3>Page numbers from here</h3>
      <p class="muted small">${top ? 'The pages from the beginning of ' + (hasTabs(D.R) ? 'this tab' : 'the document') : 'A new page begins here. It and the pages after it'} have these numbers, until the next change.</p>
      <div><b>Written as</b></div><div class="pn-pick">${[['1', '1, 2, 3'], ['i', 'i, ii, iii'], ['I', 'I, II, III']].map(([k, t]) => `<label><input type="radio" name="pn-f" value="${k}" ${k === f0 ? 'checked' : ''}>${t}</label>`).join('')}</div>
      <div><b>First number</b></div><div class="pn-pick"><label><input type="radio" name="pn-s" value="from" ${n ? 'checked' : ''}>Begin from</label><input class="input" type="number" id="pn-n" min="1" max="99999" value="${n || 1}" aria-label="First number"><label><input type="radio" name="pn-s" value="on" ${n ? '' : 'checked'}>Go on from the page before</label></div>
      ${before ? '<label class="dx-mopt"><input type="checkbox" id="pn-b"> <span>The pages before this point as i, ii, iii</span></label>' : ''}
      ${D.R.lay?.pnum === 'none' ? '<p class="muted small">Page numbers are off: turn them on in Layout.</p>' : ''}
      <div class="modal-actions">${x ? '<button class="btn" id="pn-rm">Remove</button>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="pn-go">${x ? 'Save' : 'Add'}</button></div>`);
    $('#pn-n', m.el).oninput = () => { $('[name=pn-s][value=from]', m.el).checked = true; };
    const end = f => { m.close(true); if (D.id !== id0 || !ta.isConnected || ta.value !== v) return toast('The text has changed in the meantime: try again.', 'error'); f(); paintSideSoon(); };
    if (x) $('#pn-rm', m.el).onclick = () => end(() => { const t = le + /^\n{0,2}/.exec(v.slice(le))[0].length; put(ta, [{at: ls, del: t - ls, ins: ''}], ls); });
    $('#pn-go', m.el).onclick = () => {
      const from = $('[name=pn-s]:checked', m.el).value === 'from' ? Math.min(99999, Math.max(1, Math.round(+$('#pn-n', m.el).value) || 1)) : 0, mk = `<!-- page numbers: ${$('[name=pn-f]:checked', m.el).value}${from ? ' from ' + from : ''} -->`, roman = $('#pn-b', m.el)?.checked;
      end(() => {
        const ed = roman ? [{at: 0, del: 0, ins: '<!-- page numbers: i from 1 -->\n\n'}] : [], a = x ? ls : p, pre = x || !a || v.slice(0, a).endsWith('\n\n') ? '' : v[a - 1] === '\n' ? '\n' : '\n\n', post = x || v.startsWith('\n\n', a) ? '' : v[a] === '\n' ? '\n' : '\n\n', ins = pre + mk + post;
        ed.push({at: a, del: x ? le - ls : 0, ins}); put(ta, ed, a + ins.length + (roman ? ed[0].ins.length : 0));
      });
    };
  }
  // what is at the cursor (a table or a picture with its caption, a paragraph) or what is selected goes between the two lines of a landscape page; inside one already: it goes back upright
  function landscape() {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; const v = ta.value, L = v.split('\n'), at = []; let o = 0; for (const l of L) { at.push(o); o += l.length + 1; }
    const s = ta.selectionStart, e = ta.selectionEnd, ln = p => { let i = 0; while (i + 1 < at.length && at[i + 1] <= p) i++; return i; }; let a = ln(s), b = ln(e); if (b > a && e === at[b]) b--;
    const was = Notes.landLines(L).filter(([x, y]) => x <= b && y >= a);
    if (was.length) {
      const ed = was.flatMap(([x, y]) => [[x, 1], [y, 0]]).map(([i, up]) => ({at: at[i], del: Math.min(v.length - at[i], L[i].length + 1 + (up && L[i + 1] === '' && (!i || L[i - 1] === '') ? 1 : 0) + (!up && L[i - 1] === '' && L[i + 1] === '' ? 1 : 0)), ins: ''}));
      const move = p => ed.reduce((q, x) => x.at < p ? q - Math.min(x.del, p - x.at) : q, p); put(ta, ed, move(s), move(e)); paintSide(); return toast('Back on upright pages.');
    }
    const full = i => i >= 0 && i < L.length && L[i].trim() && !/^<!--/.test(L[i]), up = i => { while (full(i - 1)) i--; return i; }, down = i => { while (full(i + 1)) i++; return i; }, plain = i => L[i].replace(/^[*_{}\w]*?[*_]+|^\{\w+\}\s*/, '');
    const next = (i, d) => { let k = i + d; if (k >= 0 && k < L.length && !L[k].trim()) k += d; return full(k) ? k : -1; }, cap = i => i >= 0 && Links.captions(L.slice(up(i), down(i) + 1).join('\n')).length > 0, thing = i => i >= 0 && (/^\s*\|/.test(L[i]) || /\]\(img:/.test(L[i]));
    if (full(a)) a = up(a); if (full(b)) b = down(b);
    if (s === e && full(a)) {      // a table or a picture takes its caption with it, and the note under it
      if (!thing(a) && cap(a)) { const n = next(b, 1), p = next(a, -1); if (thing(n)) b = down(n); else if (thing(p)) a = up(p); }
      else if (thing(a)) { const p = next(a, -1), n = next(b, 1); if (cap(p) && !thing(p)) a = up(p); else if (cap(n) && !thing(n)) b = down(n); }
      const n = next(b, 1); if (thing(b) && n >= 0 && Links.NOTED.test(L[n].replace(/[*_]/g, ''))) b = down(n);
    }
    if (Notes.boxLines(L).some(x => x.a <= b && x.b >= a && !(x.a >= a && x.b <= b))) return toast('A landscape page can’t begin inside a box.', 'error');
    const none = !L.slice(a, b + 1).join('').trim(), f = at[a], t = at[b] + L[b].length, pre = (!a || L[a - 1] === '' ? '' : '\n') + '<!-- landscape -->\n\n', post = '\n\n<!-- /landscape -->' + (b + 1 >= L.length ? '\n\n' : L[b + 1] === '' ? '' : '\n');
    put(ta, none ? [{at: f, del: t - f, ins: pre + post.replace(/^\n/, '\n')}] : [{at: f, del: 0, ins: pre}, {at: t, del: 0, ins: post}], none ? f + pre.length : s + pre.length, none ? f + pre.length : e + pre.length); paintSide();
    toast('This part goes on a landscape page: you see it in Preview, Word and PDF.');
  }
  function placeIx(k) {      // the contents, or a list, on its own line at the cursor
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; const v = ta.value; let p = ta.selectionStart; const T = Clip.tableAt(v, p); if (T) p = T.end;
    const ls = v.lastIndexOf('\n', p - 1) + 1, nl = v.indexOf('\n', p), le = nl < 0 ? v.length : nl; p = p === ls ? ls : le;      // at the beginning of a line: before it
    const pre = !v.slice(0, p).trim() ? '' : v.slice(0, p).endsWith('\n\n') ? '' : v[p - 1] === '\n' ? '\n' : '\n\n', rest = v.slice(p), post = rest.startsWith('\n\n') ? '' : rest.startsWith('\n') ? '\n' : '\n\n', t = `${pre}<!-- ${k} -->${post}`;
    put(ta, [{at: p, del: 0, ins: t}], p + t.length); paintSide(); refListSoon(0); if (!ta.rich) toast(`${Links.IX_NAME[k]}: you see it in Preview, PDF and Word.`);
  }
  /* ---- links: to a place of the document (a figure, a table, a section, something supplementary) or to a web address. What is written as "Fig. 1", "Table 2" or "Section 3"
     is a link by itself (links.js); this is for any other words. */
  function linkDialog() {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    let s = ta.selectionStart, e = ta.selectionEnd; const x = ta.rich ? ta.pairAt(s, 'link') : null;
    if (/\n/.test(ta.value.slice(s, e))) return toast('Select words of one line only.', 'info');
    if (/\[[^\]]*@|\]\(/.test(ta.value.slice(s, e))) return toast('Select words without citations or other links.', 'info');
    previewHtml(D.R.B, '', {all: true, heads: tabHeads()}); const I = D.linkIx, was = x ? x.url : '', words = x ? ta.value.slice(x.start, x.end) : ta.value.slice(s, e);
    const G = [['Figures', I.fig], ['Tables', I.tab], ['Other captions', I.other], ['Sections', I.toc]], all = G.flatMap(([, l]) => l), dead = was[0] === '#' && !all.some(y => '#' + y.id === was);
    const m = modal(`<h3>${x ? 'Change the link' : 'Link'}</h3>
      <label class="fld"><span>Words</span><input class="input wide" id="lk-t" maxlength="300" value="${esc(words)}" placeholder="As the place it goes to"></label>
      <label class="fld"><span>Goes to</span><input class="input wide" id="lk-q" maxlength="2000" value="${esc(was[0] === '#' ? '' : was)}" placeholder="Paste a web address or a DOI, or look for a place in this document"></label>
      ${dead ? '<p class="small dx-rwarn">The place it went to is not in the document any more: choose another one.</p>' : ''}
      <div class="dx-lkl" id="lk-l"></div>
      <p class="muted small">“Fig. 1”, “Table 2”, “Fig. S1” or “Section 3” in the text are links already, in Preview, PDF and Word, when there is a caption or a heading with that number.</p>
      <div class="modal-actions">${x ? '<button class="btn danger" id="lk-off">Remove the link</button><span class="grow"></span>' : ''}<button class="btn" data-close>Cancel</button><button class="btn primary" id="lk-ok">${x ? 'Change' : 'Add the link'}</button></div>`);
    const T = $('#lk-t', m.el), Q = $('#lk-q', m.el), Ls = $('#lk-l', m.el); let to = was[0] === '#' && !dead ? was.slice(1) : '';
    const url = () => { const u = Q.value.trim(); return /^https?:\/\/\S+$/i.test(u) || /^mailto:\S+$/i.test(u) ? u : /^(?:doi:\s*)?10\.\d{4,9}\/\S+$/i.test(u) ? 'https://doi.org/' + u.replace(/^doi:\s*/i, '') : /^(?:www\.)?[\w-]+(?:\.[\w-]+)*\.[a-z]{2,}(?:\/\S*)?$/i.test(u) ? 'https://' + u : ''; };
    const name = y => y.label ? `<b>${esc(y.label)}</b> ${esc(y.text)}` : esc(y.text);
    const list = () => { const f = url() ? '' : Q.value.trim().toLowerCase(); Ls.innerHTML = G.map(([g, l]) => { const r = l.filter(y => !f || `${y.label || ''} ${y.text}`.toLowerCase().includes(f)); return r.length ? `<div class="tm-h">${g}</div>` + r.map(y => `<button class="dx-lk l${y.lvl || 0} ${y.id === to ? 'on' : ''}" data-to="${esc(y.id)}">${name(y)}</button>`).join('') : ''; }).join('') || `<p class="muted small">${all.length ? 'Nothing with these words.' : 'No headings or captions in the document yet.'}</p>`; };
    const go = () => {
      const u = url(), y = all.find(z => z.id === to), t = u && (Q.value.trim() !== was || !to) ? u : to ? '#' + to : ''; if (!t) { toast('Choose a place in the list, or paste a web address.', 'info'); Q.focus(); return; }
      const w = (T.value.trim() || (t[0] === '#' ? y?.label || y?.text : t)).replace(/[[\]\n]/g, ' ').trim(); if (/\s/.test(t)) return;
      done(`[${w}](${t.replace(/\(/g, '%28').replace(/\)/g, '%29')})`);
    };
    const done = ins => { m.close(true); const b = $('#dx-text', D.host); if (!b || !D.R) return; const z = x && b.rich ? b.pairAt(b.selectionStart, 'link') : null, from = z ? z.from : b.selectionStart, end = z ? z.to : x ? from : b.selectionEnd; put(b, [{at: from, del: end - from, ins}], from + ins.length); b.focus({preventScroll: true}); D.sel = selection(); paintSide(); tblTools(); };
    list(); Q.oninput = () => { if (url()) to = ''; list(); };
    Ls.onclick = ev => { const b = ev.target.closest('[data-to]'); if (!b) return; to = b.dataset.to; if (url()) Q.value = ''; list(); };
    Ls.ondblclick = ev => { if (ev.target.closest('[data-to]')) go(); };
    $('#lk-ok', m.el).onclick = go; if (x) $('#lk-off', m.el).onclick = () => done(words);
    m.el.addEventListener('keydown', ev => { if (ev.key === 'Enter' && ev.target.matches('input')) { ev.preventDefault(); const one = Ls.querySelectorAll('[data-to]'); if (!to && !url() && one.length === 1) to = one[0].dataset.to; go(); } });
    setTimeout(() => (words ? Q : T).focus(), 40);
  }
  /* ---- formulas (maths.js): a new one at the cursor, or the one that was clicked. In the text it is $…$; on its own line $$…$$, with \tag{1} for its number */
  function formula() {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; const s = ta.selectionStart, e = ta.selectionEnd, v = ta.value;
    const at = (t, p) => t.rich ? t.mathAt(p) : Maths.find(t.value).find(k => k.f <= p && p <= k.t), k = s === e ? at(ta, s) : null, sel = v.slice(s, e), inT = !!(ta.rich ? ta.cell(s) : Clip.tableAt(v, s));
    if (/\n/.test(sel)) return toast('Select words of one line only.', 'info');
    const one = sel && Maths.find(sel).length === 1 && Maths.find(sel)[0].raw === sel.trim() ? Maths.find(sel)[0] : null, x = k || one, src = k ? v.slice(k.f, k.t) : ''; if (sel && !x && /[$@]|\]\(|\*\*|\{/.test(sel)) return toast('Select only the letters of the formula.', 'info');
    const tags = Maths.find(D.R.F.text + '\n' + v).filter(y => y.dsp).map(y => Maths.tagOf(y.tex)).filter(Boolean), mine = x ? Maths.tagOf(x.tex) : '';
    const go = (ins, dsp) => {
      const b = $('#dx-text', D.host); if (!b || !D.R) return; const t = b.value; let f = b.selectionStart, to = b.selectionEnd, y = null;
      if (k) { y = at(b, f); if (!y || t.slice(y.f, y.t) !== src) y = Maths.find(t).find(z => z.raw === src); if (!y) return toast('That formula is not in the document any more.', 'info'); f = y.f; to = y.t; }      // somebody else may have written in the meantime
      if (inT) ins = ins.replace(/(\\?)\|([a-z]?)/gi, (all, b, c) => (b ? '\\Vert' : '\\vert') + (c ? ' ' + c : ''));      // a bar would begin a new cell
      const ls = t.lastIndexOf('\n', f - 1) + 1, nl = t.indexOf('\n', to), le = nl < 0 ? t.length : nl;
      if (!ins) { if (t[f - 1] === Maths.J) f--; if (dsp && !t.slice(ls, f).trim() && !t.slice(to, le).trim() && nl >= 0) to = nl + 1; put(b, [{at: f, del: to - f, ins: ''}], f); }
      else if (dsp && !(y && x.dsp)) {      // on a line of its own, where the cursor is: the text goes on under it. In a list it stays in its item
        const L = t.slice(ls, le), pad = /^(\s*)(?:[-*+]|\d+[.)])\s/.exec(L), ind = pad ? pad[1] + '  ' : ''; if (!y && (pad || /^#{1,6}\s|^\s*>/.test(L))) f = to = le;
        while (f > ls && /[ \t]/.test(t[f - 1])) f--; while (to < le && /[ \t]/.test(t[to])) to++;
        const a = t.slice(ls, f).trim() ? '\n' + ind : '', z = to < le ? '\n' + ind : nl < 0 ? '\n' : ''; put(b, [{at: f, del: to - f, ins: a + ins + z}], f + a.length + ins.length + (z || !t.slice(to, le) ? 1 : 0));
      } else { const a = !dsp && /[\w\\$]/.test(t[f - 1] || '') ? Maths.J : '', z = !dsp && /[\d$]/.test(t[to] || '') ? Maths.J : ''; put(b, [{at: f, del: to - f, ins: a + ins + z}], f + (a + ins + z).length); }
      D.sel = selection(); paintSideSoon(); autoSoon(0); tblTools();
    };
    Maths.edit({tex: x ? x.tex : sel.trim(), dsp: x ? x.dsp : !v.slice(v.lastIndexOf('\n', s - 1) + 1).split('\n', 1)[0].trim(), was: !!k, line: !inT, next: String(1 + Math.max(0, ...tags.map(y => /^\d+$/.test(y) ? +y : 0))), used: tags.filter(y => y !== mine), save: go, del: () => go('', x.dsp),
      done: () => { const b = $('#dx-text', D.host); b?.focus({preventScroll: true}); }});
  }
  /* ---- captions and links while writing. A picture or a table without a caption has a small button for it; the form of the caption is shown in its place in the text, and it
     becomes text ("**Figure 1. Title.** Explanation") only when it is filled: leaving it empty leaves the picture or the table alone. */
  let ixText = null, autoT = 0;
  function ixNow() {      // the figures, the tables and the sections of the document as it is now
    const v = sugRich() ? $('#dx-text', D.host)?.value || '' : '', t = D.id + '\n' + v + '\n' + D.R.F.text; if (ixText === t && D.linkIx) return D.linkIx;
    previewHtml(D.R.B, '', {all: true, heads: tabHeads()}); ixText = t; const I = D.linkIx;
    for (const l of v ? v.split('\n') : []) { const c = Links.capOf(l), k = c?.key.slice(0, 3); if (c && !I.ids.has(c.key) && (k === 'fig' || k === 'tab')) { I.ids.add(c.key); I[k].push({id: c.key, label: c.label, text: c.text.split(/[.?!](?=\s)/)[0].replace(/\.$/, '')}); I.at.set(c.key, hasTabs(D.R) ? D.R.tabs.indexOf(curTab()) : -1); } }      // the captions that are only suggested so far
    return I;
  }
  // what is written as "Fig. 1" is colored as a link when there is a Figure 1: read again a moment after the last change
  const namedIn = (s, cap) => { const I = D.ixAuto; if (!I || I.id !== D.id || D.R?.lay?.lnk === 'off') return [];
    const M = I.seen || (I.seen = new Map()), key = (cap ? '1' : '0') + s; let L = M.get(key); if (!L) { if (M.size > 20000) M.clear(); M.set(key, L = namedNow(s, cap, I)); } return L; };      // (only the line that changes is read again)
  const namedNow = (s, cap, I) => { const n = /^\u0001*/.exec(s)[0].length, c = Links.capOf(s, cap); return Links.named(s, I, c ? Math.max(n, s.search(/\d/) + 1) : 0); };
  function autoSoon(ms = 400) {
    clearTimeout(autoT); autoT = setTimeout(() => {
      const ta = D.host && $('#dx-text', D.host); if (!ta?.rich || !D.R || D.view) return; if (D.composing) return autoSoon();
      if (D.numS?.id !== D.id) numSoon(false, 0);
      const t0 = performance.now(), I = ixNow(); D.ixMs = performance.now() - t0; const key = JSON.stringify([D.id, D.R.lay?.lnk, [...I.ids], [...I.secNum]]); if (key === D.ixAuto?.key && ta._auto) return; ta._auto = true; D.ixAuto = {id: D.id, key, ids: I.ids, secNum: I.secNum, secName: I.secName}; ta.repaint();
    }, Math.max(ms, Math.min(6000, (D.ixMs || 0) * 10)));
  }
  const entryOf = id => { const I = ixNow(); return [...I.fig, ...I.tab, ...I.other, ...I.toc].find(x => x.id === id) || null; }, entryName = x => x.label ? `<b>${esc(x.label)}</b>${x.text ? ' ' + esc(x.text) : ''}` : `<b>${esc(x.text)}</b>`;
  // where the caption or the heading of an id is, in the text of its tab
  // mine: the ids of the headings of that tab, in their order, when they are known
  function srcOf(v, id, mine = []) {
    let o = 0, code = false; const base = id.replace(/-\d+$/, ''), heads = []; let hit = -1;
    v.split('\n').forEach(l => { const at = o; o += l.length + 1; if (/^\s*```/.test(l)) { code = !code; return; } if (code || hit >= 0) return; const h = /^#{1,6}\s+(.*)$/.exec(l), pic = l.replace(/^.*\]\(img:[0-9a-f]{16}\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?/, ''); if (Links.capOf(h ? h[1] : pic, !h)?.key === id) hit = at; else if (h) heads.push([at, 'sec-' + Links.slug(stripMd('x ' + Maths.plain(h[1], () => '')).slice(2))]); else if (id.startsWith('eq-') && Maths.find(l).some(k => k.dsp && Maths.idOf(Maths.tagOf(k.tex)) === id)) hit = at; });
    if (hit >= 0) return hit; const H = headingsOf(v).filter(x => x.text && !new RegExp(`^\\s*\\n${Links.IX_SRC}[ \\t]*(?:\\n|$)`).test(v.slice(x.e))), nth = mine.indexOf(id); if (nth >= 0 && H.length === mine.length) return H[nth].s;      // the same place in the order: whatever marks the heading has
    const E = heads.find(x => x[1] === id); if (E) return E[0];
    const same = heads.filter(x => x[1] === base), n = +/-(\d+)$/.exec(id)?.[1]; return same.length ? same[Math.min(same.length, n || 1) - 1][0] : -1;
  }
  async function goTo(id) {      // to a figure, a table or a section, in the text that is being written; also in another tab
    const I = ixNow(), k = I.at.get(id); linkTipOff(); if (k == null) return toast('That place is not in the document any more.', 'info');
    const T = D.R.tabs || [], t = hasTabs(D.R) ? T[k >= 0 ? k : T.length - 1] : null; if (t && t.key !== curTab().key) { selectTab(t.key, {focus: false}); await new Promise(r => setTimeout(r, 120)); }
    const en = I.toc.find(y => y.id === id), ta = $('#dx-text', D.host); if (!ta?.rich) return; let p = srcOf(ta.value, id, I.toc.filter(y => !y.tab && !y.auto && I.at.get(y.id) === k).map(y => y.id)), under = false;
    if (p < 0 && en && (en.auto || en.tab)) { p = en.auto ? ta.value.search(REFS_G) : 0; if (p < 0) { p = ta.value.length; under = true; } }      // the bibliography: in its place, or under the text
    if (p < 0) return toast('That heading is not in the text any more.', 'info'); const x = ta.things().find(y => y.cap && y.cap[0] <= p && p <= y.cap[1]);
    const box = () => { if (under) { const r = $('#dx-edrefs', D.host)?.getBoundingClientRect(); if (r) return r; } const c = ta.spot(p), e = ta.value.indexOf('\n', p), z = ta.spot(e < 0 ? ta.value.length : e), W = ta.getBoundingClientRect(), r = x && ta.thingRect(x); return {left: W.left, right: W.right, top: Math.min(c.top, r ? r.top : c.top), bottom: Math.max(z.bottom, r ? r.bottom : c.bottom)}; };
    ta.setSelectionRange(p, p); ta.focus({preventScroll: true}); let n = 0; const sc = scroller(), go = () => { sc.scrollTop += box().top - scTop(sc) - ($('#dx-stick', D.host)?.offsetHeight || 0) - 40; }; go();
    // the height of what was not on screen yet is known only when it is drawn: again until it stays where it is
    const show = () => { const y = sc.scrollTop, t = box().top; go(); if (n++ < 12 && (Math.abs(sc.scrollTop - y) > 1 || Math.abs(box().top - t) > 1)) return requestAnimationFrame(show); const b = box(), wr = $('.dx-richwrap', D.host); if (!wr) return; const w = wr.getBoundingClientRect(), f = document.createElement('div'); f.className = 'dx-goto'; f.style.cssText = `left:${b.left - w.left - 8}px;top:${b.top - w.top - 4}px;width:${b.right - b.left + 16}px;height:${b.bottom - b.top + 8}px`; wr.appendChild(f); setTimeout(() => f.remove(), 1700); };
    requestAnimationFrame(show);
  }
  // a click on a link while writing says where it goes; with Ctrl or ⌘, or in a document that can only be read, it goes there
  function linkTipOff() { $('.dx-lktip')?.remove(); }
  function linkClick(e) {
    const el = e.target.closest('.dx-r-link, .dx-r-auto'), ta = el && theTx(e.target); linkTipOff(); if (!ta?.rich || ta.selectionStart !== ta.selectionEnd) return; const at = ta.placeOf(el), made = ta.pairAt(at, 'link'), a = made ? null : ta.autoAt(at), url = made ? made.url : a ? '#' + a.id : ''; if (!url) return;
    const id = url[0] === '#' ? url.slice(1) : '', x = id && entryOf(id), ext = !id ? (/^doi:/i.test(url) ? 'https://doi.org/' + url.slice(4) : url) : '', now = e.metaKey || e.ctrlKey || !D.can;
    if (now) { if (x) { e.preventDefault(); goTo(id); return; } if (ext && /^(https?:|mailto:)/i.test(ext)) window.open(ext, '_blank', 'noopener'); return; }
    const b = document.createElement('div'); b.className = 'dx-lktip'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', 'Link');
    b.innerHTML = (x ? `<button class="go" data-k="go" title="${MOD}+click on the link goes there at once">${entryName(x)}<i>Go to ${/^(fig|tab)-/.test(id) ? (id[0] === 'f' ? 'figure' : 'table') : 'it'} →</i></button>` : id ? '<span class="dx-rwarn">The place it goes to is not in the document any more</span>' : `<a class="go" href="${esc(ext)}" target="_blank" rel="noopener"><b>${esc(truncate(ext.replace(/^https?:\/\//, ''), 60))}</b><i>Open →</i></a>`) + (made ? '<button data-k="edit">Change</button><button data-k="off">Remove link</button>' : '');
    document.body.appendChild(b); const r = el.getClientRects()[0] || el.getBoundingClientRect(); b.style.left = Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, r.left)) + 'px'; b.style.top = (r.bottom + b.offsetHeight + 12 > innerHeight ? r.top - b.offsetHeight - 6 : r.bottom + 6) + 'px';
    b.addEventListener('mousedown', ev => ev.preventDefault());
    b.addEventListener('click', ev => {
      const k = ev.target.closest('[data-k]')?.dataset.k; if (ev.target.closest('a')) return linkTipOff(); if (!k) return; linkTipOff(); if (k === 'go') return goTo(id);
      const z = ta.isConnected && ta.pairAt(ta.selectionStart, 'link'); if (!z) return; if (k === 'edit') return linkDialog(); put(ta, [{at: z.from, del: z.start - z.from, ins: ''}, {at: z.end, del: z.to - z.end, ins: ''}], ta.selectionStart - (z.start - z.from)); paintSide(); tblTools();
    });
  }
  /* ---- footnotes: ^[words] in the text, a small number in Edit. This is the small window where the words are written. x: {f, t} of the one that is there; without it a new one at the cursor */
  function noteBox(x = null) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; if (!ta.rich) { const p = ta.selectionStart; put(ta, [{at: ta.selectionEnd, del: 0, ins: '^[]'}], ta.selectionEnd + 2); return p; }
    popOff(); linkTipOff(); objOff(); $('.dx-notep')?._done(); const cell0 = p => ta.cell(p), p0 = x ? x.f : ta.selectionEnd, raw = x ? ta.value.slice(x.f + 2, x.t - 1) : '', was = cell0(p0) ? raw.replace(/\\\|/g, '|') : raw;
    const ls = ta.value.lastIndexOf('\n', p0 - 1) + 1; if (!x && /^\s*(```|<!--)/.test(ta.value.slice(ls, p0))) return;
    const b = document.createElement('div'); b.className = 'dx-notep'; b.setAttribute('role', 'dialog'); b.setAttribute('aria-label', 'Footnote');
    b.innerHTML = `<b>Footnote</b><textarea class="input" rows="3" maxlength="4000" aria-label="Words of the footnote" placeholder="Write the note. It gets its number by itself."></textarea><div class="r"><button class="btn small primary" data-n="ok">${x ? 'Save' : 'Add'}</button>${x ? '<button class="btn small" data-n="rm">Remove note</button>' : '<button class="btn small" data-n="no">Cancel</button>'}<small class="muted">[@Name2020] cites a paper</small></div>`;
    document.body.appendChild(b); const T = $('textarea', b), r = ta.spot(p0); T.value = was; b.style.left = Math.max(8, Math.min(innerWidth - b.offsetWidth - 8, r.left - 24)) + 'px'; b.style.top = (r.bottom + b.offsetHeight + 12 > innerHeight ? Math.max(8, r.top - b.offsetHeight - 6) : r.bottom + 6) + 'px';
    let done = false; const id0 = D.id;
    const end = (save, back) => {
      if (done) return; done = true; b.remove(); document.removeEventListener('mousedown', out, true); if (D.id !== id0 || !ta.isConnected) return;
      let t = T.value.replace(/\s+/g, ' ').trim(); if (t && !new RegExp('^' + Notes.NOTE_RE.source + '$').test(`^[${t}]`)) t = t.replace(/\[(?![^\[\]]*\])|(?<!\[[^\[\]]*)\]/g, m => m === '[' ? '(' : ')'); if (t && !new RegExp('^' + Notes.NOTE_RE.source + '$').test(`^[${t}]`)) t = t.replace(/\[/g, '(').replace(/\]/g, ')');      // only pairs of brackets
      const at = x ? (ta.value.slice(x.f, x.t) === `^[${raw}]` ? x.f : ta.value.indexOf(`^[${raw}]`)) : Math.min(p0, ta.value.length); if (at < 0) return;
      if (save && t !== was.trim() && (t || x)) { if (cell0(at)) t = t.replace(/\|/g, '\\|'); const ins = t ? `^[${t}]` : ''; put(ta, [{at, del: x ? x.t - x.f : 0, ins}], at + ins.length); paintSideSoon(); tblTools(); }
      else if (back) { ta.focus({preventScroll: true}); ta.setSelectionRange(x ? x.t : p0, x ? x.t : p0); }
    };
    const out = e => { if (!b.contains(e.target)) end(true, false); }; b._done = () => end(true, false);
    for (const k of ['keyup', 'keypress', 'input', 'beforeinput', 'paste', 'copy', 'cut']) b.addEventListener(k, e => e.stopPropagation());
    b.addEventListener('keydown', e => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); end(false, true); } else if (e.key === 'Enter' && !e.shiftKey && e.target === T) { e.preventDefault(); end(true, true); } });
    b.addEventListener('click', e => { const k = e.target.closest('[data-n]')?.dataset.n; if (k === 'ok') end(true, true); else if (k === 'no') end(false, true); else if (k === 'rm') { T.value = ''; end(true, true); } });
    document.addEventListener('mousedown', out, true); T.focus({preventScroll: true}); T.setSelectionRange(T.value.length, T.value.length);
  }
  // the name of the next one: "Figure 3", in the words the document already uses
  function nextLabel(kind, supp = '', at = null) {
    const I = ixNow(), L = I[kind], pre = supp ? (/^ext/i.test(supp) ? 'ed' : 's') : '', n = (at != null && !supp && numAt(kind, at)) || 1 + Math.max(0, ...[...I.ids].map(k => +new RegExp(`^${kind}-${pre}(\\d+)$`).exec(k)?.[1] || 0)), was = L.filter(x => new RegExp(`^${kind}-\\d+$`).test(x.id)).pop(), w = was && /^(.*?)[\s\u00a0]*\d+$/.exec(was.label)?.[1];
    return supp ? `${supp} ${kind === 'fig' ? 'Fig.' : 'Table'} ${n}` : `${w || (kind === 'fig' ? 'Figure' : 'Table')} ${n}`;
  }
  /* ---- figures and tables are numbered in the order of the text. When something I do (a new caption, a figure moved elsewhere, a tab dragged) puts them out of order, the captions,
     what the text says about them ("Figs. 2 and 3") and the links to them are renumbered together, in the same step of Undo. A number that is missing (a figure that was cut, maybe to
     put it somewhere else) is left alone, and so is a document whose numbers were never in order: "Renumber figures and tables" in Contents does it then.
     D.numS: {id: the document, G: {kind: Map(the first letter of a caption -> its number)}}: how they were the last time they were in order. */
  let numT = 0, numMine = false;
  const numOn = () => !!D.R && !!D.can && !D.view && D.mode === 'write' && D.R.lay?.ren !== 'off', charAt = p => { const x = D.R.F.vis[offToIdx(D.R.F, p)]; return x ? x.c + '|' + x.a : ''; };
  function numSoon(mine, ms = 900) { numMine = numMine || !!mine; clearTimeout(numT); numT = setTimeout(numNow, ms); }
  // the captions, kind by kind; where each tab has its own Figure 1, tab by tab
  function numGroups(text) {
    const C = Links.captions(text), M = new Map(), put = (k, c) => { let l = M.get(k); if (!l) M.set(k, l = []); l.push(c); c.k = k; }, up = l => l.every((c, i) => !i || c.n > l[i - 1].n), by = new Map();
    for (const c of C) { if (!by.has(c.g)) by.set(c.g, []); by.get(c.g).push(c); }
    for (const [g, l] of by) { const T = [...new Set(l.map(c => c.tab))], P = T.map(t => l.filter(c => c.tab === t)), was = D.numS?.id === D.id && D.numS.own.get(g), own = T.length > 1 && !up(l) && (was ?? (P.every(up) && P.every(p => p[0].n === 1))); for (const c of l) put(own ? g + '@' + c.tab : g, c); }
    return {C, M, up};
  }
  const numOf = (M, x) => M.has(x.g) ? x.g : x.g + '@' + x.tab;      // the group that a mention speaks about
  function numKeep() { const {M, up} = numGroups(D.R.F.text), G = new Map(), own = new Map(); for (const [k, l] of M) { own.set(k.split('@')[0], k.includes('@')); if (up(l)) G.set(k, new Map(l.map(c => [charAt(c.w), c.n]))); } D.numS = {id: D.id, G, own}; }
  function numNow() {
    clearTimeout(numT); const mine = numMine, ta = D.host && $('#dx-text', D.host); if (!D.R || D.R.gone) { numMine = false; return; }
    if (D.composing || (numOn() && ta?.rich && ta.held())) return numSoon(false);
    if (!mine || !numOn() || D.numS?.id !== D.id) { numMine = false; if (D.numS?.id !== D.id || !mine || D.mode !== 'write') numKeep(); return; }
    const {M, up} = numGroups(D.R.F.text), todo = [], at = (hasTabs(D.R) ? curTab().s : 0) + (ta ? ta.selectionStart : -1);
    for (const [k, l] of M) {
      if (up(l)) continue; const was = D.numS.G.get(k); if (!was) continue;
      if (document.activeElement === ta && l.some(c => c.l <= at && at <= c.e)) return numSoon(false, 1500);      // a caption that is being written
      if (l.some(c => { const n = was.get(charAt(c.w)); return n != null && n !== c.n; })) { D.numS.G.delete(k); continue; }      // a number changed by hand: as one wants
      todo.push(k);
    }
    numMine = false; if (todo.length) { const r = renumber(todo); if (r.caps) toast(numWords(r)); } numKeep();
  }
  // all: from 1, without gaps; otherwise the numbers that are there, in order. gone: {kind: number} of what has just been deleted. -> what was done
  function renumber(kinds, {all = false, gone = []} = {}) {
    const R = D.R, text = R.F.text, {C, M} = numGroups(text), ed = [], to = new Map(); let lost = 0, caps = 0;
    for (const k of kinds) {
      const l = M.get(k) || [], was = D.numS?.id === D.id ? D.numS.G.get(k) : null, slots = l.map(c => c.n).sort((a, b) => a - b); slots.forEach((n, i) => { slots[i] = all ? i + 1 : i && n <= slots[i - 1] ? slots[i - 1] + 1 : n; });
      const map = new Map(), first = new Map(); l.forEach((c, i) => { const known = was?.has(charAt(c.w)), h = first.get(c.n); if (!h || (known && !h.known)) first.set(c.n, {known, i}); });
      l.forEach((c, i) => { if (first.get(c.n).i === i) map.set(c.n, slots[i]); if (c.n !== slots[i]) { ed.push({at: c.f, del: c.t - c.f, ins: String(slots[i])}); caps++; } }); to.set(k, {map, used: new Set(slots)});
    }
    const dead = new Set(gone.map(x => x.k + '|' + x.n)), now = (k, n) => { const x = to.get(k); return dead.has(k + '|' + n) ? '?' : !x ? n : x.map.get(n) ?? (x.used.has(n) ? '?' : n); };
    for (const x of Links.mentions(text, C)) {
      const k = numOf(M, x); if (!to.has(k) && !dead.has(k + '|' + x.n)) continue; let n = now(k, x.n);
      if (x.to) {      // "2–5": all of them, wherever they went
        const b = now(k, x.to.n), all = []; for (let j = x.n; j <= x.to.n; j++) { const y = now(k, j); if (y !== '?') all.push(y); } const lo = Math.min(...all), hi = Math.max(...all);
        if (all.length > 1 && hi - lo + 1 === all.length) { n = lo; x.to.now = hi; } else if (n !== '?' && b !== '?' && b < n) { x.to.now = n; n = b; }
      } if (x.now != null) n = x.now;
      if (n === '?') { lost++; if (x.id) continue; } if (String(n) !== String(x.n)) ed.push({at: x.f, del: x.t - x.f, ins: String(n)});
    }
    if (!ed.length) return {caps, lost}; ed.sort((a, b) => a.at - b.at);
    // in the whole document, also in the other tabs; the cursor stays on its letter
    const ta = $('#dx-text', D.host), S = selection(), B = R.B, idOf = i => i ? [B.vis[i - 1].c, B.vis[i - 1].a] : null, a = S && idOf(S.a), b = S && idOf(S.b), H = D.hist, focus = document.activeElement === ta; D.numBusy = true;
    try { if (H?.undo.length) H.undo[H.undo.length - 1].t = 0; R.B = R.F; editMany(ed); const u = H ? H.undo : D.hist.undo; if (u.length > 1) { const g = u.splice(u.length - 2, 2); u.push({t: 0, e: g.flatMap(x => x.e)}); } } finally { D.numBusy = false; }
    if (ta && D.mode === 'write') {
      const sc = scroller(), y = sc.scrollTop, pos = id => id ? R.B.off[visAfter(R.B, id) ?? visBefore(R.B, id) ?? 0] : 0; ta.value = R.B.text; autosize(ta);
      if (focus && S) { const p = pos(a); ta.setSelectionRange(p, Math.max(p, pos(b))); } if (sc.scrollTop !== y) sc.scrollTop = y; D.sel = selection();
    }
    paintSideSoon(); remoteSoon(); updUndoBtns(); autoSoon(0); return {caps, lost};
  }
  const numWords = r => `${r.caps ? `Renumbered: ${r.caps} caption${r.caps === 1 ? '' : 's'}, and what the text says about ${r.caps === 1 ? 'it' : 'them'}.` : ''}${r.lost ? ` ${r.lost} mention${r.lost === 1 ? '' : 's'} of a figure or table that is not there: now “?”.` : ''}`.trim();
  function renumberAll() {
    if (!D.R || !D.can || D.view) return; if (D.mode !== 'write') return toast('Switch to Edit to renumber.', 'info');
    const {M} = numGroups(D.R.F.text); if (!M.size) return toast('No captions yet. A caption is a line like “Figure 1. Its title”, next to a picture or a table.', 'info', 6500);
    if (D.hist) D.hist.undo.push({t: 0, e: []}); const r = renumber([...M.keys()], {all: true}); numKeep(); if (D.hist && !D.hist.undo[D.hist.undo.length - 1]?.e.length) D.hist.undo.pop(); updUndoBtns();
    toast(numWords(r) || 'Figures and tables are already numbered in order.', r.caps || r.lost ? 'ok' : 'info', 7000, r.caps || r.lost ? () => undo() : null);
  }
  // the number of a new caption at a place of the text: after the one before it. '': as before (the last + 1)
  function numAt(kind, p) {
    if (!numOn()) return ''; const {M} = numGroups(D.R.F.text), t = hasTabs(D.R) ? curTab() : null, at = (t?.s || 0) + p, i = t ? D.R.tabs.indexOf(t) : 0, k = M.has(kind + '-') ? kind + '-' : `${kind}-@${i}`, l = M.get(k); if (!l) return ''; if (!D.numS?.G.get(k) || D.numS.id !== D.id) return '';
    const b = l.filter(c => c.l < at).pop(); return String(b ? b.n + 1 : l[0].n > 1 ? l[0].n - 1 : 1);
  }
  /* the form of a caption next to a picture or a table: x: one of ta.things(); label: its name when it is already known; keep: where the cursor goes afterwards; auto: nobody asked for it (it was just added) */
  function capForm(ta, x, {label = '', keep = null, sel = 0, auto = false, edit = null} = {}) {
    if (!ta.rich || !D.can) return; capChipOff(); objOff(); const old = ta.held(); if (old) old.node._leave?.();
    const f = document.createElement('div'), tab = x.kind === 'tab', what = tab ? 'table' : 'picture'; f.className = 'dx-capf ' + x.kind; f.contentEditable = 'false';
    f.innerHTML = `<div class="r"><input class="input" data-c="label" maxlength="60" aria-label="Name" title="Its name and number: the text can be linked to it" value="${esc(edit ? edit.label : label || nextLabel(x.kind, '', x.f))}"><input class="input" data-c="title" maxlength="1000" value="${esc(edit?.title || '')}" aria-label="Title" placeholder="Title of the ${what}"></div>
      <textarea class="input" data-c="more" rows="1" maxlength="6000" aria-label="Explanation" placeholder="Explanation, abbreviations, notes (if you like)">${esc(edit?.more || '')}</textarea>
      <div class="r"><button class="btn small primary" data-c="ok">${edit ? 'Save' : 'Add caption'}</button><button class="btn small" data-c="no">${auto ? 'No caption' : 'Cancel'}</button>${edit ? '<button class="btn small" data-c="rm">Remove caption</button>' : ''}<span class="muted small" data-c="msg">${edit ? 'Enter saves it, Esc leaves it as it was' : `Enter adds it, Esc leaves the ${what} without a caption`}</span></div>`;
    const auto1 = !edit && numOn() ? `${x.kind}-${numAt(x.kind, x.f)}` : '';      // a number that another one has now: that one, and those after it, go on by one
    const g = k => f.querySelector(`[data-c="${k}"]`), msg = g('msg'), txt = msg.textContent; let done = false;
    const close = back => { if (done) return null; done = true; const h = ta.isConnected && ta.held(); if (!h || h.node !== f) return null; ta.hold(null); if (back) { const p = h.keep ?? h.pos; ta.focus({preventScroll: true}); ta.setSelectionRange(p, p + sel); D.sel = selection(); tblTools(); } return h; };
    const read = () => { const one = k => g(k).value.replace(/\s+/g, ' ').trim(); return {label: one('label').replace(/[.:\s]+$/, ''), title: one('title').replace(/\*\*/g, ''), more: one('more')}; };
    const wrong = v => { const c = Links.capOf(v.label + '.'); if (!c || !/^(fig|tab|scheme|box|video|audio|data)-/.test(c.key) || c.text.trim()) return `Write the name like “${tab ? 'Table 2' : 'Figure 2'}” or “${tab ? 'Table S1' : 'Fig. S1'}”.`; return c.key !== edit?.key && c.key !== auto1 && ixNow().ids.has(c.key) ? `${v.label} is already in the document: give it another number.` : ''; };
    const first = JSON.stringify(read());
    const write = (h, s, back) => {      // the caption that was there: only what changes
      const v = ta.value, was = v.slice(h.pos, h.to); let ed; if (s) ed = diffEdits(was, s).map(y => ({...y, at: y.at + h.pos})); else { const n = /^\n{0,2}/.exec(v.slice(h.to))[0].length, m = n ? 0 : /\n{0,2}$/.exec(v.slice(0, h.pos))[0].length; ed = [{at: h.pos - m, del: h.to + n - h.pos + m, ins: ''}]; }
      const k0 = h.keep ?? h.pos, k = ed.reduce((p, y) => y.at < k0 ? p + y.ins.length - Math.min(y.del, k0 - y.at) : p, k0); if (back) put(ta, ed, k); else ta.user(ed, null); paintSideSoon(); autoSoon(0); tblTools(); return true;
    };
    const add = back => {
      const v = read(), w = wrong(v); if (w) { msg.textContent = w; msg.className = 'dx-rwarn small'; if (back) g('label').focus(); return false; } const h = close(false); if (!h) return true;
      const s = `**${v.label}.${v.title ? ' ' + v.title + (/[.?!…]$/.test(v.title) ? '' : '.') : ''}**${v.more ? ' ' + v.more : ''}`, t = ta.value, p = h.pos;
      if (edit) {      // with the bold and the sign after the name that it had
        if (JSON.stringify(v) === first) { if (back) { ta.focus({preventScroll: true}); ta.setSelectionRange(h.keep ?? p, h.keep ?? p); D.sel = selection(); } return true; }
        const e = v.title && !/[.?!…]$/.test(v.title) ? '.' : '', n = v.label + edit.sep; return write(h, edit.al + (edit.bold === 'all' ? `**${n}${v.title ? ' ' + v.title + e : ''}**` : (edit.bold ? `**${n}**` : n) + (v.title ? ' ' + v.title + e : '')) + (v.more ? ' ' + v.more : ''), back);
      }
      const ins = tab ? (p && !/(^|\n)[ \t]*\n$/.test(t.slice(0, p)) ? '\n' : '') + s + '\n\n' : '\n\n' + s + (/^\n[ \t]*(\n|$)/.test(t.slice(p)) || p >= t.length ? '' : '\n'), k = h.keep ?? p, to = k >= p && (tab || k > p) ? k + ins.length : k;
      if (back) put(ta, [{at: p, del: 0, ins}], to, to + sel); else ta.user([{at: p, del: 0, ins}], null); paintSideSoon(); autoSoon(0); tblTools(); if (auto1) numSoon(true, 0); return true;
    };
    const has = () => g('title').value.trim() || g('more').value.trim(); f._leave = () => { if (done) return; if (edit ? JSON.stringify(read()) !== first : has()) add(false); else close(false); };
    for (const k of ['keyup', 'keypress', 'input', 'beforeinput', 'paste', 'copy', 'cut', 'drop', 'dragover', 'mouseup', 'dblclick', 'compositionstart', 'compositionend']) f.addEventListener(k, e => e.stopPropagation());
    const tall = () => { const m = g('more'); m.style.height = 'auto'; m.style.height = m.scrollHeight + 2 + 'px'; };
    f.addEventListener('input', () => { tall(); if (msg.textContent !== txt) { msg.textContent = txt; msg.className = 'muted small'; } ta.view.requestMeasure(); });
    f.addEventListener('mousedown', e => { e.stopPropagation(); if (!e.target.closest('input, textarea')) e.preventDefault(); });
    f.addEventListener('click', e => { e.stopPropagation(); const k = e.target.closest('button')?.dataset.c; if (k === 'ok') add(true); else if (k === 'no') close(true); else if (k === 'rm') { const h = close(false); if (h) write(h, '', true); } });
    f.addEventListener('keydown', e => { e.stopPropagation(); if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); close(true); } else if (e.key === 'Enter' && !e.shiftKey && !e.target.closest('button')) { e.preventDefault(); add(true); } });
    f.addEventListener('focusout', e => { if (done || !document.hasFocus() || (e.relatedTarget && f.contains(e.relatedTarget))) return; setTimeout(() => { if (!done && document.hasFocus() && !f.contains(document.activeElement)) f._leave(); }, 0); });
    const out = e => { if (done || (f._was && !f.isConnected)) return document.removeEventListener('mousedown', out, true); f._was = true; if (!done && !f.contains(e.target)) f._leave(); }; document.addEventListener('mousedown', out, true);
    ta.hold(edit ? {pos: edit.a, to: edit.b, side: -1, node: f, keep} : {pos: tab ? x.f : x.t, side: tab ? -1 : 1, node: f, keep}); if (edit) tall(); const i = g('title'); i.focus({preventScroll: true});
    requestAnimationFrame(() => { if (!f.isConnected) return; const r = f.getBoundingClientRect(), sc = scroller(), top = scTop(sc) + ($('#dx-stick', D.host)?.offsetHeight || 0) + 12, low = innerHeight - 80; if (r.top < top) sc.scrollTop += r.top - top; else if (r.bottom > low) sc.scrollTop += Math.min(r.bottom - low, r.top - top); });
  }
  const thingNow = (ta, kind) => ta.things().find(x => (!kind || x.kind === kind) && x.f <= ta.selectionStart && ta.selectionStart <= x.t);
  function addCaption(kind) {      // from the menus of the table and of the picture
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; if (!ta.rich) return toast('Switch off “Formatting marks” in View to add a caption, or write a line like “Figure 1. Its title”.', 'info', 6000);
    const x = thingNow(ta, kind) || (kind === 'fig' && ta.things().find(y => y.kind === 'fig' && y.cap && y.cap[0] <= ta.selectionStart && ta.selectionStart <= y.cap[1])); if (!x) return toast(`Put the cursor on a ${kind === 'tab' ? 'table' : 'picture'} first.`, 'info');
    if (x.cap) return editCaption(ta, x);
    capForm(ta, x, {keep: ta.selectionStart});
  }
  /* ---- a click on a picture, on a table or on their caption: what can be done with it, in a small bar like the one of the selected text */
  const objP = {f: -1, kind: '', raf: 0, p: null};      // p: the place of a picture that is not a panel
  function objOff() { if (!objP.kind) return; objP.kind = ''; objP.f = -1; objP.p = null; document.getElementById('dx-objp')?.remove(); document.getElementById('dx-ph')?.remove(); $$('.dx-r-img.picked', D.host).forEach(e => e.classList.remove('picked')); gripSoon(); }
  function objNow(ta) {      // loose: a picture among the words
    if (!ta?.rich || !objP.kind) return null; if (objP.p == null) return ta.things().find(x => x.kind === objP.kind && x.f === objP.f) || null;
    const p = picAt(ta, objP.p); if (!p || p.f !== objP.p) return null; const y = p.bare && ta.things().find(x => x.kind === 'fig' && x.f === p.ls); return y ? {...y, pic: p} : {kind: 'fig', f: p.ls, t: p.le, cap: null, loose: true, pic: p};
  }
  const objRect = (ta, x) => x.pic ? ta.picNode(x.pic.f)?.getBoundingClientRect() : ta.thingRect(x);
  function objPlace() {
    const el = document.getElementById('dx-objp'), ta = D.host && $('#dx-text', D.host), x = el && objNow(ta), r = x && objRect(ta, x); if (!r) return objOff(); const hs = document.getElementById('dx-ph');
    const c = x.cap && !x.own ? ta.spot(x.cap[0]) : null, z = x.cap && !x.own ? ta.spot(x.cap[1]) : null, top = Math.min(r.top, c ? c.top : r.top), low = Math.max(r.bottom, z ? z.bottom : r.bottom), min = Math.max(8, ($('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0) + 6), h = el.offsetHeight;
    el.style.visibility = low < min + h || top > innerHeight - 20 ? 'hidden' : ''; el.style.top = Math.round(Math.max(min, top - h - 7)) + 'px'; el.style.left = Math.round(Math.max(8, Math.min(r.left, innerWidth - el.offsetWidth - 8))) + 'px';
    if (x.kind === 'tab') gripShow(ta, x);
    if (hs) { hs.style.cssText = `left:${r.left}px;top:${r.top}px;width:${r.right - r.left}px;height:${r.bottom - r.top}px`; hs.querySelectorAll('[data-h]').forEach(i => { const y = i.dataset.h[0] === 'n' ? r.top : r.bottom; i.hidden = y < min - 4; });
      const G = $('.dx-pg', hs), n = G && $('.dx-r-img.picked', ta), g = (n?.closest('.dx-crp, .dx-fit') || n)?.getBoundingClientRect(); if (G) { G.hidden = !g; if (g) G.style.cssText = `left:${g.left - r.left}px;top:${g.top - r.top}px;width:${g.width}px;height:${g.height}px`; } }
  }
  const objSoon = () => { if (!objP.kind || objP.raf) return; objP.raf = requestAnimationFrame(() => { objP.raf = 0; objPlace(); }); };
  function objMark() {      // what the picture or the table has now
    const el = document.getElementById('dx-objp'), ta = $('#dx-text', D.host), x = el && objNow(ta); if (!x) return objOff();
    const tab = x.kind === 'tab', cell = tab && ta.cell(ta.selectionStart), pn = tab ? null : panRead(ta, x), tb = tab && ta.tab(x.f), all = tb ? Math.round(tb.w.reduce((a, c) => a + c, 0)) : 0, w = tab ? String(all) : String(x.pic ? x.pic.o.w : pn?.w || 100), al = tab ? cell?.al || 'left' : curAlign(ta), cp = $('[data-o="cap"]', el); cp.hidden = !!x.loose; $('span', cp).textContent = x.cap ? 'Edit caption' : 'Add caption';
    if (tb) el.querySelectorAll('[data-tp]').forEach(b => { b.hidden = tb.box && b.dataset.tp !== 'center'; b.classList.toggle('on', b.dataset.tp === (tb.side || (all >= 98 ? 'center' : ''))); });
    if (x.pic) { const pl = x.pic.o.fl || (x.loose ? '' : /^\s*\{center\}/.test(ta.value.slice(x.f, x.t)) ? 'center' : ''); el.querySelectorAll('[data-pp]').forEach(b => b.classList.toggle('on', b.dataset.pp === pl)); $('[data-pm="add"]', el).hidden = !!x.loose; $('[data-o="crop"]', el).classList.toggle('on', !!x.pic.o.crop); }
    { const T = Notes.panLeaves(pn?.T || {c: []}), z = T.filter(y => y.k === 'p')[objP.pan ?? -1], A = $('[data-pf="all"]', el), O = $('[data-pf="own"]', el); if (A) { A.hidden = !z?.a; A.classList.toggle('on', !!z?.w); } if (O) O.hidden = !T.some(y => y.a); }
    el.querySelectorAll('[data-pl]').forEach(b => b.classList.toggle('on', b.dataset.pl === pn?.let)); el.querySelectorAll('[data-ow]').forEach(b => b.classList.toggle('on', b.dataset.ow === w)); el.querySelectorAll('[data-oa]').forEach(b => b.classList.toggle('on', b.dataset.oa === al)); const au = $('[data-ot="auto"]', el); if (au) au.hidden = !cell?.sized || D.mode === 'suggest'; const sp = $('[data-ot="split"]', el); if (sp) sp.hidden = !cell?.merged;
  }
  function objPop(ta, x, pan = null) {
    objOff(); objP.pan = pan; const many = x.kind === 'fig' && !x.pic && isPan(panRead(ta, x)); if (x.kind === 'fig' && !many && !x.pic) { const m = new RegExp(Notes.PIC_SRC).exec(ta.value.slice(x.f, x.t)); if (m) x = {...x, pic: picAt(ta, x.f + m.index)}; } objP.p = x.pic ? x.pic.f : null; capChipOff(); chipsOff(true); objP.kind = x.kind; objP.f = x.f; const tab = x.kind === 'tab', sug = D.mode === 'suggest', el = document.createElement('div'); el.id = 'dx-objp'; el.className = 'dx-selhl dx-objp'; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', tab ? 'This table' : 'This picture');
    const b = (at, h, l, wide = false) => `<button ${at} class="st${wide ? ' wide' : ''}" title="${l}" aria-label="${l}">${h}</button>`, sep = '<span class="dx-selsep"></span>', als = (n, w) => ['left', 'center', 'right'].map(k => b(`data-oa="${k}"`, alIcon(k), `${n} ${w[k]}`)).join('');
    const dg = tab || pan != null ? '' : x.pic?.id || ''; el.innerHTML = (isDg(dg) ? b('data-o="dg"', `${DG_ICON}<span>Edit diagram</span>`, 'Open the diagram and change it (or double-click it)', true) : '') + b('data-o="cap"', `${ic('pen')}<span></span>`, 'The name, the title and the explanation', true) + sep
      + (tab ? b('data-o="all"', 'Select all', 'Select the whole table, to change the size, the font or the style of all its text', true) + sep + b('data-ot="addrow"', '+ Row', 'A new row under this one', true) + b('data-ot="delrow"', '− Row', 'Delete this row', true) + (sug ? '' : b('data-ot="addcol"', '+ Column', 'A new column after this one', true) + b('data-ot="delcol"', '− Column', 'Delete this column', true)) + (sug ? '' : sep + TPLACES.map(([k, l]) => b(`data-tp="${k}"`, placeIcon(k), l)).join('') + [25, 50, 75, 100].map(w => b(`data-ow="${w}"`, w + '%', `The whole table: ${w}% of the width of the text. Or drag a corner`, true)).join('')) + sep + als('This column:', {left: 'left', center: 'centred', right: 'right'}) + b('data-oa="dec"', '1.0', 'This column: numbers lined up on the decimal point') + sep + (sug ? '' : b('data-ot="merge-right"', 'Merge →', 'One cell with the one on its right', true) + b('data-ot="merge-down"', 'Merge ↓', 'One cell with the one below', true) + b('data-ot="split"', 'Split', 'Make single cells again', true)) + b('data-ot="sum"', 'Σ', 'In this cell: the sum of the numbers above, always up to date') + b('data-o="note"', '+ Note', 'A small note under the table: abbreviations, what the asterisks mean…', true) + b('data-ot="auto"', '↔', 'Automatic sizes of the columns and of the rows')
        : many ? [['A', 'A B'], ['a', 'a b'], ['none', 'No letters']].map(([k, h]) => b(`data-pl="${k}"`, h, 'The letters of the panels', true)).join('') + sep + b('data-pn="-1"', '−', 'Fewer panels in a row') + b('data-pn="1"', '+', 'More panels in a row') + sep + (pan != null ? b('data-pm="-1"', '◀', 'Move this panel before the one on its left') + b('data-pm="1"', '▶', 'Move this panel after the one on its right') + b('data-o="crop"', CROP_ICON, 'Crop this panel') + b('data-pm="0"', 'Remove', 'Take this picture out of the figure', true) + sep : '') + b('data-pf="fit"', 'Collage', 'Put these pictures together as a collage: choose how. Then click one and drag its corners to resize it', true) + b('data-pf="bg"', 'Background', 'The color of the space that stays empty', true) + b('data-pf="all"', 'Show all', 'All of the picture, or as much as fills its panel', true) + b('data-pf="own"', 'Reset sizes', 'All the pictures whole, as large as the figure allows, without blank space', true) + b('data-pm="add"', '+ Panel', 'An empty panel where you want it, to fill with a picture', true) + sep + [50, 75, 100].map(w => b(`data-ow="${w}"`, w + '%', `${w}% of the width of the text`, true)).join('') + sep + als('Figure', {left: 'on the left', center: 'in the middle', right: 'on the right'})
        : b('data-o="crop"', `${CROP_ICON}<span>Crop</span>`, 'Show only a part of the picture. The rest is kept, and can come back', true) + sep + PLACES.map(([k, l]) => b(`data-pp="${k}"`, placeIcon(k), l)).join('') + sep + [25, 50, 75, 100].map(w => b(`data-ow="${w}"`, w + '%', `${w}% of the width of the text. Or drag a corner`, true)).join('') + b('data-ow="0"', 'Own size', 'As large as the picture is', true) + sep + b('data-pm="add"', '+ Panel', 'An empty panel at a side of this picture, to fill with another one: A and B, with one caption', true))
      + sep + (tab ? '' : b('data-o="save"', ic('download'), many ? 'Download this picture, or the whole figure, in the best quality' : 'Download the picture in the best quality')) + b('data-o="del"', ic('trash'), tab ? 'Delete the table' : 'Delete the picture');
    document.body.appendChild(el); if (!tab || !sug) picHandles(ta, many && pan != null); if (!tab) $$('.dx-r-img', ta).forEach(e => { const p = ta.placeOf(e.closest('.dx-r-pans') || e); if ((x.pic ? p === x.pic.f : p >= x.f && p <= x.t) && (pan == null || +e.dataset.pan === pan)) e.classList.add('picked'); }); objMark(); objPlace();
    if (window.ResizeObserver) { const ro = new ResizeObserver(() => el.isConnected ? objSoon() : ro.disconnect()), c = $('.cm-content', ta); if (c) ro.observe(c); $$('.dx-r-img.picked', ta).forEach(e => ro.observe(e)); }      // a crop, or a picture that arrives late, changes its size
    el.addEventListener('mousedown', e => e.preventDefault());
    el.addEventListener('click', e => {
      const t = e.target.closest('button'), y = objNow(ta); if (!t || !ta.isConnected || !y) return; const {o, ot, ow, oa} = t.dataset; if (o === 'cap') { objOff(); return y.cap ? editCaption(ta, y) : capForm(ta, y, {keep: ta.selectionStart}); }
      if (o === 'all') return tabSelect(ta, y.f);
      if (o === 'note') { objOff(); return tableNote(ta, y); }
      if (o === 'dg') return editDiagram(y.pic.id, y.pic.f); if (o === 'crop') return picCropNow(); if (o === 'save') return picDownload(ta, y, t); if (t.dataset.pp) return picPlace(ta, y, t.dataset.pp); if (t.dataset.tp) return tabPlace(ta, y, t.dataset.tp); if (tab && ow != null) return tabWidth(ta, y, +ow); if (o === 'del') { objOff(); return y.loose ? delLoose(ta, y.pic) : delThing(ta, y); } if (!(y.f <= ta.selectionStart && ta.selectionStart <= y.t)) { const p = tab ? ta.value.indexOf('|', y.f) + 2 : y.t; ta.setSelectionRange(p, p); } if (y.pic) ta.setSelectionRange(y.pic.t, y.pic.t);
      const {pl, pn, pm} = t.dataset; if (pm === 'add') return panMenu(ta, y, t); if (t.dataset.pf === 'fit') return panArrange(ta, y, t); if (t.dataset.pf === 'bg') return panPaint(ta, y, t);
      if (pl || pn || pm || t.dataset.pf) {
        const p = panRead(ta, y), i = objP.pan; if (!p) return; if (pl) p.let = pl; if (pn) { const now = p.T ? (p.T = panBare(p.T), p.T.k === 'h' ? p.T.c.length : Math.max(1, ...(p.T.c || []).map(z => z.k === 'h' ? z.c.length : 1))) : p.n || Notes.perRow(p.P.length); p.n = Math.max(1, Math.min(6, p.P.length, now + +pn)); p.T = null; }
        const T1 = panHas(p)[i]; if (t.dataset.pf === 'all') { if (T1) T1.w = !T1.w; } else if (t.dataset.pf === 'own' && p.T) { p.T = panBare(p.T); for (const z of Notes.panLeaves(p.T)) z.a = 0; p.laid = true; }
        if (pm === '0') { if (p.T) { if (p.P.length < 2) return delThing(ta, y); panOut(p, T1); } else { p.P.splice(i, 1); if (p.n >= p.P.length) p.n = 0; } objP.pan = null; } else if (pm) { const j = i + +pm; if (j < 0 || j >= p.P.length) return; { const s = p.P[i]; panSet(p, i, p.P[j]); panSet(p, j, s); } objP.pan = j; }
        panWrite(ta, p); const z = thingNow(ta, 'fig'); if (!z) return objOff(); const keep = objP.pan; objPop(ta, z, keep); return void setTimeout(objSoon, 120);
      }
      if (ow != null && isPan(panRead(ta, y))) { const p = panRead(ta, y); p.w = +ow === 100 ? 0 : +ow; panWrite(ta, p); }
      else if (ot) tblOp(ot); else if (ow != null) imgWidth(+ow); else if (oa) { if (tab) tblOp('al-' + oa); else if (oa !== curAlign(ta)) align(oa); }
      if (y.pic) { if (!objNow(ta)) return objOff(); } else { const z = thingNow(ta, objP.kind); if (!z) return objOff(); objP.f = z.f; } objMark(); pickNode(ta); objSoon(); setTimeout(objSoon, 120);
    });
  }
  /* ---- pictures: their size (the corners), the part that is shown (Crop) and their place, also by dragging. What is written is in notes.js (picOpt) */
  const PIC_ALL = v => [...v.matchAll(new RegExp(Notes.PIC_G.source, 'g'))];
  // the text without what a suggestion takes away (as long as before), to find the picture that is there now
  function seen(ta, a, b) { let s = ta.value.slice(a, b); const S = D.mode === 'suggest' && ta.comp?.struck; if (S) for (const [f, t] of S) if (t > a && f < b) { const x = Math.max(0, f - a), y = Math.min(b, t) - a; s = s.slice(0, x) + '\u0001'.repeat(y - x) + s.slice(y); } return s; }
  const mineAt = (ta, a, b) => D.mode !== 'suggest' || a === b || !!ta.comp?.items.some(i => i.kind === 'ins' && i.mine && i.f <= a && b <= i.t);      // a suggestion takes a mark whole, or it can't be read
  function picAt(ta, p) {      // the picture at a place of the text: {f, t, at: where its size goes, id, o, ls, le: its line, bare: alone in it}
    const v = ta.value, ls = v.lastIndexOf('\n', p - 1) + 1, e = v.indexOf('\n', p), le = e < 0 ? v.length : e, s = seen(ta, ls, le), L = PIC_ALL(s).map(m => ({f: ls + m.index, t: ls + m.index + m[0].length, at: ls + m.index + m[0].replace(/\{\d{1,3}%[^{}\n]{0,60}\}$/, '').length, id: m[2], o: Notes.picOpt(m[3], m[4])}));
    const x = L.find(y => y.f === p) || L.find(y => y.f <= p && p <= y.t); return x ? {...x, ls, le, bare: L.length === 1 && !s.replace(new RegExp(Notes.PIC_G.source, 'g'), '').replace(/\u0001/g, '').replace(AL_MARK, '').trim()} : null;
  }
  function lineOfPic(n) { const b = n.closest('.dx-r-td, .cm-line'), cs = getComputedStyle(b), r = b.getBoundingClientRect(), z = r.width / (b.offsetWidth || 1) || 1, css = b.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight); return {css, w: css * z}; }      // how wide the text is there: in its own px, and on the screen
  const picPct = (ta, x) => { const n = ta.rich && ta.picNode(x.f); return x.o.w || (n ? Math.max(5, Math.min(100, Math.round(100 * n.getBoundingClientRect().width / lineOfPic(n).w))) : 40); };
  // al: the mark at the beginning of its line ('': none; undefined: as it is, but a picture made smaller goes in the middle)
  function picWrite(ta, x, o, al) {
    const line = ta.value.slice(x.ls, x.le), was = AL_MARK.exec(line)?.[0] || '', want = al != null ? (al ? `{${al}}` : '') : x.bare && !was && !o.fl && o.w && o.w < 100 ? '{center}' : was, ed = [];
    if (x.bare && want !== was) ed.push({at: x.ls, del: was.length, ins: want}); const m = Notes.picMark(o); if (m !== ta.value.slice(x.at, x.t)) ed.push(mineAt(ta, x.at, x.t) ? {at: x.at, del: x.t - x.at, ins: m} : {at: x.f, del: x.t - x.f, ins: ta.value.slice(x.f, x.at) + m}); const whole = ed.at(-1)?.at === x.f && ed.at(-1).del > 0 && D.mode === 'suggest' ? x.t - x.f : 0; const d = x.bare ? want.length - was.length : 0;
    if (ed.length) put(ta, ed, x.at + d + m.length + whole); if (objP.p === x.f) objP.p = x.f + d + whole; return x.f + d + whole;
  }
  const pickNode = ta => { if (objP.p != null && !$('.dx-r-img.picked', ta)) ta.picNode(objP.p)?.classList.add('picked'); };
  function picShow(ta, f) { const p = picAt(ta, f); if (!p) return objOff(); const y = p.bare && p.o.fl !== 'in' && ta.things().find(x => x.kind === 'fig' && x.f === p.ls); objPop(ta, y ? {...y, pic: p} : {kind: 'fig', f: p.ls, t: p.le, cap: null, loose: true, pic: p}); setTimeout(objSoon, 120); }
  function delLoose(ta, p) { const v = ta.value, sp = /\s/.test(v[p.f - 1] || ' ') && v[p.t] === ' ' ? 1 : 0; put(ta, [{at: p.f, del: p.t - p.f + sp, ins: ''}], p.f); paintSideSoon(); tblTools(); toast(`Picture deleted. ${MOD}+Z brings it back.`, 'info'); }

  /* ---- the four corners */
  function picHandles(ta, sides) {
    const box = document.createElement('div'); box.id = 'dx-ph'; box.className = 'dx-ph'; box.innerHTML = ['nw', 'ne', 'sw', 'se'].map(h => `<i data-h="${h}" title="Drag to change its size"></i>`).join('') + '<b></b>'; document.body.appendChild(box); if (sides) panSides(ta, box);
    box.addEventListener('mousedown', e => e.preventDefault());
    box.addEventListener('pointerdown', e => {
      const h = e.target.closest('[data-h]'), x = objNow(ta); if (!h || e.button || !x) return; e.preventDefault(); e.stopPropagation(); if (x.kind === 'tab') return tblDrag(ta, x, box, h.dataset.h, e); const n = x.pic ? ta.picNode(x.pic.f) : $$('.dx-r-pans', ta).find(p => ta.placeOf(p) === panRead(ta, x)?.f)?.querySelector('.dx-pans'); if (!n) return;
      const r0 = n.getBoundingClientRect(), W = lineOfPic(n).w, fl = x.pic?.o.fl || '', mid = !fl && getComputedStyle(n.closest('.cm-line')).textAlign === 'center' ? 2 : 1, k = (h.dataset.h[1] === 'e' ? 1 : -1) * mid, was = n.style.width, lo = !x.pic ? 20 : fl === 'in' ? 2 : 5, hi = fl === 'left' || fl === 'right' ? 75 : 100, cl = fl && x.cap ? ta.view.domAtPos(x.cap[0]).node : null, cap = cl && $('.dx-r-fcap', (cl.nodeType === 1 ? cl : cl.parentElement).closest('.cm-line') || cl), tag = $('b', box); let pc = 0;
      const move = ev => { let w = 100 * (r0.width + k * (ev.clientX - e.clientX)) / W; const s = [25, 50, 75, 100].find(y => Math.abs(y - w) < 1.3); w = Math.round(Math.min(hi, Math.max(lo, s ?? w))); if (ev.clientX === e.clientX && !pc) return; pc = w; n.style.width = w + '%'; if (cap) cap.style.width = w + '%'; tag.textContent = w + '%'; ta.view.requestMeasure(); objPlace(); };
      const end = ok => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', no); window.removeEventListener('keydown', esc, true); tag.textContent = ''; const y = ok && pc && objNow(ta); if (!y) { n.style.width = was; if (cap) cap.style.width = was; return objSoon(); } if (y.pic) picWrite(ta, y.pic, {...y.pic.o, w: pc}); else { const p = panRead(ta, y); p.w = pc >= 100 ? 0 : pc; panWrite(ta, p); } if (!objNow(ta)) return objOff(); tblTools(); objMark(); pickNode(ta); objSoon(); setTimeout(objSoon, 120); };
      const up = () => end(true), no = () => end(false), esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); end(false); } };
      box.setPointerCapture(e.pointerId); box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', no); window.addEventListener('keydown', esc, true);
    });
  }

  /* ---- the whole table: its size (the corners, or the buttons) and its side. The columns keep their proportions. What is written is in notes.js (tblCols, tblSide) */
  const atSide = s => s === 'left' || s === 'right', tabAll = T => T.w.reduce((a, b) => a + b, 0);
  function tabWrite(ta, f, w, side) {
    const ed = ta.tabEdits(f, w, side).sort((a, b) => a.at - b.at); if (ed.length) ta.user(ed); const y = ta.things().find(z => z.kind === 'tab' && z.f === f); if (!y) return objOff(); if (!objP.kind) tabShow(ta, f); tblTools(); objMark(); objSoon(); setTimeout(objSoon, 120);
  }
  function tabWidth(ta, x, pc) {      // as wide as the text: by itself
    const T = ta.tab(x.f); if (T) tabWrite(ta, x.f, Notes.tblScale(T.w, pc), pc > Notes.SIDE_MAX && atSide(T.side) ? '' : T.side);
  }
  function tabSide(ta, f, k) {      // the columns a table has at that side, or null: there are too many
    const T = ta.tab(f), all = tabAll(T); if (!atSide(k)) return Notes.tblScale(T.w, all); if (T.min > Notes.SIDE_MAX) return null; return Notes.tblScale(T.w, atSide(T.side) ? all : all > 60 ? 45 : all);
  }
  function tabPlace(ta, x, k) {
    const T = ta.tab(x.f); if (!T) return; if (k === T.side) k = ''; const w = tabSide(ta, x.f, k); if (!w) return toast('This table has too many columns to have the text around it.', 'info'); tabWrite(ta, x.f, w, k);
  }
  function tblDrag(ta, x, box, h, e) {
    const T = ta.tab(x.f), r0 = ta.thingRect(x), tag = $('b', box); if (!T || !r0) return; const k = (h[1] === 'e' ? 1 : -1) * (T.side === 'center' ? 2 : 1), hi = atSide(T.side) ? Notes.SIDE_MAX : 100, lo = Math.max(T.min, 15); let pc = 0;
    const move = ev => { let w = 100 * (r0.right - r0.left + k * (ev.clientX - e.clientX)) / T.room; if (ev.clientX === e.clientX && !pc) return; const s = [25, 50, 75, 100].find(y => Math.abs(y - w) < 1.3); pc = Math.round(Math.min(hi, Math.max(lo, s ?? w))); ta.tabSize(x.f, Notes.tblScale(T.w, pc)); tag.textContent = pc + '%'; objPlace(); };
    const end = ok => { box.removeEventListener('pointermove', move); box.removeEventListener('pointerup', up); box.removeEventListener('pointercancel', no); window.removeEventListener('keydown', esc, true); tag.textContent = ''; ta.tabSize(x.f, null); if (ok && pc && objNow(ta)) tabWrite(ta, x.f, Notes.tblScale(T.w, pc), T.side); else objSoon(); };
    const up = () => end(true), no = () => end(false), esc = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); end(false); } };
    box.setPointerCapture(e.pointerId); box.addEventListener('pointermove', move); box.addEventListener('pointerup', up); box.addEventListener('pointercancel', no); window.addEventListener('keydown', esc, true);
  }

  /* ---- the size of one picture of a figure: its corners and its sides */
  function panSides(ta, box) {
    const G = document.createElement('div'); G.className = 'dx-pg'; G.innerHTML = ['left', 'right', 'up', 'down'].map(s => `<i data-g="${s}" title="Drag to resize this picture"></i>`).join('') + ['nw', 'ne', 'sw', 'se'].map(s => `<i class="c" data-g="${s}" title="Drag to resize this picture"></i>`).join(''); box.appendChild(G);
    G.addEventListener('pointerdown', e => {
      const g = e.target.closest('[data-g]')?.dataset.g, x = objNow(ta), p = g && x && panRead(ta, x); if (!p || e.button || objP.pan == null) return; e.preventDefault(); e.stopPropagation(); const host_ = $$('.dx-r-pans', ta).find(n => { const q0 = ta.placeOf(n); return q0 === p.f; }), pans = host_?.querySelector('.dx-pans'); if (!pans) return;
      const corner = g.length === 2, base0 = ta.value.slice(p.f, p.t), i = objP.pan, H0 = host_.innerHTML, L = p.let === 'none' ? 0 : Notes.PAN_LET, flat = g === 'left' || g === 'right', W = pans.offsetWidth, z = pans.getBoundingClientRect().width / (W || 1) || 1, full = lineOfPic(pans).css, side = {center: .5, right: 1}[getComputedStyle(host_.closest('.cm-line')).textAlign] || 0, tag = $('b', box);
      // only this picture changes its shape or its place in the figure: it is always whole, and so are the others. The figure gets larger or smaller with it; when it is already as wide as the page, the others get smaller
      const alone = (dx, dy) => {
        const q1 = panRead(ta, x); panHand(q1); Notes.panBoxes(panFit(q1), W); panWhole(q1.T); const a = panHas(q1)[i], w0 = a.W, h0 = w0 / a.as, ox = (g.includes('w') || g === 'left' ? -dx : dx) / w0, oy = (g[0] === 'n' || g === 'up' ? -dy : dy) / h0, hz = corner ? Math.abs(ox) >= Math.abs(oy) : flat, was = new Map(Notes.panLeaves(q1.T).map(y => [y, y.W])); q1.T = Notes.panTidy(panBare(q1.T)); panDim(q1.T, L);
        for (let y = a, u; (u = panUp(q1.T, y)); y = u) { if (u.k === 'v' ? u.X - y.X > 2 : u.Y - y.Y > 2) continue; if (u.k === 'v') y.ax = g.includes('w') || g === 'left'; else y.ay = g[0] === 'n' || g === 'up'; }      // the blank space is where the corner was
        const at = w => { for (const [y, v] of was) y.W = v; a.W = w; panRoom(q1.T, full, a, L); return panDim(q1.T, L).X; }, top = Math.min(full, 1600 * a.as), T0 = at(w0), half = Math.min(.5, g.includes('w') || g === 'left' ? 1 - side : side);
        let w = w0 * (1 + oy); if (hz) { let lo = ox > 0 ? w0 : 36, hi = ox > 0 ? top : w0; const want = ox * w0; for (let k = 0; k < 14; k++) { const m = (lo + hi) / 2; if (m - w0 - half * (at(m) - T0) < want) lo = m; else hi = m; } w = hi; } w = Math.min(top, Math.max(36, w)); at(w0);      // the side follows the pointer: in the middle of the page, the figure moves while it gets larger
        { const u = panUp(q1.T, a), s1 = (u?.c || []).filter(y => y !== a).map(y => u.k === 'h' ? (y.Y - L) * a.as : y.X).find(v => Math.abs(v - w) < 6); if (s1 && s1 <= full) w = s1; }      // as tall, or as wide, as the one next to it
        at(w); if (Math.abs(a.W - w0) < 1) return null; panLay(q1, full, a, L); return q1;
      };
      let now = null;
      const show = s => { const m = new RegExp(Notes.PAN_SRC).exec(s), t = document.createElement('span'); if (!m) return; t.innerHTML = Notes.panelHtml(m[1], m[2], m[3], m[4], (id, alt, k) => `<img class="dx-r-img" data-pan="${k}" data-id="${id}">`, () => SLOT_IN, m[5]); const old = $$('img', host_); $$('img', t).forEach((n, k) => { const o = old[k]; if (!o) return; o.style.cssText = n.style.cssText; n.replaceWith(o); }); host_.replaceChildren(...t.childNodes); };
      const move = ev => { const dx = (ev.clientX - e.clientX) / z, dy = (ev.clientY - e.clientY) / z, far = corner ? Math.hypot(dx, dy) : Math.abs(flat ? dx : dy); if (!now && far < 3) return; now = alone(dx, dy); if (now) { show(panText(now)); const k = $('.dx-pans', host_); if (k) k.style.width = now.px / full * 100 + '%'; } else show(base0); ta.view.requestMeasure(); objPlace(); const n = $(`[data-pan="${i}"]`, host_), r = (n?.closest('.dx-crp, .dx-fit') || n)?.getBoundingClientRect(); if (r) tag.textContent = `${Math.round(r.width / z)} × ${Math.round(r.height / z)}`; };
      const end = ok => { G.removeEventListener('pointermove', move); G.removeEventListener('pointerup', up); G.removeEventListener('pointercancel', no); window.removeEventListener('keydown', esc_, true); tag.textContent = ''; if (!now) return; const cur = panRead(ta, x); if (!ok || !cur || ta.value.slice(p.f, p.t) !== base0) { show(base0); return objSoon(); }
        panWrite(ta, now, true); const y = figAt(ta, p.f); if (y) { objPop(ta, y, i); setTimeout(objSoon, 120); } };
      const up = () => end(true), no = () => end(false), esc_ = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopImmediatePropagation(); end(false); } }; G.setPointerCapture(e.pointerId); G.addEventListener('pointermove', move); G.addEventListener('pointerup', up); G.addEventListener('pointercancel', no); window.addEventListener('keydown', esc_, true);
    });
  }
  function panPop(btn, label, html) {      // a small box under a button of the bar; the same button closes it
    const old = $('.dx-pmenu', btn.parentNode), was = old?.dataset.of; old?.remove(); if (was === label) return null; const m = document.createElement('div'); m.className = 'dx-pmenu'; m.dataset.of = label; m.setAttribute('role', 'group'); m.setAttribute('aria-label', label); m.innerHTML = html; btn.parentNode.appendChild(m);
    const bar = btn.parentNode.getBoundingClientRect(); m.style.left = Math.max(8 - bar.left, Math.min(btn.offsetLeft, innerWidth - 8 - m.offsetWidth - bar.left)) + 'px'; m.addEventListener('mousedown', e => { if (e.target.type !== 'color') e.preventDefault(); }); m.addEventListener('click', e => e.stopPropagation()); return m;
  }
  const panAgain = (ta, f, i) => { const z = figAt(ta, f); if (z) { objPop(ta, z, i); setTimeout(objSoon, 120); } else objOff(); };
  function panArrange(ta, y, btn) {      // the best ways to put these pictures together (collage.js), from their shapes and how large they are
    const p = panRead(ta, y); if (!p || p.P.length < 2) return toast('With two or more pictures, this shows how they fit best.', 'info'); const as = panAsp(p), host_ = $$('.dx-r-pans', ta).find(n => { const q0 = ta.placeOf(n); return y.f <= q0 && q0 <= y.t; }), px = p.P.map((_, i) => { const g = host_ && $(`img[data-pan="${i}"]`, host_), c = Notes.picCrop(p.P[i]); return (g?.naturalWidth * g?.naturalHeight || 5e5) * (c ? c[2] * c[3] / 1e4 : 1); }), mean = px.reduce((s, x) => s + Math.log(x), 0) / px.length, ws = px.map(x => Math.min(1.7, Math.max(.6, Math.exp((Math.log(x) - mean) / 3))));
    const src = s => `${base()}/${q(D.id)}/images/${/img:(\w+)/.exec(s)[1]}`, T = Collage.best(as, ws, 0, false, .02).slice(0, 8), m = panPop(btn, 'Collage', `<div class="arr"><small>The best fits first. Then click a picture: drag its corners to resize it. All the pictures stay whole.</small><div>${T.map((t, k) => { const {h, at} = Collage.solve(t, as, .02), W = Math.min(104, 78 / h); return `<button type="button" data-k="${k}" title="Arrangement ${k + 1}" aria-label="Arrangement ${k + 1}"><span style="width:${W}px;height:${W * h}px">${at.map((r, i) => { const c = Notes.picCrop(p.P[i]); return `<span style="left:${r.x * 100}%;top:${r.y / h * 100}%;width:${r.w * 100}%;height:${r.h / h * 100}%"><img alt="" src="${src(p.P[i])}"${c ? ` style="${Notes.cropCss(c)};position:absolute;max-width:none"` : ''}></span>`; }).join('')}</span></button>`; }).join('')}</div></div>`); if (!m) return;
    m.addEventListener('click', e => { const b = e.target.closest('[data-k]'), z = objNow(ta), p1 = b && z && panRead(ta, z); if (!p1) return; if (p1.P.join() !== p.P.join()) return objOff(); const tree = t => typeof t === 'number' ? {k: 'p', a: 0, s: p.P[t]} : {k: t.d, c: t.c.map(tree)}; p1.T = tree(T[+b.dataset.k]); p1.n = 0; p1.laid = true; panWrite(ta, p1, true); panAgain(ta, p1.f, 0); });
  }
  const PAN_COLORS = [['', 'None (the page)'], ['ffffff', 'White'], ['f4f4f4', 'Light grey'], ['d9d9d9', 'Grey'], ['000000', 'Black'], ['fdf6e3', 'Cream'], ['e8f1fb', 'Light blue'], ['e6f4ea', 'Light green']];
  function panPaint(ta, y, btn) {
    const p = panRead(ta, y), m = p && panPop(btn, 'Background', `<div><small>Behind the panels, where nothing is seen</small><div class="sw">${PAN_COLORS.map(([c, l]) => `<button type="button" class="${c ? '' : 'no'}${p.bg === c ? ' on' : ''}" data-c="${c}" style="${c ? `background:#${c}` : ''}" title="${l}" aria-label="${l}"></button>`).join('')}<input type="color" value="#${p.bg || 'ffffff'}" title="Another color" aria-label="Another color"></div></div>`); if (!m) return;
    const set = c => { const z = objNow(ta), p1 = z && panRead(ta, z); if (!p1) return; const i = objP.pan; p1.bg = c; panWrite(ta, p1, true); panAgain(ta, p1.f, i); }; m.addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (b) set(b.dataset.c); }); $('input', m).addEventListener('change', e => set(e.target.value.slice(1).toLowerCase()));
  }
  function panMenu(ta, y, btn) {      // where the empty panel goes
    const p = panRead(ta, y), many = isPan(p) && panReal(panHand(p)).length > 1;
    const cross = (w, l) => `<div class="c"><small>${l}</small><div>${[['up', '↑', 'above'], ['left', '←', 'on the left of'], ['right', '→', 'on the right of'], ['down', '↓', 'below']].map(([s, h, n]) => `<button type="button" class="${s}" data-s="${s}" data-w="${w}" title="Empty panel ${n} ${w ? 'the whole figure' : many ? 'this panel' : 'this picture'}" aria-label="Empty panel ${n} ${w ? 'the whole figure' : many ? 'this panel' : 'this picture'}">${h}</button>`).join('')}<span></span></div></div>`;
    const m = panPop(btn, 'Where the empty panel goes', (many && objP.pan == null ? '' : cross('', many ? 'Next to this panel' : 'Next to this picture')) + (many ? cross('1', 'Next to all of them') : '')); if (!m) return;
    m.addEventListener('click', e => { const b = e.target.closest('[data-s]'), z = objNow(ta); if (!b || !z) return; panAddTo(ta, z, b.dataset.s, !!b.dataset.w); }); m.querySelector('button.right').focus({preventScroll: true});
  }

  /* ---- the part that is shown. The picture stays whole in the document: only what is seen of it changes */
  function cropBox(src, was) {      // -> [x, y, w, h] in % of the picture; null: all of it; undefined: nothing was chosen
    return new Promise(done => {
      const RAT = [['Free', 0], ['1:1', 1], ['4:3', 4 / 3], ['3:2', 3 / 2], ['16:9', 16 / 9], ['3:4', 3 / 4]]; let c = (was || [0, 0, 100, 100]).slice(), rat = 0, res;
      const m = modal(`<h3>Crop the picture</h3><p class="muted small">Drag the corners or the sides, or the frame itself. What is outside is only hidden: open Crop again to bring it back.</p><div class="dx-crop"><div><img alt="" src="${esc(src)}"><div class="w" tabindex="0" role="group" aria-label="The part that is shown. Arrows move it, Shift and arrows change its size">${['nw', 'n', 'ne', 'e', 'se', 's', 'sw', 'w'].map(h => `<i data-h="${h}"></i>`).join('')}</div></div></div>
        <div class="dx-cropr">${RAT.map(([l], i) => `<button class="btn small" data-r="${i}">${l}</button>`).join('')}<button class="btn small" data-all>Whole picture</button></div><div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Crop</button></div>`, {wide: true, nofocus: true});
      const im = $('.dx-crop img', m.el), bx = im.parentNode, w = $('.w', bx), MIN = 4; m.onclose = () => done(res);
      const paint = () => { w.style.cssText = `left:${c[0]}%;top:${c[1]}%;width:${c[2]}%;height:${c[3]}%`; w.querySelectorAll('i').forEach(i => { const h = i.dataset.h, y = h.includes('n') ? 0 : h.includes('s') ? 100 : 50, x = h.includes('w') ? 0 : h.includes('e') ? 100 : 50; i.style.cssText = `left:calc(${x}% - ${x === 0 ? 5 : x === 100 ? 17 : 11}px);top:calc(${y}% - ${y === 0 ? 5 : y === 100 ? 17 : 11}px);cursor:${h.length > 1 ? (h === 'nw' || h === 'se' ? 'nwse' : 'nesw') : h === 'n' || h === 's' ? 'ns' : 'ew'}-resize`; i.hidden = !!rat && h.length < 2; }); m.el.querySelectorAll('[data-r]').forEach(b => b.classList.toggle('on', RAT[b.dataset.r][1] === rat)); };
      const asp = () => im.naturalWidth / im.naturalHeight || 1, K = () => rat / asp();      // width in % for each % of the height
      const fit = () => { if (!rat) return; const k = K(), cx = c[0] + c[2] / 2, cy = c[1] + c[3] / 2; let W = c[2], H = W / k; if (H > c[3]) { H = c[3]; W = H * k; } c = [cx - W / 2, cy - H / 2, W, H]; };
      const drag = (c0, h, dx, dy) => {
        let [x, y, W, H] = c0; if (!h) { x = Math.min(100 - W, Math.max(0, x + dx)); y = Math.min(100 - H, Math.max(0, y + dy)); return [x, y, W, H]; }
        let l = x, r = x + W, t = y, b = y + H; if (h.includes('w')) l = Math.min(r - MIN, Math.max(0, l + dx)); if (h.includes('e')) r = Math.max(l + MIN, Math.min(100, r + dx)); if (h.includes('n')) t = Math.min(b - MIN, Math.max(0, t + dy)); if (h.includes('s')) b = Math.max(t + MIN, Math.min(100, b + dy));
        if (rat && h.length > 1) { const k = K(); let nw = Math.max(r - l, (b - t) * k); nw = Math.min(nw, h.includes('w') ? r : 100 - l, (h.includes('n') ? b : 100 - t) * k); const nh = nw / k; if (h.includes('w')) l = r - nw; else r = l + nw; if (h.includes('n')) t = b - nh; else b = t + nh; }
        return [l, t, r - l, b - t];
      };
      w.addEventListener('pointerdown', e => { if (e.button) return; e.preventDefault(); w.focus({preventScroll: true}); const h = e.target.dataset.h || '', c0 = c, R = bx.getBoundingClientRect(), mv = ev => { c = drag(c0, h, 100 * (ev.clientX - e.clientX) / R.width, 100 * (ev.clientY - e.clientY) / R.height); paint(); }, up = () => { w.removeEventListener('pointermove', mv); w.removeEventListener('pointerup', up); w.removeEventListener('pointercancel', up); }; w.setPointerCapture(e.pointerId); w.addEventListener('pointermove', mv); w.addEventListener('pointerup', up); w.addEventListener('pointercancel', up); });
      const ok = () => { res = c[2] > 99.5 && c[3] > 99.5 ? null : c.map(x => +x.toFixed(1)); m.close(); };
      w.addEventListener('keydown', e => { const d = {ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1]}[e.key]; if (e.key === 'Enter') { e.preventDefault(); return ok(); } if (!d) return; e.preventDefault(); c = drag(c, e.shiftKey ? 'se' : '', d[0], d[1]); paint(); });
      m.el.addEventListener('click', e => { const b = e.target.closest('button'); if (!b) return; if (b.dataset.r) { rat = RAT[b.dataset.r][1]; fit(); paint(); } else if ('all' in b.dataset) { rat = 0; c = [0, 0, 100, 100]; paint(); } else if ('ok' in b.dataset) ok(); });
      paint(); im.onload = paint; setTimeout(() => w.focus({preventScroll: true}), 30);
    });
  }
  async function picCropNow() {
    const ta = $('#dx-text', D.host); if (!ta || !D.can || !edMode()) return; const now = objNow(ta), at = now ? null : imgAt(ta), src = id => `${base()}/${q(D.id)}/images/${id}`, doc = D.id;
    const fig = now && !now.pic ? now : at && ta.rich && !picAt(ta, at.from)?.bare ? thingNow(ta, 'fig') : null, P = fig && panRead(ta, fig), i = objP.pan ?? 0, live = () => D.id === doc && ta.isConnected; objOff();
    if (isPan(P)) { const s = P.P[i], c = await cropBox(src(/img:(\w+)/.exec(s)[1]), Notes.picCrop(s)); if (c === undefined || !live()) return; const p = panRead(ta, {f: P.f, t: P.t}); if (p?.P[i] !== s) return; panSet(p, i, s.replace(/\{[^{}\n]*\}$/, '') + (c ? Notes.picMark({w: 100, crop: c}) : '')); { const z = panHas(p)[i]; if (z) z.a = 0; } panWrite(ta, p); const y = ta.things().find(z => z.kind === 'fig' && z.f <= P.f && P.f <= z.t); if (y) { objPop(ta, y, i); setTimeout(objSoon, 120); } return; }
    const x = now?.pic || (at && picAt(ta, at.from)); if (!x) return; const w0 = picPct(ta, x), s0 = ta.value.slice(x.f, x.t), c = await cropBox(src(x.id), x.o.crop); if (c === undefined || !live()) return;
    if (ta.value.slice(x.f, x.t) !== s0) return toast('The text changed in the meantime: open Crop again.', 'info');
    const f = picWrite(ta, x, {...x.o, crop: c, w: Math.max(x.o.fl === 'in' ? 2 : 5, Math.min(100, Math.round(w0 * (c?.[2] || 100) / (x.o.crop?.[2] || 100))))}); tblTools(); if (ta.rich) picShow(ta, f);      // what is left keeps its size
  }

  /* ---- its place: by itself in the middle, at a side with the text around it, in a line */
  // the note under a table: where it ends
  function noteEnd(ta, x) { const m = x.kind === 'tab' && /^\n[ \t]*\n?([^\n]+)/.exec(ta.value.slice(x.t)), l = m && Notes.md(m[1]).replace(/<[^>]*>/g, ''); return l && Links.NOTED.test(l) ? x.t + m[0].length : 0; }
  // all that goes with a table: its caption, its note, and the landscape page when there is nothing else in it
  function tabSpan(ta, x) {
    const v = ta.value, c = x.cap && !x.own ? x.cap : null; let a = c ? Math.min(x.f, c[0]) : x.f, b = Math.max(x.t, c ? c[1] : 0, noteEnd(ta, x)); const u = /<!-- landscape -->[ \t]*\n\s*$/.exec(v.slice(0, a)), w = /^\s*\n<!-- \/landscape -->/.exec(v.slice(b)); if (u && w) { a = u.index; b += w[0].length; } return [a, b];
  }
  function picBlocks(ta) {      // the paragraphs, tables, lists… a picture can go between; a figure or a table with its caption is one
    const v = ta.value, B = []; let b = null, code = false; for (const l of ta.lines()) { const s = v.slice(l.f, l.t), fence = /^\s*```/.test(s); if (!code && (!s.trim() || /^<!-- .* -->\s*$/.test(s))) { b = null; continue; } if (b) b.t = l.t; else B.push(b = {f: l.f, t: l.t}); if (fence) code = !code; }
    for (const x of ta.things()) if ((x.cap && !x.own) || x.kind === 'tab') { const c = x.cap && !x.own ? x.cap : [x.f, x.t], f = Math.min(x.f, c[0]), t = Math.max(x.t, c[1], noteEnd(ta, x)), I = B.filter(y => y.f <= t && y.t >= f); if (I.length > 1) { I[0].t = I[I.length - 1].t; for (const y of I.slice(1)) B.splice(B.indexOf(y), 1); } }
    return B;
  }
  const isPara = s => !/^\s*(?:#{1,6}\s|>|\||```|(?:[-*+]|\d+[.)])\s)/.test(s) && !/^\|/m.test(s);
  // to: {at, in: among the words; otherwise before (d: -1) or after (d: 1) what is there}. o: what is written after it, al: the mark of its line. A figure takes its caption with it. -> where the picture is then
  function picMove(ta, x, to, o, al) {
    const v = ta.value, P = x.pic, own = !x.loose; let a, b, n, m = 0, glue = '';
    if (own) { const c = x.cap && !x.own ? x.cap : null; a = c ? Math.min(x.f, c[0]) : x.f; b = c ? Math.max(x.t, c[1]) : x.t; if (x.kind === 'tab') [a, b] = tabSpan(ta, x); n = /^\n{0,2}/.exec(v.slice(b))[0].length; m = n ? 0 : /\n{0,2}$/.exec(v.slice(0, a))[0].length; if (n && a && !/\n[ \t]*\n$/.test(v.slice(0, a))) { if (n === 2) { n = 0; m = 1; } else glue = '\n'; } /* the paragraphs around it stay apart */ } else { a = P.f; b = P.t; n = /\s/.test(v[a - 1] || ' ') && v[b] === ' ' ? 1 : 0; }
    const tx = !P && o?.side ? v.slice(x.f, x.t).replace(/^([^\n]*\n[^\n]*\|) *(?=\n|$)/, (_, s) => s + Notes.tblAside(o.side)) : v.slice(x.f, x.t);      // a table that goes to the other side
    let tok = P ? v.slice(P.f, P.at) + Notes.picMark(o || P.o) : '', piece = tok, off = 0;
    if (own) { const pre = v.slice(a, x.f), line = P ? (al != null ? (al ? `{${al}}` : '') : AL_MARK.exec(v.slice(x.f, x.t))?.[0] || '') + tok : tx; piece = pre + line + v.slice(x.t, b); off = pre.length + (P ? line.length - tok.length : 0); } else if (!to.in && al) { piece = `{${al}}` + tok; off = piece.length - tok.length; }
    if (to.at >= a - m && to.at <= b + n && (own || to.in)) { if (P && (o || al != null)) return own ? picWrite(ta, P, o || P.o, al) : picWrite(ta, P, o || P.o); if (!P && o?.side && tx !== v.slice(x.f, x.t)) { ta.user(ta.tabEdits(x.f, ta.tab(x.f).w, o.side)); return x.f; } return null; }
    if (to.in) { piece = tok; off = 0; if ((o || P.o).fl === 'in') { if (/[^\s(\u201c"'\[]/.test(v[to.at - 1] || ' ')) { piece = ' ' + piece; off = 1; } if (/[\p{L}\p{N}]/u.test(v[to.at] || ' ')) piece += ' '; } } else if (to.d < 0) piece += '\n\n'; else { piece = '\n\n' + piece; off += 2; }
    const del = {at: a - m, del: b + n - a + m, ins: glue}, ins = {at: to.at, del: 0, ins: piece}, f = to.at - (to.at > a ? del.del - glue.length : 0) + off; put(ta, to.at <= del.at ? [ins, del] : [del, ins], f + (P ? tok.length : 0));
    paintSideSoon(); autoSoon(0); tblTools(); if (x.cap) numSoon(true, 0); return f;
  }
  function picPlace(ta, x, k) {
    const P = x.pic, w0 = picPct(ta, P), o = {...P.o, fl: k === 'center' ? '' : k}; let f;
    if (k === 'in') { if (x.cap) return toast('A picture with a caption stays on its own. Remove the caption first to put it in a line of the text.', 'info', 6000); o.w = P.o.fl === 'in' ? w0 : Math.min(w0, 20); }
    else if (k !== 'center') o.w = P.o.fl === 'left' || P.o.fl === 'right' ? w0 : w0 > 60 ? 45 : P.o.fl === 'in' ? Math.max(30, w0) : w0;
    if (k === 'in' && !x.loose) {      // at the end of the paragraph before, or at the beginning of the one after
      const B = picBlocks(ta), i = B.findIndex(b => b.f <= x.f && x.f <= b.t), ok = b => b && isPara(ta.value.slice(b.f, b.t)) && !ta.things().some(y => y.f >= b.f && y.f <= b.t); if (ok(B[i - 1])) f = picMove(ta, x, {at: B[i - 1].t, in: true}, o); else if (ok(B[i + 1])) { const s = AL_MARK.exec(ta.value.slice(B[i + 1].f, B[i + 1].t))?.[0].length || 0; f = picMove(ta, x, {at: B[i + 1].f + s, in: true}, o); } else f = picWrite(ta, P, o, '');
      toast('Drag it to its place in the text.', 'info');
    } else if (k === 'center' && x.loose) { const b = picBlocks(ta).find(y => y.f <= P.f && P.f <= y.t); f = b && !P.bare ? picMove(ta, x, {at: b.t, d: 1}, o, 'center') : picWrite(ta, P, o, 'center'); }
    else f = picWrite(ta, P, o, P.bare ? (k === 'center' ? 'center' : '') : undefined);
    if (f == null) return objSoon(); picShow(ta, f);
  }
  /* dragging a picture: by itself, it goes between two paragraphs; at a side, next to the line under the mouse, on the side where the mouse is; in a line, between two words */
  function picDown(e) {
    const grip = e.target.closest?.('.dx-tgrip'), n = grip || e.target.closest?.('.dx-r-img'), ta = grip ? $('#dx-text', D.host) : n && inTx(n) ? theTx(n) : null; if (!ta?.rich || e.button || e.shiftKey || !D.can || !edMode() || ta.held()) return; e.preventDefault(); e.stopPropagation(); chipsOff(); closePop();
    if (ta.selectionStart !== ta.selectionEnd) ta.setSelectionRange(ta.selectionEnd, ta.selectionEnd); ta.focus({preventScroll: true});
    const pans = n.closest('.dx-r-pans'), at = grip ? gripP.f : ta.placeOf(pans || n), pic = pans || grip ? null : picAt(ta, at), th = grip ? ta.things().find(y => y.kind === 'tab' && y.f === at) : !pic || (pic.bare && pic.o.fl !== 'in') ? ta.things().find(y => y.kind === 'fig' && y.f <= at && at <= y.t) : null, x = th ? {...th, pic} : pic && {kind: 'fig', f: pic.ls, t: pic.le, cap: null, loose: true, pic}; if (!x) return;
    const tb = grip && ta.tab(x.f), fl = pic?.o.fl || (tb && atSide(tb.side) ? tb.side : ''), v0 = ta.value, r0 = (grip && ta.thingRect(x)) || n.getBoundingClientRect(), wd = r0.right - r0.left, hg = r0.bottom - r0.top; let on = false, ghost, line, B, spot = null, last = e, tick = 0;
    const show = (l, t, w, h, box) => { line.hidden = false; line.className = 'dx-mvl' + (box ? ' box' : ''); line.style.cssText = `left:${l}px;top:${t}px;width:${w}px;height:${h}px`; }, skip = p => { const a = ta.atomAt(p, p); return a ? a.f : p; };
    // over an empty panel, or near a side of another picture: it becomes a panel there
    const onPic = ev => {
      if (grip) return false;
      const o = document.elementsFromPoint(ev.clientX, ev.clientY).map(y => y.closest('.dx-slot, .dx-blank, .dx-crp, .dx-fit, .dx-r-img')).find(y => y && ta.contains(y)); if (!o || o === n || o.contains(n)) return false; const P = o.closest('.dx-r-pans'), at2 = ta.placeOf(P || o), y = figAt(ta, at2), q1 = !P && picAt(ta, at2); if (!y || (!P && (!q1.bare || q1.o.fl === 'in')) || (!P && pic && pic.f === q1.f)) return false; const mine = !!P && P === pans, r = o.getBoundingClientRect(); if (P && !mine && pans && y.f === x.f) return false;
      if (o.matches('.dx-slot, .dx-blank')) { spot = {pan: {at: y.f, slot: +o.dataset.slot}}; show(r.left, r.top, r.width, r.height, true); return true; }
      const pi = P ? +(o.dataset.pan ?? $('[data-pan]', o)?.dataset.pan) : 0, u = (ev.clientX - r.left) / r.width, w = (ev.clientY - r.top) / r.height, [k, s] = [[u, 'left'], [1 - u, 'right'], [w, 'up'], [1 - w, 'down']].sort((a, b) => a[0] - b[0])[0];
      if (k > .3) { if (!mine) return false; spot = {pan: {at: y.f, pan: pi, swap: true}}; show(r.left, r.top, r.width, r.height, true); return true; }
      spot = {pan: {at: y.f, pan: pi, side: s}}; show(s === 'right' ? r.right - r.width * .3 : r.left, s === 'down' ? r.bottom - r.height * .3 : r.top, s === 'left' || s === 'right' ? r.width * .3 : r.width, s === 'up' || s === 'down' ? r.height * .3 : r.height, true); return true;
    };
    const find = ev => {
      const R = ta.getBoundingClientRect(), cx = Math.min(R.right - 3, Math.max(R.left + 3, ev.clientX)), p = ta.posAt(cx, ev.clientY); spot = null; line.hidden = true;
      if (onPic(ev)) return; const s = ta.lineOf(p), txt = v0.slice(s.f, s.t);
      if (fl === 'in') { let q0 = skip(p); if (!txt.trim()) { const y = B.filter(z => isPara(v0.slice(z.f, z.t)) && !B.pics.some(w => w >= z.f && w <= z.t)), a = y.find(z => z.f > p), c = y.filter(z => z.t < p).pop(), k = a && (!c || a.f - p <= p - c.t) ? a.f : c?.t; if (k == null) return; q0 = k; }      // an empty line is not a place among the words: the nearest paragraph is
        const l0 = ta.lineOf(q0), s0 = v0.slice(l0.f, l0.t); q0 = Math.max(q0, l0.f + /^\s*(?:#{1,6}\s+|>\s?|(?:[-*+]|\d+[.)])\s+)?(?:\{(?:left|center|right|justify)\})?/.exec(s0)[0].length); if (/^<!--/.test(txt) || (/^\s*\|/.test(txt) && !ta.cell(q0)) || (q0 >= pic.f && q0 <= pic.t)) return; const c = ta.spot(q0); spot = {to: {at: q0, in: true}}; return show(c.left - 1, c.top, 3, c.bottom - c.top); }
      let b = B.find(y => y.f <= p && p <= y.t); if (!b) { const next = B.find(y => y.f > p), prev = B.filter(y => y.t < p).pop(); b = next && (!prev || ta.spot(next.f).top - ev.clientY < ev.clientY - ta.spot(prev.t).bottom) ? next : prev; } if (!b) return; const top = ta.spot(b.f).top, low = ta.spot(b.t).bottom;
      if (fl) {
        const side = tb && D.mode === 'suggest' ? fl : ev.clientX < (R.left + R.right) / 2 ? 'left' : 'right', o = tb ? {side} : {...pic.o, fl: side}, L = side === 'left' ? R.left : R.right - wd, mine = !x.loose && b.f <= x.f && x.f <= b.t; if (mine) { spot = {to: {at: x.f, d: -1}, o}; return show(L, ta.spot(x.f).top, wd, hg, true); }
        if (pic && !x.cap && isPara(v0.slice(b.f, b.t)) && !B.pics.some(y => y >= b.f && y <= b.t)) { const q0 = skip(ta.posAt(R.left + 3, ev.clientY)), c = ta.spot(q0); if (q0 > b.f && q0 < b.t && c.top > top + 4) { spot = {to: {at: q0, in: true}, o}; return show(L, c.top, r0.width, r0.height, true); } }
        spot = {to: {at: b.f, d: -1}, o}; return show(L, top, wd, hg, true);
      }
      if (b.f <= x.f && x.f <= b.t) return; const up = ev.clientY < (top + low) / 2; spot = {to: {at: up ? b.f : b.t, d: up ? -1 : 1}}; show(R.left, (up ? top - 8 : low + 5), R.width, 3);
    };
    const move = ev => { last = ev; if (!on) { if (Math.hypot(ev.clientX - e.clientX, ev.clientY - e.clientY) < 6) return; on = true; objOff(); capChipOff(); B = picBlocks(ta); B.pics = ta.things().map(y => y.f); document.body.classList.add('dx-moving'); ghost = document.createElement('div'); ghost.className = 'dx-mvg'; if (grip) { ghost.classList.add('tab'); ghost.textContent = (x.cap && Links.capOf(v0.slice(...x.cap), true)?.label) || 'Table'; gripOff(); } else ghost.innerHTML = `<img alt="" src="${esc((n.tagName === 'IMG' ? n : n.firstElementChild).src)}">`; line = document.createElement('div'); line.hidden = true; document.body.append(ghost, line); tick = setInterval(() => { const sc = scroller(), top = Math.max(0, $('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0), y = last.clientY, d = y < top + 40 ? y - top - 40 : y > innerHeight - 45 ? y - innerHeight + 45 : 0; if (d) { sc.scrollTop += Math.max(-24, Math.min(24, d / 2)); find(last); } }, 30); } ev.preventDefault(); ghost.style.left = ev.clientX + 12 + 'px'; ghost.style.top = ev.clientY + 12 + 'px'; find(ev); };
    const end = ok => { document.removeEventListener('mousemove', move, true); document.removeEventListener('mouseup', up, true); window.removeEventListener('keydown', esc_, true); clearInterval(tick); if (!on) { if (grip && ok) tabSelect(ta, x.f); return; } document.body.classList.remove('dx-moving'); ghost.remove(); line.remove(); const quiet = ev => { ev.stopPropagation(); ev.preventDefault(); }; window.addEventListener('click', quiet, {capture: true, once: true}); setTimeout(() => window.removeEventListener('click', quiet, true), 50);
      if (!ok || !spot || ta.value !== v0 || !ta.isConnected) return; if (spot.pan) return panDrop(ta, {x, i: pans ? +n.dataset.pan : null}, spot.pan); const f = picMove(ta, x, spot.to, spot.o); if (f != null && pic) picShow(ta, f); else if (f != null && grip) tabShow(ta, f); };
    const up = () => end(true), esc_ = ev => { if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); end(false); } }; document.addEventListener('mousemove', move, true); document.addEventListener('mouseup', up, true); window.addEventListener('keydown', esc_, true);
  }
  /* the handle at the corner of a table: it is dragged, because the cells are for writing. It shows with the mouse on the table, or while its tools are there */
  const gripP = {f: -1, off: 0};
  function gripOff() { clearTimeout(gripP.off); gripP.off = 0; gripP.f = -1; $('.dx-tgrip')?.remove(); }
  const gripSoon = () => { if (gripP.f >= 0 && !gripP.off) gripP.off = setTimeout(() => { gripP.off = 0; const ta = D.host && $('#dx-text', D.host), x = ta && objP.kind === 'tab' && objNow(ta); if (x) gripShow(ta, x); else gripOff(); }, 400); };
  function gripShow(ta, x) {
    clearTimeout(gripP.off); gripP.off = 0; const wr = $('.dx-richwrap', D.host), r = wr && D.can && edMode() && !ta.held() && ta.thingRect(x); if (!r) return gripOff(); let g = $('.dx-tgrip', wr);
    if (!g) { g = document.createElement('div'); g.className = 'dx-tgrip'; g.title = 'Drag to move the table, with its caption and its note. Click to select all of it'; g.addEventListener('mouseenter', () => { clearTimeout(gripP.off); gripP.off = 0; }); g.addEventListener('mouseleave', gripSoon); g.addEventListener('click', e => e.stopPropagation()); wr.appendChild(g); }
    gripP.f = x.f; const w = wr.getBoundingClientRect(); g.style.left = Math.max(-24, r.left - w.left - 23) + 'px'; g.style.top = r.top - w.top + 2 + 'px';
  }
  function tabShow(ta, f) { const x = ta.things().find(y => y.kind === 'tab' && y.f === f); if (!x) return objOff(); const c = ta.value.indexOf('|', f) + 2; ta.setSelectionRange(c, c); D.sel = selection(); objPop(ta, x); gripShow(ta, x); tblTools(); setTimeout(objSoon, 120); }
  function tabSelect(ta, f) {      // all its cells, with the styles for them in the place of its tools
    ta.focus({preventScroll: true}); if (!ta.selectTable(f)) return; D.sel = selection(); const x = ta.things().find(y => y.kind === 'tab' && y.f === f), r = x && ta.thingRect(x), b = ta.getBoundingClientRect(); objOff(); tblTools(); if (!r) return;
    const min = ($('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0) + 46; chipsOff(); selChips({x: r.left - b.left, y: Math.max(r.top, min) - b.top, w: 0, h: 0}, r.left);
  }
  function tableNote(ta, x) {      // the line under the table that begins with "Note." (links.js: NOTED)
    const v = ta.value, m = /^\n\s*\n?([^\n]+)/.exec(v.slice(x.t)), l = m && Notes.md(m[1]).replace(/<[^>]*>/g, ''); if (l && Links.NOTED.test(l)) { const p = x.t + m[0].length; ta.focus({preventScroll: true}); ta.setSelectionRange(p, p); return; }
    const s = '\n\n*Note.* ', post = /^\n\s*(\n|$)/.test(v.slice(x.t)) || x.t === v.length ? '' : '\n'; put(ta, [{at: x.t, del: 0, ins: s + post}], x.t + s.length); ta.focus({preventScroll: true}); paintSideSoon();
  }
  function objClick(e) {      // where one can write, with nothing selected
    const n = e.target.closest?.('.dx-r-tr, .dx-r-img, .dx-r-cap'), ta = n && inTx(n) ? theTx(n) : null; if (!ta?.rich || !D.can || !edMode() || ta.held() || ta.selectionStart !== ta.selectionEnd || e.target.closest('.dx-r-link, .dx-r-auto, .dx-r-cite')) return objOff();
    const pans = n.closest('.dx-r-pans'), p = ta.placeOf(pans || n), pic = n.matches('.dx-r-img') && !pans ? picAt(ta, p) : null, x = pic && !(pic.bare && !/^(in)$/.test(pic.o.fl)) ? {kind: 'fig', f: pic.ls, t: pic.le, cap: null, loose: true, pic} : ta.things().find(y => (y.f <= p && p <= y.t) || (y.cap && y.cap[0] <= p && p <= y.cap[1])); if (!x) return objOff();
    if (pic && x.kind === 'fig') x.pic = pic; if (pic ? ta.selectionStart !== pic.t : n.matches('.dx-r-img') && !(x.f <= ta.selectionStart && ta.selectionStart <= x.t)) { const c = pic ? pic.t : x.t; ta.setSelectionRange(c, c); D.sel = selection(); tblTools(); } const pan = n.dataset.pan != null ? +n.dataset.pan : null; if (objNow(ta)?.f === x.f && objP.kind === x.kind && objP.pan === pan && (!x.pic || objP.p === x.pic.f)) { objMark(); return objPlace(); } objPop(ta, x, pan);
  }
  // a picture or a table goes away with its caption
  function delThing(ta, x) {
    let num = null; if (x.cap && !x.own && numOn()) { const at = (hasTabs(D.R) ? curTab().s : 0) + x.cap[0], {M} = numGroups(D.R.F.text); for (const [k, l] of M) { const c = l.find(y => y.l === at); if (c && l.every((y, i) => y.n === i + 1)) num = {k, n: c.n}; } }
    const v = ta.value, line = v.slice(x.f, x.t), rest = x.kind === 'fig' && !x.own ? line.replace(/!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?/g, '').replace(/\{panels:[\w %]+\}/, '').replace(/^\s*\{(?:left|center|right|justify)\}\s*$/, '') : '', cap = x.cap && !x.own;
    if (rest.trim()) { const L = [...line.matchAll(/!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)(?:\{\d{1,3}%[^{}\n]{0,60}\})?/g)]; put(ta, L.map(m => ({at: x.f + m.index, del: m[0].length, ins: ''})), x.f + L[0].index); }
    else { const a = cap ? Math.min(x.f, x.cap[0]) : x.f, b = cap ? Math.max(x.t, x.cap[1]) : x.t, n = /^\n{0,2}/.exec(v.slice(b))[0].length, m = n ? 0 : /\n{0,2}$/.exec(v.slice(0, a))[0].length; put(ta, [{at: a - m, del: b + n - a + m, ins: ''}], a - m); }
    const r = num && cap ? renumber([num.k], {all: true, gone: [num]}) : null; if (r) numKeep();
    paintSideSoon(); autoSoon(0); tblTools(); toast(`${x.kind === 'tab' ? 'Table' : 'Picture'} deleted${cap ? ' with its caption' : ''}. ${r?.caps ? 'Those after it are renumbered. ' : ''}${r?.lost ? `${r.lost} mention${r.lost === 1 ? '' : 's'} of it in the text ${r.lost === 1 ? 'is' : 'are'} now “?”. ` : ''}${MOD}+Z brings it back.`, 'info', r?.lost ? 9000 : 4500);
  }
  // the caption that is there, in the form: its name, its title (what is in bold, or the first sentence) and the rest
  function editCaption(ta, x) {
    const [a, b] = x.cap, raw = ta.value.slice(a, b), al = /^\s*\{(?:left|center|right|justify)\}\s*/.exec(raw)?.[0] || '', s = raw.slice(al.length), h = /^\*\*((?:(?!\*\*).)+)\*\*\s*(.*)$/.exec(s), c = Links.capOf(raw, true);
    if (!c || x.own || /^#/.test(s)) { ta.focus({preventScroll: true}); ta.setSelectionRange(b, b); D.sel = selection(); return; }
    let title, more, bold = ''; const sep = /^\s*[.:|]/.exec(s.replace(/\*\*/g, '').slice(s.replace(/\*\*/g, '').indexOf(c.label) + c.label.length))?.[0].trim() || '.', cut = t => { const k = t.indexOf(c.label); return k < 0 ? t : t.slice(k + c.label.length).replace(/^[\s.:|)\u2013\u2014\-]+/, ''); };
    if (h && Links.capOf(h[1] + (/[.:]\s*$/.test(h[1]) ? '' : '.'), true)) { title = cut(h[1]); more = h[2]; bold = title ? 'all' : 'label'; if (!title) { const m = /^(.+?[.?!])\s+(?=[\p{Lu}(\d])/u.exec(more); title = m ? m[1] : more; more = m ? more.slice(m[0].length) : ''; } }
    else { const t = cut(s.replace(/^\*\*([^*]*)\*\*/, '$1')), m = /^(.+?[.?!])\s+(?=[\p{Lu}(\d])/u.exec(t); title = m ? m[1] : t; more = m ? t.slice(m[0].length) : ''; }
    capForm(ta, x, {keep: ta.selectionStart, edit: {a, b, al, key: c.key, bold, sep, label: c.label, title: title.replace(/\.$/, ''), more}});
  }
  // the button "Add caption": over a table or under a picture that has none, when the mouse or the cursor is on it
  const chipC = {x: null, off: 0};
  function capChipOff() { clearTimeout(chipC.off); chipC.off = 0; chipC.x = null; $('.dx-capb')?.remove(); }
  function capChip(ta, x) {
    if (!x || x.cap || ta.held() || objP.kind || !D.can || !edMode()) { if (chipC.x && !chipC.off) chipC.off = setTimeout(capChipOff, 500); return; }
    clearTimeout(chipC.off); chipC.off = 0; const r = ta.thingRect(x), wr = $('.dx-richwrap', D.host); if (!r || !wr) return; let b = $('.dx-capb', wr);
    if (!b) { b = document.createElement('button'); b.className = 'dx-capb'; b.type = 'button'; b.addEventListener('mousedown', e => { e.preventDefault(); e.stopPropagation(); }); b.addEventListener('mouseenter', () => { clearTimeout(chipC.off); chipC.off = 0; }); b.addEventListener('mouseleave', () => capSoon()); b.addEventListener('click', e => { e.stopPropagation(); const t = $('#dx-text', D.host), y = chipC.x && t?.rich && t.things().find(z => z.kind === chipC.x.kind && z.f === chipC.x.f); capChipOff(); if (y) capForm(t, y, {keep: thingNow(t) ? t.selectionStart : null}); }); wr.appendChild(b); }
    chipC.x = x; const h = '+ Add caption'; if (b.textContent !== h) b.textContent = h; const w = wr.getBoundingClientRect(); b.style.left = r.left - w.left + 'px'; b.style.top = (x.kind === 'tab' ? r.top - w.top - b.offsetHeight - 2 : r.bottom - w.top + 3) + 'px';
  }
  let capT = 0; function capSoon() { clearTimeout(capT); capT = setTimeout(() => { const ta = D.host && $('#dx-text', D.host); if (ta?.rich && D.R) capChip(ta, thingNow(ta)); }, 60); }
  function capHover(e) {
    if (e.buttons) return; const n = e.target.closest?.('.dx-r-tr, .dx-r-img'), ta = n && inTx(n) ? theTx(n) : null; if (!ta?.rich) { if (!e.target.closest?.('.dx-tgrip')) gripSoon(); if (chipC.x && !e.target.closest?.('.dx-capb')) capSoon(); return; }
    const p = ta.placeOf(n.closest('.dx-r-pans') || n), x = ta.things().find(y => y.f <= p && p <= y.t); if (x?.kind === 'tab') gripShow(ta, x); else gripSoon(); if (x && !x.cap) capChip(ta, x); else if (chipC.x) capSoon();
  }
  const TABLE = '| Column 1 | Column 2 | Column 3 |\n|----------|----------|----------|\n|          |          |          |\n|          |          |          |';
  /* a name that is being typed: "Table 2", "Fig"… The ones of the document are suggested, and one that is not there yet can be made at once. Nothing is chosen until ↓ or Tab: Enter stays Enter */
  function refPopup(ta) {
    const c = ta.selectionStart, v = ta.value, ls = v.lastIndexOf('\n', c - 1) + 1, T = Links.typing(v.slice(Math.max(ls, c - 60), c)); if (!T || !ta.rich || /^[\p{L}\p{N}]/u.test(v.slice(c, c + 1)) || /^#/.test(v.slice(ls, ls + 1)) || ta.pairAt(c, 'link') || ta.pairAt(c, 'code')) return closePop();
    const start = Math.max(ls, c - 60) + T.at, lead = !v.slice(ls, start).replace(/[*\s{}a-z]/g, ''), x = lead && ta.things().find(y => y.cap && y.cap[0] <= c && c <= y.cap[1]); if (x) return closePop();      // it is a caption
    const I = ixNow(), abbr = /^tabs?$/i.test(T.word); if (T.num && I.ids.has(T.key) && !abbr) return closePop();      // already a link by itself
    const num = id => { const n = id.slice(4); return /^(s?\d|a\d)/.test(n) ? n.replace(/^[a-z]/, y => y.toUpperCase()).replace('-', '.') : ''; }, off = D.R.lay?.lnk === 'off';
    const pick = y => { const n = num(y.id), w = n ? `${abbr ? T.word + '.' : T.word} ${n}` : y.label, s = off ? `[${w}](#${y.id})` : w; put(ta, [{at: start, del: c - start, ins: s}], start + s.length); autoSoon(0); };
    const items = I[T.kind].filter(y => T.num ? y.id === T.key || (y.id.startsWith(T.key) && !/s?\d*-/.test(y.id.slice(T.key.length))) : !T.supp || !/^\w+-\d/.test(y.id)).slice(0, 7).map(y => ({cite: y.label, title: y.text, run: () => pick(y)}));
    if (!(T.num && I.ids.has(T.key)) && !ta.cell(c)) {
      const name = T.num ? `${T.supp ? T.supp + ' ' : ''}${T.kind === 'fig' ? 'Figure' : 'Table'} ${T.num}` : nextLabel(T.kind, T.supp), n = /(\S+)$/.exec(name)[1];
      items.push({cite: T.kind === 'fig' ? '+ Add the picture' : '+ Create the table', title: `${name}, under this paragraph`, run: () => {
        let to = c; if (!T.num) { const s = `${T.supp ? T.supp + ' ' : ''}${abbr ? T.word + '.' : T.word} ${n}`; put(ta, [{at: start, del: c - start, ins: s}], start + s.length); to = start + s.length; }
        if (T.kind === 'fig') return pickImage({label: name, keep: to}); const w = ta.value; let e = w.indexOf('\n', to); while (e >= 0 && w.slice(e + 1).split('\n', 1)[0].trim() && !/^(#|<!--)/.test(w.slice(e + 1))) e = w.indexOf('\n', e + 1); if (e < 0) e = w.length;
        const pre = '\n\n', post = /^\n[ \t]*(\n|$)/.test(w.slice(e)) || e === w.length ? '' : '\n'; put(ta, [{at: e, del: 0, ins: pre + TABLE + post}], to); paintSideSoon(); const y = ta.things().find(z => z.f === e + 2); if (y) capForm(ta, y, {label: name, keep: to, auto: true});
      }});
      if (T.kind === 'fig') items.push({cite: '+ Draw a diagram', title: `${name}, under this paragraph`, run: () => { let to = c; if (!T.num) { const s = `${T.supp ? T.supp + ' ' : ''}${T.word} ${n}`; put(ta, [{at: start, del: c - start, ins: s}], start + s.length); to = start + s.length; } newDiagram({label: name, keep: to}); }});
    }
    if (!items.length) return closePop(); D.pop = {items, sel: -1, ...caretXY(ta, c)}; drawPop();
  }
  // a click on a link of the document in Preview: to its place, also in another tab
  async function followLink(a) {
    const id = decodeURIComponent(a.getAttribute('href').slice(1)), pg = $('#dx-page', D.host), find = () => pg.querySelector('.dx-prev #' + CSS.escape(id)) || $('#dx-page', D.host)?.querySelector('.dx-prev #' + CSS.escape(id)); let e = find();
    if (!e) { const k = D.linkIx?.at.get(id.slice(Links.ID.length)), T = D.R.tabs || [], t = T[k >= 0 ? k : T.length - 1]; if (!t) return; selectTab(t.key); await new Promise(r => setTimeout(r, 250)); e = find(); }
    if (!e) return; const sc = scroller(); sc.scrollTop += e.getBoundingClientRect().top - scTop(sc) - ($('#dx-stick', D.host)?.offsetHeight || 0) - 40; e.classList.add('dx-here'); setTimeout(() => e.classList.remove('dx-here'), 1600);
  }
  const ASPECT = new Map(); Notes.panel.aspect = id => ASPECT.get(id);
  const imgAt = ta => { const v = ta.value, p = ta.selectionStart, ls = v.lastIndexOf('\n', p - 1) + 1, le = v.indexOf('\n', p), m = [...v.slice(ls, le < 0 ? v.length : le).matchAll(/!\[[^\]\n]*\]\(img:[0-9a-f]{16}\)(\{\d{1,3}%[^{}\n]{0,60}\})?/g)], x = m.find(y => p - ls >= y.index && p - ls <= y.index + y[0].length) || m[0]; return x ? {at: ls + x.index + x[0].length - (x[1] || '').length, old: x[1] || '', from: ls + x.index, id: /img:(\w+)/.exec(x[0])[1]} : null; };
  function imgWidth(w) {
    const ta = $('#dx-text', D.host), x = ta && D.can && imgAt(ta); if (!x) return;
    { const v = ta.value, f = v.lastIndexOf('\n', x.from - 1) + 1, e = v.indexOf('\n', x.from), p = panRead(ta, {f, t: e < 0 ? v.length : e}); if (isPan(p)) { p.w = w === 100 ? 0 : Math.max(20, w) * !!w; return panWrite(ta, p); } }
    if (!w && isDg(x.id)) return void fetch(`${base()}/${q(D.id)}/images/${x.id}`).then(r => r.arrayBuffer()).then(b => { const d = Diagram.read(b), y = d && ta.isConnected && imgAt(ta); if (y?.id === x.id) imgWidth(Diagram.percent(Diagram.svg(d).w)); }).catch(() => {});      // it is saved larger than it is, to be sharp
    const y = picAt(ta, x.from), o = {...y.o}; o.w = w; if (!w && (o.fl || o.crop)) { const n = ta.rich && ta.picNode(y.f), g = n && (n.tagName === 'IMG' ? n : n.firstElementChild); o.w = g?.naturalWidth ? Math.max(1, Math.min(100, Math.round(g.naturalWidth * (o.crop ? o.crop[2] / 100 : 1) / lineOfPic(n).css * 100))) : 40; }
    picWrite(ta, y, o); tblTools();
  }
  const FONTS = Notes.FONTS;
  // the page of a document that has a layout of its own (a grant proposal uses the funder's: sheetFormat)
  const gapOf = L => L.gap || (sheetFormat() ? 's' : '');      // the space around pictures and tables; in a funder's format it is smaller, for the limit of pages
  function layFormat() {
    const L = D.R?.lay || {}, [w, h] = L.paper === 'letter' ? [215.9, 279.4] : [210, 297], m = L.margin || 25;
    return {w, h, t: m, r: m, b: m, l: m, pt: L.pt || 12, font: FONTS[L.font] || "Georgia, 'Times New Roman', serif", sp: L.spacing || 0};
  }
  let layWait = 0, laySave = Promise.resolve();
  function setLay(lay) {
    const id = D.id, url = `${base()}/${q(id)}`, was = D.R.lay || {}, show = () => { if (D.mode === 'preview') paintPage(); else tblTools(); pagesSoon(); };
    D.R.lay = lay; layWait++; show();      // seen at once: the next choice begins from this one, also while it is being saved
    laySave = laySave.then(async () => {      // one after the other, so the last choice is the one that stays
      try { await api(url, {method: 'PUT', body: {lay}}); }
      catch (err) { toast(err.message, 'error'); if (D.id === id && D.R && D.R.lay === lay) { D.R.lay = was; show(); } }
      finally { layWait--; }
    });
  }
  function layoutMenu(btn) {      // each choice is saved at once
    const G = !!sheetFormat(), L0 = D.R.lay || {};
    const row = (k, l, opts, dflt, dis = G) => `<label for="ly-${k}">${l}</label><select class="input" id="ly-${k}" data-ly="${k}" ${dis ? 'disabled' : ''}><option value="">${dflt}</option>${opts.map(([v, t]) => `<option value="${v}" ${String(L0[k] ?? '') === String(v) ? 'selected' : ''}>${t}</option>`).join('')}</select>`;
    const pop = popOpen(btn, 'dx-lypop', 'Layout of the document', `<div class="dx-row"><b>Layout</b><span class="grow"></span><small class="muted">Whole document, for everyone in it</small></div>
      <div class="ly-g">${row('ttl', 'Title', [['center', 'Centred']], 'Left')}${row('hd', 'Headings', [['line', 'Line under main ones'], ['blue', 'Blue'], ['sm', 'Small']], 'Default')}${row('psp', 'Paragraph gap', [['no', 'None'], ['s', 'Small'], ['l', 'Large']], 'Default (one line)')}${row('tbl', 'Tables', [['zebra', 'Every other row in grey'], ['grid', 'Grid, all the lines']], 'Few thin lines')}${row('font', 'Font', Object.keys(FONTS).map(f => [f, f]), 'Default')}${row('pt', 'Size', [9, 10, 11, 12, 13, 14].map(x => [x, x + ' pt']), 'Default (12 pt)')}${row('spacing', 'Line spacing', [[1, 'Single'], [1.15, '1.15'], [1.5, '1.5'], [2, 'Double']], 'Default')}${row('margin', 'Margins', [[15, 'Narrow (1.5 cm)'], [20, 'Medium (2 cm)'], [25, 'Normal (2.5 cm)'], [30, 'Wide (3 cm)']], 'Default (2.5 cm)')}${row('paper', 'Paper', [['A4', 'A4'], ['letter', 'US Letter']], 'Default (A4)')}
      ${row('pnum', 'Page numbers', [['br', 'Bottom right'], ['tc', 'Top centre'], ['tr', 'Top right'], ['none', 'None']], 'Bottom centre', false)}${row('lnum', 'Line numbers', [['all', 'Every line'], ['all5', 'Every 5 lines'], ['page', 'Every line, from 1 on each page'], ['page5', 'Every 5 lines, from 1 on each page']], 'None', false)}${row('lnk', 'Links', [['plain', 'Color of the text'], ['off', 'Only the ones I add']], 'Blue', false)}${row('cap', 'Captions', [['band', 'Small, on a grey band'], ['text', 'As the text']], 'Small and grey')}${row('gap', 'Figure/table gap', [['no', 'None added'], ['l', 'Large'], ['xl', 'Very large']], G ? 'Default (small)' : 'Default (a bit more)', false)}</div>
      <label class="ly-c" title="Figures and tables stay numbered in the order of the text, and “Fig. 2” in the text follows"><input type="checkbox" data-ly="ren" data-off="off" ${L0.ren === 'off' ? '' : 'checked'}><span>Renumber figures and tables by themselves</span></label>
      <label class="ly-c"><input type="checkbox" data-ly="ptot" ${L0.ptot ? 'checked' : ''}><span>Total next to the page number (1 / 12)</span></label>
      <label class="ly-c" ${hasTabs(D.R) ? '' : 'hidden'}><input type="checkbox" data-ly="ptab" ${L0.ptab ? 'checked' : ''}><span>Page numbers from 1 in each tab</span></label>
      <label class="ly-c"><input type="checkbox" data-ly="align" ${L0.align ? 'checked' : ''}><span>Justified text</span></label>
      <label class="ly-c"><input type="checkbox" data-ly="indent" ${L0.indent ? 'checked' : ''}><span>Indent the first line of paragraphs</span></label>
      <p class="muted small">${isGrant() ? 'In the funder’s page format, only the numbers, justified text and the indent count: the rest is set by the funder.' : 'Title, headings, tables, paragraph gap, size, margins, paper and numbers show in Preview, Word and PDF.'}</p>`, {keep: true, dialog: true});
    if (!pop) return;
    pop.addEventListener('change', e => {
      if (!e.target.dataset.ly) return; const lay = {};
      pop.querySelectorAll('[data-ly]').forEach(x => { const k = x.dataset.ly, v = x.dataset.off ? (x.checked ? '' : x.dataset.off) : x.type === 'checkbox' ? x.checked : x.value; if (v) lay[k] = k === 'align' ? 'justify' : /^(pt|spacing|margin)$/.test(k) ? +v : v; });
      setLay(lay);
    });
  }
  /* ---- bold, italic, underline, strikethrough, colors: marks around the selected text, line by line (a mark never runs over a line, a heading's # or a table cell) */
  const INL = {bold: ['**', '**'], italic: ['*', '*'], under: ['<u>', '</u>'], sup: ['<sup>', '</sup>'], sub: ['<sub>', '</sub>'], strike: ['~~', '~~'], code: ['`', '`']};
  const LAYERS = [['under', /<u>$/, /^<\/u>/, /^<u>/, /<\/u>$/], ['sup', /<sup>$/, /^<\/sup>/, /^<sup>/, /<\/sup>$/], ['sub', /<sub>$/, /^<\/sub>/, /^<sub>/, /<\/sub>$/], ['strike', /~~$/, /^~~/, /^~~/, /~~$/], ['code', /`$/, /^`/, /^`/, /`$/],
    ['hl', /==(?:\{(?:yellow|green|blue|pink|orange)\})?$/, /^==/, /^==(?:\{(?:yellow|green|blue|pink|orange)\})?/, /==$/],
    ['tc', /\{(?:red|orange|green|blue|purple|grey|gray)\}$/, /^\{\/\}/, /^\{(?:red|orange|green|blue|purple|grey|gray)\}/, /\{\/\}$/],
    ['sz', /\{[\d.]+pt\}$/, /^\{\/pt\}/, /^\{[\d.]+pt\}/, /\{\/pt\}$/],
    ['fn', /\{font:[\w ]+\}$/, /^\{\/font\}/, /^\{font:[\w ]+\}/, /\{\/font\}$/],
    ['bx', /\{box:[\w ]+\}$/, /^\{\/box\}/, /^\{box:[\w ]+\}/, /\{\/box\}$/]];
  // the marks around (or at the ends of) one piece of a line: [{k, a: [from, to], b: [from, to]}]
  function layersOf(v, s, e) {
    const ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', e) < 0 ? v.length : v.indexOf('\n', e), out = [];
    const odd = (o, tok) => { const t = v.slice(ls, o).replace(/^\s*[-*+]\s/, '  '); return (tok[0] === '*' ? (t.match(/\*+/g) || []).filter(x => x.length === 3 || x.length === tok.length).length : t.split(tok).length - 1) % 2 === 1; };
    const stars = (n, inner, oe, cs) => {      // n stars next to the text: 1 italic, 2 bold, 3 both (the italic ones inside)
      if (n !== 2) out.push({k: 'italic', a: inner ? [oe - 1, oe] : [oe - 1, oe], b: [cs, cs + 1]});
      if (n >= 2) { const d = n === 3 ? 1 : 0; out.push({k: 'bold', a: [oe - d - 2, oe - d], b: [cs + d, cs + d + 2]}); }
    };
    let a = s, b = e;
    for (let go = true; go;) {      // inside the selection: the marks were selected too
      go = false; const t = v.slice(a, b), x = /^\*+/.exec(t)?.[0].length || 0, y = /\*+$/.exec(t)?.[0].length || 0, n = Math.min(3, x, y);
      if (n && t.length > 2 * n && !t.slice(n, -n).includes(n === 1 ? '*' : '**')) { stars(n, true, a + n, b - n); a += n; b -= n; go = true; continue; }
      for (const [k, , , o, c] of LAYERS) { const p = o.exec(t)?.[0], q2 = c.exec(t)?.[0]; if (p && q2 && t.length > p.length + q2.length && !t.slice(p.length, -q2.length).includes(q2)) { out.push({k, a: [a, a + p.length], b: [b - q2.length, b]}); a += p.length; b -= q2.length; go = true; break; } }
    }
    const inner = [a, b]; a = s; b = e;
    for (let go = true; go;) {      // around it
      go = false; const L = v.slice(Math.max(ls, a - 30), a), Rt = v.slice(b, Math.min(le, b + 12)), x = /\*+$/.exec(L)?.[0].length || 0, y = /^\*+/.exec(Rt)?.[0].length || 0, n = Math.min(3, x, y);
      if (n && odd(a, '*'.repeat(n === 3 ? 2 : n))) { stars(n, false, a, b); a -= n; b += n; go = true; continue; }
      for (const [k, o, c] of LAYERS) { const p = o.exec(L)?.[0], q2 = c.exec(Rt)?.[0]; if (p && q2 && (k === 'tc' || k === 'sz' || k === 'fn' || k === 'bx' || k === 'under' || k === 'sup' || k === 'sub' || odd(a, q2))) { out.push({k, a: [a - p.length, a], b: [b, b + q2.length]}); a -= p.length; b += q2.length; go = true; break; } }
    }
    return {L: out, inner};
  }
  function pieces(v, s, e) {      // the selected text of each line, without the marks that start the line, spaces at the ends, table bars
    const out = []; let o = 0;
    for (const t of v.split('\n')) {
      const ls = o, le = o + t.length; o = le + 1; if (le <= s || ls >= e || !t.trim() || /^<!--.*-->\s*$/.test(t)) continue;
      const row = /^\s*\|/.test(t); if (row && /^[\s|:-]+$/.test(t)) continue;
      const pre = row ? 0 : /^(#{1,6}\s+|\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+|\{list:\w+\}[ \t]*)?|>\s?)?(\s*\{(?:left|center|right|justify)\}(?: (?![ \t]))?)?/.exec(t)[0].length;
      const a = Math.max(s, ls + pre), b = Math.min(e, le); if (a >= b) continue;
      let p = a; for (const c of row ? v.slice(a, b).split(/(?<!\\)\|/) : [v.slice(a, b)]) { const x = p + c.length - c.trimStart().length, y = p + c.trimEnd().length; if (y > x && !(row && (Notes.isUp(c) || Notes.isLeft(c)))) out.push([x, y]); p += c.length + 1; }
    }
    if (out.length > 1) {      // a selection over several lines may begin right after an opening mark or end right before a closing one: take the whole mark
      const f = out[0], l = out[out.length - 1], L = v.slice(v.lastIndexOf('\n', f[0] - 1) + 1, f[0]), Rt = v.slice(l[1], v.indexOf('\n', l[1]) < 0 ? v.length : v.indexOf('\n', l[1])), M = '(?:\\*+|<(?:u|su[bp])>|~~|`|==(?:\\{\\w+\\})?|\\{(?:red|orange|green|blue|purple|grey|gray|[\\d.]+pt|(?:font|box):[\\w ]+)\\})+';
      const m1 = new RegExp('(?:^|[^\\w*~=`>}])(' + M + ')$').exec(L), m2 = /^((?:\*+|<\/(?:u|su[bp])>|~~|`|==|\{\/(?:pt|font|box)?\})+)(?!\w)/.exec(Rt);
      if (m1 && !/^\s*\*$/.test(L)) f[0] -= m1[1].length; if (m2) l[1] += m2[1].length;
    }
    return out;
  }
  const inlineState = ta => { if (ta.rich) { const P = pieces(ta.value, ta.selectionStart, ta.selectionEnd); return k => ta.covered(P, k); } const P = pieces(ta.value, ta.selectionStart, ta.selectionEnd).map(([a, b]) => new Set(layersOf(ta.value, a, b).L.map(l => l.k))); return k => P.length > 0 && P.every(x => x.has(k)); };
  // kind: a key of INL, 'hl', 'tc', 'sz' or 'fn' (with the opening and closing marks; 'none': take it away), or 'clear' (every mark goes)
  function inlineMark(kind, open, close) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    if (ta.rich && kind !== 'code') return richStyle(ta, kind, open);
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, P = pieces(v, s, e), on = open === 'none' || (open === undefined && kind !== 'clear' && inlineState(ta)(kind)), ed = [];
    if (open === undefined && INL[kind]) [open, close] = INL[kind];
    for (const [a, b] of P) {
      const {L, inner} = layersOf(v, a, b), mine = L.filter(l => kind === 'clear' || l.k === kind);
      if (on || kind === 'clear') { for (const l of mine) ed.push({at: l.a[0], del: l.a[1] - l.a[0], ins: ''}, {at: l.b[0], del: l.b[1] - l.b[0], ins: '', end: 1}); continue; }
      if (mine.length) { if (kind === 'hl' || kind === 'tc' || kind === 'sz' || kind === 'fn' || kind === 'bx') ed.push({at: mine[0].a[0], del: mine[0].a[1] - mine[0].a[0], ins: open === '==' && v[mine[0].a[1]] === '{' ? '=={yellow}' : open}); continue; }
      let [x, y] = kind === 'code' ? inner : [a, b], op = open;
      // =={green} is a green highlight: a text color goes outside a plain ==, and a plain == before a colored text says {yellow}
      if (kind === 'tc') { const h = L.find(l => l.k === 'hl' && l.a[1] === x); if (h && h.a[1] - h.a[0] === 2) { x = h.a[0]; y = h.b[1]; } }
      if (kind === 'hl' && op === '==' && v[x] === '{') op = '=={yellow}';
      ed.push({at: x, del: 0, ins: op}, {at: y, del: 0, ins: close, end: 1});
    }
    if (!ed.length) return;
    ed.sort((p, q2) => p.at - q2.at || (q2.end || 0) - (p.end || 0));
    const move = (p, end) => { let d = 0; for (const x of ed) { if (x.at > p || (end && x.at === p && !x.del)) break; d += (x.end && x.at >= p ? 0 : x.ins.length) - Math.min(x.del, p - x.at); } return p + d; };
    const s2 = move(s, false), e2 = move(e, true);
    put(ta, ed, s2, Math.max(s2, e2)); paintSideSoon();
  }
  function richStyle(ta, kind, open, size) {      // the same with the marks hidden: only what is selected changes, whatever it is part of. size: for 'sz', the new size of a piece from the one it has (sizeEdits)
    const color = open === 'none' ? 'none' : open ? (/\{(?:font:|box:)?([\w ]+)\}/.exec(open)?.[1] || (kind === 'hl' ? 'yellow' : '')) : '', h = D.hist.undo.length, other = {sup: 'sub', sub: 'sup'}[kind]; let n = 0;
    for (const k of kind === 'clear' ? ['bold', 'italic', 'under', 'strike', 'sup', 'sub', 'hl', 'tc', 'sz', 'fn', 'bx'] : other && ta.covered(pieces(ta.value, ta.selectionStart, ta.selectionEnd), other) ? [other, kind] : [kind]) {
      const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, P = pieces(v, s, e); if (!P.length) return;
      const off = kind === 'clear' || k === other || color === 'none' || (!open && ta.covered(P, k)), ed = size ? sizeEdits(ta, P, size) : ta.restyle(P, k, color, off); if (!ed.length) { if (kind !== 'clear' && !size && !off) toast('This style can’t be given to just that part. Select whole words.', 'info'); continue; }
      const move = (p, end) => { let d = 0; for (const x of ed) { if (x.at > p || (end && x.at === p && !x.del)) break; d += x.ins.length - Math.min(x.del, p - x.at); } return p + d; };
      const s2 = move(s, false), e2 = move(e, true); n++; put(ta, ed, s2, Math.max(s2, e2), 'input.box.style');
    }
    if (n > 1 && D.mode === 'write') { const u = D.hist.undo, g = u.splice(u.length - n, n); u.push({t: 0, e: g.flatMap(x => x.e)}); }      // one step of Undo
    if (n) { paintMirror(); paintSideSoon(); } ta.focus({preventScroll: true}); D.sel = selection(); tblTools();
  }
  function wrap(kind) {
    { const t0 = $('#dx-text', D.host); if (t0 && D.can && INL[kind] && t0.selectionEnd > t0.selectionStart) return inlineMark(kind); }
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    if (kind === 'link') return linkDialog();
    if (kind === 'math') return formula();
    if (ta.rich && ta.selectionStart === ta.selectionEnd && INL[kind]) {      // nothing selected, as in Word: at the end of a bold piece go on without bold, inside a word the whole word
      const p = ta.selectionStart, x = ta.pairAt(p, kind), v0 = ta.value;
      if (x && p === x.end && !x.both) { ta.setSelectionRange(x.to, x.to); ta.focus(); D.sel = selection(); return tblTools(); }
      const a = p - /[\p{L}\p{N}_'’-]*$/u.exec(v0.slice(Math.max(0, p - 60), p))[0].length, b = p + /^[\p{L}\p{N}_'’-]*/u.exec(v0.slice(p, p + 60))[0].length;
      if (x || (a < p && b > p && !/^su/.test(kind))) {
        const from = x ? x.start : a, to = x ? x.end : b, L0 = v0.length; ta.setSelectionRange(from, to); inlineMark(kind);
        const c = Math.max(0, p + (ta.selectionStart - from)); if (ta.value.length !== L0) ta.setSelectionRange(c, c); D.sel = selection(); return tblTools();
      }
    }
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, sel = v.slice(s, e);
    let out, from = s, to = e;
    const lineStart = v.lastIndexOf('\n', s - 1) + 1;
    const prefixLine = p => { const L = v.slice(lineStart, e).split('\n').map(l => p(l)).join('\n'); out = v.slice(0, lineStart) + L + v.slice(e); to = lineStart + L.length; from = lineStart; };
    if (/^(h\d|quote|table)$/.test(kind) && ta.rich && ta.cell(s)) return toast('Titles, lists and other tables don’t go inside a table.', 'info');
    switch (kind) {
      case 'bold': out = v.slice(0, s) + '**' + (sel || 'bold text') + '**' + v.slice(e); from = s + 2; to = from + (sel || 'bold text').length; break;
      case 'italic': out = v.slice(0, s) + '*' + (sel || 'italic text') + '*' + v.slice(e); from = s + 1; to = from + (sel || 'italic text').length; break;
      case 'under': out = v.slice(0, s) + '<u>underlined text</u>' + v.slice(e); from = s + 3; to = from + 15; break;
      case 'sup': case 'sub': out = v.slice(0, s) + `<${kind}>2</${kind}>` + v.slice(e); from = s + 5; to = from + 1; break;
      case 'strike': out = v.slice(0, s) + '~~struck text~~' + v.slice(e); from = s + 2; to = from + 11; break;
      case 'code': out = v.slice(0, s) + '`' + (sel || 'code') + '`' + v.slice(e); from = s + 1; to = from + (sel || 'code').length; break;
      case 'h0': prefixLine(l => l.replace(/^(#{1,6}\s+|>\s?)/, '')); break;
      case 'h1': case 'h2': case 'h3': case 'h4': { const h = '#'.repeat(+kind[1]) + ' '; const all = v.slice(lineStart, e).split('\n').every(l => l.startsWith(h)); prefixLine(l => (all ? '' : h) + l.replace(/^#{1,6}\s+/, '')); break; }      // the same button again: normal text
      case 'table': { const T = TABLE; const pre = s && v[s - 1] !== '\n' ? '\n\n' : s && v[s - 2] !== '\n' ? '\n' : '', post = v[e] === '\n' ? '\n' : '\n\n'; out = v.slice(0, s) + pre + T + post + v.slice(e); from = s + pre.length + 2; to = from + 8; break; }
      case 'quote': prefixLine(l => l.startsWith('> ') ? l.slice(2) : '> ' + l); break;
      default: return;
    }
    if (ta.rich && s === e && /^(h\d|quote)$/.test(kind)) { const le = v.indexOf('\n', e) < 0 ? v.length : v.indexOf('\n', e), left = le - s; from = to = Math.max(lineStart, (out.indexOf('\n', lineStart) < 0 ? out.length : out.indexOf('\n', lineStart)) - left); }      // the cursor stays where it was
    setText(ta, out, from, to); paintSide(); tblTools();
    if (kind === 'table' && ta.rich) { const x = thingNow(ta, 'tab'); if (x) capForm(ta, x, {keep: from, sel: to - from, auto: true}); }
  }
  /* ---- lists. An item: its level, its type as in LISTS ("ol:i:."; 'task' with a box), its number, the length of what comes before the text */
  function listItem(l) {
    const m = /^([ \t]*)([-*+]|(\d{1,9})([.)]))[ \t]+(?:(\[[ xX]\])(?:[ \t]+|$)|\{list:(\w+)\}[ \t]*)?/.exec(l); if (!m) return null;
    const ol = m[3] != null, sty = (ol ? Notes.NUMS : Notes.BULLETS)[m[6]] ? m[6] : '';
    return {ws: m[1], lvl: m[1].replace(/\t/g, '  ').length >> 1, type: m[5] ? 'task' : ol ? `ol:${sty}:${m[4]}` : `ul:${sty}:`, n: ol ? +m[3] : 0, len: m[0].length};
  }
  // the line with a place of the text; K: which lines go on in an item (notes.js)
  function lineOf(v, p) { const L = v.split('\n'); let i = 0, o = 0; while (p > o + L[i].length) o += L[i++].length + 1; return {L, i, o, t: L[i], K: Notes.contLines(L)}; }
  const typeAt = (ta, s) => { if (ta.rich) return ta.type(s); const v = ta.value, a = ta.selectionStart; ta.value = v.slice(0, a) + s + v.slice(ta.selectionEnd); const p = a + s.length; ta.setSelectionRange(p, p); editTo(ta.value); autosize(ta); };
  /* Enter and Backspace in a list. Enter: the next item, also from the second line of one; on an empty line it ends the list. Shift + Enter: a new line in the same item.
     Backspace at the beginning of an item takes only the bullet away: the text stays where it is, as one more line of the item above; again, and it joins the line above. */
  function listEnter(t, shift) {
    const v = t.value, s = t.selectionStart, {L, i, o, t: l, K} = lineOf(v, s), k = K[i], x = k ? null : listItem(l), in_ = s - o >= (k ? k.n : x ? x.len : Infinity);
    if (shift) { if (!in_) return false; typeAt(t, '\n' + '  '.repeat((k || x).lvl + 1)); return true; }
    if (s !== t.selectionEnd || (k && !in_)) return false;
    if (k && !l.trim()) { setText(t, v.slice(0, o) + v.slice(o + l.length), o); tblTools(); return true; }
    const m = (k ? L[k.i] : v.slice(o, s)).match(/^(\s*)(- \[[ x]\] |[-*] (?:\{list:\w+\} ?)?|(\d+)([.)] (?:\{list:\w+\} ?)?)|> )(.*)$/); if (!m) return false;
    if (!k && !m[5].trim()) { setText(t, v.slice(0, o) + v.slice(s), o); tblTools(); return true; }   // an empty item ends the list
    typeAt(t, '\n' + (m[3] ? m[1] + (+m[3] + 1) + m[4] : m[2].startsWith('- [') ? `${m[1]}- [ ] ` : m[1] + m[2])); return true;
  }
  function listBack(t) {
    const v = t.value, s = t.selectionStart; if (s !== t.selectionEnd || !s) return false;
    const {L, i, o, t: l, K} = lineOf(v, s), k = K[i], x = k ? null : listItem(l); if (!i || t.struckIn?.(o, o + l.length)) return false;
    if (k) { if (s - o !== k.n) return false; put(t, [{at: o - 1, del: k.n + 1, ins: ''}], o - 1); tblTools(); return true; }
    if (!x || s - o !== x.len + (AL_MARK.exec(l.slice(x.len))?.[0].length || 0)) return false;
    const up = Notes.contLines([...L.slice(0, i), '  '.repeat(x.lvl + 1) + 'x'])[i]; if (!up) return false;      // the first item: nothing above to stay in
    const ins = '  '.repeat(up.lvl + 1); put(t, [{at: o, del: s - o, ins}], o + ins.length); tblTools(); return true;
  }
  // gives a type to the selected lines or, with only the cursor in an item, to its list (the items of its level); the type they already have takes the list off
  function listType(type) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, L = []; let o = 0; for (const t of v.split('\n')) { L.push({o, t, x: listItem(t)}); o += t.length + 1; }
    const K = Notes.contLines(L.map(l => l.t));
    if (ta.rich ? ta.cell(s) : Clip.tableAt(v, s)) return toast('Titles, lists and other tables don’t go inside a table.', 'info');
    const at = p => L.findIndex(l => p <= l.o + l.t.length), a = at(s), b = at(e > s && v[e - 1] === '\n' ? e - 1 : e), one = L[a].x;
    let T = []; for (let i = a; i <= b; i++) if (a === b || K[i]?.i >= a ? a === b : (L[i].t.trim() && !/^\s*\||^<!--.*-->\s*$/.test(L[i].t))) T.push(i); if (!T.length) return;
    const off = T.every(i => L[i].x?.type === type), whole = !off && s === e && one;
    if (whole) for (const d of [-1, 1]) for (let i = a + d; K[i] || (L[i]?.x && L[i].x.lvl >= one.lvl); i += d) { if (K[i] || L[i].x.lvl > one.lvl) continue; if (L[i].x.type !== one.type) break; T.push(i); }
    T.sort((x, y) => x - y);
    const [kind, sty, sep] = type.split(':'), n = [], ed = [];
    for (const i of T) {
      const {o: from, t, x} = L[i], lvl = x?.lvl ?? K[i]?.lvl ?? 0; let mark = '';
      if (!off) {
        if (kind === 'ol') {
          n.length = Math.min(n.length, lvl + 1);      // a new list inside the next item
          if (n[lvl] == null) { const p = L[i - 1]?.x; n[lvl] = /^ol/.test(x?.type) && (whole || !(p?.lvl === lvl && /^ol/.test(p.type))) ? x.n - 1 : lastNumber(v.slice(0, from), type, lvl); }
          mark = `${++n[lvl]}${sep} `;
        } else mark = '- ';
        mark = (x ? x.ws : '  '.repeat(lvl)) + mark + (sty ? `{list:${sty}} ` : kind === 'task' ? '[ ] ' : '');
      }
      const del = x ? x.len : /^(?:#{1,6}\s+|\s*>\s?|[ \t]+)?/.exec(t)[0].length; if (t.slice(0, del) !== mark) ed.push({at: from, del, ins: mark});
      if (off) K.forEach((k, j) => { if (k?.i === i) ed.push({at: L[j].o, del: k.n, ins: ''}); });      // its other lines go out of the list with it
    }
    if (!ed.length) return; ed.sort((p, q) => p.at - q.at);
    const move = p => { let d = 0; for (const x of ed) { if (x.at > p) break; d += p >= x.at + x.del ? x.ins.length - x.del : x.at + x.ins.length - p; } return p + d; };
    const s2 = move(s); put(ta, ed, s2, Math.max(s2, move(e))); paintSide(); tblTools();
  }
  // the number of the last item of the same type above, in the same section (0 = none): a new list goes on from there, also after a paragraph
  function lastNumber(above, type, lvl) {
    const L = above.split('\n'), K = Notes.contLines(L);
    for (let i = L.length - 1; i >= 0; i--) {
      if (/^#{1,6}\s/.test(L[i]) || TAB_RE.test(L[i]) || /^\s*(-{3,}|\*{3,})\s*$/.test(L[i])) return 0;
      const x = listItem(L[i]); if (x && x.lvl === lvl && /^ol/.test(x.type)) return x.type === type ? x.n : 0;
      if (lvl && L[i].trim() && !K[i] && (!x || x.lvl < lvl)) return 0;
    }
    return 0;
  }
  const TEXT_COLORS = {red: '#d64545', orange: '#d9822b', green: '#2f9e44', blue: '#2f6fd6', purple: '#8b5cf6', grey: '#808a96', gray: '#808a96'};
  const TC_RE = /(?<!==(?=\{(?:green|blue|orange)\}))\{(red|orange|green|blue|purple|grey|gray)\}([\s\S]+?)\{\/\}/g;
  function textColor(color) {      // {red}text{/}; again on a colored piece changes its color, "none" removes it
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    if (ta.rich && ta.selectionEnd > ta.selectionStart) return richStyle(ta, 'tc', `{${color}}`);
    const v = ta.value, s0 = ta.selectionStart, e0 = ta.selectionEnd; let out, from, to, m; TC_RE.lastIndex = 0;
    while ((m = TC_RE.exec(v))) if (s0 >= m.index && e0 <= m.index + m[0].length) break;
    if (m) { const rep = color === 'none' ? m[2] : `{${color}}${m[2]}{/}`; out = v.slice(0, m.index) + rep + v.slice(m.index + m[0].length); from = m.index; to = m.index + rep.length; }
    else {
      if (color === 'none') return;
      if (e0 > s0) { inlineMark('tc', `{${color}}`, '{/}'); return; }
      const sel = 'colored text', rep = sel.split('\n').map(l => l.trim() ? `{${color}}${l}{/}` : l).join('\n');
      out = v.slice(0, s0) + rep + v.slice(e0); from = s0; to = s0 + rep.length;
    }
    setText(ta, out, from, to); paintSide(); paintMirror();
  }
  // the colors to choose from, here and in the menu over a selected text
  const tcDots = () => ['red', 'orange', 'green', 'blue', 'purple', 'grey'].map(c => `<button data-tc="${c}" title="Write in ${c}" aria-label="Write in ${c}" class="dx-dot dx-tcb" style="color:${TEXT_COLORS[c]}">A</button>`).join('') + '<button data-tc="none" title="Back to the normal color" class="dx-dot none">None</button>';
  const hlDots = () => Object.keys(COL).map(c => `<button data-hl="${c}" title="Highlight ${c}" aria-label="Highlight ${c}" class="dx-dot" style="background:${COL[c]}"></button>`).join('') + '<button data-hl="none" title="No highlight" class="dx-dot none">None</button>';
  function tcMenu(btn) {
    if (!$('#dx-text', D.host) || !D.can) { toast('Switch to Edit to color text.'); return; }
    const pop = popOpen(btn, 'dx-hlpop', 'Text colors', tcDots());
    pop?.addEventListener('click', e => { const c = e.target.closest('[data-tc]')?.dataset.tc; if (c) { e.stopPropagation(); setLast('tc', c); textColor(c); popOff(); } });
  }
  /* ---- boxes: a contour around some words ({box:round blue fill}…{/box}) or around whole lines (a line before and one after them: notes.js).
     A click in the menu applies at once; on a box that is there it changes it. */
  const BX_SHAPES = [['rect', 'Rectangle'], ['round', 'Rounded rectangle'], ['oval', 'Oval'], ['bar', 'Line on the side']], BX_COLORS = ['blue', 'green', 'orange', 'red', 'purple', 'grey'];
  const lastBox = () => { let b = ''; try { b = localStorage.getItem('papershelf-last-box') || ''; } catch (e) { /* ignore */ } return Notes.BOX_O.test(`<!-- box: ${b} -->`) ? b : 'round blue fill'; };
  // the box with the cursor or the selection: {spec, inl, at, n: its (first) mark, end, en: the other one}
  function boxNow(ta) {
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, ls = v.lastIndexOf('\n', s - 1) + 1, le = v.indexOf('\n', s) < 0 ? v.length : v.indexOf('\n', s);
    if (v.includes('{/box}')) for (const m of v.slice(ls, le).matchAll(Notes.BOX_RE)) { const f = ls + m.index, t = f + m[0].length; if (e > s ? s < t && e > f : s >= f && s <= t) return {spec: m[1], inl: true, at: f, n: m[1].length + 6, end: t - 6, en: 6}; }
    if (!v.includes('<!-- box: ')) return null;
    if (ta.rich) { const b = ta.boxAt(s, e); return b && {spec: b.spec, at: b.o.f, n: b.o.t - b.o.f, end: b.c.f, en: b.c.t - b.c.f}; }
    const L = v.split('\n'), at = []; let o = 0; for (const l of L) { at.push(o); o += l.length + 1; }
    const b = Notes.boxLines(L).find(x => at[x.a] <= e && at[x.b] + L[x.b].length >= s); return b ? {spec: b.spec, at: at[b.a], n: L[b.a].length, end: at[b.b], en: L[b.b].length} : null;
  }
  // only a part of one line is selected: the box can go around those words
  function boxWords(ta) {
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd; if (e <= s || v.slice(s, e).includes('\n')) return false; if (ta.rich ? ta.cell(s) : Clip.tableAt(v, s)) return true;
    const P = pieces(v, s, e), le = v.indexOf('\n', e) < 0 ? v.length : v.indexOf('\n', e), W = P.length && pieces(v, v.lastIndexOf('\n', s - 1) + 1, le); return !!P.length && (P[0][0] > W[0][0] || P[P.length - 1][1] < W[W.length - 1][1]);
  }
  function setBox(spec, words) {      // spec '': no box
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; const b = boxNow(ta), v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    if (b) {
      const nl = b.inl ? 0 : 1, ed = spec ? [{at: b.at, del: b.n, ins: b.inl ? `{box:${spec}}` : `<!-- box: ${spec} -->`}] : [{at: b.at, del: b.n + nl, ins: ''}, {at: b.end - nl, del: b.en + nl, ins: ''}];
      if (!spec && !b.inl && b.end - 1 < b.at + b.n + 1) ed.splice(0, 2, {at: b.at, del: b.end + b.en - b.at, ins: ''});      // nothing in it
      if (spec === b.spec) return; const move = p => { let d = 0; for (const x of ed) { if (x.at >= p) break; d += p >= x.at + x.del ? x.ins.length - x.del : x.at + x.ins.length - p; } return p + d; };
      put(ta, ed, move(s), Math.max(move(s), move(e))); paintSideSoon(); return tblTools();
    }
    if (!spec) return;
    if (words) { inlineMark('bx', `{box:${spec}}`, '{/box}'); return tblTools(); }
    const L = []; let o = 0; for (const t of v.split('\n')) { L.push({f: o, t: o + t.length, x: t}); o += t.length + 1; }
    const at = p => L.findIndex(l => p <= l.t), edge = l => TAB_RE.test(l.x) || /^<!--.*-->\s*$/.test(l.x), tb = l => /^\s*\|/.test(l.x); let a = at(s), z = at(e > s && v[e - 1] === '\n' ? e - 1 : e);
    if (s === e) {      // the paragraph (or the list, the quote) with the cursor; a title by itself
      const go = i => L[i] && L[i].x.trim() && !edge(L[i]) && !/^#{1,6}\s/.test(L[i].x); if (go(a)) { while (go(a - 1)) a--; while (go(z + 1)) z++; }
    } else { while (a < z && !L[a].x.trim()) a++; while (z > a && !L[z].x.trim()) z--; }
    while (a > 0 && tb(L[a]) && tb(L[a - 1])) a--; while (z < L.length - 1 && tb(L[z]) && tb(L[z + 1])) z++;      // a table goes in whole
    if (L.slice(a, z + 1).some(l => TAB_RE.test(l.x))) return;
    const open = `<!-- box: ${spec} -->\n`, last = z === L.length - 1;
    put(ta, [{at: L[a].f, del: 0, ins: open}, {at: L[z].t, del: 0, ins: '\n<!-- /box -->' + (last ? '\n' : '')}].reduce((A, x) => { const l = A[A.length - 1]; if (l && l.at === x.at) l.ins += x.ins; else A.push(x); return A; }, []), Math.max(s, L[a].f) + open.length, Math.min(Math.max(e, L[a].f), L[z].t) + open.length);
    paintSideSoon(); tblTools();
  }
  function boxMenu(btn) {
    const ta0 = $('#dx-text', D.host); if (!ta0 || !D.can) { toast('Switch to Edit to put a box around some text.'); return; }
    let words = boxWords(ta0); const pop = popOpen(btn, 'dx-bxpop', 'Box around the text', '', {keep: true, dialog: true}); if (!pop) return;
    const draw = () => {
      const ta = $('#dx-text', D.host); if (!ta) return popOff(); const b = boxNow(ta), [sh, co, fi] = (b ? b.spec : lastBox()).split(' '), part = !b && boxWords(ta), inl = b ? b.inl : part && words, inT = ta.rich ? ta.cell(ta.selectionStart) : null;
      pop.innerHTML = `${part && !inT ? `<div class="dx-fnseg" role="group" aria-label="What goes in the box"><button data-bw="1" class="${words ? 'on' : ''}" aria-pressed="${words}">Selected words</button><button data-bw="" class="${words ? '' : 'on'}" aria-pressed="${!words}">Whole paragraph</button></div>` : ''}
        <div class="bx-shapes" role="group" aria-label="Shape">${BX_SHAPES.filter(x => !inl || x[0] !== 'bar').map(([k, l]) => `<button data-bs="${k}" class="${b && k === sh ? 'on' : ''}" title="${l}" aria-label="${l}"><span class="dx-ibox bx-sw ${Notes.boxCls(`${k} ${co} ${fi}`)}">Text</span></button>`).join('')}</div>
        <div class="bx-cols" role="group" aria-label="Color">${BX_COLORS.map(c => `<button data-bc="${c}" class="dx-dot ${c === co ? 'on' : ''}" style="background:${TEXT_COLORS[c]}" title="${c[0].toUpperCase() + c.slice(1)}" aria-label="${c[0].toUpperCase() + c.slice(1)} box"></button>`).join('')}</div>
        <label class="ly-c"><input type="checkbox" ${fi === 'fill' ? 'checked' : ''}><span>Light background</span></label>
        ${b ? `<button data-bx="off">${ic('trash')}Remove the box</button>` : ''}`;
      placePop(pop, btn);
    };
    const pick = (i, x) => { const ta = $('#dx-text', D.host); if (!ta) return popOff(); const S = (boxNow(ta)?.spec || lastBox()).split(' '); S[i] = x; const spec = S.join(' '); try { localStorage.setItem('papershelf-last-box', spec); } catch (e) { /* ignore */ } setBox(spec, words && boxWords(ta)); draw(); };
    pop.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return; e.stopPropagation(); const {bw, bs, bc, bx} = t.dataset;
      if (bw != null) { words = !!bw; return draw(); }
      if (bs) return pick(0, bs); if (bc) return pick(1, bc); if (bx) { setBox(''); popOff(); }
    });
    pop.addEventListener('change', e => { if (e.target.type === 'checkbox') pick(2, e.target.checked ? 'fill' : 'line'); });
    draw(); if (byKey) setTimeout(() => $('button', pop)?.focus(), 0);
  }
  // the same look written in the HTML itself, for a text copied into another program
  const boxStyled = h => h.replace(/<(div|span) class="dx-i?box bx-(\w+) bx-(\w+) bx-(\w+)"/g, (_, tag, s, c, f) => `<${tag} style="border${s === 'bar' && tag === 'div' ? '-left:4px' : ':1.5px'} solid ${TEXT_COLORS[c]};padding:${tag === 'div' ? '.7em 1em' : '0 .3em'}${s === 'round' || s === 'oval' ? ';border-radius:10px' : ''}${f === 'fill' ? `;background:${TEXT_COLORS[c]}1a` : ''}"`);
  /* ---- size: {14pt}text{/pt}, in points as in Word. The size of the normal text (Layout) and of the titles is not written. */
  const SIZES = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 32, 36, 48, 72], SZ_G = /\{(?:[5-9]|[1-9]\d)(?:\.5)?pt\}/g;
  const lineSize = (v, p) => { const h = /^(#{1,6})\s/.exec(v.slice(v.lastIndexOf('\n', p - 1) + 1, p + 8))?.[1].length || 0, k = [1, 20 / 12, 15 / 12, 13 / 12][h] || 1; return Math.round(basePt() * k * 2) / 2; };      // what the line has by itself
  const isTitle = (v, p) => /^#{1,6}\s/.test(v.slice(v.lastIndexOf('\n', p - 1) + 1, p + 8));
  function plainSize(v, p) {      // the box with the marks shown -> {from, to, start, end, c}
    const ls = v.lastIndexOf('\n', p - 1) + 1, le = v.indexOf('\n', p) < 0 ? v.length : v.indexOf('\n', p);
    for (const m of v.slice(ls, le).matchAll(/\{((?:[5-9]|[1-9]\d)(?:\.5)?)pt\}(.+?)\{\/pt\}/g)) { const f = ls + m.index, t = f + m[0].length; if (p >= f && p < t) return {from: f, to: t, start: f + m[1].length + 4, end: t - 5, c: +m[1]}; }
    return null;
  }
  const sizeAt = (ta, p, fwd) => (ta.rich ? +ta.valueAt('sz', p, fwd) : plainSize(ta.value, p)?.c) || lineSize(ta.value, p);
  function sizeNow(ta) {      // the size at the cursor; of a selection, the one of its first line, with + when others follow
    const s = ta.selectionStart, e = ta.selectionEnd; if (e <= s) return String(sizeAt(ta, s, false));
    const L = pieces(ta.value, s, e).slice(0, 400).map(([a]) => sizeAt(ta, a, true)); return L.length ? L[0] + (L.some(x => x !== L[0]) ? '+' : '') : String(sizeAt(ta, s, true));
  }
  const nextSize = (now, to) => to === '+' ? SIZES.find(x => x > now) || SIZES[SIZES.length - 1] : to === '-' ? SIZES.slice().reverse().find(x => x < now) || SIZES[0] : to;
  function sizeEdits(ta, P, size) {      // each piece from its own size: larger and smaller keep the difference between a title and the text
    const v = ta.value, rows = new Map(), out = []; for (const x of P) { const f = v.lastIndexOf('\n', x[0] - 1) + 1; (rows.get(f) || rows.set(f, []).get(f)).push(x); }
    for (const sel of rows.values()) { const p = sel[0][0], all = size(p); out.push(...(size.step ? ta.restyle(sel, 'sz', old => { const n = size(p, +old); return n ? String(n) : null; }, false) : ta.restyle(sel, 'sz', all ? String(all) : '', !all))); }
    return out;
  }
  function textSize(to) {      // to: points, 0 = normal, '+' / '-' = the next size
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd;
    const want = (p, now) => { const n = nextSize(now || lineSize(v, p), to); return !n || (n === lineSize(v, p) && !isTitle(v, p)) ? 0 : n; }; want.step = typeof to === 'string';      // 0: no mark
    if (e <= s) {      // nothing selected: the word with the cursor, as for bold; elsewhere some text to write over
      const a = s - /[\p{L}\p{N}_'’-]*$/u.exec(v.slice(Math.max(0, s - 60), s))[0].length, b = s + /^[\p{L}\p{N}_'’-]*/u.exec(v.slice(s, s + 60))[0].length;
      if (b > a) { ta.setSelectionRange(a, b); textSize(to); const c = Math.max(0, Math.min(ta.value.length, ta.selectionStart + s - a)); ta.setSelectionRange(c, c); D.sel = selection(); return tblTools(); }
      const n = nextSize(sizeAt(ta, s, false), to); if (!n || n === sizeAt(ta, s, false)) return;
      if ((ta.rich ? ta.valueAt('sz', s, false) : plainSize(v, s))) return toast('Select the text to change its size.', 'info');
      const o = `{${n}pt}`, t = 'text'; put(ta, [{at: s, del: 0, ins: o + t + '{/pt}'}], s + o.length, s + o.length + t.length); paintSide(); return tblTools();
    }
    if (ta.rich) return richStyle(ta, 'sz', 'size', want);
    const m = plainSize(v, s), n = want(s, m?.c), o = n ? `{${n}pt}` : '';
    if (m && e <= m.to) { const rep = v.slice(m.start, m.end); put(ta, n ? [{at: m.from, del: m.start - m.from, ins: o}] : [{at: m.from, del: m.start - m.from, ins: ''}, {at: m.end, del: 5, ins: ''}], m.from, m.from + o.length + rep.length + (n ? 5 : 0)); }
    else inlineMark('sz', o || 'none', '{/pt}');
    paintSide(); tblTools();
  }
  function szMenu(btn) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) { toast('Switch to Edit to change the size of the text.'); return; }
    const now = sizeNow(ta), pop = popOpen(btn, 'dx-szpop', 'Size of the text', `<button data-sz="0"><span>Normal</span><small>${lineSize(ta.value, ta.selectionStart)} pt</small></button><div class="dx-szl">${SIZES.map(n => `<button data-sz="${n}" class="${String(n) === now ? 'on' : ''}">${n}</button>`).join('')}</div><label><span>Other</span><input class="input" id="dx-sz-in" inputmode="decimal" maxlength="4" aria-label="Size in points, from 5 to 99"><small>pt</small></label>`);
    pop?.addEventListener('click', e => { const n = e.target.closest('[data-sz]')?.dataset.sz; if (n != null) { e.stopPropagation(); popOff(); textSize(+n); } });
    pop?.addEventListener('keydown', e => {
      if (e.key !== 'Enter' || e.target.id !== 'dx-sz-in') return; e.preventDefault(); const n = Math.round(parseFloat(e.target.value.replace(',', '.')) * 2) / 2;
      if (!(n >= 5 && n < 100)) return toast('Write a size from 5 to 99 points.', 'info'); popOff(); textSize(n);
    });
  }
  /* ---- font: {font:Arial}text{/font} for a piece of text; the one of the whole document is in its Layout. The normal font is not written. */
  const FN_G = /\{font:[\w ]+\}/g;
  const plainFont = (v, p) => { const ls = v.lastIndexOf('\n', p - 1) + 1, le = v.indexOf('\n', p) < 0 ? v.length : v.indexOf('\n', p); for (const m of v.slice(ls, le).matchAll(Notes.FONT_RE)) if (p >= ls + m.index && p < ls + m.index + m[0].length) return m[1]; return ''; };
  const fontAt = (ta, p, fwd) => (ta.rich ? ta.valueAt('fn', p, fwd) : plainFont(ta.value, p)) || docFont();
  function fontNow(ta) {      // the font at the cursor or of the selection ('': the default one, null: more than one)
    const s = ta.selectionStart, e = ta.selectionEnd; if (e <= s) return fontAt(ta, s, false);
    const L = pieces(ta.value, s, e).slice(0, 400); if (!L.length) return fontAt(ta, s, true); const f = fontAt(ta, L[0][0], true);
    return L.some(([a, b]) => fontAt(ta, a, true) !== f || fontAt(ta, b - 1, true) !== f) ? null : f;
  }
  function paintFont(ta) { const el = $('#dx-fn-v', D.host); if (!el) return; const f = fontNow(ta); el.textContent = f === null ? 'Several' : f || 'Default'; el.style.fontFamily = f ? FONTS[f] : ''; }
  function textFont(f) {      // of the selected text; '': back to the font of the document
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return; if (ta.selectionEnd <= ta.selectionStart) return toast('Select the text to change its font.', 'info');
    inlineMark('fn', f && f !== docFont() ? `{font:${f}}` : 'none', '{/font}'); paintSide(); tblTools(); ta.focus({preventScroll: true});
  }
  async function wholeFont(f) {      // of the whole document, for everyone in it
    const R = D.R, id = D.id, old = R.lay || {}, lay = {...old}; if (f) lay.font = f; else delete lay.font; if ((old.font || '') === f) return;
    try { await api(`${base()}/${q(id)}`, {method: 'PUT', body: {lay}}); if (D.id !== id || !D.R) return; D.R.lay = lay; tblTools(); toast(f ? `The whole document is now in ${f}.` : 'The whole document is back to the default font.', 'ok'); }
    catch (err) { toast(err.message, 'error'); }
  }
  function fnMenu(btn) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) { toast('Switch to Edit to change the font.'); return; }
    paintFont(ta); const some = ta.selectionEnd > ta.selectionStart, funder = !!sheetFormat(), canAll = D.mode === 'write' && !funder; let all = canAll && !some;
    const pop = popOpen(btn, 'dx-fnpop', 'Font', '', {keep: true}); if (!pop) return;
    const draw = () => {
      const now = all ? docFont() : some ? fontNow(ta) : null, dis = !all && !some;
      pop.innerHTML = `${canAll ? `<div class="dx-fnseg"><button data-fnall="0" aria-pressed="${!all}" class="${all ? '' : 'on'}" ${some ? '' : 'disabled title="Select some text first"'}>Selected text</button><button data-fnall="1" aria-pressed="${all}" class="${all ? 'on' : ''}">Whole document</button></div>` : dis ? `<p class="muted small">Select the text to change its font.${funder ? ' The whole document uses the funder’s font.' : ''}</p>` : ''}`
        + ['', ...Object.keys(FONTS)].map(f => `<button data-fn="${f}" ${dis ? 'disabled' : ''} class="${now === f ? 'on' : ''}" ${f ? `style="font-family:${FONTS[f]}"` : ''}>${f || (all || !docFont() ? 'Default' : 'As the document')}</button>`).join('');
    };
    draw(); placePop(pop, btn);
    pop.addEventListener('click', e => {
      e.stopPropagation(); const a = e.target.closest('[data-fnall]')?.dataset.fnall, f = e.target.closest('[data-fn]')?.dataset.fn;
      if (a != null) { all = a === '1'; draw(); return; } if (f == null) return; popOff(); if (all) wholeFont(f); else textFont(f);
    });
  }
  const HL_RE = /==(?:\{(yellow|green|blue|pink|orange)\})?([^\n=][^\n]*?)==/g;
  const hlMk = (color, t) => color === 'yellow' ? `==${t}==` : `=={${color}}${t}==`;
  function hlMenu(btn) {
    if (!$('#dx-text', D.host) || !D.can) { toast('Switch to Edit to highlight text.'); return; }
    const pop = popOpen(btn, 'dx-hlpop', 'Highlight colors', hlDots());
    pop?.addEventListener('click', e => { const c = e.target.closest('[data-hl]')?.dataset.hl; if (c) { e.stopPropagation(); setLast('hl', c); highlight(c); popOff(); } });
  }
  // the color last used, on the two buttons of the toolbar
  const HL_ICON = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="M9 15l-2.5 3.5H4l2-3M8 13l8.5-9 4 4L11 16.5z"/></svg>';
  const lastCol = k => { let c = ''; try { c = localStorage.getItem('papershelf-last-' + k) || ''; } catch (e) { /* ignore */ } return k === 'hl' ? (COL[c] ? c : 'yellow') : (TEXT_COLORS[c] ? c : 'red'); };
  function setLast(k, c) { if (c === 'none') return; try { localStorage.setItem('papershelf-last-' + k, c); } catch (e) { /* ignore */ } const b = $(k === 'hl' ? '#dx-hlbar' : '#dx-tcbar', D.host); if (b) b.style.background = k === 'hl' ? COL[c] : TEXT_COLORS[c]; }
  function useLast(k) { const ta = $('#dx-text', D.host); if (!ta) return; if (ta.selectionStart === ta.selectionEnd) return toast('Select the text to color first.', 'info'); k === 'hl' ? highlight(lastCol('hl')) : textColor(lastCol('tc')); }
  const COL = {yellow: '#ffe14d', green: '#7fdc85', blue: '#7ec0ff', pink: '#ff8cc5', orange: '#ffae5c'};
  /* the style and the colors for a selection: they appear only when the mouse comes back over the selected text and go away when it leaves,
     so they don't cover what is being read. The colors, the sizes and the other styles are in small menus, as in the toolbar. */
  const chip = {armed: false, show: 0, hide: 0, key: '', rects: [], x: 0, y: 0, raf: 0};
  function chipsOff(armed = false) { if (chip.own) return; clearTimeout(chip.show); clearTimeout(chip.hide); chip.show = chip.hide = 0; chip.armed = armed; chip.key = ''; document.getElementById('dx-selhl')?.remove(); }
  function chipLine() {      // the line of the selection under the mouse, or null
    const ta = $('#dx-text', D.host); if (!ta || !D.can || !edMode() || ta.selectionStart === ta.selectionEnd || document.activeElement !== ta) return null;
    const key = [ta.selectionStart, ta.selectionEnd, ta.value.length, ta.clientWidth, zoomNow()].join('|');
    if (key !== chip.key) { chip.key = key; chip.rects = measure(ta, [{s: ta.selectionStart, e: ta.selectionEnd}])[0] || []; }
    const b = ta.getBoundingClientRect(), x = chip.x - b.left, y = chip.y - b.top;
    return chip.rects.find(r => x >= r.x - 2 && x <= r.x + r.w + 2 && y >= r.y - 4 && y <= r.y + r.h + 4) || null;
  }
  document.addEventListener('mousemove', e => {
    if (!D.R || !D.host || !edMode()) return;
    chip.x = e.clientX; chip.y = e.clientY; const drag = e.buttons !== 0, onEl = !!e.target.closest?.('#dx-selhl'), onText = inTx(e.target);
    if (chip.raf) cancelAnimationFrame(chip.raf);
    chip.raf = requestAnimationFrame(() => {
      chip.raf = 0; if (drag) return;
      const open = !!document.getElementById('dx-selhl'), line = onText ? chipLine() : null;
      if (onEl || (open && line)) { clearTimeout(chip.hide); chip.hide = 0; return; }
      if (line) { if (chip.armed && !chip.show) chip.show = setTimeout(() => { chip.show = 0; const l = chipLine(); if (l) selChips(l); }, 180); return; }
      clearTimeout(chip.show); chip.show = 0; chip.armed = true;
      if (open && !chip.hide) chip.hide = setTimeout(() => chipsOff(true), document.getElementById('dx-selhl').dataset.at ? 1800 : 300);
    });
  });
  function selChips(f, at) {      // f: the line of the selection to put them next to; at: where they begin, if not at the mouse
    document.getElementById('dx-selhl')?.remove();
    const ta = $('#dx-text', D.host); if (!ta) return;
    const b = ta.getBoundingClientRect(), top = b.top + f.y - 40 < 70 ? b.top + f.y + f.h + 6 : b.top + f.y - 40;
    const el = document.createElement('div'); el.id = 'dx-selhl'; el.className = 'dx-selhl'; el.setAttribute('role', 'toolbar'); el.setAttribute('aria-label', 'Style of the selected text');
    const st = (k, h, l) => `<button data-st="${k}" class="st" title="${l}" aria-label="${l}">${h}</button>`, car = (k, l) => `<button data-sub="${k}" class="st car" title="${l}" aria-label="${l}" aria-haspopup="true" aria-expanded="false">▾</button>`;
    el.innerHTML = st('bold', '<b>B</b>', 'Bold') + st('italic', '<i>I</i>', 'Italic') + st('under', '<u>U</u>', 'Underline')
      + `<span class="dx-selsep"></span><span class="sp"><button data-last="hl" class="st bar" title="Highlight in this color">${HL_ICON}<i></i></button>${car('hl', 'Highlight colors')}</span><span class="sp"><button data-last="tc" class="st bar" title="Write in this color"><b>A</b><i></i></button>${car('tc', 'Text colors')}</span>`
      + `<button data-sub="sz" class="st wide" title="Size of the text" aria-haspopup="true" aria-expanded="false"><span class="v"></span><i class="ar">▾</i></button><button data-sub="more" class="st" title="Superscript, subscript, strikethrough, code, link, remove the style" aria-label="More styles" aria-haspopup="true" aria-expanded="false">⋯</button>`
      + `<span class="dx-selsep"></span><button data-st="comment" class="st wide cm" title="Comment on the selected text (${MOD}+Alt+M)">${ic('chat')}Comment</button>`;
    const SUB = {
      hl: hlDots, tc: tcDots,
      sz: () => `<button data-sz="-" class="row">A−<span>Smaller</span></button><button data-sz="+" class="row">A+<span>Larger</span></button><button data-sz="0" class="row">12<span>Normal</span></button><div class="dx-szl">${SIZES.map(n => `<button data-sz="${n}">${n}</button>`).join('')}</div>`.replace('>12<', `>${basePt()}<`),
      more: () => `<button data-st="sup" class="row"><span>x<sup>2</sup></span><span>Superscript</span></button><button data-st="sub" class="row"><span>x<sub>2</sub></span><span>Subscript</span></button><button data-st="strike" class="row"><s>S</s><span>Strikethrough</span></button><button data-st="code" class="row"><code>&lt;/&gt;</code><span>Code</span></button><button data-st="link" class="row">${ic('link')}<span>Link</span></button><button data-st="clear" class="row" title="Remove bold, italic, underline, strikethrough, colors, size and font">${ic('trash')}<span>Remove the style</span></button>`,
    };
    const mark = () => {
      const on = inlineState(ta), now = sizeNow(ta); el.querySelectorAll('[data-st]').forEach(b => b.classList.toggle('on', !!INL[b.dataset.st] && on(b.dataset.st)));
      $('.v', el).textContent = now; el.querySelectorAll('.dx-szl button').forEach(b => b.classList.toggle('on', b.dataset.sz === now));
      $('[data-last="hl"] i', el).style.background = COL[lastCol('hl')]; $('[data-last="tc"] i', el).style.background = TEXT_COLORS[lastCol('tc')];
    };
    if (at != null) el.dataset.at = '1';      // not under the mouse: more time to reach it
    document.body.appendChild(el); mark();
    const x0 = Math.round(Math.max(8, Math.min(at ?? Math.max(b.left + f.x, chip.x - 60), innerWidth - el.offsetWidth - 8))); el.style.cssText = `top:${Math.round(top)}px;left:${x0}px`;
    const subOff = () => { $('.dx-selsub', el)?.remove(); el.querySelectorAll('[aria-expanded="true"]').forEach(b => b.setAttribute('aria-expanded', 'false')); };
    const subOn = btn => {      // the menu opens away from the selected text, when there is room
      const was = btn.getAttribute('aria-expanded') === 'true'; subOff(); if (was) return;
      const m = document.createElement('div'); m.className = 'dx-selsub ' + btn.dataset.sub; m.innerHTML = SUB[btn.dataset.sub](); el.appendChild(m); btn.setAttribute('aria-expanded', 'true');
      const o = el.getBoundingClientRect(), up = top < b.top + f.y && o.top - m.offsetHeight - 6 > 8; m.classList.toggle('up', up);
      m.style.left = Math.min(btn.getBoundingClientRect().left - o.left - 4, innerWidth - 8 - o.left - m.offsetWidth) + 'px'; mark();
    };
    el.addEventListener('mousedown', e => e.preventDefault());
    el.addEventListener('click', e => {      // it stays open under the mouse, to set more than one thing
      const t = e.target.closest('button'); if (!t) return; const {hl: c, tc, st: k, sz, sub, last} = t.dataset;
      if (sub) return subOn(t);
      if (k === 'comment') { chipsOff(); return newBox('comment'); }
      if (k === 'link') { chipsOff(); return wrap('link'); }
      chip.own = true;      // what is changed from here does not close the menu
      try { if (last) useLast(last); else if (sz) textSize(/^[+-]$/.test(sz) ? sz : +sz); else if (tc) { setLast('tc', tc); textColor(tc); } else if (c) { setLast('hl', c); highlight(c); } else if (k === 'clear') inlineMark('clear'); else if (k) inlineMark(k); } finally { chip.own = false; }
      if (ta.isConnected && el.isConnected) mark();
    });
  }
  function highlight(color) {      // ==text== (yellow) or =={green}text==; again on a highlighted piece changes its color, "none" removes it
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    if (ta.rich && ta.selectionEnd > ta.selectionStart) return richStyle(ta, 'hl', `{${color}}`);
    const v = ta.value, s0 = ta.selectionStart, e0 = ta.selectionEnd; let out, from, to, m; HL_RE.lastIndex = 0;
    while ((m = HL_RE.exec(v))) if (s0 >= m.index && e0 <= m.index + m[0].length) break;
    if (m) { const rep = color === 'none' ? m[2] : color === 'yellow' && m[2][0] === '{' ? `=={yellow}${m[2]}==` : hlMk(color, m[2]); out = v.slice(0, m.index) + rep + v.slice(m.index + m[0].length); from = m.index; to = m.index + rep.length; }
    else {
      if (color === 'none') return;
      if (e0 > s0) { inlineMark('hl', color === 'yellow' ? '==' : `=={${color}}`, '=='); return; }
      const sel = 'highlighted text', rep = sel.split('\n').map(l => l.trim() ? hlMk(color, l) : l).join('\n');
      out = v.slice(0, s0) + rep + v.slice(e0); from = s0; to = s0 + rep.length;
    }
    setText(ta, out, from, to); paintSide();
  }
  // a picture: shrunk here (max 1200 px, about 200 KB), stored inside the group's document, shown as ![name](img:id)
  async function shrink(file, most = 230000) {
    if (!/^image\/(jpeg|png|gif|webp)$/.test(file.type)) throw new Error('Only JPEG, PNG, GIF and WebP pictures can be inserted.');
    if (file.type === 'image/png' && file.size <= 240000 && Diagram.read(await file.arrayBuffer())) return file;      // a diagram stays as it is, so that it can be opened again
    const bmp = await createImageBitmap(file).catch(() => null);
    if (!bmp) throw new Error('This picture could not be read.');
    if (file.size <= Math.min(200000, most) && bmp.width <= 1600 && bmp.height <= 1600) return file;
    let k = Math.min(1, 1200 / Math.max(bmp.width, bmp.height)), qv = 0.85, blob;
    for (let i = 0; i < 12; i++) {
      const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(bmp.width * k)); c.height = Math.max(1, Math.round(bmp.height * k));
      const g = c.getContext('2d'); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.drawImage(bmp, 0, 0, c.width, c.height);
      blob = await new Promise(r => c.toBlob(r, 'image/jpeg', qv));
      if (blob && blob.size <= most) return blob;
      if (qv > 0.55) qv -= 0.1; else k *= 0.8;
    }
    throw new Error('This picture is too detailed to fit. Try a smaller one.');
  }
  /* ---- diagrams (diagram.js): pictures that can be opened again. A changed diagram is a new picture: the one before stays for Undo, and goes away when its room is needed */
  const isDg = id => !!(D.R?.images || []).find(i => i.id === id)?.dg;
  const oldDiagrams = (but = []) => { const all = D.R.F.text + ' ' + JSON.stringify(D.R.comments || []); return (D.R.images || []).filter(i => i.dg && i.mine && !but.includes(i.id) && !all.includes(`img:${i.id}`)); };
  async function postImage(name, blob, but = []) {
    const send = () => api(`${base()}/${q(D.id)}/images?name=${encodeURIComponent(name)}`, {method: 'POST', raw: blob});
    for (;;) { try { return await send(); } catch (err) { const o = /as many pictures/.test(err.message) ? oldDiagrams(but)[0] : null; if (!o) throw err; absorb(await api(`${base()}/${q(D.id)}/images/${o.id}`, {method: 'DELETE'})); } }
  }
  async function dropOldDiagrams() { try { for (const o of oldDiagrams()) absorb(await api(`${base()}/${q(D.id)}/images/${o.id}`, {method: 'DELETE'})); } catch (err) { toast(err.message, 'error'); } paintSide(); }
  /* the picture as it was added stays on this computer (app.py: _original), to download it again as good as it was. The document has a smaller copy, for everybody */
  const keepOriginal = (id, file) => { fetch(`${base()}/${q(D.id)}/images/${id}/original`, {method: 'POST', headers: {'Content-Type': 'application/octet-stream'}, body: file}).catch(() => {}); };
  async function original(id) { const r = await fetch(`${base()}/${q(D.id)}/images/${id}/original`); if (!r.ok) throw new Error('This picture could not be read.'); const blob = await r.blob(); return {blob, own: r.headers.get('X-Original') === '1', i: await createImageBitmap(blob)}; }
  const saveAs = (blob, name) => { const u = URL.createObjectURL(blob), a = document.createElement('a'); a.href = u; a.download = ((name || '').replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80) || 'picture') + '.' + ({'image/jpeg': 'jpg', 'image/gif': 'gif', 'image/webp': 'webp'}[blob.type] || 'png'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000); };
  const toBlob = (c, type) => new Promise(ok => c.toBlob(ok, type, .95));
  const saidSize = (w, h, own, id) => toast(own || isDg(id) ? `Downloaded, ${w} × ${h} pixels${isDg(id) ? '' : ': the original quality'}.` : `Downloaded, ${w} × ${h} pixels. This is the copy inside the document: the original is not on this computer.`, 'info', own ? 4000 : 8000);
  async function picSave(id, name, crop) {      // the original file; cropped: only the part that is shown, with all its pixels
    try {
      const o = await original(id); let b = o.blob, w = o.i.width, h = o.i.height;
      if (crop) { const c = document.createElement('canvas'); c.width = Math.max(1, Math.round(w * crop[2] / 100)); c.height = Math.max(1, Math.round(h * crop[3] / 100)); c.getContext('2d').drawImage(o.i, w * crop[0] / 100, h * crop[1] / 100, c.width, c.height, 0, 0, c.width, c.height); b = await toBlob(c, b.type === 'image/jpeg' ? 'image/jpeg' : 'image/png'); if (!b) throw new Error('This picture is too large to be cropped here. Download the whole one.'); w = c.width; h = c.height; }
      saveAs(b, name); saidSize(w, h, o.own, id);
    } catch (err) { toast(err.message, 'error'); }
  }
  async function figSave(p, name) {      // all the panels as one picture, as large as their originals allow
    try {
      const O = await Promise.all(p.P.map(s => original(/img:(\w+)/.exec(s)[1]))), L = p.let === 'none' ? 0 : Notes.PAN_LET, W = Math.round(6.4 * (p.w || 100)); panHand(p); const as = panAsp(p), T = Notes.panBoxes(panFit(p), W);
      const at = panHas(p).map((z, i) => { const c = Notes.picCrop(p.P[i]), w = z.W, h = z.H - L, b = w / h, a = as[i]; let src = c || [0, 0, 100, 100], r = [z.x, z.y + L, w, h]; if (z.a && Math.abs(b / a - 1) > .004) { if (z.w) { const k = Math.min(1, a / b), w1 = w * k, h1 = w1 / a; r = [z.x + (w - w1) / 2, z.y + L + (h - h1) / 2, w1, h1]; } else src = Notes.panCover(c, a, b); } return {src, r, k: O[i].i.width * src[2] / 100 / r[2]}; });
      const k = Math.min(Math.max(1, ...at.map(x => x.k)), 9000 / Math.max(T.W, T.H), Math.sqrt(6e7 / (T.W * T.H))), c = document.createElement('canvas'), g = c.getContext('2d'); c.width = Math.round(T.W * k); c.height = Math.round(T.H * k); g.fillStyle = '#' + (p.bg || 'ffffff'); g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high';
      at.forEach(({src, r}, i) => { const o = O[i].i; g.drawImage(o, o.width * src[0] / 100, o.height * src[1] / 100, o.width * src[2] / 100, o.height * src[3] / 100, ...r.map(v => v * k)); });
      if (L) { g.fillStyle = p.bg ? Notes.panInk(p.bg) : '#111'; g.font = `bold ${14.67 * k}px Arial, Helvetica, sans-serif`; g.textBaseline = 'middle'; panHas(p).forEach((z, i) => g.fillText(String.fromCharCode((p.let === 'a' ? 97 : 65) + i % 26), z.x * k, (z.y + L / 2) * k)); }
      let b = await toBlob(c, 'image/png'); if (!b || b.size > 3e7) b = await toBlob(c, 'image/jpeg'); if (!b) throw new Error('This figure is too large to be made here.'); saveAs(b, name);
      const miss = O.filter((o, i) => !o.own && !isDg(/img:(\w+)/.exec(p.P[i])[1])).length; toast(`Downloaded, ${c.width} × ${c.height} pixels.${miss ? ` For ${miss === O.length ? 'these pictures' : miss === 1 ? 'one picture' : miss + ' pictures'} the original is not on this computer: the copy inside the document was used.` : ''}`, 'info', miss ? 8000 : 4000);
    } catch (err) { toast(err.message, 'error'); }
  }
  function picDownload(ta, y, btn) {      // from the bar of a picture or of a figure
    const p = panRead(ta, y); if (!p) return; const info = s => { const m = new RegExp(Notes.PIC_G.source).exec(s); return {name: m[1], id: m[2], crop: Notes.picCrop(s)}; }, lab = y.cap ? Links.capOf(ta.value.slice(...y.cap).replace(AL_MARK, ''), true)?.label : '', many = isPan(p), i = many ? objP.pan : 0, one = i == null ? null : info(y.pic ? ta.value.slice(y.pic.f, y.pic.t) : p.P[i]);
    const opt = [...(one ? [[`${many ? 'This picture' : 'The picture'}${one.crop ? ', whole' : ''}`, 'The original file, if it is on this computer', () => picSave(one.id, one.name)]] : []), ...(one?.crop ? [[`${many ? 'This picture' : 'The picture'}, as it is cropped`, 'Only the part that is shown', () => picSave(one.id, one.name, one.crop)]] : []), ...(many ? [['The whole figure', 'All the panels in one picture, as large as it can be', () => figSave(p, lab || 'Figure')]] : [])];
    if (opt.length === 1) return opt[0][2](); const m = panPop(btn, 'Download', `<div class="dl">${opt.map(([l, d], k) => `<button type="button" data-k="${k}"><b>${l}</b><small>${d}</small></button>`).join('')}</div>`); m?.addEventListener('click', e => { const b = e.target.closest('[data-k]'); if (b) { m.remove(); opt[+b.dataset.k][2](); } });
  }
  const toText = () => $('#dx-text', D.host)?.focus({preventScroll: true});
  function newDiagram(cap = {}) {
    if (!D.can) return; if (!edMode()) return toast('Switch to Edit to add a diagram.'); objOff(); closePop(); const doc = D.id;
    Diagram.open({back: toText, save: async p => { if (D.id !== doc || !$('#dx-text', D.host)) throw new Error('The document was closed: open it again to add the diagram.'); await insertImage(new File([p.blob], Diagram.nameOf(p.data) + '.png', {type: 'image/png'}), {...cap, raw: true, pc: Diagram.percent(p.w)}); }});
  }
  async function editDiagram(id, from = null) {
    const ta = $('#dx-text', D.host), doc = D.id; if (!ta || !D.can || !edMode()) return toast('Switch to Edit to change a diagram.'); objOff(); let data = null;
    try { data = Diagram.read(await (await fetch(`${base()}/${q(D.id)}/images/${id}`)).arrayBuffer()); } catch { /* said below */ } if (!data) return toast('This diagram could not be opened.', 'error'); if (D.id !== doc) return;
    Diagram.open({data, isNew: false, back: toText, save: async p => {
      if (D.id !== doc || !$('#dx-text', D.host)) throw new Error('The document was closed: open it again to save the diagram.'); const r = await postImage(Diagram.nameOf(p.data), p.blob, [id]); absorb(r); const t = $('#dx-text', D.host), v = t.value;
      const all = [...v.matchAll(new RegExp(`!\\[([^\\]\\n]*)\\]\\(img:${id}\\)${Notes.PIC_OPT}`, 'g'))], near = from == null ? all : all.sort((a, b) => Math.abs(a.index - from) - Math.abs(b.index - from)).slice(0, 1);      // the one that was clicked; from Pictures: all of them
      if (!near.length) { if (from == null) toast('The diagram is saved in Pictures.'); else { insertAtCursor(`\n\n![${Diagram.nameOf(p.data)}](img:${r.image}){${Diagram.percent(p.w)}%}\n\n`); toast('The diagram had been taken out of the text: it is at the cursor now.', 'info', 6000); } paintSide(); return; }
      const ed = near.sort((a, b) => a.index - b.index).map(m => { const w = m[2] ? Math.min(100, Math.max(5, Math.round(m[2] * p.w / (p.was?.w || p.w)))) : 0; return {at: m.index, del: m[0].length, ins: `![${/^Diagram\b/.test(m[1]) ? Diagram.nameOf(p.data) : m[1]}](img:${r.image})${Notes.picMark({w, fl: Notes.picOpt(m[2], m[3]).fl})}`}; });      // the text in it keeps its size
      put(t, ed, near[0].index + ed[0].ins.length); paintSide(); tblTools();
    }});
  }
  function newCollage() {
    if (!D.can) return; if (!edMode()) return toast('Switch to Edit to add a collage.'); objOff(); closePop(); const doc = D.id;
    const there = () => { if (D.id !== doc || !$('#dx-text', D.host)) throw new Error('The document was closed: open it again to add the collage.'); };
    Collage.open({pieces: async (F, tree, let_) => {
      there(); const P = []; for (const f of F) P.push(await picFile(f, Math.max(60000, Math.min(230000, Math.round(800000 / F.length))))); there(); const mk = t => typeof t === 'number' ? {k: 'p', a: 0, s: P[t]} : {k: t.d, c: t.c.map(mk)};
      figInsert('{center}' + panText({P, let: let_, n: 0, w: 0, bg: '', T: mk(tree)}), 'Collage added. Click a picture in it to resize it by itself.');
    }, save: async (blob, name, big) => { there(); await insertImage(new File([blob], name + '.jpg', {type: 'image/jpeg'}), {raw: true, said: 'Collage added.', big}); }});
  }
  async function insertImage(file, cap = {}) {
    if (!D.can) return;
    if (!edMode()) { toast('Switch to Edit to insert pictures.'); return; }
    try {
      const blob = cap.raw ? file : await shrink(file); if (!cap.raw && blob === file && /png/.test(file.type)) { const x = Diagram.read(await file.arrayBuffer()); if (x) cap = {...cap, pc: Diagram.percent(Diagram.svg(x).w)}; }
      const name = (file.name || 'picture').replace(/\.[^.]+$/, '').replace(/[\[\]()\n]/g, ' ').trim().slice(0, 60) || 'picture';
      const r = await postImage(name, blob);
      absorb(r); if (!cap.raw || cap.big) keepOriginal(r.image, cap.big || file); paintSide();
      const ta = $('#dx-text', D.host); let e = ta.selectionEnd; if (ta.selectionStart === e) { const t = ta.value; let nl = t.indexOf('\n', e); e = nl < 0 ? t.length : nl; while (t.slice(t.lastIndexOf('\n', e - 1) + 1, e).includes('|') && e < t.length) { nl = t.indexOf('\n', e + 1); e = nl < 0 ? t.length : nl; } ta.setSelectionRange(e, e); }   // a picture goes on its own line, after the current one
      const v = ta.value, s = ta.selectionStart, pre = s && v[s - 1] !== '\n' ? '\n\n' : '', md = `${pre}{center}![${name}](img:${r.image})${cap.pc ? `{${cap.pc}%}` : ''}${cap.keep != null && (e = v.slice(ta.selectionEnd), !e.trim() || e.startsWith('\n\n')) ? '' : '\n\n'}`;
      const back = cap.keep != null && ta.rich ? s : null; insertAtCursor(md); toast(cap.said || (cap.raw ? 'Diagram added.' : 'Picture added.'));
      if (ta.rich && ta.isConnected) { const x = ta.things().find(y => y.kind === 'fig' && y.f <= s + pre.length && s + pre.length <= y.t); if (x) capForm(ta, x, {label: cap.label, keep: back ?? ta.selectionStart, auto: true}); }
    } catch (err) { if (cap.raw) throw err; toast(err.message, 'error'); }
  }
  // the tables of a proposal (blocks.js): which ones, for how many work packages, months…; they go at the cursor, each with its caption
  function blocksDialog() {
    const ta0 = $('#dx-text', D.host); if (!ta0 || !D.can) return; if (!edMode()) return toast('Switch to Edit to insert tables.'); const at0 = ta0.selectionStart; let P = {}; try { P = JSON.parse(localStorage.getItem('papershelf-blocks') || '{}'); } catch (e) { /* ignore */ }
    P = {wp: 4, months: 36, years: 3, people: 3, over: 25, ...P}; const num = (k, l, max) => `<label>${l}<input class="input" type="number" min="${k === 'over' ? 0 : 1}" max="${max}" data-bk="${k}" value="${P[k]}"></label>`;
    const m = modal(`<h3>Tables for a proposal</h3><div class="dx-blk">${Blocks.KINDS.map(([k, n, d]) => `<label class="dx-mopt"><input type="checkbox" value="${k}"> <span><b>${n}</b> <span class="muted small">${d}</span></span></label>`).join('')}</div>
      <div class="dx-blkn">${num('wp', 'Work packages', 12)}${num('months', 'Months', 96)}${num('years', 'Years', 7)}${num('people', 'Partners', 20)}${num('over', 'Indirect %', 99)}</div>
      <p class="muted small">Totals are calculated by themselves. Everything can be changed later, as in any table.</p>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="bk-go" disabled>Insert</button></div>`), go = $('#bk-go', m.el);
    m.el.addEventListener('change', () => { go.disabled = !$('.dx-blk input:checked', m.el); });
    go.onclick = () => {
      for (const i of $$('[data-bk]', m.el)) P[i.dataset.bk] = Math.max(+i.min, Math.min(+i.max, Math.round(+i.value) || +i.min)); try { localStorage.setItem('papershelf-blocks', JSON.stringify(P)); } catch (e) { /* ignore */ }
      const K = $$('.dx-blk input:checked', m.el).map(i => i.value); m.close(); const ta = $('#dx-text', D.host); if (!ta || !K.length) return; const v = ta.value, T = Clip.tableAt(v, at0); let e = T ? T.end : v.indexOf('\n', at0); if (e < 0) e = v.length;
      const c = Links.captions(v.slice(0, e)).filter(x => x.g === 'tab-').pop(), first = c ? c.n + 1 : +(/\d+$/.exec(nextLabel('tab', '', e)) || [1])[0]; let n = numOn() ? first : +(/\d+$/.exec(nextLabel('tab')) || [1])[0];
      const out = K.flatMap(k => { const t = Blocks.make(k, P), name = Blocks.KINDS.find(x => x[0] === k)[3]; return [].concat(t).map((x, i, A) => `**Table ${n++}. ${name}${A.length > 1 ? ` (WP${i + 1})` : ''}.**\n\n${x}`); }).join('\n\n');
      const pre = !v.slice(0, e).trim() ? '' : v.slice(0, e).endsWith('\n\n') ? '' : v[e - 1] === '\n' ? '\n' : '\n\n', post = /^\n[ \t]*(\n|$)/.test(v.slice(e)) ? '' : '\n\n'; put(ta, [{at: e, del: 0, ins: pre + out + post}], e + pre.length + out.length); ta.focus({preventScroll: true}); paintSide(); numSoon(true); toast(K.length > 1 ? 'Tables added.' : 'Table added.');
    };
  }
  /* ---- a figure with panels (notes.js: panelHtml): the pictures of one line, their letters, how many in a row and how wide it all is */
  const PAN_ONE = () => new RegExp(Notes.PIC_SRC, 'g');
  const cropOnly = y => { const c = Notes.picCrop(y); return y.replace(/\{\d{1,3}%[^{}\n]{0,60}\}$/, '') + (c ? Notes.picMark({w: 100, crop: c}) : ''); };      // a panel has the width of its place
  // the figure of a line, in its pieces; a picture by itself is a figure with one panel
  // T: the panels put by hand (notes.js: panTree); there each picture has what is written of it (s)
  function panParse(m, f = 0) { const P = m[1].match(PAN_ONE()).map(cropOnly), T = /^[hv]/.test(m[3] || '') ? Notes.panTree(m[3], P.length) : null; if (T) for (const y of Notes.panLeaves(T)) if (y.k === 'p') y.s = P[y.i]; const p = {f: f + m.index, t: f + m.index + m[0].length, P, let: m[2], n: T ? 0 : +m[3] || 0, w: +m[4] || 0, bg: m[5] || '', T};
    if (T && Notes.panLeaves(T).some(y => y.k === 'o' && y.a)) { Notes.panBoxes(panFit(p), 6 * (p.w || 100)); p.held = Notes.panStr(T); } return p; }      // held: its pictures have their sizes, which stay when one comes or goes
  function panRead(ta, x) {
    const s = seen(ta, x.f, x.t), m = new RegExp(Notes.PAN_SRC).exec(s); if (m) return panParse(m, x.f);
    const o = PAN_ONE().exec(s); return o ? {f: x.f + o.index, t: x.f + o.index + o[0].length, P: [cropOnly(o[0])], let: 'A', n: 0, w: 0, T: null} : null;
  }
  const panReal = t => Notes.panLeaves(t).filter(y => !Notes.panBlank(y));      // not the blank space
  const isPan = p => !!p && (p.P.length > 1 || !!p.T), panHas = p => p.T ? Notes.panLeaves(p.T).filter(y => y.k === 'p') : [], panSet = (p, i, s) => { p.P[i] = s; const y = panHas(p)[i]; if (y) y.s = s; };
  function panText(p) {
    if (p.T) { p.T = Notes.panTidy(p.T); if (p.held && !p.laid && p.T.c && Notes.panStr(p.T) !== p.held) panLay(p, 600, null, undefined, 6 * (p.w || 100));      // one came or went: the figure stays as wide as it was
      const L = panHas(p); p.P = L.map(y => y.s); if (!p.T.c) p.T = null; }
    if (p.bg && !p.T && p.P.length > 1) panHand(p);
    if (p.P.length < 2 && !p.T) return p.P[0] ? p.P[0].replace(/\{[^{}\n]*\}$/, '') + (p.w || Notes.picCrop(p.P[0]) ? Notes.picMark({w: p.w || 100, crop: Notes.picCrop(p.P[0])}) : '') : '';
    return `${p.P.join(' ')} {panels:${p.let}${p.T ? ' ' + Notes.panStr(p.T) : p.n ? ' ' + p.n : ''}${p.w ? ` ${p.w}%` : ''}${p.bg ? ' c' + p.bg : ''}}`;
  }
  const panAsp = p => p.P.map(s => Math.min(8, Math.max(.15, Notes.cropAsp(/img:(\w+)/.exec(s)[1], Notes.picCrop(s))))), panFit = p => Notes.panFit(p.T, panAsp(p), p.let === 'none' ? 0 : Notes.PAN_LET);
  function panHand(p) {      // from rows to panels that can be put anywhere
    if (p.T) return p.T; const R = p.P.length < 2 ? [[{i: 0}]] : Notes.panelRows(panAsp(p), p.n); let i = 0; p.T = Notes.panTidy({k: 'v', c: R.map(l => ({k: 'h', c: l.map(y => y.i < 0 ? {k: 'o', a: y.a, w: true} : {k: 'p', a: 0, i, s: p.P[i++]})}))}); p.n = 0; return p.T;
  }
  const panUp = (t, z) => { for (const y of t.c || []) { if (y === z) return t; const u = panUp(y, z); if (u) return u; } return null; };
  function panAdd(p, at, side, leaf) {      // a piece next to another one (at: null: next to all of them)
    panHand(p); const k = side === 'left' || side === 'right' ? 'h' : 'v', first = side === 'left' || side === 'up', z = at || p.T, u = z === p.T ? null : panUp(p.T, z);
    if (u?.k === k) u.c.splice(u.c.indexOf(z) + (first ? 0 : 1), 0, leaf); else { const y = {k, c: first ? [leaf, z] : [z, leaf]}; if (u) u.c[u.c.indexOf(z)] = y; else p.T = y; } p.T = Notes.panTidy(p.T);
  }
  function panOut(p, z) {      // a piece goes away, and the others take its room; the last one keeps the size it had
    if (p.P.length < 2 && !p.T) return; panHand(p); const u = panUp(p.T, z); if (!u) return; const o = Notes.panLeaves(p.T).filter(y => y !== z); let w = 0; if (o.length === 1) { Notes.panBoxes(panFit(p), 600); w = o[0].W / 600; }
    u.c.splice(u.c.indexOf(z), 1); p.T = Notes.panTidy(p.T); if (w) p.w = Math.max(5, Math.round((p.w || 100) * w)) % 100;
  }
  /* the sizes of the pictures. Each has its width (W) and is always whole; what is left around one that is smaller than its place is blank space, made again each time (panLay).
     So nothing has to be taken away by hand, and a picture that changes leaves the others as they are. ax, ay: it is on the right, or at the bottom, of its place */
  function panBare(t) {      // without the blank space
    if (!t.c) return Notes.panBlank(t) ? null : t; const k = t.k === 'h' ? 'ax' : 'ay', lead = Notes.panBlank(t.c[0]), c = t.c.map(panBare).filter(Boolean); if (!c.length) return null; t.c = c; const y = c.length === 1 ? c[0] : t; if (lead) y[k] = true; return y;
  }
  function panDim(t, L) {      // X, Y: how large each piece is. A new one is as tall, or as wide, as the one next to it
    if (!t.c) { t.X = t.W; t.Y = t.W / t.as + L; return t; } const G = Notes.PAN_GAP * (t.c.length - 1), h = t.k === 'h', old = t.c.filter(y => y.c || y.W), near = old.map(y => panDim(y, L))[0];
    for (const y of t.c) if (!old.includes(y)) { if (y.k === 'o' && !y.a) y.as = near ? Math.min(2.5, Math.max(.5, near.X / near.Y)) : 1.4; y.W = !near ? 200 : h ? Math.max(36, (near.Y - L) * y.as) : near.X; panDim(y, L); }
    const X = t.c.map(y => y.X), Y = t.c.map(y => y.Y), sum = l => l.reduce((a, b) => a + b, G); t.X = h ? sum(X) : Math.max(...X); t.Y = h ? Math.max(...Y) : sum(Y); return t;
  }
  function panTo(t, w, L) { if (!t.c) { t.W = Math.max(8, w); return; } panDim(t, L); const G = t.k === 'h' ? Notes.PAN_GAP * (t.c.length - 1) : 0, k = (w - G) / (t.X - G); for (const y of t.c) panTo(y, y.X * k, L); }      // all of a piece larger or smaller
  function panRoom(t, most, a, L) {      // not wider than that: first those that are not a get smaller, each in proportion
    if (panDim(t, L).X <= most + .01) return; if (!t.c) { t.W = most; return; } if (t.k === 'v') { for (const y of t.c) panRoom(y, most, a, L); return; }
    const x = a && t.c.find(y => Notes.panLeaves(y).includes(a)); if (!x) return panTo(t, most, L); const O = t.c.filter(y => y !== x), sum = O.reduce((s, y) => s + y.X, 0), free = most - Notes.PAN_GAP * O.length; panRoom(x, free - O.reduce((s, y) => s + Math.min(y.X, 48 * Notes.panLeaves(y).length), 0), a, L); const k = (free - panDim(x, L).X) / sum; for (const y of O) panTo(y, y.X * k, L);
  }
  // a picture that filled a panel of another shape (before version 5.19 the others did, when one was resized) is whole again. Crop is another thing, and stays
  function panWhole(t) { for (const y of Notes.panLeaves(t)) if (y.k === 'p') { const r = panAsp({P: [y.s]})[0]; if (y.a && y.w && y.H) y.W = Math.min(y.W, y.W / y.a * r); y.a = 0; y.w = false; y.as = r; } else if (y.W) y.as = y.a || y.as || 1.4; }
  function panLay(p, full, a, L = p.let === 'none' ? 0 : Notes.PAN_LET, least = 0) {      // the figure with these widths, and blank space where nothing is
    const T = p.T = Notes.panTidy(panBare(p.T)), all = Notes.panLeaves(T); panWhole(T); panRoom(T, full, a, L); panDim(T, L); if (all.length > 1 && T.X < least) { panTo(T, T.X * Math.min(least / T.X, Math.max(1, full / T.Y)), L); panDim(T, L); } for (const y of all) if (y.k === 'o') { y.a = y.as; y.add = true; }
    const blank = r => ({k: 'o', a: r, w: true}), put = (y, k, s, W, H) => s < 1.5 ? y : {k, c: (k === 'h' ? y.ax : y.ay) ? [blank(W / H), y] : [y, blank(W / H)]};
    const make = (t, w) => { if (t.c) t.c = t.k === 'v' ? t.c.map(y => make(y, w)) : t.c.map(y => put(make(y, y.X), 'v', t.Y - y.Y, y.X, t.Y - y.Y)); return put(t, 'h', w - t.X, w - t.X, t.Y); };
    p.px = all.length < 2 ? T.X : Math.max(T.X, full * .2); p.T = Notes.panTidy(make(T, p.px)); p.w = Math.max(5, Math.round(100 * p.px / full)) % 100; p.laid = true; return p;
  }
  function panFill(p, z, s) {      // a picture in an empty panel, or in the blank space: as large as it can be there
    z.k = 'p'; z.s = s; if (z.a && z.W) { const d = z.w ? Notes.PAN_GAP : 0, r = panAsp({P: [s]})[0]; z.W = Math.max(36, Math.min(z.W - d, (z.H - d - (p.let === 'none' ? 0 : Notes.PAN_LET)) * r)); } z.a = 0; z.w = z.add = false; return z;
  }
  const PAN_MOST = 24, SLOT_IN = '<b>+</b><small>Click to add a picture, or drag one here</small><i title="Remove this empty panel">✕</i>';
  function panAddTo(ta, y, side, whole) {      // an empty panel, from the bar
    const w0 = y.pic ? picPct(ta, y.pic) : 0, p = panRead(ta, y); if (!p) return; const i = objP.pan ?? 0; panHand(p); if (panReal(p.T).length >= PAN_MOST) return toast('This figure has too many panels already.', 'info');
    if (w0) { const w = Math.min(100, side === 'left' || side === 'right' ? w0 * 2 : w0); p.w = w >= 100 ? 0 : Math.max(20, w); } panAdd(p, whole ? null : panHas(p)[i] || p.T, side, {k: 'o', a: 0}); objOff(); panWrite(ta, p, true); const z = figAt(ta, p.f); if (z) { objPop(ta, z, null); setTimeout(objSoon, 120); }
  }
  const figAt = (ta, f) => ta.things().find(z => z.kind === 'fig' && z.f <= f && f <= z.t) || null;
  const picFile = async (f, most) => { const name = (f.name || 'picture').replace(/\.[^.]+$/, '').replace(/[\[\]()\n]/g, ' ').trim().slice(0, 60) || 'picture', r = await postImage(name, await shrink(f, most)); absorb(r); keepOriginal(r.image, f); return `![${name}](img:${r.image})`; };
  function slotOf(ta, n) { const x = figAt(ta, ta.placeOf(n.closest('.dx-r-pans'))), p = x && panRead(ta, x), z = p?.T && Notes.panLeaves(p.T).filter(y => y.k === 'o')[+n.dataset.slot]; return z ? {x, p, z} : null; }
  async function slotFill(ta, n, files) {      // more pictures than one: the next empty panels too, and then new ones after them
    const F = [...files].filter(f => f.type.startsWith('image/')), s = slotOf(ta, n); if (!F.length || !s) return; const was = ta.value.slice(s.p.f, s.p.t), k = +n.dataset.slot, doc = D.id, at = s.p.f; n.classList.add('busy');
    try {
      const P = []; for (const f of F) P.push(await picFile(f)); if (D.id !== doc) return; const t2 = $('#dx-text', D.host), v = t2?.rich ? t2.value : ''; let f = v.slice(at, at + was.length) === was ? at : v.indexOf(was); const x = f >= 0 && figAt(t2, f), p = x && panRead(t2, x); if (!p?.T) { paintSide(); return toast('The empty panel is not there any more: the picture is in the Pictures tab.', 'info', 6000); }
      let last = null; for (const s1 of P) { const O = Notes.panLeaves(p.T).filter(y => y.k === 'o'), z = last ? O.find(y => !Notes.panBlank(y)) : O[k]; if (z) last = panFill(p, z, s1); else { last = {k: 'p', a: 0, s: s1, i: 0}; panAdd(p, panHas(p).at(-1), 'right', last); } } panWrite(t2, p, true); paintSide();
    } catch (err) { toast(err.message, 'error'); } finally { n.classList.remove('busy'); }
  }
  function slotClick(e) {
    const n = e.target.closest?.('.dx-slot'), ta = n && inTx(n) ? theTx(n) : null; if (!ta?.rich || !D.can || !edMode() || ta.held()) return false; objOff();
    if (e.target.closest('i')) { const s = slotOf(ta, n); if (s) { panOut(s.p, s.z); panWrite(ta, s.p, true); } return true; }
    const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = 'image/jpeg,image/png,image/gif,image/webp'; i.onchange = () => slotFill(ta, n, i.files); i.click(); return true;
  }
  // a picture dragged onto an empty panel, or to a side of another picture. src: {x, i: which panel}; to: {at: the figure, slot | pan and side, or swap}
  function panDrop(ta, src, to) {
    const x = src.x, y = figAt(ta, to.at), p = y && panRead(ta, y); if (!p) return; const many = src.i != null, same = many && y.f === x.f; const w0 = !isPan(p) ? picPct(ta, picAt(ta, p.f)) : 0; panHand(p); const T = Notes.panLeaves(p.T), z = to.slot != null ? T.filter(k => k.k === 'o')[to.slot] : panHas(p)[to.pan]; if (!z) return;
    if (to.slot == null && !to.swap && !same && panReal(p.T).length >= PAN_MOST) return toast('This figure has too many panels already.', 'info');
    const put1 = s => { if (to.slot != null) return panFill(p, z, s); const l = {k: 'p', a: 0, s}; panAdd(p, z, to.side, l); if (w0) { const w = Math.min(100, /left|right/.test(to.side) ? w0 * 2 : w0); p.w = w >= 100 ? 0 : Math.max(20, w); } return l; };
    if (same) { const a = panHas(p)[src.i]; if (!a || a === z) return; if (to.swap) { [a.s, z.s] = [z.s, a.s]; a.a = z.a = 0; } else { put1(a.s); panOut(p, a); } return panWrite(ta, p, true); }
    const v = ta.value, ed = []; let num = null, said = '';
    if (many) { const q0 = panRead(ta, x); panHand(q0); const a = panHas(q0)[src.i]; if (!a) return; const s = a.s; panOut(q0, a); ed.push({at: q0.f, del: q0.t - q0.f, ins: panText(q0)}); put1(s); }
    else {
      const P = x.pic, l = put1(cropOnly(v.slice(P.f, P.t)));
      if (x.loose || x.own) { const sp = /\s/.test(v[P.f - 1] || ' ') && v[P.t] === ' ' ? 1 : 0; ed.push({at: P.f, del: P.t - P.f + sp, ins: ''}); }
      else {
        const c = x.cap, a = c ? Math.min(x.f, c[0]) : x.f, b = c ? Math.max(x.t, c[1]) : x.t, n = /^\n{0,2}/.exec(v.slice(b))[0].length, m = n ? 0 : /\n{0,2}$/.exec(v.slice(0, a))[0].length; ed.push({at: a - m, del: b + n - a + m, ins: ''});
        if (c) {      // its caption goes with it: the caption of the figure, or some more words in the one that is there
          const raw = v.slice(...c), s = raw.replace(AL_MARK, '').trim(), lab = Links.capOf(raw, true)?.label, k = lab ? s.indexOf(lab) : -1;
          if (!y.cap) ed.push({at: y.t, del: 0, ins: '\n\n' + raw});
          else {
            let more = k < 0 ? s : s.slice(k + lab.length).replace(/^[\s.:|\u2013\u2014\-]+/, ''); if (k > 0 && s.slice(0, k).includes('**')) more = /^\s*\*\*/.test(more) ? more.replace(/^\s*\*\*[\s.:|]*/, '') : '**' + more; more = more.replace(/^\*\*\s*\*\*\s*/, '').trim();
            const i = panHas(p).indexOf(l), L = p.let === 'none' ? '' : `(${String.fromCharCode((p.let === 'a' ? 97 : 65) + i)}) `; if (more) ed.push({at: y.own ? y.t : y.cap[1], del: 0, ins: ` ${L}${more}`});
            if (numOn()) { const at = (hasTabs(D.R) ? curTab().s : 0) + c[0], {M} = numGroups(D.R.F.text); for (const [g, G] of M) { const o = G.find(q1 => q1.l === at); if (o && G.every((q1, j) => q1.n === j + 1)) num = {k: g, n: o.n}; } } said = 'Its caption is now part of the caption of the figure.';
          }
        }
      }
    }
    const s = panText(p), al = AL_MARK.test(v.slice(y.f, y.t)) || !w0 ? '' : '{center}'; ed.push({at: p.f, del: p.t - p.f, ins: al + s}); ed.sort((a, b) => a.at - b.at || a.del - b.del); const f = p.f + ed.filter(k => k.at < p.f).reduce((t, k) => t + k.ins.length - k.del, 0) + al.length;
    put(ta, ed, f + s.length); const r = num ? renumber([num.k], {all: true, gone: [num]}) : null; if (r) numKeep(); else if (x.cap) numSoon(true, 0); paintSideSoon(); autoSoon(0); tblTools(); if (said) toast(said + (r?.lost ? ` ${r.lost} mention${r.lost === 1 ? '' : 's'} of it in the text ${r.lost === 1 ? 'is' : 'are'} now “?”.` : ''), 'info', 6000);
  }
  function panWrite(ta, p, mid) { const line = ta.value.slice(ta.value.lastIndexOf('\n', p.f - 1) + 1, p.f), al = mid && !line.trim() && (p.w || p.P.length > 1 || p.T) ? '{center}' : '', s = al + panText(p), was = ta.value.slice(p.f, p.t); let a = 0, b = 0; while (a < s.length && a < was.length && s[a] === was[a]) a++; while (b < s.length - a && b < was.length - a && s[s.length - 1 - b] === was[was.length - 1 - b]) b++; if (s === was) return; if (!mineAt(ta, p.f + a, p.t - b)) a = b = 0; put(ta, [{at: p.f + a, del: was.length - a - b, ins: s.slice(a, s.length - b)}], p.f + s.length); tblTools(); paintSideSoon(); }
  function pickPanels() {      // a new one at the cursor; others are added from the bar of the figure
    const i = document.createElement('input'); i.type = 'file'; i.multiple = true; i.accept = 'image/jpeg,image/png,image/gif,image/webp';
    i.onchange = async () => {
      const F = [...i.files], ta = $('#dx-text', D.host); if (!F.length || !ta || !D.can) return; if (!edMode()) return toast('Switch to Edit to insert pictures.');
      if (F.length < 2) { toast('Choose two or more pictures at once for a figure with panels. With one, use “+ Panel” in the bar of a picture.', 'info', 7000); return insertImage(F[0]); }
      F.sort((a, b) => a.name.localeCompare(b.name, undefined, {numeric: true}));
      try {
        const P = []; for (const f of F) P.push(await picFile(f));
        figInsert('{center}' + P.join(' ') + ' {panels:A}', 'Figure added.');
      } catch (err) { toast(err.message, 'error'); }
    }; i.click();
  }
  function figInsert(s, said) {      // a figure with panels, after the line of the cursor, and the box for its caption
    const ta2 = $('#dx-text', D.host); if (!ta2?.isConnected) return;
    let e = ta2.selectionEnd; const T = Clip.tableAt(ta2.value, e); if (T) e = T.end; else { const nl = ta2.value.indexOf('\n', e); e = nl < 0 ? ta2.value.length : nl; }
    const v = ta2.value, pre = !v.slice(0, e).trim() || v.slice(0, e).endsWith('\n\n') ? '' : v[e - 1] === '\n' ? '\n' : '\n\n', post = /^\n[ \t]*(\n|$)/.test(v.slice(e)) ? '' : '\n\n'; put(ta2, [{at: e, del: 0, ins: pre + s + post}], e + pre.length + s.length); paintSide(); toast(said, 'info', 6000);
    if (ta2.rich) { const x = ta2.things().find(y => y.kind === 'fig' && y.f === e + pre.length); if (x) capForm(ta2, x, {keep: ta2.selectionStart, auto: true}); }
  }
  function pickImage(cap) {
    const i = document.createElement('input'); i.type = 'file'; i.accept = 'image/jpeg,image/png,image/gif,image/webp';
    i.onchange = () => i.files[0] && insertImage(i.files[0], cap); i.click();
  }
  function mediaHtml() {
    const R = D.R, used = id => R.F.text.includes(`img:${id}`), old = D.can && D.mode === 'write' ? oldDiagrams() : [], hid = new Set(old.map(i => i.id));
    return `<p class="muted small">Pictures are stored inside the document, so everybody in the group sees them (24 pictures, 2 MB at most). Use <b>Insert ▸ Picture</b> in the toolbar, or paste or drop an image into the text. <b>Insert ▸ Collage</b> puts several together, <b>Insert ▸ Diagram</b> draws a flowchart or a scheme.</p>
      ${old.length ? `<p class="small">${old.length === 1 ? 'One earlier version of a diagram is' : old.length + ' earlier versions of diagrams are'} kept for Undo, until the room is needed. <button class="btn small" data-dx="dg-old">Delete ${old.length === 1 ? 'it' : 'them'}</button></p>` : ''}
      ${(R.images || []).filter(i => !hid.has(i.id)).map(i => `<div class="dx-media"><img src="${base()}/${q(D.id)}/images/${i.id}" alt=""><div><b>${esc(i.name || 'picture')}</b><small>${Math.round(i.n / 1024)} KB${used(i.id) ? ' · used in the text' : ' · not used in the text'}</small>
        <div class="dx-row"><button class="btn small" data-dx-imgsave="${i.id}" title="In the best quality there is on this computer">${ic('download')}Download</button>${D.can && D.mode === 'write' ? `<button class="btn small" data-dx-imgins="${i.id}|${esc(i.name || 'picture')}">Insert again</button>${i.dg ? `<button class="btn small" data-dx-dg="${i.id}">${ic('pen')}Edit diagram</button>` : ''}` : ''}${D.can ? `<button class="btn small" data-dx-imgdel="${i.id}" title="Delete this picture${used(i.id) ? ' (it is also removed from the text)' : ''}">${ic('trash')}Delete</button>` : ''}</div></div></div>`).join('') || '<p class="muted small dx-none">No pictures yet.</p>'}`;
  }
  async function deletePicture(id) {
    const ta = $('#dx-text', D.host), re = new RegExp(`(?:^[ \\t]*\\{(?:left|center|right|justify)\\}[ \\t]*(?=!\\[[^\\]\\n]*\\]\\(img:${id}\\)(?:\\{[^{}\\n]*\\})?[ \\t]*$))?!\\[[^\\]\\n]*\\]\\(img:${id}\\)(?:\\{\\d{1,3}%[^{}\\n]*\\})?\\n{0,2}`, 'gm'), inUse = D.R.F.text.includes(`img:${id}`);
    if (inUse && (!ta || D.mode !== 'write')) { toast('This picture is used in the text. Switch to Edit to delete it: it is removed from the text too.', 'info', 6000); return; }
    const ok = await confirmBox(inUse ? 'Delete this picture?' : 'Delete this picture?',
      inUse ? 'This picture is used in the text. If you delete it, it is also removed from the text.' : 'It disappears from the group\'s copy of the document. Nothing in the text shows it.', {ok: 'Delete', danger: true});
    if (!ok) return;
    try {
      if (inUse && ta) {      // take the picture out of the text first (one edit, can be undone)
        const v = D.R.F.text; let out = v.replace(new RegExp(Notes.PAN_SRC, 'g'), (...a) => { if (!a[0].includes(`img:${id}`)) return a[0]; const p = panParse(Object.assign([a[0], a[1], a[2], a[3], a[4], a[5]], {index: 0})); if (p.T) for (const z of panHas(p)) { if (z.s.includes(`img:${id}`)) { z.k = 'o'; delete z.s; } } else p.P = p.P.filter(s => !s.includes(`img:${id}`)); return p.T ? panHas(p).length ? panText(p) : '' : p.P.length ? panText(p) : ''; }).replace(re, '').replace(/\n{3,}/g, '\n\n');
        if (out !== v) { editFull(out); ta.value = D.R.B.text; autosize(ta); paintMirror(); }
      }
      absorb(await api(`${base()}/${q(D.id)}/images/${id}`, {method: 'DELETE'})); paintSide(); paintMirror();
    } catch (err) { toast(err.message, 'error'); }
  }
  /* ------------------------------------------------------------- reference suggestions (matched on this computer) */
  const REFS_HINT = '<p class="muted small">Put the cursor after a sentence, or select it: the papers that fit are shown here. Or type <code>[@</code> in the text. Matching is done on this computer.</p>';
  // what the suggestions are for: the text up to the cursor (the server takes the sentence that ends there), or the selected words
  const refsAt = ta => ({before: ta.value.slice(Math.max(0, ta.selectionStart - 6000), ta.selectionStart), after: ta.value.slice(ta.selectionEnd, ta.selectionEnd + 1000), selected: ta.value.slice(ta.selectionStart, ta.selectionEnd).slice(0, 3000)});
  async function askRefs(at, query) { return api(`${base()}/${q(D.id)}/refs`, {method: 'POST', body: {...at, query}}); }
  // a real group has papers of its own, and one more in it is something to agree to; in a private document, or one shared on its own, a citation is just a citation
  const inGroup = () => D.R?.kind !== 'doc' && (D.R?.people || []).length > 1;
  const addTip = () => inGroup() ? 'Adds this paper to the group (title, authors, year and DOI, never the PDF) and cites it'
    : 'Puts the citation in the text and the paper in the reference list' + ((D.R?.people || []).length > 1 ? '. The people in this document see only the reference, never the PDF or your notes' : '');
  // a paper of my library goes among the references of this document (or in its group): its label for [@…]; null = cancelled
  async function citeFromLibrary(pid, there = false) {      // there: the group has this paper already
    if (!there && inGroup() && D.ackLib !== D.sid) {
      if (!await confirmBox('Add this paper to the group?', 'The group will see its title, authors, year and DOI (never the PDF or your notes). Then it is cited like the others.', {ok: 'Add and cite'})) return null;
      D.ackLib = D.sid;
    }
    const r = await api(`/api/shares/${q(D.sid)}/papers`, {method: 'POST', body: {paper_ids: [pid]}}); await pull();
    return (D.R.papers || []).find(p => p.key === r.keys?.[pid])?.label || '';
  }
  function refsHtml(r) {
    const g = r.group.map(x => paperHtml(x, 100, x.why.length ? `<small>matches: ${esc(x.why.join(', '))}</small>` : '')).join('');
    const l = r.library.map(x => libHtml(x, 100, x.why.length ? `<small>matches: ${esc(x.why.join(', '))}</small>` : '')).join('');
    const say = r.about ? `<p class="dx-about" title="${esc(r.about)}">${r.scope === 'paragraph' ? 'No paper fits this sentence, these fit its paragraph:' : r.scope === 'before' ? 'No paper has the words you selected, these fit the text before them:' : 'For:'} <q>${r.about.length > 110 ? '… ' + esc(r.about.slice(-110).replace(/^\S*\s/, '')) : esc(r.about)}</q></p>` : '';
    if (!r.about) return '<p class="muted small">Write a sentence, or put the cursor after one: the papers that fit it are shown here.</p>';
    return (g || l) ? `${say}${g}${l ? `<h4 class="dx-h">${inGroup() ? 'From your library, not in the group yet' : 'From your library'}</h4>${l}` : ''}` : `${say}<p class="muted small">None of your papers fits this text. Search above, or pick a paper from the list below.</p>`;
  }
  // the text selected in the document (without its marks), to look for it
  const selNow = () => { const ta = edMode() && $('#dx-text', D.host); return ta && ta.selectionEnd > ta.selectionStart ? ta.value.slice(ta.selectionStart, ta.selectionEnd) : ''; };
  function selQuery() {
    const s = stripMd(selNow().replace(/\[[^\]\n]*@[^\]\n]*\]/g, ' ')).replace(/\bet\s+al\b\.?|\s(?:and|e)\s(?=\p{Lu})|[^\p{L}\p{N}.\-'’/]+/gu, ' ').replace(/(^|\s)[.\-'’/]+|[.\-'’/]+(?=\s|$)/g, ' ').replace(/\s+/g, ' ').trim();
    return s.length > 80 ? s.slice(0, 80).replace(/\s\S*$/, '') : s;
  }
  // with something typed in the search box only what was found is shown; the suggestions come back under it for a text that is selected
  const cqOnly = () => !!(D.cq || '').trim();
  function cqShow() { const m = $('#dx-cmore', D.host), l = $('#dx-plist', D.host); if (m) m.hidden = cqOnly() && !selNow(); if (l) l.hidden = cqOnly(); }
  // Cite is ready to search; the text selected in the document stays selected, and the suggestions are for it
  function openCiteTab() {
    const ed = edMode() && $('#dx-text', D.host); D.side = 'cite'; if (ed) D.sel = selection();
    paintSide(); refsSoon(0); if (ed) $('#dx-cq', D.host)?.focus({preventScroll: true});
  }
  async function findPapers() {
    const v = (D.cq || '').trim(), box = $('#dx-qres', D.host); if (!box) return;
    if (!v) { D.cqHtml = ''; box.innerHTML = ''; return; }
    try {
      const r = await api(`${base()}/${q(D.id)}/find`, {method: 'POST', body: {query: v}});
      if ((D.cq || '').trim() !== v) return;      // typed on meanwhile
      const g = r.group.map(x => paperHtml(x, 110)).join('');
      const l = r.library.map(x => libHtml(x, 110)).join('');
      D.cqHtml = g || l ? `${g}${l ? `<h4 class="dx-h">${inGroup() ? 'From your library, not in the group yet' : 'From your library'}</h4>${l}` : ''}` : '<p class="muted small dx-none">No paper matches. Check the spelling, or add the paper to your library first.</p>';
      box.innerHTML = D.cqHtml; cqShow();
    } catch (err) { box.innerHTML = `<p class="muted small">${esc(err.message)}</p>`; }
  }
  let refsT = null, refsSeq = 0;
  async function refsNow(auto) {
    clearTimeout(refsT);
    const ta = $('#dx-text', D.host); if (!ta || !D.can) { if (!auto) toast('Switch to Edit and put the cursor after a sentence first.'); return; }
    if (D.side !== 'cite') { D.side = 'cite'; paintSide(); }
    const at = refsAt(ta), key = JSON.stringify([D.id, D.tab, at]), box = $('#dx-sugrefs', D.host);
    if (auto && key === D.refsKey) { box?.classList.remove('old'); return; }
    if (auto && !ta.selectionEnd) { refsSeq++; D.refsHtml = ''; D.refsKey = null; if (box) { box.innerHTML = REFS_HINT; box.classList.remove('old'); } return; }      // the cursor was never put in the text
    const seq = ++refsSeq; let html, k = key;
    if (box) { box.classList.add('old'); if (!D.refsHtml) box.innerHTML = '<p class="muted small">Looking…</p>'; }
    const words = selQuery(); cqShow();
    try {
      const [r, f] = await Promise.all([askRefs(at, ''), words ? api(`${base()}/${q(D.id)}/find`, {method: 'POST', body: {query: words}}) : null]);
      if (f) {      // first the papers that have all the selected words (a name and a year, a title…), then the ones that fit
        const both = (a, b, id) => [...a.slice(0, 8).map(x => ({...x, why: []})), ...b.filter(x => !a.some(y => y[id] === x[id]))];
        if (f.group.length + f.library.length) { if (/^(before|paragraph)$/.test(r.scope)) r.group = r.library = []; r.about = words; r.scope = ''; } r.group = both(f.group, r.group, 'label'); r.library = both(f.library, r.library, 'id');
      }
      html = refsHtml(r);
    } catch (err) { html = `<p class="muted small">${esc(err.message)}</p>`; k = null; }
    if (seq !== refsSeq) return;      // the cursor moved on meanwhile
    D.refsHtml = html; D.refsKey = k;
    const b2 = $('#dx-sugrefs', D.host); if (b2) { b2.innerHTML = html; b2.classList.remove('old'); }
  }
  function refsSoon(ms = 700) {
    if (D.side !== 'cite' || !D.can) return; const ta = $('#dx-text', D.host); if (!ta) return;
    if (JSON.stringify([D.id, D.tab, refsAt(ta)]) !== D.refsKey) $('#dx-sugrefs', D.host)?.classList.add('old');
    clearTimeout(refsT); refsT = setTimeout(() => { if (D.side === 'cite') refsNow(true); }, ms);
  }
  async function addLibrary(pid) {
    if (D.citing) return; D.citing = true; let label; try { label = await citeFromLibrary(pid); } catch (err) { toast(err.message, 'error'); return; } finally { D.citing = false; }
    if (label === null) return;
    if (label) insertCite(label); else toast('The paper was added; cite it from the list below.');
    if ((D.cq || "").trim()) findPapers(); refsNow();
  }
  function caretXY(ta, pos) {
    if (ta.rich) { const r = ta.spot(pos); return {x: r.left, y: r.bottom + 4}; }
    const cs = getComputedStyle(ta), d = document.createElement('div');
    ['fontFamily', 'fontSize', 'fontWeight', 'lineHeight', 'letterSpacing', 'paddingTop', 'paddingLeft', 'paddingRight', 'borderLeftWidth', 'borderTopWidth', 'tabSize'].forEach(k => { d.style[k] = cs[k]; });
    d.style.cssText += `;position:absolute;visibility:hidden;white-space:pre-wrap;overflow-wrap:break-word;box-sizing:border-box;width:${ta.clientWidth + parseFloat(cs.borderLeftWidth) * 2}px`;
    d.textContent = ta.value.slice(0, pos); const sp = document.createElement('span'); sp.textContent = '\u200b'; d.appendChild(sp); document.body.appendChild(d);
    const r = ta.getBoundingClientRect(), x = r.left + sp.offsetLeft - ta.scrollLeft, y = r.top + sp.offsetTop - ta.scrollTop + (parseFloat(cs.lineHeight) || 22); d.remove();
    return {x, y};
  }
  function closePop() { D.pop = null; $('.dx-cpop')?.remove(); }
  function drawPop() {
    const P = D.pop; if (!P) return; let el = $('.dx-cpop');
    if (!el) { el = document.createElement('div'); el.className = 'dx-cpop'; el.setAttribute('role', 'listbox'); document.body.appendChild(el);      // outside the editor, so it listens to its own clicks
      el.onclick = e => { const b = e.target.closest('[data-dx-pop]'); if (b) pickPop(+b.dataset.dxPop); }; }
    el.innerHTML = P.items.map((x, i) => `<button class="${i === P.sel ? 'on' : ''}" role="option" data-dx-pop="${i}" onmousedown="event.preventDefault()"><b>${esc(x.cite)}</b><span>${esc(truncate(x.title, 70))}</span>${x.lib ? `<em>${inGroup() ? 'add to group' : 'your library'}</em>` : ''}</button>`).join('') + (P.items[0]?.run ? '<small class="hint">↓ or Tab to choose, or just go on writing</small>' : '');
    const w = 360; el.style.left = Math.max(8, Math.min(innerWidth - w - 8, P.x)) + 'px'; el.style.top = Math.min(innerHeight - el.offsetHeight - 8, P.y) + 'px';
  }
  let popSeq = 0;
  async function citePopup(ta, typed) {
    if (!edMode() || !D.can) return closePop();
    const c = ta.selectionStart, near = ta.value.slice(Math.max(0, c - 400), c);
    let m = /\[@([^\]\s;,]*)$/.exec(near), more = false;
    if (!m && /\[[^\[\]\n]*@[^\[\]\n]*[;,][ \t]*@[^\]\s;,]*$/.test(near)) { m = /@([^\]\s;,]*)$/.exec(near); more = true; }      // one more paper inside a citation: [@a; @
    if (!m) { popSeq++; return typed ? refPopup(ta) : closePop(); }
    const seq = ++popSeq; let r;
    try { r = await askRefs({...refsAt(ta), before: ta.value.slice(Math.max(0, c - 6000), c - m[0].length)}, m[1]); } catch (e) { return; }
    if (seq !== popSeq || ta.selectionStart !== c) return;
    let items = [...r.group, ...r.library.map(x => ({...x, lib: true}))];
    if (!items.length && !m[1]) items = (D.R.papers || []).slice(0, 6).map(p => ({label: p.label, cite: p.cite, title: p.title}));
    if (!items.length) return closePop();
    const xy = caretXY(ta, c); D.pop = {items, sel: 0, start: c - m[0].length, end: c, more, ...xy}; drawPop();
  }
  async function pickPop(i) {
    const P = D.pop, x = P?.items[i]; if (!x) return; closePop(); if (x.run) return x.run();
    const ta = $('#dx-text', D.host); if (!ta) return;
    let label = x.label;
    if (x.lib) {
      try { label = await citeFromLibrary(x.id); } catch (err) { toast(err.message, 'error'); return; }
      if (label === null) return;
      if (!label) { toast('The paper was added; cite it from the list on the right.'); return; }
    }
    if (P.more) { const ins = '@' + label, open = !/^[^\[\]\n]*\]/.test(ta.value.slice(P.end)); put(ta, [{at: P.start, del: P.end - P.start, ins: ins + (open ? ']' : '')}], P.start + ins.length + 1); paintSide(); return; }
    putCite(ta, label, P.start, P.end);
  }
  // a citation from s to e. Next to another one it goes inside it: [@a; @b], shown as (A, 2020; B, 2019) or [1, 2].
  // Not while suggesting (each citation is accepted or rejected by itself) and not in a very long one: side by side they look the same.
  function putCite(ta, label, s, e, sp = false) {      // sp: with a space before it, right after a word
    const v = ta.value, has = g => citeSegs(g).some(x => x.key === label);
    if (D.mode === 'write') {
      const cut = e > s ? [{at: s, del: e - s, ins: ''}] : [];
      const b = /\[([^\[\]\n]{0,60}?-?@[^\[\]\n]{1,200})\]([ \t]*[;,]?[ \t]*)$/.exec(v.slice(Math.max(0, s - 400), s));
      if (b && b[1].length + label.length < 190) {
        const at = s - b[2].length - 1, ins = has(b[1]) ? '' : `; @${label}`;
        const gap = b[2].length && !/^[^\s.,;:!?)\]]/.test(v.slice(e)) ? b[2].length : 0;      // the space before the new one goes too, unless a word follows
        put(ta, [...(ins ? [{at, del: 0, ins}] : []), ...(gap || e > s ? [{at: s - gap, del: e - s + gap, ins: ''}] : [])], s + ins.length - gap); paintSide(); return;
      }
      const a = /^([ \t]*)\[([^\[\]\n]{0,60}?-?@[^\[\]\n]{1,200})\](?!\()/.exec(v.slice(e, e + 400));
      if (a && a[2].length + label.length < 190) {
        const at = e + a[1].length + 1, ins = has(a[2]) ? '' : `@${label}; `;
        put(ta, [...cut, ...(ins ? [{at, del: 0, ins}] : [])], e + a[0].length + ins.length - (e - s)); paintSide(); return;
      }
    }
    const ins = `${sp && /[\p{L}\p{N}.,;:!?)\]*_”’"]$/u.test(v.slice(Math.max(0, s - 2), s)) ? ' ' : ''}[@${label}]`; put(ta, [{at: s, del: e - s, ins}], s + ins.length); paintSide();
  }
  // a citation in place of the selected text; when that is a whole highlighted placeholder (==REF==) its highlight marks go too
  function insertCite(label) {
    const ta = $('#dx-text', D.host);
    if (ta && ta.selectionEnd > ta.selectionStart) {
      const s = ta.selectionStart, e = ta.selectionEnd; HL_RE.lastIndex = 0; let m;
      while ((m = HL_RE.exec(ta.value))) { const i = m.index + m[0].length - 2 - m[2].length; if (s === i && e === i + m[2].length) { ta.setSelectionRange(m.index, m.index + m[0].length); break; } }
    }
    if (ta && D.can) putCite(ta, label, ta.selectionStart, ta.selectionEnd, true); else insertAtCursor(`[@${label}]`);
  }
  function insertAtCursor(text) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) { toast('Switch to Write mode to insert text.'); return; }
    const s = ta.selectionStart, e = ta.selectionEnd; put(ta, [{at: s, del: e - s, ins: text}], s + text.length); paintSide();
  }
  function showCard(id) {      // its card comes into view, inside the panel only: the text does not move
    const sb = $('.dx-sbody', D.host), c = sb && $(`.dx-c[data-cm="${CSS.escape(id)}"]`, sb); if (!c) return;
    const p = sb.getBoundingClientRect(), k = c.getBoundingClientRect(); if (k.top < p.top || k.bottom > p.bottom) sb.scrollTop += k.top - p.top - 12;
  }
  async function createComment({anchor = null, quote = '', body = '', rep = null, ins = false, to = [], due = ''}) {
    try {
      const id = hex16(), r = await api(`${base()}/${q(D.id)}/comments`, {method: 'POST', body: {id, body, anchor, quote, rep, ins, to, due}});
      absorb(r); D.side = 'comments'; D.selCm = id; applyRemote(); paintSide();
      showCard(id); return true;
    } catch (err) { toast(err.message, 'error'); return false; }
  }
  const selText = S => D.R.B.text.slice(D.R.B.off[S.a], D.R.B.off[S.b]);
  async function cmCall(method, path, body) {
    try { const r = await api(`${base()}/${q(D.id)}/comments${path}`, {method, body}); absorb(r); applyRemote(); paintSide(); return r; }
    catch (err) { toast(err.message, 'error'); return null; }
  }
  // put a new text in the document (as one edit by me), wherever the person is looking
  function applyNewText(next, full = false) {
    if (full) editFull(next); else editTo(next);
    const ta = $('#dx-text', D.host); if (ta?.comp) showSug(keepAt(ta.comp, ta.selectionStart)); else if (ta) { ta.value = D.R.B.text; autosize(ta); } else paintPage();
  }
  // a new box, or one taken away, is two suggestions, one for each of its edges: they are accepted or rejected together
  function boxMate(c) {
    const kind = x => { if (x.rep == null || x.state !== 'open') return ''; const n = (x.rep || '').trim(), o = x.ins ? '' : (x.quote || '').trim(), one = t => Notes.BOX_O.test(t) ? 'o' : Notes.BOX_C.test(t) ? 'c' : ''; return n && o ? '' : n ? '+' + one(n) : '-' + one(o); };
    const k = kind(c); if (!k || k.length < 2) return null; const F = D.R.F, at = x => x.anchor ? visAfter(F, x.anchor[0]) ?? -1 : 0, p = at(c), want = k[0] + (k[1] === 'o' ? 'c' : 'o');
    return D.R.comments.filter(x => x !== c && x.by === c.by && kind(x) === want && (k[1] === 'o' ? at(x) >= p : at(x) <= p)).sort((x, y) => Math.abs(at(x) - p) - Math.abs(at(y) - p))[0] || null;
  }
  async function rejectSuggestion(id) {
    const c = D.R.comments.find(x => x.id === id), m = c && boxMate(c); await cmCall('POST', `/${q(id)}/resolve`, {state: 'rejected'}); if (m) await cmCall('POST', `/${q(m.id)}/resolve`, {state: 'rejected'});
  }
  async function acceptSuggestion(id, single) {
    const c = D.R.comments.find(x => x.id === id); if (!c || !D.can) return;
    if (!inTab(c) && cmTab(c)) selectTab(cmTab(c), {focus: false});
    const B = D.R.B, mate = single ? null : boxMate(c); let a, b;
    if (c.ins) { a = b = c.anchor ? visAfter(B, c.anchor[1]) : 0; if (a == null) { toast('The text next to this insertion was deleted.'); return; } }
    else {
      a = visBefore(B, c.anchor[0]); b = visAfter(B, c.anchor[1]);
      if (a == null || b == null || b <= a) { toast('The text of this suggestion was deleted.'); return; }
      if (c.quote && selText({a, b}).slice(0, 300) !== c.quote && !await confirmBox('The text has changed', 'This part of the text was edited after the suggestion was made. Replace it anyway?', {ok: 'Replace'})) return;
    }
    applyNewText(B.text.slice(0, B.off[a]) + (c.rep || '') + B.text.slice(B.off[b]));
    await cmCall('POST', `/${q(id)}/resolve`, {state: 'accepted'}); if (mate) await acceptSuggestion(mate.id, true);
  }
  function gotoComment(id) {
    const c = D.R.comments.find(x => x.id === id); if (!c || !c.anchor && !c.ins) return;
    if (!inTab(c) && cmTab(c)) selectTab(cmTab(c), {focus: false});
    const B = D.R.B, a = c.anchor ? visBefore(B, c.anchor[0]) : 0, b = c.anchor ? visAfter(B, c.anchor[1]) : 0; if (!c.ins && (a == null || b == null || b <= a)) return;
    D.selCm = id;
    if (D.mode === 'preview') { D.mode = D.can ? 'write' : 'marks'; paint(); }
    if (sugRich()) {
      const ta = $('#dx-text', D.host), C = ta?.comp, it = C && (C.items.find(x => x.kind === 'ins' ? x.id === id : x.ids.includes(id))); if (!C) return; const p = it ? it.f : C.at(a);
      ta.focus({preventScroll: true}); ta.setSelectionRange(p, p); settle(() => { const sc = scroller(); sc.scrollTop = Math.max(0, sc.scrollTop + ta.spot(p).top - scTop(sc) - sc.clientHeight / 3); }); richMarks(ta);
    } else if (D.mode === 'write') {
      const ta = $('#dx-text', D.host);
      if (ta && !c.ins) { ta.focus({preventScroll: true}); ta.setSelectionRange(B.off[a], B.off[b]); if (ta.rich) jumpToOffset(B.off[a]); else { const mid = B.off[a] / Math.max(1, ta.value.length), sc = scroller(), r = ta.getBoundingClientRect(); sc.scrollTo({top: Math.max(0, sc.scrollTop + r.top - scTop(sc) + mid * r.height - sc.clientHeight / 3), behavior: 'smooth'}); } }
      remoteSoon();
    } else { paintPage(); ($('.dx-ins.sel', D.host) || $('.dx-t.sel', D.host))?.scrollIntoView({block: 'center', behavior: 'smooth'}); }
    paintSide(); showCard(id);
  }

  /* ------------------------------------------------------------- versions */
  function viewAt(upto, label) {
    const ops = D.R.ops, B = build(ops, upto); D.view = {upto, label, B}; paintPage();
  }
  async function restore() {
    const v = D.view; if (!v || !D.can) return;
    if (!await confirmBox('Restore this version?', `The document will go back to "${v.label}". It is saved as a new edit, so the current text stays in the history.`, {ok: 'Restore'})) return;
    const text = v.B.text; D.view = null; D.mode = 'write'; paint();
    applyNewText(text, true); paint(); toast('Version restored.');
  }

  /* ------------------------------------------------------------- Suggest mode: keep writing, every change becomes a suggestion */
  const hex16 = () => Array.from(crypto.getRandomValues(new Uint8Array(8)), b => b.toString(16).padStart(2, '0')).join('');
  const itemLen = it => it.kind === 'base' ? D.R.B.off[it.b] - D.R.B.off[it.a] : it.text.length;
  const cmpPos = (x, y) => (x.i - y.i) || (x.off - y.off);
  const sugOf = id => D.R.comments.find(c => c.id === id);
  const mineSug = () => D.R.comments.filter(c => c.mine && !c.parent && c.rep != null && c.state === 'open' && inTab(c));
  const rangeOf = c => (c.anchor && !c.ins) ? [visBefore(D.R.B, c.anchor[0]), visAfter(D.R.B, c.anchor[1])] : [null, null];
  const insAt = c => c.anchor ? visAfter(D.R.B, c.anchor[1]) : 0;
  function posOf(node, off) {      // a point in the page -> {item, offset in the item's text}
    const src = $('#dx-src', D.host); if (!src || !node || !src.contains(node)) return null;
    const el = node.nodeType === 3 ? node.parentElement : node, it = el.closest?.('[data-i]');
    if (it && src.contains(it)) { const len = it.textContent.length; return {i: +it.dataset.i, off: node.nodeType === 3 ? Math.min(off, len) : (off > 0 ? len : 0)}; }
    const kids = [...src.childNodes]; let idx = node === src ? off : kids.findIndex(k => k === el || k.contains(el)); if (idx < 0) idx = 0;
    for (let k = idx; k < kids.length; k++) if (kids[k].dataset && kids[k].dataset.i != null) return {i: +kids[k].dataset.i, off: 0};
    for (let k = Math.min(idx, kids.length) - 1; k >= 0; k--) if (kids[k].dataset && kids[k].dataset.i != null) return {i: +kids[k].dataset.i, off: kids[k].textContent.length};
    return null;
  }
  function captureCaret() {
    const sel = getSelection(); if (!sel || !sel.rangeCount) return null; const p = posOf(sel.anchorNode, sel.anchorOffset), it = p && D.items[p.i]; if (!it) return null;
    return it.kind === 'ins' ? {ins: it.id, off: p.off} : {base: offToIdx(D.R.B, D.R.B.off[it.a] + p.off)};
  }
  function placeCaret(t) {
    const src = $('#dx-src', D.host); if (!src || !t) return; const B = D.R.B; let node = src, off = src.childNodes.length;
    if (t.ins) { const el = src.querySelector(`ins[data-id="${CSS.escape(t.ins)}"]`); if (el) { node = el.firstChild || el; off = Math.min(t.off, el.textContent.length); } }
    else { for (const el of src.querySelectorAll('.dx-t')) { const a = +el.dataset.a, b = +el.dataset.b; if (a <= t.base && t.base <= b) { node = el.firstChild; off = B.off[Math.min(t.base, B.vis.length)] - B.off[a]; break; } } }
    try { const r = document.createRange(); r.setStart(node, off); r.collapse(true); const s = getSelection(); s.removeAllRanges(); s.addRange(r); } catch (err) { /* ignore */ }
  }
  function newSug({a, b, rep, ins}) {
    const R = D.R, B = R.B, id = hex16();
    const c = {id, body: '', by: R.me, name: peopleName(R.me), mine: true, created: nowIso(), at: nowIso(), parent: null, state: 'open', rep, ins: !!ins,
               anchor: ins ? (a > 0 ? [[B.vis[a - 1].c, B.vis[a - 1].a], [B.vis[a - 1].c, B.vis[a - 1].a]] : (B.head ? [B.head, B.head] : null)) : anchorFor(B, a, b),
               quote: ins ? (a > 0 ? B.vis[a - 1].ch : '') : selText({a, b}).slice(0, 300)};
    R.comments.push(c); D.sq.set(id, {created: false, dirty: true, del: false}); schedSug(); sayRsug(id); return c;
  }
  function touchSug(c) { sayRsug(c.id); const q = D.sq.get(c.id) || {created: true, dirty: false, del: false}; q.dirty = true; D.sq.set(c.id, q); schedSug(); }
  function dropSug(id) {
    sayRsug(id); D.R.comments = D.R.comments.filter(c => c.id !== id); const q = D.sq.get(id);
    if (q && !q.created) D.sq.delete(id); else { D.sq.set(id, {created: true, dirty: true, del: true}); schedSug(); }
  }
  function strike(x, y) {          // mark base text [x, y) as deleted by one of my suggestions (joining a neighbouring one)
    const B = D.R.B;
    for (const c of mineSug()) {
      const [a, b] = rangeOf(c); if (a == null || b == null || a > y || b < x) continue;
      const a2 = Math.min(a, x), b2 = Math.max(b, y); c.anchor = anchorFor(B, a2, b2); c.quote = selText({a: a2, b: b2}).slice(0, 300); touchSug(c); return c;
    }
    return newSug({a: x, b: y, rep: '', ins: false});
  }
  // one edit of the person: replace what is between s and e by text (a deletion when text is empty)
  function applyEdit(s, e, text, o) { const t = applyCore(s, e, text, o); if (t === false) return; D.caret = t; repaintSuggest(t); }
  function applyCore(s, e, text, {after = false} = {}) {
    const R = D.R, B = R.B, items = D.items; if (cmpPos(s, e) > 0) [s, e] = [e, s];
    const range = cmpPos(s, e) !== 0; let target = null, last = null;
    if (range) {
      const spans = [];
      for (let i = s.i; i <= e.i; i++) {
        const it = items[i]; if (!it) continue; const len = itemLen(it), o0 = i === s.i ? s.off : 0, o1 = i === e.i ? e.off : len; if (o1 <= o0) continue;
        if (it.kind === 'base') {
          if (it.struck) continue;
          const x = offToIdx(B, B.off[it.a] + o0), y = offToIdx(B, B.off[it.a] + o1); if (y <= x) continue;
          const l = spans[spans.length - 1]; if (l && l[1] === x) l[1] = y; else spans.push([x, y]);
        } else if (it.mine) {
          const c = sugOf(it.id); c.rep = c.rep.slice(0, o0) + c.rep.slice(o1);
          if (!c.rep && c.ins) { dropSug(c.id); last = null; target = null; } else { touchSug(c); last = c; target = {ins: c.id, off: o0}; }
        } else toast('That text is somebody else\'s suggestion: accept or reject it first.');
      }
      for (const [x, y] of spans) { last = strike(x, y); target = {base: after ? y : x}; }
    }
    if (text) {
      if (range) { if (last) { last.rep = (last.rep || '') + text; touchSug(last); target = {ins: last.id, off: last.rep.length}; } }
      else {
        const it = items[s.i];
        if (it && it.kind === 'ins') {
          if (!it.mine) { toast('That text is somebody else\'s suggestion: accept or reject it first.'); return false; }
          const c = sugOf(it.id); c.rep = c.rep.slice(0, s.off) + text + c.rep.slice(s.off); touchSug(c); target = {ins: c.id, off: s.off + text.length};
        } else {
          const p = it ? offToIdx(B, B.off[it.a] + s.off) : 0;
          const j = mineSug().find(c => c.ins ? insAt(c) === p : rangeOf(c)[1] === p);          // typing right after my own suggestion continues it
          if (j) { j.rep = (j.rep || '') + text; touchSug(j); target = {ins: j.id, off: j.rep.length}; }
          else { const c = newSug({a: p, b: p, rep: text, ins: true}); target = {ins: c.id, off: text.length}; }
        }
      }
    }
    return target;
  }
  function repaintSuggest(target) {
    const src = $('#dx-src', D.host); if (!src) return; const sc = window.scrollY;
    src.innerHTML = marksHtml(D.R.B, true); placeCaret(target); window.scrollTo(0, sc); paintSideSoon(); setStatus('saving');
  }
  let sugT = null; const schedSug = () => { setStatus('saving'); clearTimeout(sugT); sugT = setTimeout(flushSug, 900); };
  async function flushSug() {
    clearTimeout(sugT); if (!D.R || D.sugBusy) return; D.sugBusy = true;
    try {
      for (const [id, qq] of [...D.sq]) {
        if (!qq.dirty) continue; qq.dirty = false;
        const c = sugOf(id), url = `${base()}/${q(D.id)}/comments`;
        try {
          let r;
          if (qq.del) { r = await api(`${url}/${q(id)}`, {method: 'DELETE'}); D.sq.delete(id); }
          else if (!c) { D.sq.delete(id); continue; }
          else if (!qq.created) { r = await api(url, {method: 'POST', body: {id, body: c.body, anchor: c.anchor, quote: c.quote, rep: c.rep, ins: c.ins}}); qq.created = true; }
          else r = await api(`${url}/${q(id)}`, {method: 'PUT', body: {body: c.body, anchor: c.anchor, quote: c.quote, rep: c.rep, ins: c.ins}});
          if (r) { const keepSnaps = D.R.snaps; absorb({...r, ops: {}}); D.R.snaps = keepSnaps; }
        } catch (err) {
          if (/already exists/.test(err.message)) { qq.created = true; qq.dirty = true; } else { qq.dirty = true; setStatus('offline'); sugT = setTimeout(flushSug, 5000); break; }
        }
      }
    } finally { D.sugBusy = false; }
    if ([...D.sq.values()].some(x => x.dirty)) sugT = setTimeout(flushSug, 600); else { setStatus('saved'); paintSide(); }
  }
  async function flushAll() { await flushSug(); for (let i = 0; i < 20 && (D.sugBusy || [...D.sq.values()].some(x => x.dirty)); i++) { await new Promise(r => setTimeout(r, 150)); if (!D.sugBusy) await flushSug(); } await flushNow(); }
  function onBeforeInput(e) {
    if (D.mode !== 'suggest' || !e.target.closest?.('#dx-src')) return;
    const t = e.inputType; if (t === 'insertCompositionText' || t === 'deleteCompositionText') return;    // finished in compositionend
    e.preventDefault(); if (!D.can || D.view) return;
    const tr = e.getTargetRanges && e.getTargetRanges()[0], sel = getSelection();
    const r0 = tr || (sel.rangeCount ? sel.getRangeAt(0) : null); if (!r0) return;
    let s = posOf(r0.startContainer, r0.startOffset), en = posOf(r0.endContainer, r0.endOffset);
    if (!D.items.length) s = en = {i: 0, off: 0};
    if (!s || !en) return;
    if (t.startsWith('delete')) applyEdit(s, en, '', {after: t.includes('Forward')});
    else if (t === 'insertText' || t === 'insertReplacementText') applyEdit(s, en, clean(e.data || (e.dataTransfer && e.dataTransfer.getData('text/plain')) || ''));
    else if (t === 'insertParagraph' || t === 'insertLineBreak') applyEdit(s, en, '\n');
    else if (t.startsWith('insertFromPaste') || t === 'insertFromYank') applyEdit(s, en, clean(e.dataTransfer ? (Clip.fromClipboard(e.dataTransfer).md || e.dataTransfer.getData('text/plain') || '') : ''));
  }

  /* ---- Suggest in the box that shows the formatting (rich.js). The box holds the text of the document with the suggested text put in its place and the
     deleted text still there, struck out: D.C = {text, items, struck}. idx(p): a place of the box -> a character of the document; at(i): the way back.
     What is typed is applied to the box by itself; here it becomes a suggestion and the box is written again. */
  const sugRich = () => D.mode === 'suggest' && D.can && !plainBox(), edMode = () => D.mode === 'write' || sugRich();
  function composite() {
    const R = D.R, B = R.B, {sug, ins} = reviewItems(B), n = B.vis.length, cuts = new Set([0, n]), items = [], struck = []; let text = '';
    sug.forEach(x => { cuts.add(x.a); cuts.add(Math.min(x.b, n)); }); ins.forEach((_v, k) => cuts.add(Math.min(k, n)));
    const add = (it, t) => { it.f = text.length; text += t; it.t = text.length; items.push(it); }, pts = [...cuts].sort((x, y) => x - y);
    pts.forEach((a, k) => {
      for (const x of ins.get(a) || []) add({kind: 'ins', id: x.id, text: x.rep, mine: !!sugOf(x.id)?.mine, at: a}, x.rep);
      const b = pts[k + 1]; if (b == null || b <= a) return; const sg = sug.filter(x => x.a <= a && x.b >= b).map(x => x.id);
      const it = {kind: 'base', a, b, struck: sg.length > 0, ids: sg}; add(it, B.text.slice(B.off[a], B.off[b])); if (it.struck) { const l = struck[struck.length - 1]; if (l && l[1] === it.f) l[1] = it.t; else struck.push([it.f, it.t]); }
    });
    const idx = p => { const it = items.find(x => x.kind === 'base' && x.f <= p && p <= x.t) || items.find(x => x.f <= p && p <= x.t); return !it ? n : it.kind === 'ins' ? it.at : offToIdx(B, B.off[it.a] + p - it.f); };
    const at = (i, end) => { const L = items.filter(x => x.kind === 'base' && x.a <= i && i <= x.b), it = end ? L[0] : L[L.length - 1]; return it ? it.f + B.off[i] - B.off[it.a] : i ? text.length : 0; };
    return {text, items, struck, idx, at, B};
  }
  // a place of the document (counted in its text) <-> a place of the box: the same in Edit
  const inBox = (ta, off, end) => ta?.comp ? ta.comp.at(offToIdx(D.R.B, off), end) : off, fromBox = (ta, p) => ta?.comp ? D.R.B.off[ta.comp.idx(p)] : p;
  const boxOk = ta => !!D.R?.B && (ta.comp ? ta.comp.B === D.R.B && ta.value === ta.comp.text : ta.value === D.R.B.text);
  // a place that is found again after the text has changed: inside a suggested text, or after a character
  function keepAt(C, p) {
    const it = C.items.find(x => x.kind === 'ins' && x.f < p && p <= x.t) || C.items.find(x => x.kind === 'ins' && x.mine && x.f === p && x.t > p), i = C.idx(p), v = C.B.vis[i - 1], bs = C.items.find(x => x.kind === 'base' && x.f <= p && p <= x.t);
    return {ins: it?.id, off: it ? p - it.f : 0, id: i ? [v.c, v.a] : null, end: !!bs && bs.t === p};
  }
  function findAt(C, k) {
    if (k.ins) { const it = C.items.find(x => x.id === k.ins && x.kind === 'ins'); if (it) return it.f + Math.min(k.off, it.t - it.f); }
    return C.at(k.id ? visAfter(D.R.B, k.id) ?? 0 : 0, k.end);
  }
  function showSug(a, b) {      // the box says again what the document and its suggestions say; a, b: the cursor, as kept by keepAt
    const ta = $('#dx-text', D.host); if (!ta?.rich || D.mode !== 'suggest') return;
    const C = ta.comp = D.C = composite(); D.items = C.items; const x = a && findAt(C, a), y = b ? findAt(C, b) : x; ta.show(C.text, C.struck, x ?? null, y ?? null); richMarks(ta); D.sel = selection();
    $$('.dx-r-img, .dx-r-pans', ta).forEach(n => { const p = ta.placeOf(n.closest('.dx-r-pans') || n); n.classList.toggle('dx-cut', !n.parentElement.closest('.dx-r-pans') && C.struck.some(([f, t]) => f <= p && p < t)); });      // a picture that a suggestion takes away
  }
  const foreign = () => toast('That text is somebody else\'s suggestion: accept or reject it first.');
  // ed: [{at, del, ins}] in order, places of the box before the change
  function sugInput(ta, ed, ev = '') {
    let C = ta.comp; if (!C || !ed?.length) return; const m = [ta.selectionStart, ta.selectionEnd], typed = /^input\.type/.test(ev);
    if (C.B !== D.R.B) return showSug();
    ed = ed.map(x => ({...x, ins: clean(x.ins)}));
    if (/style/.test(ev)) ed = oneEach(C, ed);
    if (!ed) { foreign(); return showSug(keepAt(C, m[0])); }
    if (ed.some(x => C.items.some(it => it.kind === 'ins' && !it.mine && (x.del ? it.f < x.at + x.del && it.t > x.at : it.f < x.at && x.at < it.t)))) { foreign(); return showSug(keepAt(C, Math.min(ed[0].at, C.text.length))); }
    const snap = sugSnap(keepAt(C, ed[0].at)), done = [];
    // where the cursor or the selection goes: in a text that was just written, or at a place that was there before
    const spots = m.map(p => { let d = 0; for (const [k, x] of ed.entries()) { const at = x.at + d; if (p < at || (p === at && !x.ins && !x.del)) break; if (x.ins && p <= at + x.ins.length && (p > at || k === ed.length - 1 || x.del)) return {k, off: p - at}; if (p === at) return {keep: keepAt(C, /forward/.test(ev) ? x.at + x.del : x.at)}; d += x.ins.length - x.del; } return {keep: keepAt(C, Math.max(0, Math.min(C.text.length, p - d)))}; });
    for (let k = ed.length - 1; k >= 0; k--) {
      const x = ed[k], I = C.items; let s, e; const loc = p => { let i = I.findIndex(y => y.kind === 'ins' && y.mine && y.f <= p && p <= y.t); if (i < 0) i = I.findIndex(y => y.kind === 'base' && y.f <= p && p <= y.t); if (i < 0) i = I.findIndex(y => y.f <= p && p <= y.t); return i; };
      if (x.del) { const i = I.findIndex(y => y.t > x.at), j = I.reduce((r, y, q2) => y.f < x.at + x.del ? q2 : r, 0); s = {i, off: x.at - I[i].f}; e = {i: j, off: x.at + x.del - I[j].f}; if (i === j && I[i].kind === 'ins') { s.one = 1; } }
      else { const i = loc(x.at); s = e = i < 0 ? {i: 0, off: 0} : {i, off: x.at - I[i].f}; }
      let t;
      if (s.one) { const c = sugOf(I[s.i].id); c.rep = c.rep.slice(0, s.off) + x.ins + c.rep.slice(e.off); if (!c.rep && c.ins) dropSug(c.id); else touchSug(c); t = {ins: c.id, off: s.off + x.ins.length}; }
      else {
        const it = I[s.i], p = !x.del && it?.kind === 'base' ? offToIdx(D.R.B, D.R.B.off[it.a] + s.off) : null, j = typed && p != null && mineSug().find(c => !c.ins && rangeOf(c)[0] === p);
        if (j) { j.rep = x.ins + (j.rep || ''); touchSug(j); t = {ins: j.id, off: x.ins.length}; }      // typing where I have just deleted something: the new words for it
        else if (!x.del && it?.kind === 'ins' && !it.mine) { const c = newSug({a: it.at, b: it.at, rep: x.ins, ins: true}); t = {ins: c.id, off: x.ins.length}; }
        else t = applyCore(s, e, x.ins);
      }
      if (x.ins && t?.ins) { for (const q2 of done) if (q2?.ins === t.ins && q2.off >= t.off - x.ins.length) q2.off += x.ins.length - (s.one ? x.del : 0); done[k] = {ins: t.ins, off: t.off - x.ins.length}; }
      if (k) C = {...composite()};
    }
    for (const c of mineSug()) if (c.rep && !c.ins) { const [a, b] = rangeOf(c); if (a != null && b > a && selText({a, b}) === c.rep) dropSug(c.id); }      // back to what it was: nothing to suggest
    if (mineSug().some(c => (c.rep || '').length > 5000)) { toast('A suggestion can be up to 5000 characters long: suggest it in smaller pieces.', 'info', 6000); return sugBack(snap); }
    pushSug(snap, ev, ed); const [a, b] = spots.map(x => x.keep || (done[x.k] ? {ins: done[x.k].ins, off: done[x.k].off + x.off, id: null} : snap.caret)); showSug(a, b); paintSideSoon(); setStatus('saving');
  }
  // a style on a selection is one suggestion for each line: the old words struck out and the same words with their new look after them. null: part of it is somebody else's
  function oneEach(C, ed) {
    const out = []; let run = [];
    const flush = () => {
      if (!run.length) return; const f = run[0].at, l = run[run.length - 1], t = l.at + l.del, box = C.items.find(x => x.kind === 'ins' && x.mine && x.f <= f && t <= x.t); if (box || run.length < 2) { out.push(...run); run = []; return; }
      let v = '', p = f; const put1 = to => { for (; p < to; p++) if (!C.struck.some(([a, b]) => a <= p && p < b)) v += C.text[p]; }; for (const x of run) { put1(x.at); v += x.ins; p = x.at + x.del; } put1(t);
      if (v.length > 4500) out.push(...run); else out.push({at: f, del: t - f, ins: v}); run = [];
    };
    for (const x of ed) { const l = run[run.length - 1]; if (l && C.text.slice(l.at, x.at).includes('\n')) flush(); run.push(x); } flush();
    return out.some(x => C.items.some(it => it.kind === 'ins' && !it.mine && it.f < x.at + x.del && it.t > x.at)) ? null : out;
  }
  /* Undo in Suggest: my suggestions as they were before each change */
  const sugHist = () => D.sh && D.sh.id === D.id + '|' + D.tab ? D.sh : (D.sh = {id: D.id + '|' + D.tab, undo: [], redo: []});
  const sugSnap = caret => ({caret, l: mineSug().map(c => ({id: c.id, anchor: c.anchor, rep: c.rep, ins: c.ins, quote: c.quote, body: c.body}))});
  function pushSug(snap, ev, ed) {
    const h = sugHist(), g = h.undo[h.undo.length - 1], now = Date.now(), kind = ed.length > 1 ? '' : /^input\.type/.test(ev) ? 't' : /^delete/.test(ev) ? 'd' : ''; h.redo.length = 0;
    if (g && kind && g.kind === kind && now - g.t < 900) g.t = now; else { h.undo.push({...snap, t: now, kind}); if (h.undo.length > 200) h.undo.shift(); } updUndoBtns();
  }
  function sugBack(sn) {      // my suggestions become again those of sn
    const want = new Map(sn.l.map(x => [x.id, x])); for (const c of mineSug()) if (!want.has(c.id)) dropSug(c.id);
    for (const x of sn.l) {
      const c = sugOf(x.id); if (c) { if (c.rep !== x.rep || JSON.stringify(c.anchor) !== JSON.stringify(x.anchor)) { Object.assign(c, {anchor: x.anchor, rep: x.rep, ins: x.ins, quote: x.quote}); touchSug(c); } continue; }
      const id = hex16(), old = x.id; D.R.comments.push({id, body: x.body || '', by: D.R.me, name: peopleName(D.R.me), mine: true, created: nowIso(), at: nowIso(), parent: null, state: 'open', rep: x.rep, ins: x.ins, anchor: x.anchor, quote: x.quote}); D.sq.set(id, {created: false, dirty: true, del: false}); schedSug(); sayRsug(id);
      const h = sugHist(); for (const g of [...h.undo, ...h.redo, sn]) { for (const y of g.l) if (y.id === old) y.id = id; if (g.caret?.ins === old) g.caret.ins = id; }
    }
    showSug(sn.caret); paintSideSoon(); setStatus('saving');
  }
  function sugUndo(redo) {
    const h = sugHist(), from = redo ? h.redo : h.undo, to = redo ? h.undo : h.redo, g = from.pop(), ta = $('#dx-text', D.host); if (!ta) return;
    if (!g) return toast(redo ? 'Nothing to redo.' : 'Nothing to undo.'); to.push({...sugSnap(keepAt(ta.comp, ta.selectionStart)), t: 0, kind: ''}); sugBack(g); ta.focus({preventScroll: true}); updUndoBtns();
  }
  // a suggestion in words: "Heading 2", "bold" when only the look changes; otherwise the text without its marks
  const LOOK = [['bold', /\*\*/g], ['italic', /(?<!\*)\*(?!\*)|\*\*\*/g], ['underline', /<u>/g], ['superscript', /<sup>/g], ['subscript', /<sub>/g], ['strikethrough', /~~/g], ['highlight', /==/g], ['text color', /\{(red|orange|green|blue|purple|grey|gray)\}/g], ['link', /\]\(/g], ['code', /`/g], ['box', /\{box:/g]];
  const PREFIX = /^(#{1,6}\s+|\s*(?:[-*+]|\d+[.)])\s+(?:\[[ xX]\]\s+|\{list:\w+\}[ \t]*)?|\s*>\s?)?(\s*\{(?:left|center|right|justify)\}(?: (?![ \t]))?)?/;
  const words = t => t.split('\n').filter(l => !Notes.BOX_O.test(l) && !Notes.BOX_C.test(l) && !/^\s*\|[\s:|-]*-[\s:|-]*\|\s*$/.test(l)).map(l => l.replace(PREFIX, '').replace(/<br>/g, ' ').replace(/^\s*\||\|\s*$/g, '').replace(/(?<!\\)\|/g, ' · ').replace(/\*{1,3}|<\/?(?:u|su[bp])>|~~|==(\{\w+\})?|\{(red|orange|green|blue|purple|grey|gray)\}|\{\/\}|\{[\d.]+pt\}|\{(?:font|box|panels):[\w %]+\}|\{\/(?:pt|font|box)\}|`|\u2060/g, '').replace(/!\[([^\]]*)\]\(img:[^)]*\)(\{\d+%\})?/g, (_m, n) => `(picture: ${n})`).replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')).join('\n');
  const listName = t => (/^ol/.test(t) ? 'numbered list' : 'bulleted list') + (/^(ul::|ol::\.)$/.test(t) ? '' : ` (${(LISTS.find(x => x[0] === t) || [])[2]?.toLowerCase().replace(/^i\b.*/, m => /^ol:I/.test(t) ? m.toUpperCase() : m) || 'other numbers'})`);
  const blockName = l => { const p = PREFIX.exec(l) || [], a = p[1] || '', al = /\w+/.exec(p[2] || '')?.[0]; return [/^#/.test(a) ? 'Heading ' + a.trim().length : /^\s*[-*+]\s+\[/.test(a) ? 'checklist' : listItem(a) ? listName(listItem(a).type) : />/.test(a) ? 'quote' : '', al ? (al === 'justify' ? 'justified' : al === 'center' ? 'centred' : 'aligned ' + al) : ''].filter(Boolean).join(', ') || 'normal text'; };
  function sugWords(c, now, B) {      // -> {fmt} or {del, ins}
    const rep = c.rep || '', at = c.anchor ? (c.ins ? visAfter(B, c.anchor[1]) : visBefore(B, c.anchor[0])) : 0, end = c.ins ? at : visAfter(B, c.anchor[1]);
    if (at != null && end != null) {      // the marks at the beginning of a line
      const o = B.off[at], ls = B.text.lastIndexOf('\n', o - 1) + 1, nl = B.text.indexOf('\n', B.off[end]), le = nl < 0 ? B.text.length : nl, was = B.text.slice(ls, nl < 0 || nl > le ? le : nl), will = B.text.slice(ls, o) + rep + B.text.slice(B.off[end], le);
      if (!was.includes('\n') && !will.includes('\n') && /\(img:/.test(will)) {      // the width, the place or the crop of a picture
        const G = /(?<=\(img:[0-9a-f]{16}\))(?:\{(\d{1,3})%([^{}\n]{0,60})\})?/g, bare = t => t.replace(G, '').replace(AL_MARK, ''), W0 = [...was.matchAll(G)], W1 = [...will.matchAll(G)], k = W1.findIndex((m, i) => m[0] !== W0[i]?.[0]);
        const PG = new RegExp(Notes.PAN_SRC, 'g'), noFig = t => bare(t).replace(PG, '').replace(new RegExp(Notes.PIC_SRC, 'g'), '').trim(), pm = new RegExp(Notes.PAN_SRC).exec(will);
        if (pm && pm[0] !== new RegExp(Notes.PAN_SRC).exec(was)?.[0] && noFig(was) === noFig(will)) { const q1 = panParse(pm), e = panReal(q1.T || {c: []}).filter(z => z.k === 'o').length; return {fmt: `figure with ${q1.P.length + e} panels${e ? `, ${e} of them empty` : ''}, put this way`}; }
        if (k >= 0 && bare(was) === bare(will)) { const m = W1[k], y = Notes.picOpt(m[1], m[2]); return {fmt: `picture ${m[1] ? `${m[1]}% wide` : 'at its own size'}${{left: ', on the left with the text around it', right: ', on the right with the text around it', in: ', in the line'}[y.fl] || ''}${y.crop ? ', cropped' : ''}`}; }
      }
      if (!was.includes('\n') && !will.includes('\n') && o - ls <= (PREFIX.exec(was)?.[0].length || 0)) { const x = blockName(was), y = blockName(will); if (x !== y && words(was).trim() === words(will).trim()) return {fmt: listItem(was) && /^[ \t]+\S/.test(will) && !listItem(will) ? 'no bullet or number' : y}; }
      if (/^\s*\|[\s:|-]+\|\s*$/.test(was) && /^\s*\|[\s:|-]+\|\s*$/.test(will)) return {fmt: 'alignment of a column'};
    }
    { const bx = /^\s*<!-- (?:box: \w+ (\w+) \w+|(\/box)) -->\s*$/, r = bx.exec(rep), n = bx.exec(now || ''); if (r && (!now || n)) return {fmt: r[2] ? 'end of the box' : `${r[1]} box`}; if (!rep && n) return {fmt: n[2] ? 'no end of the box' : 'no box'}; }
    if (/^\n\|[\s|]*\|$/.test(rep) && !now) return {fmt: 'one more row in the table'};
    if (rep && now && words(now) === words(rep)) { const n = (t, re) => (t.match(re) || []).length, L = LOOK.map(([k, re]) => [k, n(rep, re) - n(now, re)]).filter(x => x[1]), z = t => [...new Set((t.match(SZ_G) || []).map(x => x.slice(1, -3)))].join(', '), z1 = z(rep), f = t => [...new Set((t.match(FN_G) || []).map(x => x.slice(6, -1)))].join(', '), f1 = f(rep); return {fmt: [...L.map(([k, d]) => (d > 0 ? '' : 'no ') + k), ...(z1 === z(now) ? [] : [z1 ? `size ${z1}` : 'normal size']), ...(f1 === f(now) ? [] : [f1 ? `font ${f1}` : 'normal font'])].join(', ') || 'other look'}; }
    return {del: words(now), ins: words(rep)};
  }

  /* ------------------------------------------------------------- selecting text in Review: comment / suggest, like Google Docs */
  function domPoint(node, off) {
    const el = (node.nodeType === 3 ? node.parentElement : node)?.closest?.('.dx-t'); if (!el || node.nodeType !== 3) return null;
    const B = D.R.B, abs = B.off[+el.dataset.a] + off; return offToIdx(B, abs);
  }
  function readSelection() {
    const sel = window.getSelection(), src = $('#dx-src', D.host); if (!sel || !sel.rangeCount || !src || !src.contains(sel.anchorNode) || !src.contains(sel.focusNode)) return null;
    const r = sel.getRangeAt(0), a = domPoint(r.startContainer, r.startOffset), b = domPoint(r.endContainer, r.endOffset);
    if (a == null || b == null) return null;
    return {a: Math.min(a, b), b: Math.max(a, b), rect: r.getBoundingClientRect()};
  }
  function hideBubble() { $('.dx-bubble')?.remove(); }
  function placeAt(el, rect) {
    document.body.appendChild(el); const w = el.offsetWidth, h = el.offsetHeight;
    let x = rect.left + rect.width / 2 - w / 2, y = rect.top - h - 8; if (y < 8) y = rect.bottom + 8;
    el.style.left = Math.max(8, Math.min(x, innerWidth - w - 8)) + 'px'; el.style.top = Math.max(8, y) + 'px';
  }
  function showBubble() {
    hideBubble(); if (!D.can || (D.mode !== 'marks' && D.mode !== 'suggest') || D.view) return;
    const S = readSelection(); D.rsel = S; if (!S) return;
    const el = document.createElement('div'); el.className = 'dx-bubble'; el.setAttribute('role', 'toolbar');
    if (D.mode === 'suggest' && S.b <= S.a) return;
    el.innerHTML = D.mode === 'suggest' ? `<button data-bub="comment">${ic('chat')}Comment</button>` : S.b > S.a ? `<button data-bub="comment">${ic('chat')}Comment</button><button data-bub="replace">${ic('pen')}Suggest edit</button><button data-bub="delete">${ic('trash')}Suggest deleting</button>`
      : `<button data-bub="insert">${ic('plus')}Suggest inserting text here</button>`;
    el.addEventListener('mousedown', e => e.preventDefault());       // keep the selection while clicking
    el.addEventListener('click', e => { const k = e.target.closest('[data-bub]')?.dataset.bub; if (k) { hideBubble(); newBox(k, S); } });
    placeAt(el, S.rect);
  }
  /* ---- writing a comment, as in Word: a small box next to the text it is about. Another wording for a passage is written in the same box.
     The text stays marked meanwhile, and its place is kept by its characters (anchor): it follows what the others type. */
  let box = null;      // {el, kind, did, sid, anchor, quote, old, rect}
  const BOX_T = {comment: 'Comment', replace: 'Suggest another wording', insert: 'Suggest inserting text'};
  function placeOf(S, ins) {
    const B = D.R.B, id = i => [B.vis[i].c, B.vis[i].a];
    if (ins) return S.a > 0 ? {anchor: [id(S.a - 1), id(S.a - 1)], quote: B.vis[S.a - 1].ch} : {anchor: B.head ? [B.head, B.head] : null, quote: ''};
    return {anchor: anchorFor(B, S.a, S.b), quote: selText(S).slice(0, 300)};
  }
  function wordAt(i) {      // no text selected: the word where the cursor is, or the nearest one (a whole citation, link or picture; never a mark such as {red})
    const B = D.R.B, p = B.off[i]; let best = null, d0 = Infinity;
    for (const m of B.text.matchAll(/<!--.*?-->|\[@[^\]\n]*\]|!?\[[^\]\n]*\]\([^)\n]*\)|<\/?\w+>|\{[^}\n]*\}|[\p{L}\p{N}]+(?:['’\-.][\p{L}\p{N}]+)*/gu)) {
      if (/^[<{]/.test(m[0])) continue;
      const e = m.index + m[0].length, d = p < m.index ? m.index - p : p > e ? p - e : 0;
      if (d < d0) { d0 = d; best = [m.index, e]; } else if (m.index > p) break;
    }
    return best && {a: offToIdx(B, best[0]), b: offToIdx(B, best[1])};
  }
  function boxSpan() {      // where the text of the box is now: [from, to], or null (deleted, or in another tab)
    const B = D.R?.B; if (!box?.anchor || box.kind === 'insert' || box.did !== D.id || !B) return null;
    const a = visBefore(B, box.anchor[0]), b = visAfter(B, box.anchor[1]); return a == null || b == null || b <= a ? null : [a, b];
  }
  function boxRect() {      // the same on the screen
    const X = boxSpan(), B = D.R?.B, ta = $('#dx-text', D.host), src = $('#dx-src', D.host); if (!X) return null; let rs = [];
    if (ta) {
      if (!boxOk(ta)) return null; const s = ta.comp ? ta.comp.at(X[0]) : B.off[X[0]], e = ta.comp ? ta.comp.at(X[1], true) : B.off[X[1]];
      if (ta.rich) rs = [...ta.rects(s, e)]; else { const o = ta.getBoundingClientRect(); rs = measure(ta, [{s, e}])[0].map(r => ({left: o.left + r.x, top: o.top + r.y, width: r.w, height: r.h})); }
    } else if (src) {
      const ts = $$('.dx-t[data-a]', src), at = i => { const t = ts.filter(x => +x.dataset.a <= i).pop(); return t?.firstChild ? [t.firstChild, Math.min(B.off[i] - B.off[+t.dataset.a], t.firstChild.length)] : null; }, f = at(X[0]), t = at(X[1] - 1);
      if (f && t) { const r = document.createRange(); r.setStart(...f); r.setEnd(t[0], Math.min(t[1] + 1, t[0].length)); rs = [...r.getClientRects()]; }
    }
    if (!rs.length) return null; const top = Math.min(...rs.map(r => r.top)), bottom = Math.max(...rs.map(r => r.top + r.height));
    return {left: rs[0].left, top, bottom};
  }
  function placeBox() {      // under its text, or over it when there is no room; it stays on the screen when the text is scrolled away
    if (!box || !D.R) return; const r = box.rect = boxRect() || box.rect, el = box.el, w = el.offsetWidth, h = el.offsetHeight, pg = $('#dx-page', D.host)?.getBoundingClientRect();
    const lo = Math.max(8, ($('#dx-stick', D.host)?.getBoundingClientRect().bottom || 0) + 6), hi = innerHeight - h - 8, right = Math.min(innerWidth, pg && pg.width > w + 16 ? pg.right : innerWidth);
    let y = r ? r.bottom + 8 : lo; if (r && y > hi && r.top - h - 8 >= lo) y = r.top - h - 8;
    el.style.left = Math.max(8, Math.min(r ? r.left : (pg?.left || 0) + 24, right - w - 8)) + 'px'; el.style.top = Math.max(8, Math.min(Math.max(y, lo), hi)) + 'px';
  }
  const boxData = () => { const v = s => $(s, box.el), on = !!v('[data-bx-task]')?.checked; return {text: v('textarea').value, why: v('.dx-why')?.value || '', task: on, to: on ? v('[data-bx-to]').value : '', due: on ? v('[data-bx-due]').value : ''}; };
  const boxEmpty = () => { const d = boxData(); return !d.task && !d.why.trim() && (box.kind === 'replace' ? d.text === box.old : !d.text.trim()); };
  // what is written and not sent when the document is closed comes back when it is opened again, on this computer
  const draftKey = (sid, did) => `papershelf-comment:${sid}/${did}`;
  function closeBox(keep = false) {
    if (!box) return; const {el, kind, sid, did, anchor, quote, old} = box;
    if (keep && !boxEmpty()) try { localStorage.setItem(draftKey(sid, did), JSON.stringify({kind, anchor, quote, old, ...boxData()})); } catch (e) { /* ignore */ }
    box = null; el.remove(); if (D.R) remoteSoon();
  }
  function draftBack() {
    let d = null; try { const k = draftKey(D.sid, D.id); d = JSON.parse(localStorage.getItem(k) || 'null'); localStorage.removeItem(k); } catch (e) { /* ignore */ }
    if (d && D.can && !D.R.gone) openBox(d.kind, d, d);
  }
  const backToText = () => $('#dx-text', D.host)?.focus({preventScroll: true});
  function newBox(kind, S = null) {
    if (!D.can || !D.R || D.R.gone) return;
    const ta = $('#dx-text', D.host), src = $('#dx-src', D.host);
    if (D.view || (!ta && !src)) { toast(D.view ? 'This is an earlier version. Go back to the current one to comment.' : 'Go back to editing to comment on the text.'); return; }
    S = S || (ta ? selection() : readSelection() || D.rsel); if (S && S.b > D.R.B.vis.length) S = null;
    const some = !!S && S.b > S.a;
    if (kind === 'delete') { if (some) createComment({...placeOf(S), rep: ''}); return; }
    if (box) {      // one is being written: it moves to the text selected now, with its words
      if (some && kind === 'comment' && box.kind === 'comment' && box.did === D.id) { Object.assign(box, placeOf(S)); quoteBox(); placeBox(); remoteSoon(); }
      $('textarea', box.el).focus({preventScroll: true}); return;
    }
    if (!some && kind === 'replace') { toast('Select the text you want to change first.'); return; }
    if (!some && kind === 'comment') { S = wordAt(S ? S.a : 0); if (!S) { toast('Write some text first, then comment on it.'); return; } }
    openBox(kind, {...placeOf(S, kind === 'insert'), old: kind === 'replace' ? selText(S) : '', rect: S.rect || null});
  }
  function quoteBox() { const e = $('.dx-comp-q', box.el), t = box.kind === 'replace' ? box.old : box.quote; e.hidden = box.kind === 'insert' || !t; e.textContent = truncate(headText(t || ''), 120); }
  function openBox(kind, at, was = {}) {
    closeBox(); hideBubble(); closePop(); chipsOff(true);
    const el = document.createElement('div'); el.className = 'dx-comp'; el.setAttribute('role', 'dialog'); el.setAttribute('aria-label', BOX_T[kind]);
    el.innerHTML = `<div class="dx-comp-t">${kind === 'comment' ? `${av(au(D.R.me), peopleName(D.R.me), 22)}<span>${esc(peopleName(D.R.me))}</span>` : `<span>${BOX_T[kind]}</span>`}<button class="dx-x" data-no title="Close without ${kind === 'comment' ? 'commenting' : 'suggesting'}" aria-label="Close">✕</button></div>
      <div class="dx-comp-q"></div>
      <textarea class="input" rows="2" placeholder="${kind === 'comment' ? 'Write a comment…' : kind === 'insert' ? 'Text to insert' : 'New wording (empty: suggest deleting it)'}"></textarea>
      ${kind === 'comment' ? `<label class="dx-bxt small"><input type="checkbox" data-bx-task> Make it a task <span class="muted">(for someone, with a deadline)</span></label>
        <div class="dx-row dx-asg-f" hidden><select class="input" data-bx-to aria-label="Who is it for">${asgOptions(was.task ? was.to : D.R.me)}</select><input type="date" class="input" data-bx-due aria-label="Deadline"></div>`
        : '<input class="input dx-why" maxlength="300" placeholder="Why? (optional)">'}
      <div class="dx-row"><span class="muted small">${MOD}+Enter</span><span class="grow"></span><button class="btn small" data-no>Cancel</button><button class="btn small primary" data-ok>${kind === 'comment' ? 'Comment' : 'Suggest'}</button></div>`;
    document.body.appendChild(el);
    box = {el, kind, sid: D.sid, did: D.id, anchor: at.anchor, quote: at.quote, old: at.old || '', rect: at.rect || null}; quoteBox();
    const ta = $('textarea', el), task = $('[data-bx-task]', el), grow = () => { ta.style.height = 'auto'; ta.style.height = Math.min(220, ta.scrollHeight + 2) + 'px'; placeBox(); };
    ta.value = was.text ?? box.old; if ($('.dx-why', el)) $('.dx-why', el).value = was.why || '';
    if (task) { const show = () => { $('.dx-asg-f', el).hidden = !task.checked; placeBox(); }; task.checked = !!was.task; $('[data-bx-due]', el).value = was.due || ''; task.onchange = show; show(); }
    grow(); ta.focus({preventScroll: true}); if (kind === 'replace' && was.text == null) ta.select(); remoteSoon();
    ta.oninput = grow; $$('[data-no]', el).forEach(b => { b.onclick = () => { closeBox(); backToText(); }; }); $('[data-ok]', el).onclick = sendBox;
    el.addEventListener('keydown', e => {
      if (e.isComposing) return;
      if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); if (boxEmpty()) closeBox(); backToText(); }      // with something written the box stays, and Esc only goes back to the text
      else if (e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); sendBox(); }
    });
  }
  async function sendBox() {
    const b = box; if (!b || b.sending) return; const d = boxData(), body = d.text.trim(), ta = $('textarea', b.el);
    if (b.kind === 'replace' && d.text === b.old) { toast('Change the text first.'); ta.focus(); return; }
    if (b.kind === 'comment' && d.task && !d.to && !d.due) { toast('Choose who the task is for, or a deadline.'); return; }
    if (b.kind === 'insert' ? !d.text : b.kind === 'comment' && !body && !d.task) { ta.focus(); return; }
    b.sending = true; const ok = $('[data-ok]', b.el); ok.disabled = true;
    const at = {anchor: b.anchor, quote: b.quote}, done = await createComment(b.kind === 'comment' ? {...at, body, to: d.to ? [d.to] : [], due: d.due} : {...at, rep: d.text, body: d.why.trim(), ins: b.kind === 'insert'});
    b.sending = false; ok.disabled = false; if (!done || box !== b) return;
    closeBox(); window.getSelection()?.removeAllRanges(); backToText();
  }
  function moreMenu(btn) {
    const R = D.R, mi = (at, i, l) => `<button ${at}><span class="mi">${ic(i)}</span>${l}</button>`;
    popOpen(btn, 'dx-cmds', 'More', `${D.can ? mi('data-dx="archive"', 'folder', R.arch ? 'Move back to documents' : 'Archive') : ''}${R.canDelete ? mi('class="danger" data-dx="delete"', 'trash', 'Delete document…') : ''}`);
  }
  async function deleteDocId(id) {
    if (!await confirmBox('Delete this document for the group?', 'It stops being shared and disappears from your list. The other members keep their copy on their own computer until they remove it themselves, so nobody loses work suddenly. This cannot be undone.', {ok: 'Delete', danger: true})) return;
    try { const r = await api(`${base()}/${q(id)}`, {method: 'DELETE'}); D.list = r.docs; paintList(); toast('Document deleted.'); } catch (err) { toast(err.message, 'error'); }
  }
  async function deleteDoc() {
    if (!await confirmBox('Delete this document for the group?', 'It stops being shared and disappears from your list. The other members keep their copy on their own computer until they remove it themselves, so nobody loses work suddenly. This cannot be undone.', {ok: 'Delete', danger: true})) return;
    try { await flushAll(); const r = await api(`${base()}/${q(D.id)}`, {method: 'DELETE'}); D.list = r.docs; stopPoll(); D.id = null; D.R = null; paintList(); toast('Document deleted.'); } catch (err) { toast(err.message, 'error'); }
  }
  async function purgeDoc(id) {
    if (!await confirmBox('Remove from this computer?', 'The text of this deleted document is erased from this computer. Export it first if you still need it.', {ok: 'Remove', danger: true})) return;
    try { const r = await api(`${base()}/${q(id)}`, {method: 'DELETE'}); D.list = r.docs; stopPoll(); if (D.id === id) { D.id = null; D.R = null; } paintList(); toast('Removed from this computer.'); } catch (err) { toast(err.message, 'error'); }
  }
  async function archiveDoc() {
    try { const r = await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {arch: !D.R.arch}}); D.list = r.docs; D.R.arch = !D.R.arch; toast(D.R.arch ? 'Archived.' : 'Back in your documents.'); } catch (err) { toast(err.message, 'error'); }
  }

  /* ------------------------------------------------------------- own window and side by side with the library */
  async function openWindow() {
    await flushAll();
    const url = `/?doc=${q(D.sid)}/${q(D.id)}`, w = window.open(url, 'ps-doc-' + D.id, 'popup=yes,width=1040,height=920');
    if (!w) { toast('Your browser blocked the new window. Allow pop-ups for PaperShelf and try again.', 'error'); return; }
    D.ext.add(D.sid + '/' + D.id); stopPoll(); D.id = null; D.R = null; D.view = null; hideBubble(); closeBox(true);
    await loadList(); paintList(); toast('The document is open in its own window. Write there; this window is free for your library.');
  }
  function setSplit(on) {
    if (on && D.side !== 'library') { D.sideWas = D.side; D.side = 'library'; } else if (!on && D.side === 'library') D.side = D.sideWas || 'comments';
    const keep = splitKeep(), main = D.R && $('.dx-main', D.host); wide(on);      // the text box stays the same: its cursor too
    if (main) { const a = $('#dx-side', main); if (on) a?.remove(); else if (!a) main.insertAdjacentHTML('beforeend', '<aside class="dx-side" id="dx-side"></aside>'); }
    paintSide(); if (!main) return;
    const ta = $('#dx-text', D.host); if (ta) autosize(ta); fitTools(); fitStick(); if (keep) scroller().scrollTop += keep.now() - keep.y; placeFloat(); remoteSoon(); if (!on) refsSoon(0);
  }
  function wide(on) {
    D.split = on; if (on) placeSplit(); D.host.classList.toggle('split', on); document.body.classList.toggle('dx-split-on', on);
    const lib = $('#dx-lib', D.host);
    if (!on) $('#dx-side', lib)?.remove();
    else if (!$('#dx-side', lib)) lib.insertAdjacentHTML('afterbegin', '<aside class="dx-side" id="dx-side"></aside>');
    if (on && !$('iframe', lib)) {
      lib.insertAdjacentHTML('beforeend', '<iframe title="Your library" src="/?embed=1"></iframe>');      // opens on the library, without the header of the app (PANEL in app.js)
      $('iframe', lib).addEventListener('load', paintPanel);
    }
  }
  /* a paper cited from the library in the panel: it goes where the cursor was in the text */
  async function citeFromPanel(pid, inGroups) {
    if (!D.R || !D.can || D.citing) return;
    const ta = $('#dx-text', D.host); if (!ta || !edMode()) { toast('Switch to Edit to cite a paper in the text.'); return; }
    if (!ta.selectionEnd && ta.value.trim()) { toast('First click in the text, where the citation goes.'); return; }
    D.citing = true;
    try {
      const label = await citeFromLibrary(pid, inGroups.includes(D.sid)); if (label === null) return;
      if (!label) { toast('The paper was added; cite it from the Cite tab.'); return; }
      insertCite(label); showCaret();
    } catch (err) { toast(err.message, 'error'); } finally { D.citing = false; }
  }
  function showCaret() {      // the place of the citation, when it is not on screen
    const ta = $('#dx-text', D.host); if (!ta) return; const y = caretXY(ta, ta.selectionEnd).y, top = $('#dx-stick', D.host).getBoundingClientRect().bottom + 30;
    if (y < top || y > innerHeight - 20) scroller().scrollTop += y - (top + innerHeight) / 2;
  }
  // while you are in the library the cursor of the text does not blink: a mark shows where a citation would go
  function markCaret() {
    noHere(); const ta = D.host && $('#dx-text', D.host), pg = ta && $('#dx-page', D.host);
    if (!pg || !D.split || !edMode() || document.activeElement !== $('#dx-lib iframe', D.host) || !ta.selectionEnd) return;
    hereAt(ta, ta.selectionEnd);
  }
  const noHere = () => { const i = $('.dx-here', D.host || document); if (i) i.parentNode.removeChild(i); };
  function hereAt(ta, p) {
    noHere(); const pg = $('#dx-page', D.host), r = pg && ta.rich ? ta.spot(p) : null; if (!r) return; const o = pg.getBoundingClientRect();
    const i = document.createElement('i'); i.className = 'dx-here'; i.style.cssText = `left:${r.left - o.left - pg.clientLeft}px;top:${r.top - o.top - pg.clientTop}px;height:${r.bottom - r.top}px`; pg.appendChild(i);
  }
  window.addEventListener('blur', () => setTimeout(markCaret, 0)); window.addEventListener('focus', () => setTimeout(markCaret, 0));

  window.addEventListener('message', e => { if (e.origin === location.origin && e.data?.papershelf === 'cite' && D.host && D.split && e.source === $('#dx-lib iframe', D.host)?.contentWindow) citeFromPanel(+e.data.id, e.data.groups || []); });
  /* the divider between the document and the library: how much of the width the text takes, in % (kept on this computer) */
  const SPLIT0 = 52, SPLIT_MIN = [400, 360];      // the least width, in px, of the text and of the library (also in style.css)
  const splitNow = () => { let v = D.splitAt; if (!v) { try { v = +localStorage.getItem('papershelf-split'); } catch (e) { /* ignore */ } } return v > 0 && v < 100 ? v : SPLIT0; };
  const splitRoom = () => D.host.clientWidth - $('#dx-grip', D.host).offsetWidth;
  function placeSplit() {
    const v = splitNow(), g = $('#dx-grip', D.host); D.host.style.setProperty('--dx-sp-a', v + 'fr'); D.host.style.setProperty('--dx-sp-b', 100 - v + 'fr');
    g?.setAttribute('aria-valuenow', Math.round(v)); g?.setAttribute('aria-valuetext', `Document ${Math.round(v)}%, panel ${100 - Math.round(v)}%`);
  }
  function splitTo(v, keep) {      // v: % for the text; keep: the line being read, which stays where it is while the text wraps again
    const w = splitRoom(); if (!(w > 0)) return;
    D.splitAt = Math.min(100 - SPLIT_MIN[1] / w * 100, Math.max(SPLIT_MIN[0] / w * 100, v)); placeSplit();
    if (!D.R) return; const ta = $('#dx-text', D.host); if (ta) autosize(ta); fitStick();
    if (keep) scroller().scrollTop += keep.now() - keep.y;
    placeFloat(); remoteSoon(); markCaret();
  }
  const saveSplit = () => { try { localStorage.setItem('papershelf-split', +D.splitAt.toFixed(2)); } catch (e) { /* ignore */ } };
  const splitKeep = () => D.R && $('#dx-page', D.host) ? readingPoint() : null;
  function bindGrip(host) {
    const g = $('#dx-grip', host); let drag = null, raf = 0;
    const move = () => { raf = 0; if (drag) splitTo((drag.x - drag.off - host.getBoundingClientRect().left) / splitRoom() * 100, drag.keep); };
    const end = () => { if (!drag) return; if (raf) { cancelAnimationFrame(raf); move(); } const moved = drag.moved; drag = null; document.body.classList.remove('dx-gripping'); if (moved) saveSplit(); };
    g.addEventListener('pointerdown', e => {
      if (e.button) return; e.preventDefault(); chipsOff(true); closePop(); hideBubble();      // the cursor stays in the text
      drag = {x: e.clientX, off: e.clientX - g.getBoundingClientRect().left, keep: splitKeep(), moved: false}; g.setPointerCapture(e.pointerId); document.body.classList.add('dx-gripping');
    });
    g.addEventListener('pointermove', e => { if (!drag || e.clientX === drag.x) return; drag.x = e.clientX; drag.moved = true; if (!raf) raf = requestAnimationFrame(move); });
    ['pointerup', 'pointercancel', 'lostpointercapture'].forEach(t => g.addEventListener(t, end));
    g.addEventListener('dblclick', () => { splitTo(SPLIT0, splitKeep()); saveSplit(); });
    g.addEventListener('keydown', e => {
      const d = {ArrowLeft: -2, ArrowRight: 2}[e.key]; if ((!d && e.key !== 'Home') || e.metaKey || e.ctrlKey || e.altKey) return;
      e.preventDefault(); splitTo(d ? splitNow() + d : SPLIT0, splitKeep()); saveSplit();
    });
  }

  /* ------------------------------------------------------------- sharing: a document is seen by the members of its group */
  const ownShare = () => (state.docShares || []).find(x => x.id === D.sid);
  async function shareDialog() {
    const R = D.R; await flushAll();
    const own = ownShare(), g = own || (state.shares || []).find(x => x.id === D.sid) || {name: 'this group'}, ppl = R.people || [], solo = ppl.length <= 1;
    const others = ppl.filter(p => p.id !== R.me);
    const m = modal(`<h3>${own ? 'Shared with' : solo ? 'Share this document' : 'Who can see this document'}</h3>
      ${own ? (others.length ? `<div class="dx-shlist">${others.map(p => `<span class="dx-row">${av(p.id, p.name, 22)}<span>${esc(p.name || p.id)}${p.joined ? '' : ' <small class="muted">invited, not opened yet</small>'}</span></span>`).join('')}</div>`
                : '<p class="muted">Nobody yet: only you can see it.</p>')
        : solo ? '<p>It is <b>private</b>: only you can see it.</p>'
        : `<p>Everyone in the group “${esc(g.name)}” can read and edit it:</p><div class="dx-shlist">${ppl.map(p => `<span class="dx-row">${av(p.id, p.name, 22)}<span>${esc(p.id === R.me ? (p.name || p.id) + ' (you)' : p.name || p.id)}</span></span>`).join('')}</div>`}
      <div class="dx-shacts">
        <button class="btn primary" id="sh-doc">${ic('plus')}${own ? 'Share with someone else' : solo ? 'Share with someone' : 'Share only this document with someone else'}</button>
        <small class="muted">${own ? 'They see only this document.' : solo ? 'They see only this document, nothing else of yours, and write in it with you. Comments, versions and pictures stay with it. No group is created.'
          : 'A copy of it (text, tabs and pictures) that the group does not see, shared only with the people you choose. The comments and the history stay with the group’s document.'}</small>
        ${own && others.length ? '<button class="btn" id="sh-people">People and access…</button>' : ''}
        ${!own && !solo && (g.role === 'member') ? `<button class="btn" id="sh-inv">Invite someone to the group “${esc(g.name)}”</button><small class="muted">They will see every document and paper of the group.</small>` : ''}
      </div>
      <div class="modal-actions"><button class="btn" data-close>Close</button></div>`);
    $('#sh-inv', m.el)?.addEventListener('click', () => { m.close(); Shares.inviteDialog(D.sid); });
    $('#sh-people', m.el)?.addEventListener('click', () => { m.close(); Shares.peopleDialog(D.sid); });
    $('#sh-doc', m.el).onclick = async () => {
      m.close();
      if (own) return Shares.inviteDialog(D.sid);
      await Vault.before('A document that you share');
      try {
        const r = await api(`${base()}/${q(D.id)}/own`, {method: 'POST'});
        if (typeof loadLibrary === 'function') await loadLibrary();
        stopPoll(); D.sid = r.sid; D.id = null; D.R = null; D.list = null; await openDoc(r.did);
        if (!r.moved) toast('This copy is shared on its own; the group keeps its document.', 'ok', 7000);
        Shares.inviteDialog(r.sid);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  /* ------------------------------------------------------------- export */
  /* ---- check before sending (check.js): a small window next to the text, that stays there while one corrects. A click goes to the place */
  const ckKey = () => 'papershelf-check-' + D.id, ckHid = () => { try { return new Set(JSON.parse(localStorage.getItem(ckKey()) || '[]')); } catch (e) { return new Set(); } };
  function checkList() {
    const R = D.R, text = R.F.text, {C, M, up} = numGroups(text), I = ixNow(), used = resolveCites(text).used, L = Check.run(text, {caps: C, ments: Links.mentions(text, C), M, up, numOf, refs: new Set((R.papers || []).map(p => p.label)), ids: I.ids});
    const add = (sev, msg, side) => L.push({sev, kind: 'Before it goes', msg, f: null, t: null, side, key: side + '|' + msg}), T = openTop(), sg = T.filter(c => c.rep != null).length, cm = T.length - sg, many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`;
    if (sg) add('look', `${many(sg, 'suggestion')} not accepted or refused yet`, 'comments'); if (cm) add('look', `${many(cm, 'open comment')}`, 'comments');
    if (R.refstyle?.id) { const n = used.filter(p => (p.issues || []).some(i => i.sev === 'miss')).length; if (n) add('fix', `${many(n, 'reference')} without something that the journal asks for`, 'refs'); }
    return L;
  }
  function checkOpen() {
    if (!D.R) return; $('.dx-check')?.remove(); const e = document.createElement('section'); e.className = 'dx-check'; e.setAttribute('role', 'dialog'); e.setAttribute('aria-label', 'Check before sending'); document.body.appendChild(e);
    const id = D.id; let L = [], all = false, seen = null, T = 0;
    const off = () => { clearInterval(T); e.remove(); }, paint2 = () => {
      const hid = ckHid(), V = L.filter(x => all || !hid.has(x.key)), n = L.length - L.filter(x => !hid.has(x.key)).length, list = (sev, name) => { const S = V.filter(x => x.sev === sev); if (!S.length) return ''; const K = [...new Set(S.map(x => x.kind))];
        return `<h4 class="${sev}">${name} <small>${S.length}</small></h4>${K.map(k => `<div class="ck-k">${esc(k)}</div>${S.filter(x => x.kind === k).map(x => `<div class="ck-r ${hid.has(x.key) ? 'hid' : ''}"><button class="ck-go" data-i="${L.indexOf(x)}">${esc(x.msg)}</button>${x.act === 'renum' && D.can && D.mode === 'write' ? '<button class="btn small" data-renum>Renumber</button>' : ''}<button class="ck-x" data-x="${L.indexOf(x)}" title="${hid.has(x.key) ? 'Show it again' : 'It is fine: do not show it again'}" aria-label="${hid.has(x.key) ? 'Show it again' : 'Ignore'}">${hid.has(x.key) ? '↺' : '✓'}</button></div>`).join('')}`).join('')}`; };
      const top = $('.ck-b', e)?.scrollTop || 0;
      e.innerHTML = `<header><b>Check before sending</b><span class="grow"></span><button class="ck-close" aria-label="Close" title="Close">×</button></header><div class="ck-b">${list('fix', 'To correct')}${list('look', 'Worth a look')}${V.length ? '' : `<p class="ck-ok">${ic('check')} Nothing to correct${n ? ' (apart from what you ignored)' : ''}.</p>`}</div>
        <footer><span class="muted small">Click a line to go there. ✓ ignores it.</span>${n ? `<button class="linklike small" data-all>${all ? 'Hide' : 'Show'} ${n} ignored</button>` : ''}</footer>`; $('.ck-b', e).scrollTop = top; };
    const look = () => { if (!D.R || D.id !== id || !D.host?.isConnected) return off(); const k = D.R.F.text + '|' + D.R.comments.map(c => c.id + c.state).join() + D.mode + (D.R.refstyle?.id || ''); if (k === seen) return; seen = k; L = checkList(); paint2(); };
    e.onclick = async ev => {
      const b = ev.target.closest('button'); if (!b) return; if (b.matches('.ck-close')) return off(); if (b.dataset.all != null) { all = !all; return paint2(); }
      if (b.dataset.x) { const h = ckHid(), k = L[+b.dataset.x].key; h.has(k) ? h.delete(k) : h.add(k); try { localStorage.setItem(ckKey(), JSON.stringify([...h])); } catch (err) { /* ignore */ } return paint2(); }
      if (b.dataset.renum != null) { renumberAll(); return look(); }
      const x = L[+b.dataset.i]; if (!x) return; $$('.ck-r.on', e).forEach(r => r.classList.remove('on')); b.parentNode.classList.add('on'); if (x.side) { const go = () => { if (x.side === 'refs') return openCiteTab(); D.side = x.side; paintSide(); }; return D.mode === 'preview' ? togglePreview().then(go) : go(); } goPlace(x.f, x.t);
    };
    e.onkeydown = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); off(); } };
    look(); T = setInterval(look, 1200); $('.ck-close', e)?.focus({preventScroll: true});
  }
  // to a place of the whole text (its letters f to t), selected in the text that is being written
  async function goPlace(f, t) {
    if (D.view || !edMode()) await gotoMode(D.can ? 'write' : 'marks');
    if (hasTabs(D.R)) { const k = D.R.tabs.filter(x => x.s <= f).pop() || D.R.tabs[0]; if (k.key !== curTab().key) { selectTab(k.key, {focus: false}); await new Promise(r => setTimeout(r, 120)); } f -= k.s; t -= k.s; }
    const ta = $('#dx-text', D.host); if (!ta) return; const n = ta.value.length, a = Math.max(0, Math.min(n, inBox(ta, f))), b = Math.max(a, Math.min(n, inBox(ta, t, true))); if (ta.rich) { ta.setSelectionRange(a, b); ta.focus({preventScroll: true}); }
    jumpToOffset(f);
  }
  function exportMenu(btn) {
    popOpen(btn, 'dx-cmds', 'Export', `<button data-dx="check" title="Figures never mentioned, missing captions, abbreviations never explained, words left to write, open comments…"><span><b>Check before sending</b></span></button><hr>` + [['docx', 'Word document…', '.docx'], ['pdf', hasTabs(D.R) || askReview() ? 'PDF…' : 'PDF', '.pdf', 'With working links: citations, figures, tables, sections, contents'], ['print', 'Print…', ''], ['md', askReview() ? 'Markdown…' : 'Markdown', '.md'], ['txt', askReview() ? 'Plain text…' : 'Plain text', '.txt'], ['package', 'References package', '.zip', 'The text with its references as BibTeX, RIS and CSL-JSON']].map(([k, l, x, t]) => `<button data-dx-exp="${k}" ${t ? `title="${t}"` : ''}><span>${l}</span><small>${x}</small></button>`).join(''));
  }
  /* one file as a page to print: the same style as the page view, so that its lines and pages are the same. f: a file of a plan; pp: its pages (filePages)
     -> {html, runs, name}. A browser can't begin the page number again: each part with its own numbers has pages with a name (dxs0, dxs1…) and a counter of their own. What is between
     the marks f0 (pages before it) and t0 (the total) is corrected by the server, on the pages of the real PDF. */
  async function pdfHtml(f, pp = null, rev = null) {
    const F = sheetFormat() || layFormat(), P = pageNum(), multi = hasTabs(D.R), only = multi && f.tabs.length < D.R.tabs.length ? f.tabs : null;
    if (!pp) pp = ((P && (f.restart.length || hasPn(D.R.F.text))) || hasIx(D.R.F.text)) ? (await filePages([f], rev).catch(() => null))?.[0] : null;
    const side = !!rev?.comments.length, LN = !!lineNums(), M = LN || side || /\^\[|^<!-- landscape -->|\]\(img:/m.test(D.R.F.text) ? await measurePages({print: true, only, rev}).catch(() => null) : null, nums = LN && M?.html || '', S = P && pp ? pp.segs : [], own = S.length > 1 || (S.length && (S[0].from || S[0].fmt !== '1' || S[0].tot !== pp.n));
    let html = Links.fill(M?.html || previewHtml(D.R.B, D.R.title, {all: true, heads: tabHeads(), sheet: true, only, rev}), pp?.ix), css = rev ? revCss() : '';
    // nothing is printed in the margin of a page: with line numbers the page has a thin left margin and the text begins further in, on the same width and scale (see pageBox), so that its lines and pages stay the same
    const kx = html.includes('class="katex') ? await Maths.css() : '';      // the letters of the formulas go with the page
    let left = F.l, sheet = ''; if (nums) { const {W, mm} = pageBox(), W0 = (F.w - F.l - F.r) * mm, in0 = Math.round((F.l - 3) * mm), K = W + in0; left = F.w - F.r - Math.max(K * W0 / W, K - .99) / mm; sheet = `@media print{#dx-sheet{width:${W}px;margin-left:${in0}px}}`; }
    let wide = 0, right = F.r;      // the comments are at the side of the text: the paper is wider, so the lines and the pages stay those of the document without them
    if (side && M) { const {W, mm} = pageBox(), W0 = (F.w - F.l - F.r) * mm, in0 = nums ? Math.round((F.l - 3) * mm) : 0, K = W + in0 + CM_GAP + CM_W, area = Math.max(K * W0 / W, K - .99) / mm; wide = Math.max(0, Math.ceil((CM_GAP + CM_W) / mm - F.r + 8)); left = F.l - in0 / mm; right = F.w + wide - left - area; sheet = `@media print{#dx-sheet{width:${W}px;margin-left:${in0}px}}`; }
    const num = (no, tot) => `@${P.at.join('-')}{content:counter(${no}) ${P.tot ? tot : ''};font:10pt Georgia,"Times New Roman",serif;color:#555;padding-left:${F.l - left}mm;padding-right:${wide + F.r - right}mm}`;
    if (own) {
      const t = document.createElement('template'); t.innerHTML = html; let T = [...t.content.querySelectorAll('.dx-tabpart')]; const tabs = !!T.length; if (!tabs) T = [t.content.querySelector('.dx-prev')];
      const end = T[T.length - 1]; if (tabs) while (end.nextSibling) end.appendChild(end.nextSibling);      // the references are on the pages of the last tab
      const h1 = tabs && T[0].previousElementSibling, MK = [...t.content.querySelectorAll('.dx-pn')], link = j => `<a href="#dxg${j}" style="position:absolute;color:transparent;font-size:1px">.</a>`; if (h1) h1.style.page = 'dxs0'; let k = 0; const go = [];
      T.forEach((e, i) => {
        const p = pp.parts[i]?.page; if (tabs && S[k + 1]?.page === p && pp.parts[i + 1]?.page !== p) { k++; e.id = 'dxg' + k; go.push(link(k)); } const k0 = k; if (tabs) e.style.page = 'dxs' + k;
        for (const c of [...e.children]) {
          if (!tabs || k !== k0) c.style.page = 'dxs' + k; const j = MK.indexOf(c); if (j < 0 || S[k + 1]?.mk !== j) continue;
          k++; const x = c.nextElementSibling; if (x?.matches('.dx-lp')) S[k].at = x.id; else c.insertAdjacentHTML('afterend', `<div id="dxg${k}" style="page:dxs${k};height:0">${link(k)}</div>`);      // where other numbers begin in the text; a landscape page has its own place already
        }
      });
      if (go.length) (end.lastElementChild?.matches('.dx-lp') ? end.lastElementChild : end).insertAdjacentHTML('beforeend', go.join(''));      // links that nobody sees: with them the PDF says on which page each part begins
      css += `html{counter-reset:${S.map((x, j) => `dxs${j} /*f${j}*/${x.from}/*-*/`).join(' ')}}` + S.map((x, j) => `@page dxs${j}{counter-increment:dxs${j};${num(`dxs${j},${Notes.PN_CSS[x.fmt]}`, `/*t${j}*/" / ${Notes.pageNo(x.tot, x.fmt)}"/*-*/`)}}`).join(''); html = t.innerHTML;
    }
    return {runs: S.length ? S.map(x => [x.run.i, x.fmt, x.run.base, x.at || '']) : [[0, '1', 0, '']], html: `<!doctype html><meta charset="utf-8"><title>${esc(D.R.title)}</title><style>${Notes.LIST_CSS}${kx}@page{size:${F.w + wide}mm ${F.h}mm;margin:${F.t}mm ${right}mm ${F.b}mm ${left}mm;${P && !own ? num('page', '" / "counter(pages)') : ''}}${css}#dx-sheet{position:relative}${sheet}#dx-sheet .dx-ln{position:absolute;left:${4 - F.l}mm;width:${F.l - 8}mm;text-align:right;text-indent:0;white-space:nowrap}#dx-sheet .dx-ln i{font:normal 8pt/1 Georgia,"Times New Roman",serif;color:#777}body{max-width:700px;margin:40px auto;padding:0 20px}@media print{body{max-width:none;margin:0;padding:0}}${sheetCss()}</style><div id="dx-sheet">${html}</div>`};
  }
  const layPlan = () => { const all = (D.R.tabs || []).map((_, i) => i); return [{tabs: all, restart: tabRestart() ? all.slice(1) : [], goon: false}]; };      // everything together, with the numbers of Layout
  /* ---- what is saved: the text as it is, clean (every open suggestion accepted), with its changes marked, or with what is new in color; with the open comments or not. The same part of the
     window for every format; chosen again for each document (a paper with its comments must not leave by mistake). The text comes from the server (review.py) */
  const openTop = () => D.R.comments.filter(c => !c.parent && c.state === 'open'), askReview = () => openTop().length > 0 || D.R.snaps.length > 0, canReview = () => askReview() || sessions().length > 1;      // without any of them a PDF is still one click
  const revNow = () => D.rv?.id === D.id ? D.rv : {id: D.id, mode: 'as', since: '', cm: false, both: false};
  function revHtml(kind) {
    const L = openTop(), sg = L.filter(c => c.rep != null).length, V = revNow(), S = D.R.snaps.slice().reverse(), H = sessions().slice(0, 15), many = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`, txt = kind === 'md' || kind === 'txt'; if (!canReview()) return '';
    const when = t => new Date(t).toLocaleString(undefined, {day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit'}), base = V.since || (sg ? '' : S.length ? String(S[0].upto) : H.length > 1 ? String(H[1].upto) : '');
    const opt = (v, l, s, off) => `<label class="dx-mopt"><input type="radio" name="rv-mode" value="${v}" ${(off ? 'as' : V.mode) === v ? 'checked' : ''} ${off ? 'disabled' : ''}> <span>${l}${s ? ` <span class="muted small">${s}</span>` : ''}</span></label>`;
    return `<div class="dx-rv" role="group" aria-label="What to save"><div class="dx-row"><b>What to save</b></div>
      ${opt('as', 'The text as it is', sg ? `(${many(sg, 'open suggestion')} left out)` : '')}
      ${sg ? opt('clean', 'Clean version', `(${sg === 1 ? 'the open suggestion' : `all ${sg} open suggestions`} accepted, nothing marked)`) : ''}
      ${opt('track', 'Tracked changes', kind === 'docx' ? '(as Word does: each one can be accepted or rejected there)' : txt ? '(what is new and what was removed, between marks)' : '(new text underlined, removed text struck out)')}
      ${txt ? '' : opt('color', 'New text in color', '(easier to read: a clean document, what was removed is not shown)')}
      <div class="rv-since dx-mopt"><label for="rv-since">Changes since</label><select class="input" id="rv-since">${sg ? `<option value="">Only the open suggestions (${sg})</option>` : ''}
        ${S.length ? `<optgroup label="Saved versions">${S.map(s => `<option value="${s.upto}" ${String(s.upto) === base ? 'selected' : ''}>${esc(s.label)} · ${esc(when(s.created))}</option>`).join('')}</optgroup>` : ''}
        ${H.length > 1 ? `<optgroup label="Editing history">${H.slice(1).map(s => `<option value="${s.upto}" ${!S.some(x => String(x.upto) === base) && String(s.upto) === base ? 'selected' : ''}>${esc(when(s.t1))}, after ${esc(peopleName(s.a))}</option>`).join('')}</optgroup>` : ''}</select></div>
      ${txt ? '' : `<label class="dx-mopt rv-both"><input type="checkbox" id="rv-both" ${V.both ? 'checked' : ''}> <span>Also the clean version <span class="muted small">(two files, in a .zip: what journals ask for with a revision)</span></span></label>`}
      ${L.length ? `<label class="dx-mopt rv-cm"><input type="checkbox" id="rv-cm" ${V.cm ? 'checked' : ''}> <span>With the open comments <span class="muted small">(<span id="rv-n">${L.length}</span>${kind === 'docx' ? ', as Word comments' : txt ? ', in a list at the end' : ', at the side of the page'})</span></span></label>` : ''}</div>`;
  }
  function revRead(el) {      // -> what was chosen, also remembered while the document is open
    const b = $('.dx-rv', el); if (!b) return null; const mode = $('input[name=rv-mode]:checked', b)?.value || 'as', marked = mode === 'track' || mode === 'color';
    return D.rv = {id: D.id, mode, since: marked ? $('#rv-since', b).value : '', cm: !!$('#rv-cm', b)?.checked, both: marked && !!$('#rv-both', b)?.checked};
  }
  function revWire(el) {
    const b = $('.dx-rv', el); if (!b) return;
    const paint = () => { const m = $('input[name=rv-mode]:checked', b).value, on = m === 'track' || m === 'color'; $('.rv-since', b).hidden = !on; const x = $('.rv-both', b); if (x) x.hidden = !on;
      const L = openTop().filter(c => m === 'as' || c.rep == null || c.body || D.R.comments.some(r => r.parent === c.id)), n = $('#rv-n', b); if (n) { n.textContent = L.length; $('.rv-cm', b).hidden = !L.length; } };      // an accepted suggestion is in the text, not in the comments
    b.addEventListener('change', paint); paint();
  }
  const revQuery = (v, both = true) => !v || (v.mode === 'as' && !v.cm) ? '' : `${v.mode === 'as' ? '' : '&rev=' + v.mode}${v.since ? '&since=' + v.since : ''}${v.cm ? '&cm=1' : ''}${both && v.both ? '&both=1' : ''}`;
  const revText = async v => { const x = revQuery(v, false); return x ? api(`${base()}/${q(D.id)}/review?${x.slice(1)}`) : null; };
  function textDialog(kind) {
    const m = modal(`<h3>${kind === 'md' ? 'Markdown' : 'Plain text'}</h3>${revHtml(kind)}<div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="tx-go">Download</button></div>`); revWire(m.el);
    $('#tx-go', m.el).onclick = () => { const v = revRead(m.el); m.close(true); doExport(kind, null, v || {}); };
  }
  function pdfDialog(kind = 'pdf') {
    let P = {}; try { P = JSON.parse(localStorage.getItem('papershelf-wordopts') || '{}'); } catch (e) { /* ignore */ }
    const print = kind === 'print', multi = hasTabs(D.R), m = modal(`<h3>${print ? 'Print' : 'PDF'}</h3>${revHtml(kind)}${print || !multi ? '' : `${filesHtml()}
      <label class="dx-mopt"><input type="checkbox" id="pf-tabhead" ${P.tabhead ? 'checked' : ''}> <span>Tab names as headings <span class="muted small">(a tab that already begins with its own name stays as it is)</span></span></label>
      <p class="muted small">${pageNum() ? '' : 'Page numbers are off: turn them on in Layout. '}Each file has its own references. More files come together in a .zip.</p>`}
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pf-go">${print ? 'Print' : 'Save PDF'}</button></div>`);
    if (print) $('.rv-both', m.el)?.remove(); revWire(m.el); filesWire(m.el, $('#pf-go', m.el));
    $('#pf-go', m.el).onclick = () => { const plan = print || !multi ? layPlan() : filesPlan(m.el), v = revRead(m.el); if ($('#pf-tabhead', m.el)) try { localStorage.setItem('papershelf-wordopts', JSON.stringify({...P, tabhead: $('#pf-tabhead', m.el).checked})); } catch (e) { /* ignore */ } m.close(true); doExport(kind, plan, v || {}); };
  }
  // rv: what to save (revRead); nothing: not asked yet
  async function doExport(kind, plan = null, rv = null) {
    await flushAll(); if (!D.R) return;
    if (!rv && kind !== 'docx' && kind !== 'package' && askReview()) return kind === 'pdf' || kind === 'print' ? pdfDialog(kind) : textDialog(kind);
    if (kind === 'pdf') {
      if (!plan) { if (hasTabs(D.R)) return pdfDialog(); plan = layPlan(); }
      toast(plan.length > 1 ? `Making ${plan.length} PDF files…` : 'Making the PDF…', 'info', 2500 * Math.min(4, plan.length));
      const clean = t => t.replace(/[\\/:*?"<>|\n]+/g, ' ').trim().slice(0, 80);
      try {
        const title = clean(D.R.title) || 'document', V = [[await revText(rv), {clean: ' clean', track: ' tracked', color: ' changes in color'}[rv?.mode] || '']]; if (rv?.both) V.push([await revText({...rv, mode: 'clean', since: '', cm: false}), ' clean']);
        const names = plan.map((f, i) => plan.length > 1 ? `${i + 1} ${clean(f.tabs.map(k => tabLabel(D.R.tabs[k])).join(' + '))}` : title), url = `${base()}/${q(D.id)}/pdf`;
        const files = []; let runs = 0; for (const [rev, tag] of V) {
          const pp = pageNum() && plan.length > 1 ? await filePages(plan, rev).catch(() => null) : null, was = runs;
          for (let i = 0; i < plan.length; i++) { const h = await pdfHtml(plan[i], pp?.[i], rev && {...rev, comments: rev.comments.filter(c => !hasTabs(D.R) || plan[i].tabs.includes(c.tab))}); h.runs = h.runs.map(([x, ...y]) => [x + was, ...y]); runs = Math.max(runs, ...h.runs.map(x => x[0] + 1)); files.push({name: names[i] + tag, ...h}); }      // the page numbers of the clean files are their own
        }
        const r = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({files})});
        if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The PDF could not be made.');
        const u = URL.createObjectURL(await r.blob()), a = document.createElement('a'); a.href = u; a.download = title + (files.length > 1 ? '.zip' : V[0][1] + '.pdf'); document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
      } catch (err) {
        if (plan.length > 1) return toast(err.message + ' Without it, save one file at a time.', 'error', 9000);
        if (await confirmBox('Make the PDF by printing?', err.message + ' You can print the document and choose “Save as PDF” there: Chrome and Edge keep the links.', {ok: 'Print'})) return doExport('print', plan, rv || {});
      }
      return;
    }
    if (kind === 'print') {
      plan = plan || layPlan();
      const w = window.open('', '_blank'); if (!w) { toast('Allow pop-ups for PaperShelf to print.', 'error'); return; }
      w.document.write((await pdfHtml(plan[0], null, await revText(rv).catch(() => null))).html + '<script>setTimeout(()=>print(),300)<\/script>'); w.document.close(); return;
    }
    if (kind === 'docx') return wordDialog();
    let P = {}; try { P = JSON.parse(localStorage.getItem('papershelf-wordopts') || '{}'); } catch (e) { /* ignore */ }
    download(`${base()}/${q(D.id)}/export?format=${kind}${hasTabs(D.R) && P.tabhead ? '&tabhead=1' : ''}${revQuery(rv)}`);
  }
  async function downloadWith(url, body) {      // the same for a file that needs more than an address
    try {
      const r = await fetch(url, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify(body)}); if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || 'The file could not be made.');
      const u = URL.createObjectURL(await r.blob()), a = document.createElement('a'); a.href = u; a.download = /filename="([^"]+)"/.exec(r.headers.get('Content-Disposition') || '')?.[1] || 'document.docx'; document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(u), 60000);
    } catch (err) { toast(err.message, 'error'); }
  }
  const download = url => { const a = document.createElement('a'); a.href = url; document.body.appendChild(a); a.click(); a.remove(); };
  /* ---- which tabs go in which file, and where the page numbers begin again: the same part of the window for Word and PDF. Remembered for each document on this computer.
     A plan is a list of files: [{tabs: [0, 1], restart: [1], goon: false}]; restart: the tabs that begin from 1 inside the file; goon: its numbers go on from the file before */
  const HOW = [['on', 'Same file, page numbers go on'], ['one', 'Same file, page numbers from 1'], ['new', 'New file, page numbers from 1'], ['newon', 'New file, page numbers go on']];
  const filesMem = () => { try { return JSON.parse(localStorage.getItem('papershelf-files') || '{}'); } catch (e) { return {}; } };
  function filesHtml() {
    if (!hasTabs(D.R)) return ''; const M = filesMem()[D.id] || {}, mode = M.mode || 'all', num = M.num || (D.R.lay?.ptab ? 'one' : 'on');
    const opt = (v, l) => `<label class="dx-mopt"><input type="radio" name="fl-mode" value="${v}" ${mode === v ? 'checked' : ''}> <span>${l}</span></label>`;
    return `<div class="dx-files"><div class="dx-row"><b>Tabs</b></div>${opt('all', `All ${D.R.tabs.length} tabs together, in one file`)}${opt('each', 'Each tab in its own file')}${opt('this', `Only this tab <span class="muted small">(${esc(tabLabel(curTab()))})</span>`)}${opt('pick', 'Choose tab by tab: some together, some separate')}
      <div class="fl-num dx-mopt"><label for="fl-num">Page numbers</label><select class="input" id="fl-num"><option value="on" ${num === 'on' ? 'selected' : ''}>Go on from tab to tab</option><option value="one" ${num === 'one' ? 'selected' : ''}>From 1 in each tab</option></select></div>
      <div class="fl-list">${D.R.tabs.map((t, i) => { const r = M.rows?.[t.key] || {}; return `<div class="fl-row" data-fl="${i}"><label><input type="checkbox" ${r.off ? '' : 'checked'}><span>${esc(tabLabel(t))}</span></label><select class="input" aria-label="${esc(tabLabel(t))}: file and page numbers">${HOW.map(([v, l]) => `<option value="${v}" ${(r.how || num) === v ? 'selected' : ''}>${l}</option>`).join('')}</select><small class="muted"></small></div>`; }).join('')}</div>
      <p class="muted small fl-sum" aria-live="polite"></p></div>`;
  }
  function filesPlan(el) {      // -> the plan chosen in the window
    const box = $('.dx-files', el), all = D.R.tabs.map((_, i) => i); if (!box) return [{tabs: [0], restart: [], goon: false}];
    const mode = $('input[name=fl-mode]:checked', box).value, one = $('#fl-num', box).value === 'one';
    if (mode === 'all') return [{tabs: all, restart: one ? all.slice(1) : [], goon: false}];
    if (mode === 'each') return all.map(i => ({tabs: [i], restart: [], goon: !one && i > 0}));
    if (mode === 'this') return [{tabs: [Math.max(0, D.R.tabs.findIndex(t => t.key === curTab().key))], restart: [], goon: false}];
    const out = []; $$('.fl-row', box).forEach(r => {
      if (!$('input', r).checked) return; const i = +r.dataset.fl, how = $('select', r).value, f = out[out.length - 1];
      if (!f || how.startsWith('new')) out.push({tabs: [i], restart: [], goon: !!f && how === 'newon'}); else { f.tabs.push(i); if (how === 'one') f.restart.push(i); }
    });
    return out;
  }
  function filesWire(el, go) {
    const box = $('.dx-files', el); if (!box) return;
    const paint = () => {
      const mode = $('input[name=fl-mode]:checked', box).value, plan = filesPlan(el), name = i => tabLabel(D.R.tabs[i]); go.disabled = !plan.length;
      $('.fl-list', box).hidden = mode !== 'pick'; $('.fl-num', box).hidden = mode === 'pick' || mode === 'this'; const o = $('#fl-num', box).options, each = mode === 'each'; o[0].text = each ? 'Go on from file to file' : 'Go on from tab to tab'; o[1].text = each ? 'From 1 in each file' : 'From 1 in each tab';
      $$('.fl-row', box).forEach(r => { const i = +r.dataset.fl, on = $('input', r).checked, k = plan.findIndex(f => f.tabs.includes(i)), first = k === 0 && plan[0].tabs[0] === i; $('select', r).hidden = !on || first; $('small', r).textContent = !on ? 'Left out' : first ? 'Page numbers from 1' : ''; r.classList.toggle('off', !on); r.classList.toggle('new', on && !first && plan[k]?.tabs[0] === i); });
      $('.fl-sum', box).textContent = mode !== 'pick' ? '' : !plan.length ? 'Choose at least one tab.' : `${plan.length} file${plan.length > 1 ? 's' : ''}: ` + plan.map(f => f.tabs.map(name).join(' + ')).join(' · ');
    };
    box.addEventListener('change', () => {
      paint(); const M = filesMem(), rows = {}; $$('.fl-row', box).forEach(r => { rows[D.R.tabs[+r.dataset.fl]?.key] = {off: !$('input', r).checked, how: $('select', r).value}; });
      delete M[D.id]; M[D.id] = {mode: $('input[name=fl-mode]:checked', box).value, num: $('#fl-num', box).value, rows}; const K = Object.keys(M); if (K.length > 60) delete M[K[0]]; try { localStorage.setItem('papershelf-files', JSON.stringify(M)); } catch (e) { /* ignore */ }
    });
    paint();
  }
  /* the pages of the files of a plan -> [{n, parts, segs, ix}]: ix: {id: number} for the lists of the file; segs: from numSegs, tot: the last number.
     null: they can't be counted */
  async function filePages(plan, rev = null) {
    const out = [], runs = []; let run = null, fmt = '1';
    for (const f of plan) {
      const m = await measurePages({only: f.tabs, rev}); if (!m) return null; const segs = numSegs(m, f.restart.map(i => f.tabs.indexOf(i)).filter(k => k > 0), f.goon ? {run, fmt, runs} : {runs}); ({run, fmt} = segs[segs.length - 1]);
      const ix = {}; for (const [id, p] of Object.entries(m.ixp)) ix[id] = segLabel(segs, p - 1).no;
      out.push({n: m.n, parts: m.parts, segs, ix});
    }
    out.forEach(f => f.segs.forEach(s => { s.tot = s.run.base + s.run.n; })); return out;
  }
  function wordDialog() {
    let P = {}; try { P = JSON.parse(localStorage.getItem('papershelf-wordopts') || '{}'); } catch (e) { /* ignore */ }
    const L = D.R.lay || {}, m = modal(`<h3>Word document</h3>${revHtml('docx')}
      ${canReview() ? '<div class="dx-row"><b>Page</b></div>' : ''}
      <label class="dx-mopt"><input type="checkbox" id="wd-pages" ${L.pnum === 'none' ? '' : 'checked'}> <span>Page numbers <span class="muted small">(where they go is in Layout)</span></span></label>
      <label class="dx-mopt"><input type="checkbox" id="wd-lines" ${L.lnum || P.lines ? 'checked' : ''}> Line numbers (as many journals ask for review)</label>
      <label class="dx-mopt"><input type="checkbox" id="wd-double" ${P.double ? 'checked' : ''}> Double line spacing</label>
      ${hasTabs(D.R) ? `${filesHtml()}
      <label class="dx-mopt"><input type="checkbox" id="wd-tabbreak" ${P.tabbreak !== false ? 'checked' : ''}> Each tab starts on a new page</label>
      <label class="dx-mopt"><input type="checkbox" id="wd-tabhead" ${P.tabhead ? 'checked' : ''}> <span>Tab names as headings <span class="muted small">(a tab that already begins with its own name stays as it is)</span></span></label>
      <div class="dx-row"><b>Page</b></div>` : ''}
      ${isGrant() ? `<label class="dx-mopt"><input type="checkbox" id="wd-grant" ${P.grant !== false ? 'checked' : ''}> <span>Funder’s page format <span class="muted small">(${esc(D.gRes?.scheme?.format?.text || 'paper, margins, font and size of the funding scheme')})</span></span></label>` : ''}
      <div class="dx-row"><b>Citations</b></div>
      <label class="dx-mopt"><input type="radio" name="wd-cites" value="link" ${!P.cites || P.cites === 'link' ? 'checked' : ''}> <span>Links: each citation jumps to its reference <span class="muted small">(works in Word and, after upload, in Google Docs)</span></span></label>
      <label class="dx-mopt"><input type="radio" name="wd-cites" value="zotero" ${P.cites === 'zotero' ? 'checked' : ''}> <span>Zotero fields <span class="muted small">(experimental: with Zotero installed, use Zotero ▸ Refresh in Word; items not in your Zotero library must be re-selected; import the “References package” first)</span></span></label>
      <label class="dx-mopt"><input type="radio" name="wd-cites" value="text" ${P.cites === 'text' ? 'checked' : ''}> <span>Plain text</span></label>
      <p class="muted small">The citations are written in the reference style of this document. For Mendeley, EndNote or Pandoc use the “References package” (BibTeX, RIS, CSL-JSON with the same keys as the text).</p>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="wd-go">Download</button></div>`);
    revWire(m.el); filesWire(m.el, $('#wd-go', m.el));
    $('#wd-go', m.el).onclick = async () => {
      const rv = revRead(m.el);
      const o = {pages: $('#wd-pages', m.el).checked, lines: $('#wd-lines', m.el).checked, double: $('#wd-double', m.el).checked, cites: $('input[name=wd-cites]:checked', m.el).value, grant: $('#wd-grant', m.el) ? $('#wd-grant', m.el).checked : P.grant,
                 tabbreak: $('#wd-tabbreak', m.el) ? $('#wd-tabbreak', m.el).checked : P.tabbreak, tabhead: $('#wd-tabhead', m.el) ? $('#wd-tabhead', m.el).checked : P.tabhead};
      const plan = filesPlan(m.el), goon = o.pages && plan.some(f => f.goon); let filesq = '';
      if (hasTabs(D.R)) {
        const pp = goon ? await filePages(plan).catch(() => null) : null; if (!D.R) return;      // where the numbers of a file begin when they go on: from the pages of Preview
        filesq = '&files=' + q(plan.map((f, i) => f.tabs.map(t => t + (f.restart.includes(t) ? 'r' : '')).join(',') + (f.goon && pp ? '@' + (pp[i].segs[0].from + 1) + pp[i].segs[0].fmt.replace('1', '') : '')).join(';')) + (goon ? '&nototal=1' : '');
      }
      const tabq = hasTabs(D.R) ? `${filesq}${o.tabhead ? '&tabhead=1' : ''}${o.tabbreak === false ? '&tabbreak=0' : ''}` : '';
      try { localStorage.setItem('papershelf-wordopts', JSON.stringify(o)); } catch (e) { /* ignore */ }
      m.close(true); const seen = await revText(rv).catch(() => null); let ixp = ''; if (hasIx(D.R.F.text)) { const M = await filePages(plan, seen).catch(() => null); if (M) ixp = '&ixp=' + q(M.map(f => Object.entries(f.ix).map(([k, n]) => k + ':' + n).join(',')).join(';')); }
      const maths = Maths.all([D.R.F.text, seen?.text || '', ...(D.R.papers || []).map(p => p.ref || '')].join('\n')), get = Object.keys(maths).length ? u => downloadWith(u, {math: maths}) : download;      // Word's own equations are made from these (mathml.py)
      get(`${base()}/${q(D.id)}/export?format=docx&cites=${o.cites}${o.pages ? '&pages=1' : ''}${o.lines ? '&lines=1' : ''}${o.double ? '&double=1' : ''}${isGrant() && o.grant !== false ? '&grantfmt=1' : ''}${tabq}${revQuery(rv)}${ixp.length < 12000 ? ixp : ''}`);
    };
  }

  /* ------------------------------------------------------------- events */
  function pasteMd(ta, md) {
    if (ta.rich && ta.cell(ta.selectionStart)) {      // into a cell: a table fills the cells from here on, the rest is the text of the cell
      const L = md.trim().split('\n'); if (Clip.isRow(L[0]) && Clip.isRow(L[1] || '')) { ta.focus({preventScroll: true}); ta.fill(L.filter((l, i) => i !== 1 && Clip.isRow(l)).map(l => Clip.cells(l))); D.sel = selection(); return tblTools(); }
      ta.focus({preventScroll: true}); ta.type(md.trim().replace(/^#{1,6}\s+/gm, '').replace(/^(\s*[-*+]|\s*\d+[.)])\s+\{list:(\w+)\}[ \t]*/gm, (_, m, y) => Notes.listLabel(m.trim(), y) + ' ').replace(/^\s*[-*+]\s+/gm, '• '), 'input.paste'); return;
    }
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, multi = /\n/.test(md) || /^(\||- |\d+[.)] |#)/.test(md);
    let pre = '', post = '';
    if (multi) { if (s && v[s - 1] !== '\n') pre = '\n\n'; else if (s > 1 && v[s - 2] !== '\n') pre = '\n'; if (e < v.length && v[e] !== '\n') post = '\n\n'; else if (e < v.length - 1 && v[e + 1] !== '\n' && /^(\||- |\d+[.)] )/.test(md) === false) post = '\n'; }
    const ins = pre + md + post; setText(ta, v.slice(0, s) + ins + v.slice(e), s + ins.length, null, 'input.box.paste');
    paintNow(); refsSoon(); tblTools();
    toast('Pasted with its formatting (headings, lists, tables).');
  }
  function fmtState() {      // the buttons show what the text at the cursor already has (its marks are hidden)
    const ta = $('#dx-text', D.host), sv = $('#dx-sz-v', D.host); setPt(); if (ta && sv) sv.textContent = sizeNow(ta); if (ta) paintFont(ta); if (!ta?.rich) return; let on = ta.stylesAt(ta.selectionStart);
    if (ta.selectionEnd > ta.selectionStart) { const f = inlineState(ta), b = [...on].filter(k => !INL[k]); on = new Set([...b, ...Object.keys(INL).filter(f)]); }
    $$('.dx-tools [data-fmt]', D.host).forEach(b => { if (['bold', 'italic', 'under', 'strike', 'sup', 'sub', 'code', 'link'].includes(b.dataset.fmt)) b.classList.toggle('on', on.has(b.dataset.fmt)); });
  }
  function tblTools() {
    fmtState(); const ta = $('#dx-text', D.host); if (!ta || !$('#dx-st-v', D.host)) return;
    const inT = ta.rich ? ta.cell(ta.selectionStart) : null, T = inT ? null : Clip.tableAt(ta.value, ta.selectionStart), al = inT ? inT.al : T ? T.al[T.col] || 'left' : curAlign(ta);
    paintMenus(ta, al, inT || T, imgAt(ta)); $('#dx-bxbtn', D.host)?.classList.toggle('on', !!boxNow(ta));
    $$('.dx-tools [data-al]', D.host).forEach(b => { b.classList.toggle('on', b.dataset.al === al); });
    const whole = !!inT && !!ta.wholeTable(); $$('.dx-tools [data-tbl]', D.host).forEach(b => { const k = b.dataset.tbl; b.hidden = whole && /^(select|delrow|delcol|merge.*|split|sum.*)$/.test(k) ? true : k === 'auto' ? D.mode === 'suggest' || !(inT || T)?.sized : k === 'fmt' ? !!inT : k === 'deltable' || /^sum|^al-/.test(k) ? !inT : /^merge/.test(k) ? !inT || D.mode === 'suggest' : k === 'split' ? !inT?.merged || D.mode === 'suggest' : /col$/.test(k) && D.mode === 'suggest'; });
  }
  function tblOp(op) {
    const ta = $('#dx-text', D.host); if (!ta || !D.can) return;
    if (D.mode === 'suggest' && /^(add|del)col$/.test(op)) return toast('In Suggest you can add and delete rows. For a column, leave a comment or switch to Edit.', 'info', 6000);
    if (op === 'select') { const T = ta.rich ? null : Clip.tableAt(ta.value, ta.selectionStart); ta.focus({preventScroll: true}); if (T) ta.setSelectionRange(T.start, T.end); else if (!ta.rich || !ta.selectTable()) return toast('Put the cursor inside a table first.', 'info'); D.sel = selection(); return tblTools(); }
    if (ta.rich && ta.cell(ta.selectionStart)) { ta.focus({preventScroll: true}); const err = ta.tableOp(op); if (err) toast(err, 'info'); D.sel = selection(); paintSide(); return tblTools(); }
    const r = Clip.edit(ta.value, ta.selectionStart, op); if (!r) return toast('Put the cursor inside a table first.', 'info'); if (r.error) return toast(r.error, 'info');
    setText(ta, r.text, r.caret); paintSide(); tblTools();
  }
  // Rich calls these itself, before its own keys; the event then comes here too, already done
  function onPaste(e) {                 // formatted text (Word, web, Excel) becomes Markdown; a picture only when there is no text with it
    if (!inTx(e.target) || !D.can || e.dxDone) return; e.dxDone = true;
    const ta = theTx(e.target), own = e.clipboardData.getData('text/x-papershelf');      // copied from a document of PaperShelf: with its marks, as it was
    if (own && ta.rich) { e.preventDefault(); ta.type(own, 'input.paste'); return; }
    const c = Clip.fromClipboard(e.clipboardData), fm = c.md && Maths.norm(c.md);
    if (fm && fm !== c.md) { e.preventDefault(); return pasteMd(ta, fm); }      // formulas with \\[ \\] or on more lines
    if (c.image) { e.preventDefault(); return insertImage(c.image); }
    if (!c.md || c.md === (e.clipboardData.getData('text/plain') || '')) return;          // plain text: the browser does it
    e.preventDefault(); pasteMd(ta, c.md);
  }
  /* papers dragged into the text, from the library next to it or from the Cite tab: cited where they are left, at the end of the word */
  const PAPERS = 'application/x-papershelf-papers';
  const paperDrag = e => Drag.now?.kind === 'cite' || [...(e.dataTransfer?.types || [])].includes(PAPERS);
  function dropAt(ta, e) { let p = ta.posAt(e.clientX, e.clientY); const v = ta.value, w = /[\p{L}\p{N}]/u; while (p > 0 && p < v.length && w.test(v[p - 1]) && w.test(v[p])) p++; return p; }
  function dropPapers(e) {
    const ta = theTx(e.target); e.dxDone = true; e.preventDefault(); noHere(); if (!D.can || !edMode() || !ta.posAt || D.citing) return;
    let L; if (Drag.now?.kind === 'cite') L = [Drag.now.data]; else { try { L = JSON.parse(e.dataTransfer.getData(PAPERS)).map(x => ({id: x.id, there: (x.groups || []).includes(D.sid)})); } catch (err) { return; } }
    const p = dropAt(ta, e); ta.focus(); ta.setSelectionRange(p, p); citeAll(L);
  }
  async function citeAll(L) {
    D.citing = true;
    try {
      for (const x of L) {
        const label = x.label || await citeFromLibrary(x.id, x.there); if (label === null) return;
        if (label) insertCite(label); else toast('The paper was added; cite it from the Cite tab.');
      }
    } catch (err) { toast(err.message, 'error'); } finally { D.citing = false; }
  }
  function onDrop(e) { if (e.dxDone) return; if (inTx(e.target) && paperDrag(e)) return dropPapers(e); const f = [...(e.dataTransfer?.files || [])].find(x => x.type.startsWith('image/')); if (f && inTx(e.target)) { e.dxDone = true; e.preventDefault(); const n = e.target.closest?.('.dx-r-pans .dx-slot'), ta = n && theTx(n); if (ta?.rich && D.can && edMode()) return void slotFill(ta, n, e.dataTransfer.files); insertImage(f); } }
  // Tab and Shift + Tab in the text: a tab at the cursor; with some text selected, all its lines move in or out. In a list the item changes level, as rich.js does for one item.
  function tabKey(ta, dir) {
    const v = ta.value, s = ta.selectionStart, e = ta.selectionEnd, ed = [], from = v.lastIndexOf('\n', s - 1) + 1, to = e > s && v[e - 1] === '\n' ? e - 1 : e;
    const {L, i: i0, K} = lineOf(v, from), seen = new Set(), moved = new Set();
    for (let o = from, i = i0; i < L.length && (o <= to || moved.has(K[i]?.i)); i++) {      // the other lines of an item go with it
      const t = L[i], li = /^\s*(?:[-*+]|\d+[.)])\s/.test(t), one = s === e, c = K[i]; if (li) { seen.add(i); if (dir > 0 || /^[ \t]/.test(t)) moved.add(i); }
      if (c && (seen.has(c.i) || !one || dir < 0)) { if (!seen.has(c.i) || moved.has(c.i)) ed.push(dir > 0 ? {at: o, del: 0, ins: '  '} : {at: o, del: t[0] === '\t' ? 1 : 2, ins: ''}); }
      else if (li) { const k = /^[ \t]*/.exec(t)[0].length; if (dir > 0) ed.push({at: o, del: 0, ins: '  '}); else if (k) ed.push({at: o, del: t[0] === '\t' ? 1 : Math.min(2, k), ins: ''}); }
      else if (!/^#{1,6}\s/.test(t) && !/^<!--.*-->\s*$/.test(t) && (one || (t.trim() && !/^\s*\|/.test(t)))) {
        const q = /^\s*>\s?/.exec(t)?.[0].length || 0, at = q + (AL_MARK.exec(t.slice(q))?.[0].length || 0), gone = /^(?:\t| {1,4})/.exec(t.slice(at))?.[0].length;
        if (dir > 0) ed.push({at: one ? Math.max(s, o + at) : o + at, del: 0, ins: '\t'}); else if (gone) ed.push({at: o + at, del: gone, ins: ''});
      }
      o += t.length + 1;
    }
    if (!ed.length) return;
    const move = (p, end) => { let d = 0; for (const x of ed) if (x.at < p || (x.at === p && (end || s === e))) d += x.ins.length - Math.min(x.del, p - x.at); return p + d; };
    put(ta, ed, move(s), move(e, true));
  }
  function onKey(e) {
      if (e.dxDone) return; e.dxDone = true; const host = D.host; if (D.composing || e.isComposing) return;
      if (D.pop && inTx(e.target)) {
        if (e.key === 'ArrowDown' || e.key === 'ArrowUp') { e.preventDefault(); { const n = D.pop.items.length; D.pop.sel = e.key === 'ArrowDown' ? (D.pop.sel + 1) % n : D.pop.sel <= 0 ? n - 1 : D.pop.sel - 1; } drawPop(); return; }
        if (e.key === 'Tab' || (e.key === 'Enter' && D.pop.sel >= 0)) { e.preventDefault(); return pickPop(Math.max(0, D.pop.sel)); } if (e.key === 'Enter') closePop();
        if (e.key === 'Escape') { e.preventDefault(); return closePop(); }
      }
      if (e.key === 'Tab' && D.can && !D.view && !e.metaKey && !e.ctrlKey && !e.altKey) {
        const src = D.mode === 'suggest' && e.target.closest?.('#dx-src');
        if (src) { e.preventDefault(); const r = getSelection().rangeCount && !e.shiftKey ? getSelection().getRangeAt(0) : null, p = r && (D.items.length ? posOf(r.startContainer, r.startOffset) : {i: 0, off: 0}); if (p) applyEdit(p, p, '\t'); return; }
        if (inTx(e.target)) { const ta = theTx(e.target); if (!(ta.rich && ta.cell(ta.selectionEnd))) { e.preventDefault(); tabKey(ta, e.shiftKey ? -1 : 1); tblTools(); return; } }      // in a table: the next cell (rich.js)
      }
      if (inTx(e.target) && (e.metaKey || e.ctrlKey) && !e.altKey) {
        const k = e.key.toLowerCase(); if (k === 'b') { e.preventDefault(); wrap('bold'); } else if (k === 'i') { e.preventDefault(); wrap('italic'); } else if (k === 'u') { e.preventDefault(); wrap('under'); } else if (!e.shiftKey && (k === '.' || k === ',')) { e.preventDefault(); wrap(k === '.' ? 'sup' : 'sub'); }
        else if (e.shiftKey && (e.key === '>' || e.key === '<' || e.code === 'Period' || e.code === 'Comma')) { e.preventDefault(); textSize(e.key === '>' || (e.key !== '<' && e.code === 'Period') ? '+' : '-'); return; }
      }
      if (inTx(e.target) && (e.metaKey || e.ctrlKey) && !e.altKey && (e.code === 'KeyZ' || (e.code === 'KeyY' && e.ctrlKey && !e.metaKey))) { e.preventDefault(); undo(e.code === 'KeyY' || e.shiftKey); return; }
      if (D.R && !D.view && (e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyP') { e.preventDefault(); togglePreview(); return; }
      if (inTx(e.target) && D.can && (e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyF') { e.preventDefault(); noteBox(); return; }
      if (inTx(e.target) && (e.metaKey || e.ctrlKey) && e.altKey && (e.key.toLowerCase() === 'm' || e.code === 'KeyM')) { e.preventDefault(); newBox('comment'); return; }
      if (inTx(e.target) && D.can && (e.metaKey || e.ctrlKey) && e.altKey && e.code === 'KeyE') { e.preventDefault(); formula(); return; }
      if (inTx(e.target) && D.can && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && (e.key === 'Backspace' || e.key === 'Delete') && citeBack(theTx(e.target), e.key === 'Delete' ? 1 : -1)) { e.preventDefault(); return; }
      if (inTx(e.target) && D.can && !e.metaKey && !e.ctrlKey && !e.altKey && (e.key === 'Enter' || (e.key === 'Backspace' && !e.shiftKey))) {
        const t = theTx(e.target); if (!(t.rich && t.cell(t.selectionStart)) && (e.key === 'Enter' ? listEnter(t, e.shiftKey) : listBack(t))) e.preventDefault();
      }
  }
  function bind(host) {
    host.addEventListener('paste', onPaste);
    host.addEventListener('keyup', e => { if (inTx(e.target)) { chipsOff(true); tblTools(); presSoon(); paintFloat(); caretComment(theTx(e.target)); } });
    host.addEventListener('beforeinput', e => { if (inTx(e.target) && (e.inputType === 'historyUndo' || e.inputType === 'historyRedo')) { e.preventDefault(); undo(e.inputType === 'historyRedo'); } });
    host.addEventListener('mousedown', e => { if (inTx(e.target)) chipsOff(); });
    host.addEventListener('input', e => { if (inTx(e.target)) { chipsOff(true); remoteSoon(); } if (e.target.matches?.('[data-rbox]')) D.repDraft = e.target.value; if (e.target.matches?.('[data-ebox]')) D.edDraft = e.target.value; });
    host.addEventListener('keydown', e => { if (e.target.matches?.('[data-rbox]') && e.key === 'Enter' && (e.metaKey || e.ctrlKey)) { e.preventDefault(); $('[data-dx-rsend]', host)?.click(); }
      if (e.target.matches?.('[data-ebox]') && !e.isComposing && (e.key === 'Escape' || e.key === 'Enter' && (e.metaKey || e.ctrlKey))) { e.preventDefault(); e.stopPropagation(); $(e.key === 'Escape' ? '[data-dx-edcancel]' : '[data-dx-edsave]', host)?.click(); } });
    host.addEventListener('mousedown', e => { if (e.target.closest('.dx-words, .dx-zoom, .dx-findbtn, [data-dx=comment-add], [data-dx=suggest-add]')) e.preventDefault(); });   // keep the selection
    host.addEventListener('dblclick', e => { const n = e.target.closest('.dx-r-img'), tx = n && inTx(n) ? theTx(n) : null; if (!tx?.rich || !D.can || !edMode()) return; const p = tx.placeOf(n), m = [...tx.value.matchAll(/!\[[^\]\n]*\]\(img:([0-9a-f]{16})\)/g)].find(y => y.index <= p && p <= y.index + y[0].length + 6); if (m) { e.preventDefault(); if (isDg(m[1])) editDiagram(m[1], m.index); else picCropNow(); } });
    host.addEventListener('dblclick', e => { const b = e.target.closest('.dx-tab.on [data-dx-tab]'); if (b && D.can && D.R && !D.R.gone) { e.preventDefault(); renameTab(D.R.tabs.findIndex(t => t.key === b.dataset.dxTab)); } });
    document.addEventListener('selectionchange', () => { if (D.host && document.contains(D.host)) countSoon(); });
    host.addEventListener('input', subInput); host.addEventListener('change', subInput);
    host.addEventListener('input', e => { countSoon(); if (inTx(e.target) && !theTx(e.target).rich) { const w = e.target.parentNode; if (w.classList.contains('rich') || e.target.value.includes('{/}') || e.target.value.includes('{/pt}') || e.target.value.includes('{/font}') || e.target.value.includes('{/box}') || MARK_RE.test(e.target.value)) paintMirror(); } });
    host.addEventListener('mouseup', e => { if (inTx(e.target)) { chipsOff(); tblTools(); presSoon(); paintFloat(); caretComment(theTx(e.target)); } });
    let wh = 0, whT = 0; host.addEventListener('wheel', e => {      // Ctrl + wheel, or two fingers on a trackpad (the browser sends the same event)
      if (!e.ctrlKey || !D.R || !e.target.closest('#dx-page')) return; e.preventDefault();
      if (e.timeStamp - whT > 400 || wh * e.deltaY < 0) wh = 0; whT = e.timeStamp; wh += e.deltaY * (e.deltaMode ? 33 : 1);
      if (Math.abs(wh) >= 40) { const d = wh < 0 ? 1 : -1; wh = 0; setZoom(d); }
    }, {passive: false});
    window.addEventListener('scroll', outlineScroll, {passive: true, capture: true});
    window.addEventListener('scroll', e => { if ($('#dx-rail', D.host) && (e.target === document || e.target === scroller())) railSoon(true); }, {passive: true, capture: true});
    window.addEventListener('resize', () => { if (D.host) railSoon(); });
    host.addEventListener('pointerdown', railDown);
    host.addEventListener('mousedown', e => { if (e.target.closest('.dx-ol-f, .dx-ol-all')) e.preventDefault(); });      // folding a section leaves the cursor in the text
    host.addEventListener('keydown', e => {      // ← and → on an entry of the outline fold and open it
      if ((e.key !== 'ArrowLeft' && e.key !== 'ArrowRight') || e.metaKey || e.ctrlKey || e.altKey) return;
      const f = e.target.closest?.('.dx-ol-r') && $('.dx-ol-f', e.target.closest('.dx-ol-r')); if (f) { e.preventDefault(); foldOutline(f.dataset.dxOlf, e.key === 'ArrowLeft'); }
    });
    host.addEventListener('mousedown', e => { if (D.olPop && !e.target.closest('#dx-ol, #dx-olbtn')) closeOutlinePop(); });
    host.addEventListener('keydown', e => { if (e.key === 'Escape' && D.olPop) { closeOutlinePop(); $('#dx-olbtn', host)?.focus(); } });
    window.addEventListener('scroll', () => { if (document.getElementById('dx-selhl')) chipsOff(true); if (D.R && D.host && document.body.contains(D.host)) { placeFloat(); placeBox(); } }, {passive: true, capture: true});
    window.addEventListener('resize', () => { if (D.R && D.host && document.body.contains(D.host)) { const ta = $('#dx-text', D.host); if (ta) autosize(ta); placeFloat(); remoteSoon(); } });      // the lines wrap at another width: the box needs another height
    host.addEventListener('dragover', e => { if (inTx(e.target) && [...(e.dataTransfer?.items || [])].some(x => x.type.startsWith('image/'))) e.preventDefault(); });
    host.addEventListener('drop', onDrop);
    host.addEventListener('dragover', e => {      // a paper over the text: the mark shows where its citation goes
      if (!paperDrag(e)) return; const ta = inTx(e.target) && D.can && edMode() ? theTx(e.target) : null; if (!ta?.posAt) { noHere(); return; }
      e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; hereAt(ta, dropAt(ta, e));
    });
    host.addEventListener('dragleave', e => { if (paperDrag(e) && !$('#dx-page', host)?.contains(e.relatedTarget)) noHere(); });
    document.addEventListener('dragend', () => noHere());
    Drag.source(host, {item: '.dx-paper[draggable]', kind: 'cite', data: b => b.dataset.dxCite ? {label: b.dataset.dxCite} : {id: +b.dataset.dxAddlib}});
    Drag.sort(host, {item: '.dx-sauth', grip: '.dx-sauth .dg', can: () => D.can, key: x => subDraft().authors[+x.dataset.i], move(x, ref, before) {
      const SD = subDraft(), A = SD.authors; SD.authors = Drag.reorder(A, A[+x.dataset.i], A[+ref.dataset.i], before); D.sdDirty = true; paintSide();
    }});
    host.addEventListener('input', e => {
      if (inTx(e.target)) {
        if (D.composing) return; if (!D.can) return; D.typedAt = Date.now();
        const ch = e.dxChanges; if (D.mode === 'suggest') { const tb = theTx(e.target); sugInput(tb, ch, e.dxEvent); citePopup(tb, /^input\.type/.test(e.dxEvent || '')); autoSoon(); refsSoon(); return; }
        if (ch?.length > 1) { editMany(ch); if (D.R.B.text !== e.target.value) editTo(e.target.value); } else editTo(e.target.value, /^insertFrom(Paste|Drop)/.test(e.inputType || ''));
        autosize(e.target); paintNow(); D.sel = selection(); citePopup(theTx(e.target), /^input\.type/.test(e.dxEvent || '')); refsSoon(); linkTipOff(); if (/^(input\.type|delete)/.test(e.dxEvent || '')) objOff();
        const open = D.R.comments.length; if (open) paintSideSoon();
      } else if (e.target.id === 'dx-cq') {
        D.cq = e.target.value; clearTimeout(D.cqT); D.cqT = setTimeout(findPapers, 250);
        cqShow();
        if (!D.cq.trim()) { D.cqHtml = ''; $('#dx-qres', host).innerHTML = ''; }
      }
    });
    host.addEventListener('keyup', e => { if (inTx(e.target) && /^(Arrow|Home|End|Page)/.test(e.key)) { refsSoon(350); if (!D.pop) citePopup(theTx(e.target)); } });
    host.addEventListener('click', e => { if (inTx(e.target)) { refsSoon(150); closePop(); linkClick(e); if (!slotClick(e)) objClick(e); } });
    host.addEventListener('mousedown', e => { if (e.target.closest?.('.dx-r-pans .dx-slot')) { e.preventDefault(); e.stopPropagation(); } }, true);
    window.addEventListener('scroll', objSoon, {passive: true, capture: true}); window.addEventListener('resize', objSoon); document.addEventListener('mousedown', e => { if (!e.target.closest?.('#dx-objp') && !inTx(e.target)) objOff(); }, true); document.addEventListener('keydown', e => { if (objP.kind && e.key === 'Escape') { e.stopPropagation(); objOff(); } }, true);
    host.addEventListener('mousedown', picDown, true); host.addEventListener('mousemove', capHover, {passive: true}); document.addEventListener('mousedown', e => { if (!e.target.closest?.('.dx-lktip')) linkTipOff(); }, true); window.addEventListener('scroll', linkTipOff, {passive: true, capture: true}); document.addEventListener('keydown', linkTipOff, true);
    host.addEventListener('beforeinput', onBeforeInput);
    host.addEventListener('compositionstart', e => { if (e.target.id === 'dx-src' || e.target.closest?.('#dx-src')) { const sel = getSelection(), r = sel.rangeCount ? sel.getRangeAt(0) : null; D.comp = r ? {s: posOf(r.startContainer, r.startOffset), e: posOf(r.endContainer, r.endOffset)} : null; } });
    host.addEventListener('compositionend', e => { if (D.mode === 'suggest' && D.comp && e.target.closest?.('#dx-src')) { const c = D.comp; D.comp = null; const data = clean(e.data || ''); repaintSuggest(null); if (c.s && c.e) applyEdit(c.s, c.e, data); } });
    host.addEventListener('compositionstart', e => { if (inTx(e.target)) { clearTimeout(D.compT); D.composing = true; } });
    host.addEventListener('compositionend', e => {
      if (!inTx(e.target)) return; const ta = theTx(e.target), done = () => { D.composing = false; if (!D.R || !ta.isConnected) return; if (ta.comp) { sugInput(ta, diffEdits(ta.comp.text, ta.value), 'input.type'); if (D.late) { D.late = false; applyRemote(); } play(); return; } editTo(ta.value); autosize(ta); if (D.late) { D.late = false; applyRemote(); } play(); if (ta.rich) { paintNow(); D.sel = selection(); } };
      clearTimeout(D.compT); if (ta.rich) D.compT = setTimeout(done, 80); else done();      // Rich reads the last letter a moment later
    });
    host.addEventListener('mouseup', e => { if ((D.mode === 'marks' || D.mode === 'suggest') && e.target.closest('#dx-src') && !e.target.closest('[data-cmref]')) setTimeout(showBubble, 10); });
    host.addEventListener('keyup', e => { if ((D.mode === 'marks' || D.mode === 'suggest') && e.shiftKey && e.target.closest?.('#dx-src, body')) setTimeout(showBubble, 10); });
    document.addEventListener('mousedown', e => { if (!e.target.closest('.dx-bubble') && !e.target.closest('#dx-src')) hideBubble(); if (box && !e.target.closest('.dx-comp') && boxEmpty()) closeBox(); });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') hideBubble(); });
    document.addEventListener('keydown', e => {      // Esc in Preview: back to the text. First it closes what is open over the page, and leaves the box one is writing in
      if (e.key !== 'Escape' || e.isComposing || !D.R || D.mode !== 'preview' || D.view || !D.host?.getClientRects().length) return;
      if ($('.dx-pop', D.host)) { e.stopPropagation(); popOff(true); return; }
      if (D.olPop || $('.modal-wrap, .ctx-menu, .menu.open') || (typeof Reader !== 'undefined' && Reader.isOpen()) || (typeof Help !== 'undefined' && Help.isOpen())) return;
      const f = document.activeElement; if (f && (f.isContentEditable || f.matches('textarea, input:not([type=checkbox], [type=radio])'))) return;
      e.preventDefault(); e.stopPropagation(); togglePreview();
    }, true);
    host.addEventListener('change', e => {
      if (e.target.id === 'dx-alltabs') { D.allTabs = e.target.checked; paintPage(); paintSide(); return; }
      if (e.target.id === 'dx-pv') { setPageView(e.target.checked); paintPage(); return; }
      if (e.target.id === 'dx-pnum' || e.target.id === 'dx-lnum') {      // on again: as it was before
        const k = e.target.id.slice(3), lay = {...(D.R.lay || {})}, on = e.target.checked, M = D.numWas || (D.numWas = {}), was = M[D.id + k]; if (!on && lay[k] !== 'none') M[D.id + k] = lay[k];
        const v = on ? was || (k === 'lnum' ? 'all' : '') : k === 'pnum' ? 'none' : ''; if (v) lay[k] = v; else delete lay[k]; setLay(lay); return;
      }
      if (e.target.id === 'dx-spc') { D.spacing = e.target.value; try { localStorage.setItem('papershelf-spacing', e.target.value); } catch (err) { /* ignore */ } paintPage(); return; }
    });
    host.addEventListener('select', e => { if (inTx(e.target)) { D.sel = selection(); refsSoon(300); } });
    host.addEventListener('keyup', e => { if (inTx(e.target)) D.sel = selection(); });
    host.addEventListener('mouseup', e => { if (inTx(e.target)) D.sel = selection(); });
    host.addEventListener('input', async e => {      // the journal field: complete the name while typing
      if (e.target.dataset?.dxRf) { (D.rcDraft = D.rcDraft || {})[e.target.dataset.dxRf] = e.target.value; return; }
      if (e.target.id !== 'dx-rsj') return;
      D.rsjText = e.target.value; D.rsjFor = D.id;
      const v = e.target.value.trim(); if (v.length < 2) return;
      try { const r = await api('/api/ref-styles?journal=' + encodeURIComponent(v)); const dl = $('#dx-rsjl', D.host); if (dl) dl.innerHTML = r.journals.map(j => `<option value="${esc(j.journal)}">${esc(j.name)}</option>`).join(''); } catch { /* ignore */ }
    });
    host.addEventListener('focusout', e => { if (inTx(e.target) && !theTx(e.target).rich) setTimeout(() => keepPlain(true), 0); }); host.addEventListener('focusin', e => { if (inTx(e.target)) keepPlain(false); });
    host.addEventListener('focusout', () => { if (D.sideLate) setTimeout(() => { if (D.sideLate && D.R && D.host) paintSide(); }, 450); });
    host.addEventListener('change', async e => {
      if (D.host.contains(e.target) && e.target.closest('#dx-side, #dx-refpop') && e.target.matches('select, #dx-rsj')) e.target.blur();
      if (e.target.id === 'dx-rs' && D.can) { await setRefStyle(e.target.value); return; }
      if (e.target.id === 'dx-rsj' && D.can) {
        const v = e.target.value.trim();
        try { await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {sub: {...(D.R.sub || {authors: [], affils: []}), journal: v}}}); if (D.sd) D.sd.journal = v; D.subKey = null; } catch (err) { toast(err.message, 'error'); }
        if (!v) { await pull(); paintSide(); return; }
        try {
          const r = await api('/api/ref-styles?journal=' + encodeURIComponent(v)), hint = $('#dx-rshint', D.host);
          if (r.guess) { await setRefStyle(r.guess); toast(`${v}: ${(D.styles || []).find(x => x.id === r.guess)?.name || r.guess} style.`, 'ok'); }
          else if (hint) hint.textContent = `No built-in style for “${v}”: choose the closest in the list.`;
        } catch (err) { toast(err.message, 'error'); }
        return;
      }
      if (e.target.id === 'dx-title' && D.can) {
        try { await api(`${base()}/${q(D.id)}`, {method: 'PUT', body: {title: e.target.value}}); D.R.title = e.target.value.trim() || 'Untitled document'; } catch (err) { toast(err.message, 'error'); }
      }
    });
    host.addEventListener('change', e => { if (['dxIxn', 'dxIxt', 'dxIxh', 'dxIxo'].some(k => e.target.dataset?.[k] != null)) ixChange(e.target); });
    host.addEventListener('keydown', onKey);
    tabDrag(host);
    host.addEventListener('click', async e => {
      const t = e.target;
      const ddel = t.closest('[data-dx-del]'); if (ddel) { e.stopPropagation(); return deleteDocId(ddel.dataset.dxDel); }
      const open = t.closest('[data-dx-open]'); if (open) { await openDoc(open.dataset.dxOpen); return; }
      const xl = t.closest('.dx-prev a[href^="#dxl-"]'); if (xl) { e.preventDefault(); return followLink(xl); }
      const cpk = t.closest('[data-dx-cap]')?.dataset.dxCap; if (cpk) { tmOff(); return addCaption(cpk); }
      const ixr = t.closest('.dx-r-ix [data-go]')?.dataset.go; if (ixr) return goTo(ixr);
      const ixk = t.closest('[data-dx-ix]')?.dataset.dxIx; if (ixk) return placeIx(ixk);
      const dx = t.closest('[data-dx]')?.dataset.dx;
      const tabk = t.closest('[data-dx-tab]')?.dataset.dxTab;
      if (tabk != null) { e.preventDefault(); if (tabk !== curTab()?.key || D.view) { if (D.mode === 'suggest') await flushAll(); selectTab(tabk); } return; }
      const cmt = t.closest('[data-dx-cmtab]')?.dataset.dxCmtab;
      if (cmt != null) { if (!D.cmOpen.delete(cmt)) D.cmOpen.add(cmt); paintSide(); $(`[data-dx-cmtab="${CSS.escape(cmt)}"]`, host)?.focus({preventScroll: true}); return; }
      if (dx === 'tab-add') return addTab();
      if (dx === 'share') return shareDialog();
      if (dx === 'tab-menu') { e.stopPropagation(); return tabMenu(t.closest('button')); }
      const top = t.closest('[data-dx-tabop]'); if (top) { popOff(); const i = +top.dataset.i, op = top.dataset.dxTabop; if (op === 'rename') return renameTab(i); if (op === 'delete') return deleteTab(i); if (op === 'copy') return copyTab(i); return moveTab(i, op === 'left' ? -1 : 1); }
      const tm = t.closest('[data-tm]'); if (tm) { e.stopPropagation(); return tmOpen(tm, e.detail === 0); }
      if (dx === 'marks') return toggleMarks();
      if (dx === 'find') return Fd.on() ? Fd.close() : findOpen();
      if (dx === 'outline') return toggleOutline();
      const zm = t.closest('[data-dx-zoom]')?.dataset.dxZoom; if (zm != null) return setZoom(+zm);
      if (dx === 'outline-all') return foldAll();
      const olf = t.closest('[data-dx-olf]')?.dataset.dxOlf; if (olf) return foldOutline(olf);
      const olg = t.closest('[data-dx-ol]')?.dataset.dxOl; if (olg) { const i = olg.lastIndexOf('|'); return gotoHeading(olg.slice(0, i), +olg.slice(i + 1)); }
      if (dx === 'hl-last' || dx === 'tc-last') return useLast(dx.slice(0, 2));
      if (dx === 'sz-down' || dx === 'sz-up') return textSize(dx === 'sz-up' ? '+' : '-');
      if (dx === 'fn-menu') { e.stopPropagation(); return fnMenu(t.closest('button')); }
      if (dx === 'sz-menu') { e.stopPropagation(); return szMenu(t.closest('button')); }
      if (dx === 'tc-menu') { e.stopPropagation(); return tcMenu(t.closest('button')); }
      if (dx === 'box-menu') { e.stopPropagation(); return boxMenu(t.closest('button')); }
      if (dx === 'hl-menu') { e.stopPropagation(); return hlMenu(t.closest('button')); }
      const hlc = t.closest('[data-hl]')?.dataset.hl; if (hlc) { popOff(); return highlight(hlc); }
      if (dx === 'refset') return D.refsOpen ? refsOff() : refsOpen(e.detail === 0);
      if (dx === 'layout') { e.stopPropagation(); return layoutMenu(t.closest('button')); }
      if (dx === 'layout-open') { const b = $('.dx-tools [data-dx="layout"]', D.host); setTimeout(() => layoutMenu(b), 0); return; }
      if (dx === 'page-break') return pageBreak(); if (dx === 'page-nums') { tmOff(); return pageNumsBox(); } if (dx === 'landscape') return landscape(); if (dx === 'footnote') return noteBox(); if (dx === 'renum') return renumberAll(); if (dx === 'panels') return pickPanels(); if (dx === 'collage') return newCollage(); if (dx === 'pic-crop') { tmOff(); return picCropNow(); } if (dx === 'blocks') return blocksDialog(); if (dx === 'check') { popOff(); return checkOpen(); }
      if (dx === 'refs-here' || dx === 'refs-end') { refsOff(); return placeRefs(dx === 'refs-end'); }
      const alk = t.closest('[data-al]')?.dataset.al; if (alk) return align(alk);
      const imw = t.closest('[data-imw]')?.dataset.imw; if (imw != null) return imgWidth(+imw);
      if (dx === 'undo') return undo(false);
      if (dx === 'redo') return undo(true);
      const pres = t.closest('[data-dx-pres]')?.dataset.dxPres; if (pres != null) return jumpToOffset(+pres);
      if (dx === 'new') return newDialog();
      if (dx === 'toggle-arch') { D.showArch = !D.showArch; return paintList(); }
      if (dx === 'fab') return togglePreview();
      if (dx === 'back') return closeDoc();
      if (dx === 'more-menu') { e.stopPropagation(); return moreMenu(t.closest('button')); }
      if (dx === 'archive') return archiveDoc();
      if (dx === 'delete') return deleteDoc();
      if (dx === 'purge') return purgeDoc(D.id);
      if (dx === 'window') return openWindow();
      if (dx === 'split') { if (D.split && D.side !== 'library') { D.side = 'library'; return paintSide(); } return setSplit(!D.split); }
      if (dx === 'split-off') return setSplit(false);
      const pg = t.closest('[data-dx-purge]')?.dataset.dxPurge; if (pg) return purgeDoc(pg);
      if (dx === 'export-menu') { e.stopPropagation(); return exportMenu(t.closest('button')); }
      if (t.closest('[data-dx=count]')) { const w = $('.dx-words', D.host), seen = w?.offsetParent; if (seen) return countMenu(w); setTimeout(() => countMenu($('[data-tm="view"]', D.host)), 0); return; }
      if (dx === 'authors' || dx === 'pasted') {      // they show in the text, not in Preview: there they take you back to it
        const k = dx === 'authors' ? 'auth' : 'pasted', pv = D.mode === 'preview'; D[k] = pv || !D[k]; if (pv) return gotoMode(D.can ? 'write' : 'marks');
        paintPage(); paintMirror(); return;
      }
      const ag = t.closest('[data-dx-asg]')?.dataset.dxAsg; if (ag) return asgDialog(ag);
      if (dx === 'comment-add') return newBox('comment');
      if (dx === 'suggest-add') return newBox('replace');
      if (dx === 'clean-copy') return copyTab(Math.max(0, D.R.tabs.findIndex(x => x.key === curTab().key)));
      if (dx === 'toggle-filter') { D.filter = D.filter === 'all' ? 'open' : 'all'; paintPage(); return paintSide(); }
      if (dx === 'snap') { const l = $('#dx-vl', host).value; try { const r = await api(`${base()}/${q(D.id)}/snaps`, {method: 'POST', body: {label: l}}); absorb(r); paintSide(); toast('Version saved.'); } catch (err) { toast(err.message, 'error'); } return; }
      if (dx === 'restore') return restore();
      if (dx === 'leave-view') { D.view = null; paintPage(); return; }
      const mode = t.closest('[data-dx-mode]')?.dataset.dxMode;
      if (mode) return gotoMode(mode);
      if (grantClick(t)) return;
      if (subClick(t)) return;
      const side = t.closest('[data-dx-side]')?.dataset.dxSide; if (side) { if (side === 'library' && !D.split) return setSplit(true); if (side === 'cite') return openCiteTab(); D.side = side; const ed = edMode() && $('#dx-text', host); if (ed) D.sel = selection(); paintSide(); refsSoon(0);
        if (ed && side === 'comments' && D.sel?.b > D.sel?.a && !D.R.comments.some(c => c.id === D.selCm && c.anchor && visBefore(D.R.B, c.anchor[0]) === D.sel.a && visAfter(D.R.B, c.anchor[1]) === D.sel.b)) newBox('comment');      // ready to search, or to write about the selected text (not the one of a comment just opened)
        return; }
      const tb = t.closest('[data-tbl]')?.dataset.tbl; if (tb) return tblOp(tb);
      const lt = t.closest('[data-lt]')?.dataset.lt; if (lt) return listType(lt);
      const fmt = t.closest('[data-fmt]')?.dataset.fmt;
      if (fmt) { if (fmt === 'comment') return newBox('comment'); if (fmt === 'cite') return openCiteTab(); if (fmt === 'image') return pickImage(); if (fmt === 'diagram') { tmOff(); return newDiagram(); } return wrap(fmt); }
      const ims = t.closest('[data-dx-imgsave]')?.dataset.dxImgsave; if (ims) return void picSave(ims, (D.R.images || []).find(i => i.id === ims)?.name);
      const imi = t.closest('[data-dx-imgins]')?.dataset.dxImgins; if (imi) { const [id, nm] = imi.split('|'); const ta = $('#dx-text', host); if (ta) { const v = ta.value, s2 = ta.selectionStart; insertAtCursor(`${s2 && v[s2 - 1] !== '\n' ? '\n\n' : ''}![${nm}](img:${id})\n\n`); } return; }
      if (t.closest('[data-dx="refcheck-online"]')) return checkOnline();
      const rtg = t.closest('[data-dx-rtoggle]')?.dataset.dxRtoggle; if (rtg) { D.rcOpen = D.rcOpen || new Set(); D.rcOpen.has(rtg) ? D.rcOpen.delete(rtg) : D.rcOpen.add(rtg); paintSide(); return; }
      const rfl = t.closest('[data-dx-rfill]')?.dataset.dxRfill; if (rfl) return fillRef(rfl);
      const dge = t.closest('[data-dx-dg]')?.dataset.dxDg; if (dge) return editDiagram(dge); if (t.closest('[data-dx="dg-edit"]')) { tmOff(); const x = imgAt($('#dx-text', host)); return x && editDiagram(x.id, x.from); } if (t.closest('[data-dx="dg-old"]')) return dropOldDiagrams();
      const imd = t.closest('[data-dx-imgdel]')?.dataset.dxImgdel; if (imd) { await deletePicture(imd); return; }
      const rs = t.closest('[data-dx-refshow]'); if (rs) return showRef(rs.dataset.dxRefshow);
      const ls = t.closest('[data-dx-libshow]'); if (ls) return showPaper(+ls.dataset.dxLibshow);
      const rl = t.closest('[data-dx-reflib]'); if (rl) return editRef(rl.dataset.dxReflib);
      const cd = t.closest('[data-dx-cdrop]'); if (cd) { const tx = $('#dx-text', host); if (tx) dropCite(tx, citeAt(tx), +cd.dataset.dxCdrop); return; }
      const cs = t.closest('[data-dx-cseg]'); if (cs) { const tx = $('#dx-text', host), X = tx && citeAt(tx); if (X?.segs.length > 1) { D.citePick = {at: citeKey(X), n: +cs.dataset.dxCseg}; paintCiteNow(); tx.focus({preventScroll: true}); } return; }
      const le = t.closest('[data-dx-libedit]'); if (le) return editPaper(+le.dataset.dxLibedit);
      const al = t.closest('[data-dx-addlib]'); if (al) return addLibrary(+al.dataset.dxAddlib);
      if (t.closest('[data-dx="refs"]')) return refsNow(false);
      const cite = t.closest('[data-dx-cite]')?.dataset.dxCite; if (cite) { if (!edMode()) { toast('Switch to Write mode to insert a citation.'); return; } return insertCite(cite); }
      const res = t.closest('[data-dx-res]')?.dataset.dxRes; if (res) { const [id, st] = res.split('|'); if (st === 'rejected') return rejectSuggestion(id); return cmCall('POST', `/${q(id)}/resolve`, {state: st}); }
      const acc = t.closest('[data-dx-accept]')?.dataset.dxAccept; if (acc) return acceptSuggestion(acc);
      const go = t.closest('[data-dx-goto]')?.dataset.dxGoto; if (go) return gotoComment(go);
      const rep = t.closest('[data-dx-reply]')?.dataset.dxReply;
      if (rep) { if (D.rep !== rep) { D.rep = rep; D.repDraft = ''; paintSide(); } $('[data-rbox]', host)?.focus(); return; }
      const rsend = t.closest('[data-dx-rsend]')?.dataset.dxRsend;
      if (rsend) { const body = (D.repDraft || '').trim(); if (!body) return; const r = await cmCall('POST', '', {body, parent: rsend}); if (r) { D.rep = null; D.repDraft = ''; paintSide(); } return; }
      if (t.closest('[data-dx-rcancel]')) { D.rep = null; D.repDraft = ''; paintSide(); return; }
      const ced = t.closest('[data-dx-ced]')?.dataset.dxCed;
      if (ced) { const c = D.R.comments.find(x => x.id === ced); if (!c) return; D.ed = ced; D.edDraft = c.body || ''; paintSide(); const b = $('[data-ebox]', host); if (b) { b.focus(); b.setSelectionRange(b.value.length, b.value.length); } return; }
      const eds = t.closest('[data-dx-edsave]')?.dataset.dxEdsave;
      if (eds) {
        const c = D.R.comments.find(x => x.id === eds), body = (D.edDraft || '').trim(); if (!body && c && c.rep == null) { toast('Write something, or delete the comment with ✕.'); $('[data-ebox]', host)?.focus(); return; }
        if (!c || body === c.body || await cmCall('PUT', `/${q(eds)}`, {body})) { if (D.ed === eds) { D.ed = null; D.edDraft = ''; } paintSide(); } return;
      }
      if (t.closest('[data-dx-edcancel]')) { D.ed = null; D.edDraft = ''; paintSide(); return; }
      const del = t.closest('[data-dx-cdel]')?.dataset.dxCdel; if (del) { if (await confirmBox('Delete this comment?', 'It disappears for everybody in the group.', {ok: 'Delete', danger: true})) await cmCall('DELETE', `/${q(del)}`); return; }
      const ver = t.closest('[data-dx-ver]')?.dataset.dxVer; if (ver) { const i = ver.indexOf('|'); return viewAt(+ver.slice(0, i), ver.slice(i + 1)); }
      const exp = t.closest('[data-dx-exp]')?.dataset.dxExp; if (exp) { popOff(); return doExport(exp); }
      const cmr = t.closest('[data-cmref]')?.dataset.cmref; if (cmr) { D.selCm = cmr.split(' ')[0]; D.side = 'comments'; if ($('#dx-text', host)?.rich) remoteSoon(); else paintPage(); paintSide(); $(`.dx-c[data-cm="${CSS.escape(D.selCm)}"]`, host)?.scrollIntoView({block: 'nearest', behavior: 'smooth'}); return; }
    });
  }
  let lazyT = 0; const sideLazy = () => { if (!lazyT) lazyT = setTimeout(() => { lazyT = 0; if (D.R && D.host) paintSide(); }, 700); };      // while others write: now and then
  let sideT = null; const paintSideSoon = () => { clearTimeout(sideT); sideT = setTimeout(paintSide, 400); };

  window.addEventListener('pagehide', () => closeBox(true));      // the window is closed or loaded again: the comment not sent waits for the document
  window.addEventListener('beforeunload', () => { if (D.R && (D.R.ops[D.R.ok] || []).length > D.R.sent) { try { navigator.sendBeacon?.(`${base()}/${q(D.id)}/ops`, new Blob([JSON.stringify({from: D.R.sent, ops: D.R.ops[D.R.ok].slice(D.R.sent)})], {type: 'application/json'})); } catch (e) { /* ignore */ } } });

  /* ------------------------------------------------------------- mounting inside the Lab (or in a window of its own) */
  function paintList() { if (D.host) { root().innerHTML = listHtml(); if (D.split) paintPanel(); } }
  const skeleton = host => { if (!$('#dx-root', host)) {
    host.innerHTML = '<div id="dx-root"></div><div id="dx-grip" role="separator" aria-orientation="vertical" aria-label="Width of the document and of the panel" aria-valuemin="0" aria-valuemax="100" tabindex="0" title="Drag to give more space to the document or to the panel. Double-click: back to the usual widths."><i></i></div><div id="dx-lib"></div>';
    bindGrip(host);
  } };
  let bound = null;
  async function mount(host, sid, canWrite, opt = {}) {
    D.onBack = opt.onBack || null;
    if (D.sid !== sid) { Fd.close(false); stopPoll(); D.id = null; D.R = null; D.list = null; D.view = null; D.showArch = false; }
    D.sid = sid; D.host = host; D.can = canWrite; skeleton(host);
    if (!D.styles) api('/api/ref-styles').then(r => { D.styles = r.styles || []; if (D.R) paintSide(); }).catch(() => {});
    if (bound !== host) { bind(host); bound = host; }
    if (D.split && !D.R) D.side = 'library'; wide(D.split); if (D.split) paintPanel();
    if (D.id && D.R && (!opt.open || opt.open === D.id)) { paint(); startPoll(); return; }
    root().innerHTML = '<p class="muted" style="padding:24px">Loading…</p>';
    if (opt.open) { await loadList(); await openDoc(opt.open); if (opt.cm && D.R) { const c = D.R.comments.find(x => x.id === opt.cm), k = c && cmTab(c); if (k && !inTab(c)) selectTab(k, {focus: false}); else if (c && !k) D.cmOpen.add(''); D.selCm = opt.cm; D.side = 'comments'; D.filter = 'all'; paintSide(); setTimeout(() => $(`.dx-c[data-cm="${CSS.escape(opt.cm)}"]`, D.host)?.scrollIntoView({block: 'center'}), 80); } return; }
    await loadList(); if (D.host === host && !D.id) paintList();
    if (opt.newDoc && D.can) newDialog();
  }
  // true while someone is writing: the lab must not redraw the page under their fingers
  const busy = sid => !!(D.R && D.id && D.sid === sid && D.host && document.body.contains(D.host));
  function leave() { if (D.standalone) return;      // the app behind a document window must not tear the document down
    Fd.close(false); stopPoll(); flushAll(); D.id = null; D.R = null; D.view = null; D.host = null; hideBubble(); closeBox(true); document.body.classList.remove('dx-split-on'); }

  // a document in a window of its own: ?doc=<group>/<document>
  const chan = typeof BroadcastChannel !== 'undefined' ? new BroadcastChannel('papershelf-docs') : null;
  if (chan) chan.onmessage = e => {
    const m = e.data || {}, key = m.sid + '/' + m.did;
    if (m.t === 'open') D.ext.add(key); else if (m.t === 'close') { D.ext.delete(key); if (D.host && !D.id && D.sid === m.sid) loadList().then(paintList); }
  };
  async function standalone(sid, did) {
    D.standalone = true; document.body.classList.add('doc-window');
    const wrap = document.createElement('div'); wrap.id = 'docwin'; wrap.innerHTML = '<div class="docs-host"></div>'; document.body.appendChild(wrap);
    const host = $('.docs-host', wrap); D.sid = sid; D.host = host; skeleton(host); bind(host); bound = host;
    chan?.postMessage({t: 'open', sid, did}); window.addEventListener('pagehide', () => chan?.postMessage({t: 'close', sid, did}));
    await loadList(); await openDoc(did);
  }
  document.addEventListener('DOMContentLoaded', () => {
    const qs = new URLSearchParams(location.search), d = qs.get('doc');
    if (d && d.includes('/')) { const [sid, did] = d.split('/'); standalone(sid, did); }
  });
  // before PaperShelf restarts for a new version: everything written here is stored (false: not yet)
  async function save() { if (!D.R || !D.id) return true; await flushAll(); return !D.R || !((D.R.ops[D.R.ok] || []).length > D.R.sent || D.flushing || [...D.sq.values()].some(x => x.dirty)); }
  // the place in the open document, to come back to it after the restart
  function spot() {
    if (!D.R || !D.id || D.standalone) return null;
    const ta = $('#dx-text', D.host);
    return {sid: D.sid, did: D.id, tab: D.tab, mode: D.mode, split: !!D.split, side: D.side, top: scroller().scrollTop, sel: ta ? [ta.selectionStart, ta.selectionEnd] : null};
  }
  async function toSpot(p) {
    if (!D.R || D.id !== p.did) return;
    if (p.split) setSplit(true); else if (p.side && p.side !== 'library') { D.side = p.side; paintSide(); }
    if (p.tab != null && D.R.tabs?.some(t => t.key === p.tab) && p.tab !== curTab()?.key) selectTab(p.tab);
    if (p.mode && p.mode !== D.mode) await gotoMode(p.mode);
    const ta = $('#dx-text', D.host);
    if (ta && p.sel) { const n = ta.value.length; try { ta.setSelectionRange(Math.min(p.sel[0], n), Math.min(p.sel[1], n)); if (D.can) ta.focus({preventScroll: true}); } catch (e) { /* ignore */ } }
    const go = () => { if (D.R && D.id === p.did) scroller().scrollTop = p.top || 0; }; go(); setTimeout(go, 250);
  }
  return {mount, busy, leave, pull, news, late, here, save, spot, toSpot, unsaved: () => !!(D.R && D.sdDirty), count: () => (D.list || []).filter(d => !d.arch && !d.gone).length};
})();
