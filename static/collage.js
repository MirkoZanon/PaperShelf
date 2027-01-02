/* PaperShelf – several pictures put together in one ("Insert > Collage of pictures"). No picture is cut or stretched: each one keeps its shape, and the
   sizes follow from how they are put next to each other and one over the other.
   An arrangement is a tree: a number (a picture) or {d: 'h' | 'v', c: [...]}, side by side or one over the other.
   Collage.open({files, save(blob, name)}) · solve(tree, shapes, gap) -> where each one goes · best(shapes, weights, target, ordered) -> [trees] */
'use strict';

const Collage = (() => {
  const MAX = 12, W = 1800, GAPS = [['None', 0], ['Thin', .008], ['Medium', .018], ['Wide', .035]], SHAPES = [['Automatic', 0], ['Wide', 2.2], ['Square', 1], ['Tall', .7]];
  /* where each picture goes when it is all 1 wide: {h, at: [{x, y, w, h}]}. For every piece width = m * height + q, also with the gaps between them */
  function solve(tree, as, gap) {
    const lin = t => {
      if (typeof t === 'number') return {m: as[t], q: 0, t}; const L = t.c.map(lin), g = gap * (L.length - 1);
      if (t.d === 'h') return {m: L.reduce((s, x) => s + x.m, 0), q: L.reduce((s, x) => s + x.q, 0) + g, d: 'h', L};
      const k = L.reduce((s, x) => s + 1 / x.m, 0); return {m: 1 / k, q: (L.reduce((s, x) => s + x.q / x.m, 0) - g) / k, d: 'v', L};
    };
    const at = [], put = (n, x, y, w, h) => {
      if (!n.L) { at[n.t] = {x, y, w, h}; return; }
      for (const c of n.L) { if (n.d === 'h') { const cw = c.m * h + c.q; put(c, x, y, cw, h); x += cw + gap; } else { const ch = (w - c.q) / c.m; put(c, x, y, w, ch); y += ch + gap; } }
    };
    const r = lin(tree), h = (1 - r.q) / r.m; put(r, 0, 0, 1, h); return {h, at};
  }
  const leaves = t => typeof t === 'number' ? [t] : t.c.flatMap(leaves);
  // the arrangements that fit best, the best first: nobody much smaller than its weight says, and the whole near the shape that is wanted
  function best(as, ws, target, ordered, gap = .008) {
    const n = as.length, seen = new Set(), out = [], sum = ws.reduce((a, b) => a + b, 0); if (n === 1) return [0]; let s = 7; const rnd = () => (s = (s * 16807) % 2147483647) / 2147483647;
    const make = (L, d) => {      // the pictures of L in pieces, in this order
      if (L.length === 1) return L[0]; const k = L.length === 2 ? 2 : 2 + Math.floor(rnd() * Math.min(3, L.length - 1)), cut = new Set(); while (cut.size < k - 1) cut.add(1 + Math.floor(rnd() * (L.length - 1)));
      const at = [0, ...[...cut].sort((a, b) => a - b), L.length]; return {d, c: at.slice(1).map((e, i) => make(L.slice(at[i], e), d === 'h' ? 'v' : 'h'))};
    };
    const cost = t => {
      const {h, at} = solve(t, as, gap); if (!(h > 0) || at.some(r => !(r.w > .04 && r.h > .02))) return Infinity; const all = at.reduce((x, r) => x + r.w * r.h, 0);
      const e = at.map((r, i) => Math.log(r.w * r.h / all * sum / ws[i])), far = Math.abs(Math.log(1 / h / (target || 1.5)));
      return Math.sqrt(e.reduce((x, y) => x + y * y, 0) / n) + Math.max(0, ...e.map(y => -y)) * .5 + (target ? far * 1.6 : Math.max(0, far - .35) * 1.2);
    };
    const take = t => { const k = JSON.stringify(t); if (seen.has(k)) return; seen.add(k); const c = cost(t); if (c < Infinity) out.push({t, c}); }, id = as.map((_, i) => i);
    for (let r = 1; r <= n; r++) { const q = Math.ceil(n / r), R = []; for (let i = 0; i < n; i += q) R.push(id.slice(i, i + q)); const rows = R.map(x => x.length > 1 ? {d: 'h', c: x} : x[0]); take(rows.length > 1 ? {d: 'v', c: rows} : rows[0]); }
    for (let k = 0; k < 2500; k++) { const L = id.slice(); if (!ordered) for (let i = n - 1; i > 0; i--) { const j = Math.floor(rnd() * (i + 1)); [L[i], L[j]] = [L[j], L[i]]; } take(make(L, rnd() < .5 ? 'h' : 'v')); }
    out.sort((a, b) => a.c - b.c); const pick = [], look = new Set();      // the same places with other pictures of the same shape are one arrangement
    for (const x of out) { const k = solve(x.t, as, gap).at.map((r, i) => [as[i].toFixed(1), Math.round(r.x * 20), Math.round(r.y * 20), Math.round(r.w * 20)].join()).sort().join(';'); if (look.has(k)) continue; look.add(k); pick.push(x.t); if (pick.length === 12) break; }
    return pick;
  }

  const load = f => new Promise((ok, no) => { const url = URL.createObjectURL(f), i = new Image(); i.onload = () => ok({f, i, url, a: Math.min(8, Math.max(.12, i.naturalWidth / Math.max(1, i.naturalHeight))), w: 1}); i.onerror = () => { URL.revokeObjectURL(url); no(new Error(`“${f.name || 'A picture'}” could not be read.`)); }; i.src = url; });
  const letter = (k, l) => String.fromCharCode((l === 'a' ? 97 : 65) + k);
  async function draw(P, tree, gap, let_, big) {      // -> a JPEG that a document can hold
    const {h, at} = solve(tree, P.map(p => p.a), gap), no = leaves(tree); let w = big ? Math.min(7000, Math.sqrt(4e7 / h), Math.max(W, ...at.map((r, i) => P[i].i.naturalWidth / r.w))) : Math.min(W, Math.sqrt(4.5e6 / h)), qv = big ? .95 : .92;      // big: as good as the pictures are, to download it
    for (let k = 0; k < 16; k++) {
      const c = document.createElement('canvas'), g = c.getContext('2d'); c.width = Math.round(w); c.height = Math.max(1, Math.round(w * h)); g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high';
      at.forEach((r, i) => g.drawImage(P[i].i, r.x * w, r.y * w, r.w * w, r.h * w));
      if (let_ !== 'none') no.forEach((i, k2) => { const z = w * .026, r = at[i]; g.fillStyle = '#fff'; g.fillRect(r.x * w, r.y * w, z * 1.45, z * 1.45); g.fillStyle = '#111'; g.font = `bold ${z}px Arial, Helvetica, sans-serif`; g.textAlign = 'center'; g.textBaseline = 'middle'; g.fillText(letter(k2, let_), r.x * w + z * .72, r.y * w + z * .78); });
      const b = await new Promise(r => c.toBlob(r, 'image/jpeg', qv)); if (b && (big || b.size <= 235000)) return b; if (qv > .72) qv -= .08; else w *= .86;
    }
    throw new Error('These pictures are too detailed to fit in one. Try with fewer.');
  }

  function open({files = [], save, pieces}) {
    const P = []; let L = [], k = 0, tree = null, ordered = false, shape = 0, gap = .008, let_ = 'none', busy = false, apart = !!pieces; const space = () => apart ? .019 : gap;
    const seg = (n, list, now) => `<span class="cl-seg" role="group" aria-label="${n}"><small>${n}</small>${list.map(([l, v]) => `<button type="button" class="btn small${v === now ? ' on' : ''}" data-${n.split(' ')[0].toLowerCase()}="${v}">${l}</button>`).join('')}</span>`;
    const m = modal(`<div class="cl"><h3>Collage of pictures</h3><p class="muted small">Each keeps its shape; the sizes follow from how they fit together. Drag one onto another to swap them.</p>
      <div class="cl-v" aria-live="polite"></div><div class="cl-o"></div><input type="file" multiple hidden accept="image/jpeg,image/png,image/gif,image/webp">
      <div class="modal-actions"><span class="cl-m muted small"></span><button class="btn" data-close>Cancel</button><button class="btn primary" data-ok>Add to the document</button></div></div>`, {wide: true, nofocus: true});
    const V = $('.cl-v', m.el), O = $('.cl-o', m.el), inp = $('input[type=file]', m.el), msg = t => { $('.cl-m', m.el).textContent = t || ''; }; m.onclose = () => P.forEach(p => URL.revokeObjectURL(p.url));
    const again = () => { L = P.length ? best(P.map(p => p.a), P.map(p => p.w), shape, ordered, space()) : []; k = 0; tree = L[0] ?? null; paint(); };
    function paint() {
      O.innerHTML = `<button type="button" class="btn small" data-add>+ Pictures</button>${P.length > 1 ? `<button type="button" class="btn small" data-next ${L.length < 2 ? 'disabled' : ''} title="The next best way to put them together">Another arrangement${L.length > 1 ? ` (${k + 1} of ${L.length})` : ''}</button>` : ''}
        ${seg('Order', [['Best fit', 0], ['As I chose them', 1]], +ordered)}${seg('Shape', SHAPES, shape)}${apart ? '' : seg('Space between', GAPS, gap)}${seg('Letters', [['None', 'none'], ['A B', 'A'], ['a b', 'a']], let_)}${pieces ? seg('In the document', [['Separate pictures', 1], ['One single picture', 0]], +apart) + `<small class="muted cl-h">${apart ? 'You can still resize, crop, swap or download each one later.' : 'It takes less room in the document, but the pictures can’t be changed one by one any more.'}</small>` : ''}`;
      $('[data-ok]', m.el).disabled = P.length < 2 || busy; if (tree == null) { V.style.cssText = ''; V.innerHTML = '<button type="button" class="cl-e" data-add>Choose the pictures, or drop them here</button>'; return; }
      const {h, at} = solve(tree, P.map(p => p.a), space()), no = leaves(tree); V.style.cssText = `aspect-ratio:${(1 / h).toFixed(4)};width:min(100%,calc(52vh * ${(1 / h).toFixed(4)}))`;
      V.innerHTML = at.map((r, i) => `<div class="cl-p" data-i="${i}" style="left:${r.x * 100}%;top:${r.y / h * 100}%;width:${r.w * 100}%;height:${r.h / h * 100}%"><img src="${P[i].url}" alt="Picture ${i + 1}" draggable="false">${let_ === 'none' ? '' : `<b>${letter(no.indexOf(i), let_)}</b>`}<span><button type="button" data-w="-1" title="Smaller than the others" aria-label="Smaller">−</button><button type="button" data-w="1" title="Larger than the others" aria-label="Larger">+</button><button type="button" data-rm title="Take it out" aria-label="Take it out">×</button></span></div>`).join('');
    }
    async function add(F) {
      F = [...F].filter(f => /^image\/(jpeg|png|gif|webp)$/.test(f.type)); if (!F.length) return; msg(P.length + F.length > MAX ? `${MAX} pictures at most: the others are left out.` : '');
      for (const f of F.slice(0, MAX - P.length)) try { P.push(await load(f)); } catch (e) { msg(e.message); } again();
    }
    inp.onchange = () => { add(inp.files); inp.value = ''; };
    m.el.addEventListener('dragover', e => e.preventDefault()); m.el.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); add(e.dataTransfer.files); });
    m.el.addEventListener('click', async e => {
      const b = e.target.closest('button'); if (!b) return; const d = b.dataset, i = +b.closest('.cl-p')?.dataset.i;
      if ('add' in d) inp.click(); else if ('next' in d) { k = (k + 1) % L.length; tree = L[k]; paint(); $('[data-next]', O)?.focus(); } else if (d.order) { ordered = d.order === '1'; again(); } else if (d.shape) { shape = +d.shape; again(); } else if (d.space) { gap = +d.space; again(); } else if (d.in) { apart = d.in === '1'; again(); } else if (d.letters) { let_ = d.letters; paint(); }
      else if (d.w) { P[i].w = Math.min(6, Math.max(.2, P[i].w * (d.w > 0 ? 1.6 : 1 / 1.6))); again(); } else if ('rm' in d) { URL.revokeObjectURL(P[i].url); P.splice(i, 1); again(); }
      else if ('ok' in d && !busy) { busy = true; b.disabled = true; msg('Putting them together…'); try { if (apart) { const no = leaves(tree), ix = t => typeof t === 'number' ? no.indexOf(t) : {d: t.d, c: t.c.map(ix)}; await pieces(no.map(i => P[i].f), ix(tree), let_); } else await save(await draw(P, tree, gap, let_), 'Collage', await draw(P, tree, gap, let_, true).catch(() => null)); m.close(true); } catch (err) { busy = false; b.disabled = false; msg(err.message); } }
    });
    let dr = null; V.addEventListener('pointerdown', e => { const p = e.target.closest('.cl-p'); if (!p || e.button || e.target.closest('button')) return; e.preventDefault(); dr = {p, x: e.clientX, y: e.clientY}; V.setPointerCapture(e.pointerId); });
    const over = e => document.elementsFromPoint(e.clientX, e.clientY).map(x => x.closest?.('.cl-p')).find(x => x && V.contains(x) && x !== dr.p), off = () => { $$('.cl-p.to', V).forEach(x => x.classList.remove('to')); if (dr) { dr.p.style.transform = ''; dr.p.classList.remove('mv'); } dr = null; };
    V.addEventListener('pointermove', e => { if (!dr) return; dr.p.classList.add('mv'); dr.p.style.transform = `translate(${e.clientX - dr.x}px,${e.clientY - dr.y}px)`; const o = over(e); $$('.cl-p.to', V).forEach(x => x.classList.toggle('to', x === o)); o?.classList.add('to'); });
    V.addEventListener('pointerup', e => { if (!dr) return; const o = over(e), a = +dr.p.dataset.i, b = o ? +o.dataset.i : -1; off(); if (b < 0) return; const sw = t => typeof t === 'number' ? (t === a ? b : t === b ? a : t) : {d: t.d, c: t.c.map(sw)}; tree = sw(tree); paint(); }); V.addEventListener('pointercancel', off);
    paint(); add(files); return m;
  }
  return {open, solve, best};
})();
