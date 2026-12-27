'use strict';
/* PaperShelf – moving things by dragging, in the same way everywhere: a thin line shows where the thing goes, a dashed box what it goes into.
   Drag.sort(root, {...})  the order of a list. root stays on the page, its content can be drawn again at any time.
       item: selector of the things; grip: selector of what starts the drag (default: the item itself; it needs draggable="true");
       list(el): which list it belongs to, things stay in their own (default: all one list); x: true for a row, side by side; can(el): false = not now;
       move(el, ref, before): put el before or after ref; key(el): its name, to find it again after the list is drawn (for the keyboard).
       Without dragging: a click on the grip (without a grip: a right click on the thing) has Move up, Move down…; with the grip focused, Alt + ↑ ↓ (← → in a row).
   Drag.source(root, {item, kind, data(el), can})  a thing that can be put into something else.
   Drag.into(root, {target, kinds, ok(el, what), drop(el, what)})  what it can be put into; what = {kind, data, el}. */
const Drag = (() => {
  let cur = null, line = null;
  const grip = (tip = 'Drag to move') => `<span class="dg" draggable="true" role="button" tabindex="0" title="${tip}, or click for more" aria-label="${tip}">⠿</span>`;
  const sameList = (o, el, root) => $$(o.item, root).filter(x => !o.list || o.list(x) === o.list(el));

  function showLine(ref, before, x = false) {
    const r = ref.getBoundingClientRect();
    if (!line) { line = document.createElement('i'); line.className = 'dg-line'; }
    if (!line.isConnected) document.body.appendChild(line);
    line.style.cssText = x ? `left:${(before ? r.left : r.right) - 1}px;top:${r.top}px;width:3px;height:${r.height}px` : `left:${r.left}px;top:${(before ? r.top : r.bottom) - 1}px;width:${r.width}px;height:3px`;
  }
  const hideLine = () => { if (line && line.isConnected) line.parentNode.removeChild(line); };
  // where the pointer is among these things: next to which one, on which side. null: outside the list
  function place(els, e, x = false) {
    const R = els.map(el => [el, el.getBoundingClientRect()]).filter(([, r]) => r.width && r.height); if (!R.length) return null;
    const near = 28, lo = Math.min(...R.map(([, r]) => x ? r.top : r.left)), hi = Math.max(...R.map(([, r]) => x ? r.bottom : r.right));
    const across = x ? e.clientY : e.clientX, along = x ? e.clientX : e.clientY, a = r => x ? r.left : r.top, b = r => x ? r.right : r.bottom;
    if (across < lo - near || across > hi + near || along < a(R[0][1]) - near || along > b(R[R.length - 1][1]) + near) return null;
    const off = r => Math.max(a(r) - along, along - b(r), 0), [el, r] = R.reduce((m, y) => off(y[1]) < off(m[1]) ? y : m);      // the one under the pointer, or the nearest
    return {ref: el, before: along < (a(r) + b(r)) / 2};
  }
  // a small menu at a point: [[text, what it does], …]
  function menu(e, items, title = '') {
    e.preventDefault(); $$('.ctx-menu').forEach(x => x.parentNode.removeChild(x)); if (!items.length) return;
    const m = document.createElement('div'); m.className = 'ctx-menu dg-menu'; m.setAttribute('role', 'menu');
    m.innerHTML = (title ? `<div class="ctx-head">${esc(title)}</div>` : '') + items.map(([t], i) => `<button class="ctx-item" role="menuitem" data-i="${i}">${esc(t)}</button>`).join('');
    document.body.appendChild(m);
    const r = e.target.getBoundingClientRect(), key = !e.clientX && !e.clientY, x = key ? r.left : e.clientX, y = key ? r.bottom : e.clientY;
    m.style.left = `${Math.max(8, Math.min(x, innerWidth - m.offsetWidth - 8))}px`; m.style.top = `${Math.max(8, Math.min(y, innerHeight - m.offsetHeight - 8))}px`;
    const close = () => { if (m.isConnected) m.parentNode.removeChild(m); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', keys, true); };
    const out = ev => { if (!m.contains(ev.target)) close(); };
    const keys = ev => {
      if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); close(); return; }
      const d = {ArrowDown: 1, ArrowUp: -1}[ev.key]; if (!d) return; ev.preventDefault(); ev.stopPropagation();
      const B = $$('button', m); B[(B.indexOf(document.activeElement) + d + B.length) % B.length].focus();
    };
    setTimeout(() => { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', keys, true); }, 0);
    m.addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; close(); items[+b.dataset.i][1](); });
    if (key) $('button', m).focus();
  }
  function begin(e, what, el) {
    cur = {...what, el}; el.classList.add('dragging');
    e.dataTransfer.effectAllowed = 'copyMove'; e.dataTransfer.setData('text/plain', '');
    if (e.target !== el) { const r = el.getBoundingClientRect(); e.dataTransfer.setDragImage(el, Math.max(0, e.clientX - r.left), Math.max(0, e.clientY - r.top)); }
  }
  function end() { hideLine(); cur?.el.classList.remove('dragging'); cur = null; $$('.drop-into').forEach(x => x.classList.remove('drop-into')); }
  document.addEventListener('dragend', end);

  function sort(root, o) {
    const id = {}, can = el => !o.can || o.can(el);
    const spot = e => cur?.id === id ? place(sameList(o, cur.el, root), e, o.x) : null;
    const idle = (p, el) => { const L = sameList(o, el, root), i = L.indexOf(el), j = L.indexOf(p.ref); return i === j || (p.before ? j === i + 1 : j === i - 1); };      // it would stay where it is
    root.addEventListener('dragstart', e => {
      const g = e.target.closest?.(o.grip || o.item), el = g?.closest(o.item); if (!el || !root.contains(el) || !can(el)) return;
      e.stopPropagation(); begin(e, {id, kind: o.kind, data: o.data?.(el)}, el);
    });
    root.addEventListener('dragover', e => {
      if (cur?.id !== id) return; const p = spot(e); if (!p) { hideLine(); return; }
      e.preventDefault(); e.dataTransfer.dropEffect = 'move'; if (idle(p, cur.el)) hideLine(); else showLine(p.ref, p.before, o.x);
    });
    root.addEventListener('dragleave', e => { if (cur?.id === id && !root.contains(e.relatedTarget)) hideLine(); });
    root.addEventListener('drop', e => {
      const p = spot(e); if (!p) return; e.preventDefault(); e.stopPropagation();
      const el = cur.el, stay = idle(p, el); end(); if (!stay) o.move(el, p.ref, p.before);
    });
    const step = (el, d, far) => { const L = sameList(o, el, root), i = L.indexOf(el), ref = far ? L[d < 0 ? 0 : L.length - 1] : L[i + d]; return ref && ref !== el ? o.move(el, ref, d < 0) : null; };
    const items = el => {
      const L = sameList(o, el, root), i = L.indexOf(el), n = L.length - 1, [a, b] = o.x ? ['left', 'right'] : ['up', 'down'];
      return [...(i > 0 ? [[`Move ${a}`, () => step(el, -1)]] : []), ...(i < n ? [[`Move ${b}`, () => step(el, 1)]] : []),
        ...(i > 1 ? [[o.x ? 'Move to the start' : 'Move to the top', () => step(el, -1, true)]] : []), ...(i < n - 1 ? [['Move to the end', () => step(el, 1, true)]] : [])];
    };
    if (o.grip) {
      const open = e => { const g = e.target.closest?.(o.grip), el = g?.closest(o.item); if (el && root.contains(el) && can(el)) menu(e, items(el)); };
      root.addEventListener('click', open);
      root.addEventListener('keydown', e => { if ((e.key === 'Enter' || e.key === ' ') && e.target.matches?.(o.grip)) open(e); });
    } else if (o.menu !== false) root.addEventListener('contextmenu', e => { const el = e.target.closest?.(o.item); if (el && root.contains(el) && can(el)) menu(e, items(el)); });
    root.addEventListener('keydown', async e => {
      const d = {ArrowUp: -1, ArrowDown: 1, ...(o.x ? {ArrowLeft: -1, ArrowRight: 1} : {})}[e.key]; if (!d || !e.altKey || e.metaKey || e.ctrlKey) return;
      const g = e.target.closest?.(o.grip || o.item), el = g?.closest(o.item); if (!el || g !== e.target || !can(el)) return;
      e.preventDefault(); e.stopPropagation();
      const L = sameList(o, el, root), ref = L[L.indexOf(el) + d], k = o.key?.(el); if (!ref) return;
      await o.move(el, ref, d < 0);
      const again = k === undefined ? el : $$(o.item, root).find(x => o.key(x) === k); (o.grip ? again?.querySelector(o.grip) : again)?.focus();
    });
  }
  function source(root, o) {
    root.addEventListener('dragstart', e => {
      const el = e.target.closest?.(o.item); if (!el || !root.contains(el) || (o.can && !o.can(el))) return;
      e.stopPropagation(); begin(e, {kind: o.kind, data: o.data(el)}, el);
    });
  }
  function into(root, o) {
    const at = e => { const el = cur && o.kinds.includes(cur.kind) && e.target.closest?.(o.target); return el && (!o.ok || o.ok(el, cur)) ? el : null; };
    root.addEventListener('dragover', e => {
      if (!cur || !o.kinds.includes(cur.kind)) return; const el = at(e);
      $$('.drop-into', root).forEach(x => x !== el && x.matches(o.target) && x.classList.remove('drop-into'));
      if (el) { e.preventDefault(); e.dataTransfer.dropEffect = 'move'; el.classList.add('drop-into'); }
    });
    root.addEventListener('drop', e => { const el = at(e); if (!el) return; e.preventDefault(); e.stopPropagation(); const w = cur; end(); o.drop(el, w); });
  }
  // the new order of some names after one moved next to another
  const reorder = (list, a, ref, before) => { const L = list.filter(x => x !== a); L.splice(L.indexOf(ref) + (before ? 0 : 1), 0, a); return L; };
  // a number between two others, for an order kept as numbers: null when there is no room left between them
  function between(a, b) { if (a == null && b == null) return 1; if (a == null) return b - 1; if (b == null) return a + 1; const m = (a + b) / 2; return m > a && m < b ? m : null; }
  return {grip, menu, sort, source, into, place, showLine, hideLine, reorder, between, get now() { return cur; }};
})();
