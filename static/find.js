/* PaperShelf – find in a document: the button with the lens, or Ctrl/⌘ + F while a document is open.
   It reads what is on the page, whatever the mode is (Edit, Suggest, Preview, an older version), so it finds the words as they are seen:
   formatting marks do not get in the way and the text of a citation is found too. Only Replace writes in the document, where the text can be written (Edit and Suggest).
   docs.js says where the page is (see ctx in it). */
'use strict';

const Find = (() => {
  /* ------------------------------------------------------------- reading the page */
  const SKIP = 'style, script, button, select, textarea, [hidden], .dx-gap, .dx-lh, .dx-pgs, .dx-rail, .dx-pvbar, .dx-sugbar, .dx-viewbar, .dx-legend, .dx-mirror, .dx-rem, .dx-findl, .dx-olflash, .dx-erh .muted, .dx-r-refs > .muted, .dx-rwarn, .dx-r-bul, .dx-r-pb, .cm-placeholder, .cm-announced';
  const BLOCK = /^(?:DIV|P|LI|UL|OL|H[1-6]|TABLE|THEAD|TBODY|TR|TD|TH|BR|HR|PRE|BLOCKQUOTE|SECTION|ARTICLE|FIGURE)$/, END = '\u0001';      // END: a word is never looked for across two blocks
  // {s: the text, nodes: [{n: a text node, at: where it begins in s}]}
  function gather(root) {
    const out = [], nodes = []; let at = 0; const cut = () => { if (at && out[out.length - 1] !== END) { out.push(END); at++; } };
    (function walk(p) {
      for (let n = p.firstChild; n; n = n.nextSibling) {
        if (n.nodeType === 3) { if (n.data) { nodes.push({n, at}); out.push(n.data); at += n.data.length; } continue; }
        if (n.nodeType !== 1 || n.matches(SKIP)) continue;
        const b = BLOCK.test(n.tagName) || n.classList.contains('dx-r-td'); if (b) cut(); walk(n); if (b) cut();
      }
    })(root);
    return {s: out.join(''), nodes};
  }
  /* the same text made easy to compare: small letters, no accents, one kind of quotes, hyphens and spaces.
     map: for each letter of it, where it is in the text. exact: capital letters and accents count */
  const SAME = {'’': "'", '‘': "'", 'ʼ': "'", '“': '"', '”': '"', '„': '"', '«': '"', '»': '"', '‐': '-', '‑': '-', '–': '-', '—': '-', '−': '-'}, GONE = /[\u00ad\u200b-\u200d\u2060\ufeff]/, MARK = /\p{M}/u;
  function fold(s, exact) {
    const out = [], map = []; let sp = false;
    for (let i = 0; i < s.length; i++) {
      let c = s[i]; const k = s.charCodeAt(i);
      if (k <= 32 && c !== END || k === 160 || (k > 0x1fff && /\s/.test(c))) { if (!sp) { out.push(' '); map.push(i); sp = true; } continue; }
      if (k < 128) { sp = false; out.push(exact ? c : c.toLowerCase()); map.push(i); continue; }
      if (GONE.test(c)) continue; sp = false; c = SAME[c] || c;
      if (exact) { out.push(c); map.push(i); continue; }
      for (const x of c.normalize('NFKD').toLowerCase()) if (!MARK.test(x)) for (let j = 0; j < x.length; j++) { out.push(x[j]); map.push(i); }
    }
    return {t: out.join(''), map};
  }
  const WORD = /[\p{L}\p{N}_]/u;
  function hitsIn(T, q, {exact, words}) {      // -> [[from, to]] in T.s
    const F = T[exact ? 'fx' : 'fi'] || (T[exact ? 'fx' : 'fi'] = fold(T.s, exact)), k = fold(q, exact).t, out = []; if (!k.trim()) return out;
    for (let i = F.t.indexOf(k); i >= 0; i = F.t.indexOf(k, i)) {
      const e = i + k.length;
      if (words && ((WORD.test(k[0]) && i && WORD.test(F.t[i - 1])) || (WORD.test(k[k.length - 1]) && e < F.t.length && WORD.test(F.t[e])))) { i++; continue; }
      let b = F.map[e - 1] + 1; while (b < T.s.length && MARK.test(T.s[b])) b++;
      out.push([F.map[i], b]); i = e;
    }
    return out;
  }
  function rangeOf(T, [a, b]) {
    const N = T.nodes, node = p => { let lo = 0, hi = N.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (N[m].at <= p) lo = m; else hi = m - 1; } return N[lo]; };
    const x = node(a), y = node(b - 1), r = document.createRange(), put = (n, o) => Math.min(o, n.length); r.setStart(x.n, put(x.n, a - x.at)); r.setEnd(y.n, put(y.n, b - y.at)); return r;
  }

  /* ------------------------------------------------------------- the bar */
  const LENS = '<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="6"/><path d="M15 15l5 5"/></svg>';
  const arrow = d => `<svg class="i" viewBox="0 0 24 24" aria-hidden="true"><path d="${d}"/></svg>`;
  const native = () => typeof Highlight !== 'undefined' && !!window.CSS?.highlights, MAX = 1000;      // how many are colored before and after the one you are on

  /* ctx: page(), stick(), scroller(), top(): where the scrolling area begins, plain(): the box with the formatting marks, a <textarea>, or null,
     measure(ta, items), caret(): {node, off} or a number (plain), others(): the other tabs [{key, name, html}], go(key), done(range or [from, to] or null),
     canReplace(), spot(range) -> [from, to] in the text or null, replace([[from, to, words]]) -> how many */
  function create(ctx) {
    let bar = null, T = null, hits = [], i = -1, q = '', opt = {exact: false, words: false}, want = 0, cur = null, obs = null, size = null, timer = 0, fresh = false, rep = false, tabs = new Map();      // fresh: another tab has just been opened, go to the first one in it
    const $b = s => bar.querySelector(s), on = () => !!bar;
    const layer = () => ctx.page()?.querySelector('.dx-findl');

    function build() {
      bar = document.createElement('div'); bar.className = 'dx-find'; bar.setAttribute('role', 'search'); bar.setAttribute('aria-label', 'Find in this document');
      bar.innerHTML = `<div class="fr">${LENS}<input type="text" placeholder="Find in this document" aria-label="Find in this document" spellcheck="false" autocomplete="off" enterkeyhint="search"><span class="fn" role="status"></span>
        <button data-f="exact" aria-pressed="false" title="Capital letters and accents must be the same" aria-label="Match capital letters and accents">Aa</button><button data-f="words" aria-pressed="false" title="Whole words only" aria-label="Whole words only"><u>ab</u></button><i class="fs"></i>
        <button data-f="prev" title="Previous (Shift + Enter)" aria-label="Previous">${arrow('M6 14.5l6-6 6 6')}</button><button data-f="next" title="Next (Enter)" aria-label="Next">${arrow('M6 9.5l6 6 6-6')}</button><button data-f="rep" class="fw" aria-expanded="false" title="Replace (${/Mac|iP/.test(navigator.platform) ? '⌘+Shift+H' : 'Ctrl+H'})">Replace</button><button data-f="close" title="Close (Esc)" aria-label="Close">${arrow('M6.5 6.5l11 11M17.5 6.5l-11 11')}</button></div>
        <div class="fr fp" hidden><input type="text" data-rep placeholder="Replace with" aria-label="Replace with" spellcheck="false" autocomplete="off"><button data-f="one" class="fw" title="Replace this one and go to the next (Enter)">Replace</button><button data-f="all" class="fw" title="Replace all of them in this tab">Replace all</button></div><div class="ft" hidden></div>`;
      const inp = $b('input');
      inp.addEventListener('input', () => { q = inp.value; search(true); });
      for (const t of ['input', 'keyup', 'paste', 'beforeinput', 'change', 'select']) bar.addEventListener(t, e => e.stopPropagation());      // not for the document
      bar.addEventListener('keydown', e => {
        if (e.isComposing) return; if (e.key === 'Escape') { e.preventDefault(); close(); } else if (e.key === 'Enter' && e.target === inp) { e.preventDefault(); step(e.shiftKey ? -1 : 1); } else if (e.key === 'Enter' && e.target.dataset.rep != null) { e.preventDefault(); one(); }
        const mod = e.metaKey || e.ctrlKey; if (mod && !e.altKey && /^[zy]$/i.test(e.key) && !e.target.value) return;      // nothing to undo in the box: it is for the document
        e.stopPropagation();
      });
      bar.addEventListener('mousedown', e => { if (e.target.tagName !== 'INPUT') e.preventDefault(); });      // the keyboard stays where it is
      bar.addEventListener('click', e => {
        e.stopPropagation(); const k = e.target.closest('[data-f]')?.dataset.f, tab = e.target.closest('[data-ftab]')?.dataset.ftab;
        if (k === 'close') close(); else if (k === 'rep') repRow(!rep, true); else if (k === 'one') one(); else if (k === 'all') all(); else if (k === 'prev' || k === 'next') step(k === 'next' ? 1 : -1);
        else if (k) { opt[k] = !opt[k]; $b(`[data-f=${k}]`).setAttribute('aria-pressed', opt[k]); search(true); }
        else if (tab != null) otherTab(tab);
      });
    }
    async function otherTab(key) { fresh = true; await ctx.go(key); if (!on()) return; soon(90); $b('input').focus({preventScroll: true}); }

    /* ---- replacing */
    function repRow(o, focus) { rep = o; able(); if (focus) (rep ? $b('[data-rep]') : $b('input')).focus({preventScroll: true}); place(); }
    function able() {
      const c = ctx.canReplace(), r = $b('[data-f=rep]'), n = c && rep && hits.length; r.hidden = !c; r.setAttribute('aria-expanded', c && rep); $b('.fp').hidden = !(c && rep);
      $b('[data-f=one]').disabled = $b('[data-f=all]').disabled = !n;
    }
    // the words to write: "Cat" gives "Dog" and "CAT" gives "DOG" when one looks for "cat" and writes "dog"
    function words(was) {
      const w = $b('[data-rep]').value; if (opt.exact || q !== q.toLowerCase() || w !== w.toLowerCase() || was === was.toLowerCase()) return w;
      if (was.length > 1 && was === was.toUpperCase()) return w.toUpperCase(); return /^\p{Lu}/u.test(was) ? w.replace(/^\p{L}/u, c => c.toUpperCase()) : w;
    }
    const target = k => { const p = T.ta ? hits[k].slice() : ctx.spot(rangeOf(T, hits[k])); return p && [...p, words(T.s.slice(hits[k][0], hits[k][1]))]; };
    const ready = () => { if (!on() || !ctx.canReplace()) return false; clearTimeout(timer); search(false); return hits.length > 0; };
    function one() {
      if (!ready()) return; let x = target(i); const n0 = hits.length; for (let k = 1; !x && k < n0; k++) { i = (i + 1) % n0; x = target(i); }
      if (!x) return ctx.say('These are in citations or in lists that PaperShelf writes: they can’t be replaced here.');
      const n = T.s.length, e = hits[i][1]; ctx.replace([x]); read(); want = Math.max(0, e + T.s.length - n); cur = null; search(true); $b('[data-rep]').focus({preventScroll: true});
    }
    function all() {
      if (!ready()) return; const L = hits.map((_, k) => target(k)), W = L.filter(Boolean), left = L.length - W.length; if (!W.length) return one();
      const n = ctx.replace(W); want = 0; cur = null; search(true); $b('[data-rep]').focus({preventScroll: true});
      ctx.say(`${n.toLocaleString()} replaced.${left ? ` ${left.toLocaleString()} left: citations, lists that PaperShelf writes and words already struck out can’t be replaced.` : ''}`, n > 0);
    }

    function open(text, replace) {
      const was = on(); if (!was) build(); if (text) { q = text; $b('input').value = q; }
      if (!was) { mount(); start(); } search(true); const inp = $b('input'); inp.focus({preventScroll: true}); inp.select();
      if (replace && ctx.canReplace()) repRow(true, !!q);
    }
    // where to begin: the cursor when it is on screen, otherwise the first line one sees
    function start() {
      read(); want = 0; const c = ctx.caret(), low = (ctx.stick()?.getBoundingClientRect().bottom || 0);
      if (typeof c === 'number') { want = c; return; }
      if (c) { const x = T.nodes.find(y => y.n === c.node); if (x) { const r = document.createRange(); r.setStart(x.n, Math.min(c.off, x.n.length)); const b = r.getBoundingClientRect(); if (b.bottom > low && b.top < innerHeight) { want = x.at + c.off; return; } } }
      if (ctx.plain()) return; let lo = 0, hi = T.nodes.length; const r = document.createRange();
      while (lo < hi) { const m = (lo + hi) >> 1; r.selectNodeContents(T.nodes[m].n); const b = r.getBoundingClientRect(); if (b.bottom <= low) lo = m + 1; else hi = m; } want = T.nodes[lo]?.at || 0;
    }
    // the bar goes under the toolbar; again after the page has been drawn from the beginning
    function mount() {
      const st = ctx.stick(), pg = ctx.page(); if (!st || !pg) return; st.appendChild(bar); st.parentElement.classList.add('finding'); ctx.whole(true); place();
      obs?.disconnect(); obs = new MutationObserver(L => { if (L.some(m => mine(m))) soon(); }); obs.observe(st.parentElement, {childList: true, characterData: true, subtree: true});
      size?.disconnect(); if (window.ResizeObserver) { size = new ResizeObserver(() => { place(); if (layer()) soon(); }); size.observe(pg); }
    }
    function mine(m) {      // a change of the text on the page
      const e = m.target.nodeType === 1 ? m.target : m.target.parentElement; if (!e || e.closest('.dx-findl, .dx-rail, .dx-nums') || !e.closest('.dx-main')) return false;
      if (e.closest('.dx-side, .dx-ol')) return false; return ![...m.addedNodes, ...m.removedNodes].length || [...m.addedNodes, ...m.removedNodes].some(n => !(n.nodeType === 1 && n.matches('.dx-findl, .dx-olflash, .dx-rem')));
    }
    function place() { const st = ctx.stick(), pg = ctx.page(); if (!on() || !st || !pg) return; const a = st.getBoundingClientRect(), b = pg.getBoundingClientRect(); bar.style.right = Math.max(0, Math.round(a.right - b.right) + 8) + 'px'; bar.style.maxWidth = Math.max(260, Math.min(b.width - 16, 560)) + 'px'; }
    function soon(ms = 180) { clearTimeout(timer); timer = setTimeout(() => { if (!on()) return; const f = fresh; if (f) { fresh = false; want = 0; cur = null; } search(f); }, ms); }

    function read() { const ta = ctx.plain(), pg = ctx.page(); T = ta ? {s: ta.value, nodes: [], ta} : pg ? gather(pg) : {s: '', nodes: []}; }
    function search(move) {      // move: what is looked for has changed, so go to the first one from here on
      if (!on()) return; if (!bar.isConnected || !ctx.page()) return;
      if (!move && cur?.startContainer?.isConnected) { read(); const x = T.nodes.find(y => y.n === cur.startContainer); if (x && !cur.collapsed) want = x.at + cur.startOffset; } else read();
      hits = q ? hitsIn(T, q, opt) : [];
      if (!hits.length) i = -1; else if (move) { i = hits.findIndex(h => h[0] >= want); if (i < 0) i = 0; }
      else { i = 0; for (let k = 1; k < hits.length && Math.abs(hits[k][0] - want) <= Math.abs(hits[i][0] - want); k++) i = k; }
      paint(); if (move && i >= 0) show(); others();
    }
    function step(d) {
      if (!hits.length) return; clearTimeout(timer); if (T.nodes.length && !T.nodes.every(x => x.n.isConnected)) search(false);      // the page has just been drawn again
      if (!hits.length) return; i = (i + d + hits.length) % hits.length; want = hits[i][0]; paint(); show();
    }
    function paint() {
      const n = $b('.fn'); n.textContent = !q.trim() ? '' : hits.length ? `${(i + 1).toLocaleString()} of ${hits.length.toLocaleString()}` : 'Not found'; n.classList.toggle('no', !!q.trim() && !hits.length); able();
      for (const k of ['prev', 'next']) $b(`[data-f=${k}]`).disabled = !hits.length;
      wipe(); cur = null; if (i < 0) return;
      if (T.ta) return boxes(near(300).map(k => ({k, r: null})));
      const L = near(MAX).map(k => ({k, r: rangeOf(T, hits[k])})); cur = L.find(x => x.k === i).r;
      if (!native()) return boxes(L);
      CSS.highlights.set('dx-find', new Highlight(...L.filter(x => x.k !== i).map(x => x.r))); const h = new Highlight(cur); h.priority = 1; CSS.highlights.set('dx-find-on', h);
    }
    const near = n => { const out = []; for (let k = Math.max(0, i - n); k <= Math.min(hits.length - 1, i + n); k++) out.push(k); return out; };
    function wipe() { if (native()) { CSS.highlights.delete('dx-find'); CSS.highlights.delete('dx-find-on'); } layer()?.remove(); }
    // the colors drawn over the page: for the box with the marks, and for the browsers that cannot color a piece of text
    function boxes(L) {
      const pg = ctx.page(), o = pg.getBoundingClientRect(), l = document.createElement('div'); l.className = 'dx-findl'; l.setAttribute('aria-hidden', 'true');
      const R = T.ta ? (() => { const b = T.ta.getBoundingClientRect(); return ctx.measure(T.ta, L.map(x => ({s: hits[x.k][0], e: hits[x.k][1]}))).map(rs => rs.map(r => ({x: r.x + b.left, y: r.y + b.top, w: r.w, h: r.h}))); })()
        : L.map(x => [...x.r.getClientRects()].filter((r, n, A) => r.width && !A.slice(0, n).some(y => Math.abs(y.left - r.left) < 1 && Math.abs(y.width - r.width) < 1 && Math.abs(y.top - r.top) < r.height / 2)).map(r => ({x: r.left, y: r.top, w: r.width, h: r.height})));
      l.innerHTML = L.map((x, n) => R[n].map(r => `<i${x.k === i ? ' class="on"' : ''} style="left:${(r.x - o.left - pg.clientLeft).toFixed(1)}px;top:${(r.y - o.top - pg.clientTop).toFixed(1)}px;width:${r.w.toFixed(1)}px;height:${r.h.toFixed(1)}px"></i>`).join('')).join(''); pg.appendChild(l);
    }
    function show() {      // the one you are on comes into view, not under the bar
      const e = T.ta || !native() ? layer()?.querySelector('.on') : cur, r = e?.getBoundingClientRect(); if (!r) return; const sc = ctx.scroller(), low = ctx.stick().getBoundingClientRect().bottom, end = ctx.top() + sc.clientHeight - 80;
      if (r.top < low + bar.offsetHeight + 14 || r.bottom > end) sc.scrollTop += r.top - (low + Math.max(bar.offsetHeight + 24, (end - low) * .35));
    }
    // the other tabs that have it, with how many times
    function others() {
      const el = $b('.ft'), L = q.trim() ? ctx.others() : [], next = new Map(), out = [];
      for (const t of L) { let x = tabs.get(t.html); if (!x) { const d = document.createElement('template'); d.innerHTML = t.html; x = {s: gather(d.content).s}; } next.set(t.html, x); const n = hitsIn(x, q, opt).length; if (n) out.push({...t, n}); }
      if (L.length) tabs = next; el.hidden = !out.length; el.textContent = ''; if (!out.length) return;
      el.append(hits.length ? 'Also in' : 'It is in'); for (const t of out) { const b = document.createElement('button'), c = document.createElement('small'); b.dataset.ftab = t.key; b.title = 'Go to this tab'; b.textContent = t.name; c.textContent = t.n.toLocaleString(); b.append(c); el.append(b); }
    }
    function close(back = true) {
      if (!on()) return; clearTimeout(timer); obs?.disconnect(); size?.disconnect(); obs = size = null; wipe(); const at = i >= 0 && q ? (T.ta ? hits[i] : cur) : null; bar.parentElement?.parentElement?.classList.remove('finding'); bar.remove(); bar = null;
      opt = {exact: false, words: false}; rep = false; T = null; hits = []; i = -1; cur = null; tabs = new Map(); q = ''; fresh = false; ctx.whole(false); if (back) ctx.done(at);
    }
    // the page is about to be drawn from the beginning -> what to call afterwards
    function again() { if (!on()) return () => {}; const f = bar.contains(document.activeElement) && document.activeElement; return () => { mount(); soon(80); if (f) (f.tagName === 'INPUT' ? f : $b('input')).focus({preventScroll: true}); }; }
    return {on, open, close, step, again, has: e => !!bar?.contains(e)};
  }
  return {create, LENS, gather, hitsIn};
})();
