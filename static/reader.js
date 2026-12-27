'use strict';
/* PDF reader with highlights and notes, built on PDF.js (bundled, works offline).
   Highlights are stored in PaperShelf (in PDF coordinates) and can also be
   written into the PDF file itself with "Save into PDF". */
const Reader = (() => {
  const COLORS = {yellow: '#ffd400', green: '#5fb236', blue: '#2ea8e5', red: '#ff6666', purple: '#a28ae5'};
  let pdfjs = null, doc = null, paper = null, scale = 1.2, anns = [], pages = {}, color = 'yellow';
  let noteTargets = [], noteTo = '-';  // where a highlight's note is also copied (paper notes)
  let isOpen = false, observer = null, token = 0, sizes = [], win = false;   // win: this browser window is a reader window of its own
  // where you stopped (saved for "resume reading") and time spent reading (reading stats, this computer only)
  let curPage = 1, savedPage = 0, posTimer = null, active = 0, secs = 0, tick = null, lastTick = 0;

  async function lib() {
    if (!pdfjs) {
      pdfjs = await import('/static/vendor/pdfjs/pdf.min.mjs');
      pdfjs.GlobalWorkerOptions.workerSrc = '/static/vendor/pdfjs/pdf.worker.min.mjs';
    }
    return pdfjs;
  }
  const root = () => $('#reader');

  async function open(id, startPage = 0) {
    paper = paperById(id);
    if (!paper?.pdf_exists) { toast('There is no PDF for this paper yet.', 'error'); return; }
    if (isOpen) flush();
    isOpen = true; anns = []; pages = {}; token++;
    curPage = 1; savedPage = paper.read_page || 0; secs = 0; active = lastTick = Date.now();
    clearInterval(tick); tick = setInterval(countTime, 15000);
    try { color = localStorage.getItem('papershelf-hl-color') || 'yellow'; } catch (e) { /* ignore */ }
    const r = root();
    r.innerHTML = `
      <div class="r-bar">
        <button class="btn small" id="r-close" title="Close (Esc)">✕ Close</button>${win ? '' : `<button class="btn small" id="r-own" title="Open this PDF in a window of its own, with its notes and highlights, so you can read several PDFs at once">⧉ Own window</button>`}
        ${citeBtn(paper.id)}
        <div class="r-title" title="${esc(paper.title)}">${esc(paper.title)}</div>
        <div class="r-tools">
          <span class="r-resume" id="r-resume"></span><span class="muted small" id="r-pageinfo"></span>
          <button class="btn small" id="r-zoom-out" title="Zoom out">−</button><span id="r-zoom" class="small r-zoom"></span><button class="btn small" id="r-zoom-in" title="Zoom in">+</button>
          <button class="btn small" id="r-fit">Fit width</button>
          <span class="r-colors" title="Highlight color">${Object.entries(COLORS).map(([k, v]) => `<button class="r-color ${k === color ? 'on' : ''}" data-color="${k}" style="background:${v}" title="${k}"></button>`).join('')}</span>
          <button class="btn small r-notesbtn" id="r-notesbtn" title="Write notes and comments on this paper while you read (private, or public in its groups)">📝 Notes <span class="r-nc" id="r-ncount"></span></button>
          <button class="btn small" id="r-embed" title="Write the highlights into the PDF file, so they also show in Preview, Acrobat or Zotero">💾 Save into PDF</button>
          <a class="btn small" href="/pdf/${paper.id}" target="_blank" rel="noopener" title="Open in the browser's own PDF viewer">↗</a>
          <button class="btn small r-delpdf" id="r-delpdf" title="Delete this PDF (moved to the Trash) – the paper, its notes and highlights stay">🗑 Delete PDF</button><button class="help-q" data-help="reader" title="Explain this">?</button>
        </div>
      </div>
      <div class="r-body">
        <div class="r-pages" id="r-pages"><div class="r-loading muted">Loading PDF…</div></div>
        <aside class="r-side">
          <div class="r-side-tabs"><button data-rtab="hl">🖍 Highlights <span class="muted" id="r-count"></span></button><button data-rtab="notes">📝 Notes <span class="r-nc" id="r-ncount2"></span></button></div>
          <div class="r-pane" data-pane="hl">
            <div class="muted small r-hint">Select text in the PDF, then click a color to highlight it. Click a highlight to add a note.</div>
            <div id="r-list"></div>
            <div class="r-side-foot"><button class="btn small" id="r-copy">Copy all</button><button class="btn small" id="r-tonotes" title="Copy all highlights (with their notes) into a note of this paper – private, or public if the paper is in a group">Add to paper notes</button></div>
          </div>
          <div class="r-pane r-notes-pane" data-pane="notes" hidden></div>
        </aside>
      </div>
      <div class="r-pop" id="r-pop"></div>`;
    r.classList.add('open'); document.body.classList.add('reader-open');
    noteCount();
    let tab = 'hl'; try { tab = localStorage.getItem('papershelf-reader-tab') === 'notes' ? 'notes' : 'hl'; } catch (e) { /* ignore */ }
    sideTab(tab, {focus: false});
    noteTargets = [{v: '', label: '🔒 Private – only me'}];
    Notes.targets(paper.id).then(T => { noteTargets = T; }).catch(() => {});
    bind();
    try {
      const L = await lib();
      doc = await L.getDocument({url: `/pdf/${paper.id}?t=${Date.now()}`}).promise;
      const d = await api(`/api/papers/${paper.id}/annotations`); anns = d.annotations;
      sizes = [];
      const n = doc.numPages;
      const first = await doc.getPage(1);
      for (let i = 1; i <= n; i++) {
        const pg = i === 1 ? first : (n <= 400 ? await doc.getPage(i) : first);
        const vp = pg.getViewport({scale: 1}); sizes[i] = [vp.width, vp.height];
      }
      fitWidth(false);
      layout(); list();
      if (startPage > 1 && startPage <= n) setTimeout(() => goTo({page: startPage, rects: [], id: 0}), 150);
      else if (!startPage && savedPage > 1 && savedPage <= n && paper.status !== 'read') {   // resume where you stopped
        setTimeout(() => goTo({page: savedPage, rects: [], id: 0}, {instant: true}), 150);
        $('#r-resume').innerHTML = `<span class="muted small">Resumed on page ${savedPage}</span> <button class="linklike small" id="r-fromstart">from the start</button>`;
        $('#r-fromstart').onclick = () => { $('#r-pages').scrollTo({top: 0}); $('#r-resume').innerHTML = ''; };
        setTimeout(() => { const r = $('#r-resume'); if (r) r.innerHTML = ''; }, 12000);
      }
    } catch (err) {
      $('#r-pages').innerHTML = `<div class="r-loading">Could not open this PDF: ${esc(err.message || String(err))}</div>`;
    }
  }

  function countTime() {   // counts while the reader is visible and you did something in the last 2 minutes
    const t = Date.now(), el = (t - lastTick) / 1000; lastTick = t;
    if (isOpen && document.visibilityState === 'visible' && t - active < 120000) secs += Math.min(el, 20);
    if (secs >= 60) sendTime();
  }
  function sendTime() {
    if (!paper || secs < 5) return;
    const body = JSON.stringify({paper_id: paper.id, seconds: Math.round(secs)}); secs = 0;
    fetch('/api/reading-time', {method: 'POST', headers: {'Content-Type': 'application/json'}, body, keepalive: true}).catch(() => {});
  }
  function savePos() {
    clearTimeout(posTimer);
    if (!paper || !doc || curPage === savedPage) return;
    savedPage = curPage; const p = paper;
    p.read_page = curPage; p.read_pages = doc.numPages;
    fetch(`/api/papers/${p.id}/position`, {method: 'POST', headers: {'Content-Type': 'application/json'}, body: JSON.stringify({page: curPage, pages: doc.numPages}), keepalive: true}).catch(() => {});
  }
  function flush() { savePos(); countTime(); sendTime(); }

  // the side: highlights, or the paper's notes (written here without leaving the PDF)
  function sideTab(tab, {focus = true} = {}) {
    $$('.r-side-tabs [data-rtab]').forEach(b => b.classList.toggle('on', b.dataset.rtab === tab));
    $$('.r-pane').forEach(p => { p.hidden = p.dataset.pane !== tab; });
    root().classList.toggle('r-wide-side', tab === 'notes');
    try { localStorage.setItem('papershelf-reader-tab', tab); } catch (e) { /* ignore */ }
    if (tab === 'notes') {
      const pane = $('.r-notes-pane');
      if (!pane.dataset.paper || +pane.dataset.paper !== paper.id || !Notes.docked()) { pane.dataset.paper = paper.id; Notes.open(paper.id, {dock: pane}); }
      if (focus) setTimeout(() => $('.r-notes-pane .nc:not(.nc-edit) .nc-text')?.focus(), 120);
    }
  }
  function noteCount() {
    const p = paperById(paper?.id); const c = p?.note_counts || {private: (p?.note_list || []).length, public: 0};
    const n = (c.private || 0) + (c.public || 0);
    ['#r-ncount', '#r-ncount2'].forEach(s => { const el = $(s); if (el) el.textContent = n || ''; });
  }
  document.addEventListener('papershelf-notes', e => { if (isOpen && e.detail?.id === paper?.id) noteCount(); });

  async function close() {
    if (!isOpen) return;
    if (Notes.draft() && !(await confirmBox('Close without saving your note?', 'What you wrote in the notes beside the PDF has not been saved.', {ok: 'Close anyway', danger: true}))) return;
    Notes.undock();
    document.dispatchEvent(new CustomEvent('papershelf-notes', {detail: {id: paper?.id, closed: true}}));   // (highlights may have changed)
    flush(); clearInterval(tick);
    isOpen = false; token++;
    observer?.disconnect(); observer = null;
    try { doc?.destroy(); } catch (e) { /* ignore */ }
    doc = null;
    root().classList.remove('open'); root().innerHTML = ''; document.body.classList.remove('reader-open');
    if (win) { window.close(); setTimeout(() => { location.href = '/'; }, 300); return; }
    loadLibrary().catch(() => {});
  }

  function fitWidth(relayout = true) {
    const avail = $('#r-pages').clientWidth - 48;
    scale = Math.max(0.5, Math.min(2.5, avail / (sizes[1]?.[0] || 612)));
    if (relayout) layout();
  }
  function zoom(f) {
    const box = $('#r-pages'); const ratio = box.scrollTop / Math.max(1, box.scrollHeight);
    scale = Math.max(0.4, Math.min(4, scale * f)); layout();
    box.scrollTop = ratio * box.scrollHeight;
  }

  function layout() {
    token++;
    const box = $('#r-pages');
    observer?.disconnect();
    pages = {};
    box.innerHTML = '';
    for (let i = 1; i <= doc.numPages; i++) {
      const [w, h] = sizes[i] || sizes[1];
      const shell = document.createElement('div');
      shell.className = 'r-page'; shell.dataset.page = i;
      shell.style.width = `${Math.floor(w * scale)}px`; shell.style.height = `${Math.floor(h * scale)}px`;
      shell.innerHTML = `<canvas></canvas><div class="hl-layer"></div><div class="textLayer"></div><div class="r-pnum">${i}</div>`;
      box.appendChild(shell);
    }
    $('#r-zoom').textContent = `${Math.round(scale * 100)}%`;
    observer = new IntersectionObserver(entries => {
      for (const e of entries) if (e.isIntersecting) renderPage(+e.target.dataset.page);
    }, {root: box, rootMargin: '800px 0px'});
    $$('.r-page', box).forEach(s => observer.observe(s));
    pageInfo();
  }

  async function renderPage(n) {
    const my = token;
    if (pages[n]?.token === my) return;
    pages[n] = {token: my};
    const page = await doc.getPage(n);
    if (my !== token) return;
    const vp = page.getViewport({scale});
    const shell = $(`.r-page[data-page="${n}"]`); if (!shell) return;
    shell.style.width = `${Math.floor(vp.width)}px`; shell.style.height = `${Math.floor(vp.height)}px`;
    shell.style.setProperty('--scale-factor', scale);
    const canvas = $('canvas', shell); const dpr = window.devicePixelRatio || 1;
    canvas.width = Math.floor(vp.width * dpr); canvas.height = Math.floor(vp.height * dpr);
    canvas.style.width = `${Math.floor(vp.width)}px`; canvas.style.height = `${Math.floor(vp.height)}px`;
    pages[n].vp = vp;
    try {
      await page.render({canvasContext: canvas.getContext('2d'), viewport: vp, transform: dpr !== 1 ? [dpr, 0, 0, dpr, 0, 0] : null}).promise;
      if (my !== token) return;
      const tl = $('.textLayer', shell); tl.innerHTML = '';
      const L = await lib();
      await new L.TextLayer({textContentSource: page.streamTextContent(), container: tl, viewport: vp}).render();
    } catch (e) { /* rendering cancelled */ }
    drawHighlights(n);
  }

  function vpRect(vp, r) {
    const [x1, y1, x2, y2] = vp.convertToViewportRectangle(r);
    return {left: Math.min(x1, x2), top: Math.min(y1, y2), width: Math.abs(x2 - x1), height: Math.abs(y2 - y1)};
  }
  function drawHighlights(n) {
    const shell = $(`.r-page[data-page="${n}"]`); const vp = pages[n]?.vp;
    if (!shell || !vp) return;
    $('.hl-layer', shell).innerHTML = anns.filter(a => a.page === n).map(a => a.rects.map(r => {
      const b = vpRect(vp, r);
      return `<div class="hl ${a.note ? 'has-note' : ''}" data-ann="${a.id}" style="left:${b.left}px;top:${b.top}px;width:${b.width}px;height:${b.height}px;background:${COLORS[a.color] || COLORS.yellow}"></div>`;
    }).join('')).join('');
  }

  /* ------------------------------------------------------------ selection -> highlight */
  function selectionRects() {
    const sel = window.getSelection();
    if (!sel || sel.isCollapsed || !sel.rangeCount) return null;
    const range = sel.getRangeAt(0);
    if (!$('#r-pages').contains(range.commonAncestorContainer)) return null;
    const shells = $$('.r-page');
    const byPage = new Map();
    for (const cr of range.getClientRects()) {
      if (cr.width < 1 || cr.height < 1) continue;
      const cx = cr.left + cr.width / 2, cy = cr.top + cr.height / 2;
      const shell = shells.find(s => { const b = s.getBoundingClientRect(); return cx >= b.left && cx <= b.right && cy >= b.top && cy <= b.bottom; });
      if (!shell) continue;
      const b = shell.getBoundingClientRect(); const n = +shell.dataset.page; const vp = pages[n]?.vp;
      if (!vp || (cr.width > b.width * 0.9 && cr.height > 40)) continue;
      const [ax, ay] = vp.convertToPdfPoint(cr.left - b.left, cr.top - b.top);
      const [bx, by] = vp.convertToPdfPoint(cr.right - b.left, cr.bottom - b.top);
      if (!byPage.has(n)) byPage.set(n, []);
      byPage.get(n).push([Math.min(ax, bx), Math.min(ay, by), Math.max(ax, bx), Math.max(ay, by)]);
    }
    for (const [n, rects] of byPage) byPage.set(n, mergeRects(rects));
    return byPage.size ? {byPage, text: sel.toString().replace(/\s+/g, ' ').trim(), last: range.getBoundingClientRect()} : null;
  }
  function mergeRects(rects) {
    rects.sort((a, b) => b[3] - a[3] || a[0] - b[0]);
    const out = [];
    for (const r of rects) {
      const prev = out[out.length - 1];
      if (prev) {
        const overlap = Math.min(prev[3], r[3]) - Math.max(prev[1], r[1]);
        const hmin = Math.min(prev[3] - prev[1], r[3] - r[1]);
        if (overlap > hmin * 0.5 && r[0] - prev[2] < 4) {
          prev[0] = Math.min(prev[0], r[0]); prev[1] = Math.min(prev[1], r[1]);
          prev[2] = Math.max(prev[2], r[2]); prev[3] = Math.max(prev[3], r[3]); continue;
        }
      }
      out.push([...r]);
    }
    return out.map(r => r.map(v => Math.round(v * 100) / 100));
  }

  function popAt(rect, html) {
    const pop = $('#r-pop'); pop.innerHTML = html; pop.style.display = 'block';
    const x = Math.min(window.innerWidth - pop.offsetWidth - 10, Math.max(10, rect.left + rect.width / 2 - pop.offsetWidth / 2));
    let y = rect.bottom + 8; if (y + pop.offsetHeight > window.innerHeight - 10) y = rect.top - pop.offsetHeight - 8;
    pop.style.left = `${x}px`; pop.style.top = `${Math.max(10, y)}px`;
    return pop;
  }
  function hidePop() { const p = $('#r-pop'); if (p) p.style.display = 'none'; }

  // the highlights already under a selection (so a new color changes them instead of adding another layer on top)
  const rectOver = (a, b) => { const w = Math.min(a[2], b[2]) - Math.max(a[0], b[0]), h = Math.min(a[3], b[3]) - Math.max(a[1], b[1]); return w > 0 && h > 0 ? w * h / Math.max(1, Math.min((a[2] - a[0]) * (a[3] - a[1]), (b[2] - b[0]) * (b[3] - b[1]))) : 0; };
  const annsUnder = s => anns.filter(a => (s.byPage.get(a.page) || []).some(r => (a.rects || []).some(q => rectOver(r, q) > 0.4)));
  function selectionPopup() {
    const s = selectionRects();
    if (!s) return false;
    const under = annsUnder(s), cols = new Set(under.map(a => a.color));
    const pop = popAt(s.last, `<div class="r-pop-row">${Object.entries(COLORS).map(([k, v]) => `<button class="r-color ${k === color ? 'on' : ''}" data-new="${k}" style="background:${v}" title="${under.length && cols.size === 1 && cols.has(k) ? 'Click again to remove this highlight' : under.length ? 'Change to this color' : 'Highlight (' + k + ')'}"></button>`).join('')}
      <button class="btn small" data-newnote>🖍 + note</button><button class="btn small" data-copysel title="Copy text">⧉</button>${under.length ? '<button class="btn small danger" data-unhl title="Remove the highlight under the selection">✕ Remove highlight</button>' : ''}</div>`);
    pop.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.copysel !== undefined) { navigator.clipboard?.writeText(s.text); hidePop(); return; }
      const done = () => { window.getSelection().removeAllRanges(); hidePop(); };
      if (b.dataset.unhl !== undefined) { for (const a of under) await remove(a); done(); return; }
      const c = b.dataset.new || color;
      if (b.dataset.new) setColor(c);
      if (under.length && b.dataset.newnote === undefined) {
        if (cols.size === 1 && cols.has(c)) { for (const a of under) await remove(a); done(); return; }   // same color again: take it off
        for (const a of under) if (a.color !== c) await update(a, {color: c});                          // other color: change it, no second layer
        const rest = new Map();                                                                            // only the part not highlighted yet is new
        for (const [pg, rs] of s.byPage) { const free = rs.filter(r => !anns.some(a => a.page === pg && (a.rects || []).some(q => rectOver(r, q) > 0.4))); if (free.length) rest.set(pg, free); }
        if (rest.size) await create({...s, byPage: rest}, c);
        done(); return;
      }
      const created = await create(s, c);
      done();
      if (b.dataset.newnote !== undefined && created) editPopup(created);
    };
    return true;
  }
  async function create(s, c) {
    let first = null;
    for (const [page, rects] of s.byPage) {
      try {
        const d = await api(`/api/papers/${paper.id}/annotations`, {method: 'POST', body: {page, rects, text: s.text, color: c}});
        anns.push(d.annotation); drawHighlights(page); first = first || d.annotation;
      } catch (err) { toast(err.message, 'error'); }
    }
    list();
    return first;
  }
  function editPopup(a) {
    const el = $(`.hl[data-ann="${a.id}"]`);
    const rect = el ? el.getBoundingClientRect() : {left: window.innerWidth / 2, top: 200, width: 0, bottom: 220};
    const pop = popAt(rect, `<div class="r-pop-row">${Object.entries(COLORS).map(([k, v]) => `<button class="r-color ${k === a.color ? 'on' : ''}" data-recolor="${k}" style="background:${v}"></button>`).join('')}
      <span class="grow"></span><button class="btn small" data-copyann title="Copy text">⧉</button><button class="btn small danger" data-del title="Delete highlight">🗑</button></div>
      <div class="r-quote">“${esc(truncate(a.text, 240))}”</div>
      <textarea class="input" id="r-note" rows="3" placeholder="Add a note…">${esc(a.note)}</textarea>
      <label class="r-noteto small"><span class="muted">Also add it to the paper's notes:</span>
        <select class="input" id="r-note-to"><option value="-">No – only on this highlight</option>${noteTargets.map(t => `<option value="${esc(t.v)}">${esc(t.label)}</option>`).join('')}</select></label>
      <div class="r-pop-row" style="justify-content:flex-end"><button class="btn small primary" data-savenote>Save note</button></div>`);
    const sel = $('#r-note-to'); if (sel) { sel.value = noteTargets.some(t => t.v === noteTo) ? noteTo : '-'; sel.onchange = () => { noteTo = sel.value; }; sel.onclick = e => e.stopPropagation(); }
    setTimeout(() => $('#r-note')?.focus(), 30);
    pop.onclick = async e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.recolor) { await update(a, {color: b.dataset.recolor}); editPopup(anns.find(x => x.id === a.id)); }
      if (b.dataset.copyann !== undefined) { navigator.clipboard?.writeText(a.text); toast('Copied.'); }
      if (b.dataset.del !== undefined) { await remove(a); hidePop(); }
      if (b.dataset.savenote !== undefined) {
        const note = $('#r-note').value, to = $('#r-note-to')?.value ?? '-';
        await update(a, {note}); hidePop();
        if (to !== '-' && note.trim()) {
          const body = `> ==${a.text.trim().replace(/\s+/g, ' ')}== (p. ${a.page})\n\n${note.trim()}`;
          try { const r = await Notes.add(paper.id, body, to); if (r) toast(to ? 'Note added to the paper as a public note – the group will see it.' : 'Note added to the paper\'s private notes.', 'ok', 6000); }
          catch (err) { toast(err.message, 'error'); }
        }
      }
    };
  }
  async function update(a, changes) {
    try {
      const d = await api(`/api/annotations/${a.id}`, {method: 'PUT', body: changes});
      Object.assign(a, d.annotation); drawHighlights(a.page); list();
    } catch (err) { toast(err.message, 'error'); }
  }
  async function remove(a) {
    try {
      await api(`/api/annotations/${a.id}`, {method: 'DELETE'});
      anns = anns.filter(x => x.id !== a.id); drawHighlights(a.page); list();
    } catch (err) { toast(err.message, 'error'); }
  }
  function setColor(c) {
    color = c;
    try { localStorage.setItem('papershelf-hl-color', c); } catch (e) { /* ignore */ }
    $$('.r-bar .r-color').forEach(b => b.classList.toggle('on', b.dataset.color === c));
  }

  /* ------------------------------------------------------------ sidebar */
  function sorted() {
    return [...anns].sort((a, b) => a.page - b.page || (b.rects[0]?.[3] || 0) - (a.rects[0]?.[3] || 0));
  }
  function list() {
    $('#r-count').textContent = anns.length ? `(${anns.length})` : '';
    $('#r-list').innerHTML = anns.length ? sorted().map(a => `
      <div class="r-item" data-goto="${a.id}">
        <div class="r-item-head"><span class="dot" style="background:${COLORS[a.color] || COLORS.yellow}"></span>p. ${a.page}</div>
        <div class="r-item-text">${esc(a.text || '(highlight)')}</div>
        ${a.note ? `<div class="r-item-note">${esc(a.note)}</div>` : ''}
      </div>`).join('') : '<div class="muted small" style="padding:10px 2px">No highlights yet.</div>';
  }
  function asText() {
    return `${paper.title}\n\n` + sorted().map(a => `p. ${a.page}: “${a.text}”${a.note ? `\n   Note: ${a.note}` : ''}`).join('\n\n');
  }
  async function goTo(a, {instant = false} = {}) {
    const shell = $(`.r-page[data-page="${a.page}"]`); if (!shell) return;
    const box = $('#r-pages');
    if (!instant) await renderPage(a.page);
    const vp = pages[a.page]?.vp;
    const top = vp && a.rects[0] ? vpRect(vp, a.rects[0]).top : 0;
    box.scrollTo({top: shell.offsetTop + top - (a.rects[0] ? 120 : 8), behavior: instant ? 'auto' : 'smooth'});
    setTimeout(() => { $$(`.hl[data-ann="${a.id}"]`).forEach(h => { h.classList.add('flash'); setTimeout(() => h.classList.remove('flash'), 1200); }); }, 350);
  }

  function pageInfo() {
    const box = $('#r-pages'); if (!box || !doc) return;
    const mid = box.scrollTop + box.clientHeight / 3;
    let cur = 1;
    for (const s of $$('.r-page', box)) { if (s.offsetTop <= mid) cur = +s.dataset.page; else break; }
    $('#r-pageinfo').textContent = `Page ${cur} / ${doc.numPages}`;
    if (cur !== curPage) { curPage = cur; clearTimeout(posTimer); posTimer = setTimeout(savePos, 2500); }
  }

  function bind() {
    $('#r-close').onclick = close; const pb = $("#r-own"); if (pb) pb.onclick = () => popout(paper.id, curPage);
    $('#r-notesbtn').onclick = () => sideTab($('.r-notes-pane').hidden ? 'notes' : 'hl');
    $('.r-side-tabs').onclick = e => { const b = e.target.closest('[data-rtab]'); if (b) sideTab(b.dataset.rtab); };
    $('#r-zoom-in').onclick = () => zoom(1.15);
    $('#r-zoom-out').onclick = () => zoom(1 / 1.15);
    $('#r-fit').onclick = () => fitWidth(true);
    $('.r-bar .r-colors').onclick = e => { const b = e.target.closest('[data-color]'); if (b) setColor(b.dataset.color); };
    $('#r-pages').addEventListener('scroll', () => { hidePop(); pageInfo(); active = Date.now(); }, {passive: true});
    if (!root().dataset.act) { root().dataset.act = '1'; ['mousemove', 'keydown', 'mousedown', 'wheel'].forEach(ev => root().addEventListener(ev, () => { active = Date.now(); }, {passive: true})); }
    $('#r-pages').addEventListener('mouseup', e => {
      setTimeout(() => {
        if (selectionPopup()) return;
        const hl = hitHighlight(e.clientX, e.clientY);
        if (hl) editPopup(hl); else hidePop();
      }, 10);
    });
    $('#r-list').onclick = e => { const it = e.target.closest('[data-goto]'); if (it) { const a = anns.find(x => x.id === +it.dataset.goto); if (a) { goTo(a); setTimeout(() => editPopup(a), 700); } } };
    $('#r-copy').onclick = async () => { await navigator.clipboard?.writeText(asText()); toast('Highlights copied.', 'ok'); };
    $('#r-tonotes').onclick = () => highlightsToNotes(paper.id);
    $('#r-delpdf').onclick = () => deletePdfs([paper.id]);
    $('#r-embed').onclick = async () => {
      if (!anns.length) { toast('No highlights to save yet.'); return; }
      const ok = await confirmBox('Save highlights into the PDF file?',
        'Your highlights and notes will be written into the PDF itself, so you see them in Preview, Acrobat or Zotero too. You can repeat this after adding more – it won\'t duplicate them.', {ok: 'Save into PDF'});
      if (!ok) return;
      try { const d = await api(`/api/papers/${paper.id}/annotations/embed`, {method: 'POST'}); toast(`${d.count} highlight${d.count === 1 ? '' : 's'} saved into the PDF file.`, 'ok'); }
      catch (err) { toast(err.message, 'error'); }
    };
  }
  function hitHighlight(x, y) {
    for (const el of $$('.hl')) {
      const b = el.getBoundingClientRect();
      if (x >= b.left && x <= b.right && y >= b.top && y <= b.bottom) return anns.find(a => a.id === +el.dataset.ann);
    }
    return null;
  }

  window.addEventListener('pagehide', () => { if (isOpen) flush(); });
  document.addEventListener('visibilitychange', () => { if (isOpen && document.visibilityState === 'hidden') flush(); });
  // a PDF in a window of its own: several can be open at once, each with its notes and highlights (?read=<paper>&page=<n>)
  async function popout(id, page = 0) {
    const w = window.open(`/?read=${id}${page > 1 ? '&page=' + page : ''}`, 'ps-pdf-' + id, 'popup=yes,width=1180,height=900');
    if (!w) { toast('Your browser blocked the new window. Allow pop-ups for PaperShelf and try again.', 'error'); return; }
    if (isOpen && paper && paper.id === id) await close();
  }
  document.addEventListener('DOMContentLoaded', async () => {
    const qs = new URLSearchParams(location.search), id = +qs.get('read');
    if (!id) return;
    win = true; document.body.classList.add('pdf-window');
    for (let i = 0; i < 100 && !(state.papers || []).some(p => p.id === id); i++) await new Promise(r => setTimeout(r, 100));
    const p = (state.papers || []).find(x => x.id === id);
    if (!p) { toast('That paper is not in the library of this computer.', 'error'); return; }
    document.title = (p.title || 'PDF') + ' – PaperShelf';
    await open(id, +qs.get('page') || 0);
  });
  return {open, close, popout, isOpen: () => isOpen, paperId: () => paper && paper.id};
})();
