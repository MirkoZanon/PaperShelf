'use strict';
/* ------------------------------------------------------------------ helpers */
const $ = (s, el = document) => el.querySelector(s);
const $$ = (s, el = document) => [...el.querySelectorAll(s)];
const esc = s => String(s ?? '').replace(/[&<>"']/g, c => ({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const truncate = (s, n) => (s || '').length > n ? s.slice(0, n - 1) + '…' : (s || '');
const STATUS_LABEL = {to_read: 'To read', reading: 'Reading', read: 'Read'};
const TYPE_LABEL = {article: 'Journal article', preprint: 'Preprint', conference: 'Conference paper', chapter: 'Book chapter',
  book: 'Book', thesis: 'Thesis', report: 'Report', dataset: 'Dataset', webpage: 'Web page', other: 'Other'};
// by the surname of an author, then the first name, then the year; papers without authors at the end
const byAuthor = pick => (a, b) => { const x = pick(a.authors), y = pick(b.authors), o = {sensitivity: 'base'};
  return !x?.family - !y?.family || (x?.family || '').localeCompare(y?.family || '', undefined, o) || (x?.given || '').localeCompare(y?.given || '', undefined, o) || (a.year || 0) - (b.year || 0) || a.title.localeCompare(b.title); };
// "My order": the place given by dragging; a paper never moved has the one of when it was added, so new papers are at the top
const queueKey = p => p.queue ?? -Date.parse(p.added_at) / 1000 - p.id * 1e-6;
const SORTS = {
  added_desc: ['Recently added', (a, b) => b.added_at.localeCompare(a.added_at) || b.id - a.id],
  year_desc: ['Year (newest first)', (a, b) => (b.year || 0) - (a.year || 0) || a.title.localeCompare(b.title)],
  year_asc: ['Year (oldest first)', (a, b) => (a.year || 9999) - (b.year || 9999) || a.title.localeCompare(b.title)],
  author: ['First author A–Z', byAuthor(L => L[0])],
  last_author: ['Last author A–Z', byAuthor(L => L[L.length - 1])],
  title: ['Title A–Z', (a, b) => a.title.localeCompare(b.title)],
  mine: ['My order (drag the papers)', (a, b) => queueKey(a) - queueKey(b) || b.id - a.id],
};

// the library next to a document (docs.js): this page inside the main one, with the library only. Header, notices and checks are those of the main page
const PANEL = window.parent !== window && new URLSearchParams(location.search).has('embed');
if (PANEL) document.body.classList.add('panel');
const PREFS = PANEL ? 'papershelf-prefs-panel' : 'papershelf-prefs';      // the panel has its own views: it never changes those of the main window

const state = {
  papers: [], groups: [], settings: {}, dataDir: '',
  view: {type: 'reading'}, area: 'reading', search: '', keyword: null, sort: 'added_desc', includeSub: true,
  selected: new Set(), selMode: false, openId: null, collapsed: new Set(), lastIndex: null,
  mode: 'list', styles: [], platform: '', tab: 'library',
};
const finderLabel = () => state.platform === 'darwin' ? 'Show in Finder' : 'Show in folder';
const styleName = id => state.styles.find(s => s.id === id)?.name || 'APA 7th edition';

function loadPrefs() {
  try {
    const p = JSON.parse(localStorage.getItem(PREFS) || '{}');
    if (SORTS[p.sort]) state.sort = p.sort;
    if (typeof p.includeSub === 'boolean') state.includeSub = p.includeSub;
    state.collapsed = new Set(p.collapsed || []);
    if (['list', 'map', 'discover'].includes(p.mode)) state.mode = p.mode;
    if (p.tab === 'people' || p.tab === 'lab') state.tab = p.tab;
    state.libScope = p.libScope === 'library' ? 'library' : (p.libScope === 'reading' ? 'reading' : null); state.navMore = !!p.navMore; state.kwOpen = p.kwOpen !== false; state.details = !!p.details; state.arrange = p.arrange || {}; state.grpMode = ['combo', 'first', 'authors'].includes(p.grpMode) ? p.grpMode : 'each'; state.grpClosed = new Set(p.grpClosed || []); state.grpRank = p.grpRank || {}; state.shareRank = p.shareRank || []; state.closed = new Set(p.v >= 2 ? (p.closed || []) : []); state.sidePin = p.sidePin || {};  // v2.2.1: sections open again once
  } catch (e) { /* storage unavailable */ }
}
function savePrefs() {
  try { localStorage.setItem(PREFS, JSON.stringify({sort: state.sort, includeSub: state.includeSub, collapsed: [...state.collapsed], mode: state.mode, tab: state.tab, libScope: state.libScope, navMore: !!state.navMore, kwOpen: state.kwOpen !== false, details: !!state.details, arrange: state.arrange || {}, grpMode: state.grpMode || 'each', grpClosed: [...(state.grpClosed || [])], grpRank: state.grpRank || {}, shareRank: state.shareRank || [], closed: [...(state.closed || [])], sidePin: state.sidePin || {}, v: 2})); }
  catch (e) { /* ignore */ }
}

async function api(path, opts = {}) {
  const o = {method: opts.method || 'GET', headers: {}};
  if (opts.body !== undefined) { o.headers['Content-Type'] = 'application/json'; o.body = JSON.stringify(opts.body); }
  if (opts.form) o.body = opts.form;
  if (opts.raw !== undefined) { o.body = opts.raw; o.headers['Content-Type'] = opts.raw.type || 'application/octet-stream'; }
  let r;
  const work = o.method !== 'GET' && !/^\/api\/(live|update)\b|\/docs\/[^/]+\/sync$/.test(path);      // a restart for a new version waits for these (Updates)
  if (work) api.running++;
  try { r = await fetch(path, o); }
  catch (e) { throw new Error('PaperShelf is not running. Start it again (start.command) and reload this page.'); }
  finally { if (work) { api.running--; api.last = Date.now(); } }
  let data = null;
  try { data = await r.json(); } catch (e) { /* not JSON */ }
  if (!r.ok) { const err = new Error((data && data.error) || `Request failed (${r.status})`); err.data = data; throw err; }
  return data;
}
api.running = 0; api.last = 0;

/* Short messages: in the blank space at the top, next to the name (in the PDF reader and in a document's own window: in their top bar), so they
   cover no text. One at a time, the newest; the one before comes back if it was hardly seen, is an error, or is about work still going on (ms 0). */
const Toasts = {
  all: () => $$('.toast:not(.out)', $('#toasts')),
  close(el) {
    if (!el.isConnected || el.classList.contains('out')) return;
    clearTimeout(el._t); el.classList.add('out'); setTimeout(() => { el.remove(); Toasts.show(); }, el.classList.contains('on') ? 160 : 0);
  },
  show() {
    const L = Toasts.all(), top = L[L.length - 1];
    for (const el of L.slice(0, -1)) if (el.classList.contains('on')) {
      clearTimeout(el._t); el.classList.remove('on');
      const seen = Date.now() - el._at; el._left -= seen;
      if (el._ms && !el.classList.contains('error') && seen > 2000) el.remove(); else el._left = Math.max(el._left, 2500);
    }
    document.body.classList.toggle('has-toast', !!top);
    if (!top) return;
    if (!top.classList.contains('on')) { top.classList.add('on'); top._at = Date.now(); if (top._ms) top._t = setTimeout(() => Toasts.close(top), top._left); }
    Toasts.place();
  },
  // the free part of the bar at the top of what is on the screen; if there is none, over the bar itself, never over the page
  place() {
    const box = $('#toasts'), has = c => document.body.classList.contains(c); if (!has('has-toast')) return;
    const put = (left, top, width, height) => Object.assign(box.style, {left: `${left}px`, top: `${top}px`, width: `${width}px`, height: `${height}px`});
    const main = !has('reader-open') && !has('doc-window'), bar = $(main ? 'header' : has('reader-open') ? '.r-bar' : '#docwin .dx-bar'), b = bar?.getBoundingClientRect();
    if (!b || !b.width || b.bottom <= 0) { put(12, 8, Math.min(460, innerWidth - 24), 42); return; }
    const free = e => e.id === 'notice' || e.id === 'toast-slot' || e.classList.contains('grow') || (e.classList.contains('nt-read-group') && !$('#add-form').offsetWidth);
    const rect = e => { if (!e.classList.contains('r-title')) return e.getBoundingClientRect(); const g = document.createRange(), a = e.getBoundingClientRect(); g.selectNodeContents(e); const t = g.getBoundingClientRect(); return {left: a.left, top: a.top, bottom: a.bottom, right: Math.min(a.right, t.right), width: a.width, height: a.height}; };      // the title of the PDF: only its words
    const flat = e => getComputedStyle(e).display === 'contents' ? [...e.children].flatMap(flat) : [e];
    const kids = [...bar.children].flatMap(flat).filter(e => !free(e)).map(rect).filter(r => r.width && r.height);
    const line = kids[0] || b, mid = (line.top + line.bottom) / 2, row = kids.filter(r => r.top < mid && r.bottom > mid).sort((x, y) => x.left - y.left);
    let left = b.left + 12, width = 0, x = b.left;
    for (const r of [...row, {left: b.right, right: b.right}]) { const w = r.left - x - 20; if (w > width) { width = w; left = x + 10; } x = Math.max(x, r.right); }
    const h = Math.min(42, Math.max(34, b.height - 8)), add = main && $('#add-form').offsetWidth ? $('#add-form').getBoundingClientRect() : null;
    if (width < 185 && add) { put(add.left, (add.top + add.bottom - h) / 2, Math.min(560, Math.max(185, add.width)), h); return; }      // over the box to add a paper
    if (width < 185) { const t = $('.r-title', bar); left = main && row[0] ? row[0].right + 10 : t ? t.getBoundingClientRect().left : b.left + 12; width = Math.min(420, b.right - left - 12); }
    put(left, Math.max(4, mid - h / 2), Math.min(460, width), h);
  },
};
window.addEventListener('resize', () => Toasts.place());
document.addEventListener('DOMContentLoaded', () => new MutationObserver(() => Toasts.place()).observe(document.body, {attributes: true, attributeFilter: ['class']}));
function toast(msg, kind = 'info', ms = 4500, undo = null) {      // undo: what its Undo button does
  if (PANEL) { try { return window.parent.toast(msg, kind, ms, undo); } catch (e) { /* shown here */ } }      // the library next to a document: the main window says it
  Toasts.all().forEach(t => { if (t._ms && t._msg === String(msg)) t.remove(); });
  const el = document.createElement('div');
  el.className = `toast ${kind}`; el._ms = el._left = ms;
  el.innerHTML = `<span></span>${undo ? '<button class="t-undo">Undo</button>' : ''}<button class="t-x" aria-label="Close" title="Close">×</button>`;
  if (undo) el.querySelector('.t-undo').onclick = () => { Toasts.close(el); undo(); };
  const t = el.querySelector('span'), set = m => { el._msg = String(m); t.textContent = m; t.title = m; };
  set(msg);
  t.onclick = () => { if (t.scrollHeight > t.clientHeight + 2) modal(`<h3>Message</h3><p style="overflow-wrap:anywhere">${esc(el._msg)}</p><div class="modal-actions"><button class="btn primary" data-close>OK</button></div>`); };
  el.querySelector('.t-x').onclick = () => Toasts.close(el);
  $('#toasts').appendChild(el); Toasts.show();
  return {close: () => Toasts.close(el), set};
}

function modal(html, {wide = false, nofocus = false} = {}) {
  const wrap = document.createElement('div');
  wrap.className = 'modal-wrap';
  wrap.innerHTML = `<div class="modal ${wide ? 'wide' : ''}" role="dialog">${html}</div>`;
  document.body.appendChild(wrap);
  const m = {el: wrap, onclose: null, guard: null, close(force) { if (force !== true && m.guard && !m.guard()) return; wrap.remove(); if (m.onclose) { const f = m.onclose; m.onclose = null; f(); } }};
  wrap.addEventListener('mousedown', e => { if (e.target === wrap) m.close(); });
  // delegated: works also for buttons added later (dialogs that rebuild their content, e.g. Reading stats)
  wrap.addEventListener('click', e => { if (e.target.closest('[data-close]') && wrap.isConnected) m.close(); });
  if (!nofocus) setTimeout(() => $('input:not([type=radio]):not([type=checkbox]),textarea', wrap)?.focus(), 30);
  return m;
}
function topModal() { const all = $$('.modal-wrap'); return all[all.length - 1]; }

function askText(title, {value = '', label = '', placeholder = '', ok = 'OK'} = {}) {
  return new Promise(resolve => {
    const m = modal(`<h3>${esc(title)}</h3>${label ? `<p class="muted">${esc(label)}</p>` : ''}
      <input class="input wide" id="ask-in" value="${esc(value)}" placeholder="${esc(placeholder)}">
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="ask-ok">${esc(ok)}</button></div>`);
    let result = null;
    m.onclose = () => resolve(result);
    const inp = $('#ask-in', m.el);
    const done = () => { result = inp.value.trim(); m.close(); };
    $('#ask-ok', m.el).onclick = done;
    inp.addEventListener('keydown', e => { if (e.key === 'Enter') done(); });
    setTimeout(() => { inp.focus(); inp.select(); }, 40);
  });
}

function confirmBox(title, message, {ok = 'OK', danger = false, checkbox = '', checkbox2 = '', checked2 = false} = {}) {
  return new Promise(resolve => {
    const m = modal(`<h3>${esc(title)}</h3><p class="muted">${esc(message)}</p>
      ${checkbox ? `<label class="opt"><input type="checkbox" id="cb-extra"><span>${esc(checkbox)}</span></label>` : ''}
      ${checkbox2 ? `<label class="opt"><input type="checkbox" id="cb-extra2" ${checked2 ? 'checked' : ''}><span>${esc(checkbox2)}<small>If unticked, the paper stays shared for everybody else and won't come back to your library.</small></span></label>` : ''}
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn ${danger ? 'danger' : 'primary'}" id="cb-ok">${esc(ok)}</button></div>`);
    let result = false;
    m.onclose = () => resolve(result);
    $('#cb-ok', m.el).onclick = () => { result = {checked: !!$('#cb-extra', m.el)?.checked, checked2: !!$('#cb-extra2', m.el)?.checked}; m.close(); };
    setTimeout(() => $('#cb-ok', m.el).focus(), 40);
  });
}

function setBusy(btn, busy, label) {
  if (!btn) return;
  if (busy) { btn.dataset.label = btn.innerHTML; btn.classList.add('busy'); btn.innerHTML = `<span class="spin"></span> ${esc(label || 'Working…')}`; }
  else { btn.classList.remove('busy'); if (btn.dataset.label) btn.innerHTML = btn.dataset.label; }
}

/* ------------------------------------------------------------------ data */
async function loadLibrary() {
  let d, n;
  do { n = saves; d = await api('/api/library'); } while (n !== saves);      // a detail was saved in the meantime: this copy is already old
  state.papers = d.papers; state.groups = d.groups; state.shares = byRank((d.shares || []).filter(x => x.kind !== 'doc')); state.docShares = (d.shares || []).filter(x => x.kind === 'doc'); state.settings = d.settings; state.dataDir = d.data_dir;
  applyLook(state.settings.look, state.settings.accent);
  state.styles = d.styles || []; state.platform = d.platform || ''; state.version = d.version || ''; $('#brand-v').textContent = state.version; state.appDir = d.app_dir || '';
  updateSyncButton();
  const ids = new Set(state.papers.map(p => p.id));
  state.selected = new Set([...state.selected].filter(i => ids.has(i)));
  if (state.view.type === 'group' && !state.groups.some(g => g.id === state.view.id)) state.view = homeView();
  if (state.view.type === 'share' && !state.shares.some(x => x.id === state.view.id)) state.view = homeView();
  if (state.openId && !ids.has(state.openId)) state.openId = null;
  renderAll();
  if (typeof Bell !== 'undefined' && state.shares.length) Bell.load();   // the groups may have news
  if (typeof Lab !== 'undefined') Lab.refresh();
}
// your groups in the order you gave them (kept on this computer); new ones at the end
function byRank(L) { const R = state.shareRank || [], at = x => { const i = R.indexOf(x.id); return i < 0 ? R.length : i; }; return [...L].sort((a, b) => at(a) - at(b)); }
function upsertPaper(p) {
  const i = state.papers.findIndex(x => x.id === p.id);
  if (i >= 0) state.papers[i] = p; else state.papers.unshift(p);
}
function paperById(id) { return state.papers.find(p => p.id === id); }

function renderAll() {
  renderSidebar(); renderList(); renderMode();
  if (state.openId && !inDetail()) { if (pressIn) drawLater = true; else renderDetail(); }
  Abstracts.watch();
}

/* ------------------------------------------------------------------ groups */
function childrenOf(pid) {
  return state.groups.filter(g => (g.parent_id ?? null) === (pid ?? null))
    .sort((a, b) => a.position - b.position || a.name.localeCompare(b.name));
}
function descendants(gid) {
  const out = new Set([gid]); const stack = [gid];
  while (stack.length) {
    const cur = stack.pop();
    for (const g of state.groups) if (g.parent_id === cur && !out.has(g.id)) { out.add(g.id); stack.push(g.id); }
  }
  return out;
}
function groupPath(gid) {
  const parts = []; let g = state.groups.find(x => x.id === gid); let guard = 0;
  while (g && guard++ < 50) { parts.unshift(g.name); g = state.groups.find(x => x.id === g.parent_id); }
  return parts.join(' › ');
}
function groupCount(gid) {
  const ids = state.includeSub ? descendants(gid) : new Set([gid]);
  return areaPapers().filter(p => p.group_ids.some(g => ids.has(g))).length;
}
function groupOptions(pid = null, depth = 0) {
  return childrenOf(pid).map(g => `<option value="${g.id}">${'   '.repeat(depth)}${esc(g.name)}</option>` + groupOptions(g.id, depth + 1)).join('');
}
function currentGroupId() { return state.view.type === 'group' ? state.view.id : null; }

async function createGroup(parentId = null, name = null) {
  name = name ?? await askText(parentId ? `New sub-label in “${groupPath(parentId)}”` : 'New label', {placeholder: 'e.g. Thesis – Chapter 2', ok: 'Create'});
  if (!name) return null;
  try {
    const d = await api('/api/groups', {method: 'POST', body: {name, parent_id: parentId}});
    state.groups.push(d.group);
    if (parentId) state.collapsed.delete(parentId);
    savePrefs(); renderSidebar(); renderList();
    return d.group;
  } catch (err) { toast(err.message, 'error'); return null; }
}
async function renameGroup(gid) {
  const g = state.groups.find(x => x.id === gid); if (!g) return;
  const name = await askText('Rename label', {value: g.name, ok: 'Rename'});
  if (!name || name === g.name) return;
  try { const d = await api(`/api/groups/${gid}`, {method: 'PUT', body: {name}}); Object.assign(g, d.group); renderAll(); }
  catch (err) { toast(err.message, 'error'); }
}
async function deleteGroup(gid) {
  const sub = descendants(gid).size - 1;
  const ok = await confirmBox(`Delete “${groupPath(gid)}”?`,
    `${sub ? `Its ${sub} sub-label${sub > 1 ? 's' : ''} will be deleted too. ` : ''}The papers stay in your library – only the label is removed.`,
    {ok: 'Delete label', danger: true});
  if (!ok) return;
  try {
    await api(`/api/groups/${gid}`, {method: 'DELETE'});
    if (state.view.type === 'group' && descendants(gid).has(state.view.id)) state.view = homeView();
    await loadLibrary();
  } catch (err) { toast(err.message, 'error'); }
}
// a label into another one (null: the top level), next to one of the labels there or, without it, at the end
async function moveGroup(gid, parentId, refId = null, before = false) {
  if (gid === parentId || gid === refId || descendants(gid).has(parentId)) return;
  const L = childrenOf(parentId).map(g => g.id).filter(i => i !== gid), at = L.indexOf(refId); L.splice(at < 0 ? L.length : at + (before ? 0 : 1), 0, gid);
  try {
    const d = await api('/api/groups/order', {method: 'POST', body: {parent_id: parentId, ids: L}});
    state.groups = d.groups; if (parentId) state.collapsed.delete(parentId); savePrefs(); renderAll();
  } catch (err) { toast(err.message, 'error'); }
}
// the same without dragging: right click on a label
function groupMenu(e, gid) {
  const g = state.groups.find(x => x.id === gid); if (!g) return;
  const up = g.parent_id ?? null, L = childrenOf(up), i = L.indexOf(g), prev = L[i - 1], next = L[i + 1], items = [];
  if (prev) items.push(['Move up', () => moveGroup(gid, up, prev.id, true)]);
  if (next) items.push(['Move down', () => moveGroup(gid, up, next.id, false)]);
  if (prev) items.push([`Move into “${truncate(prev.name, 30)}”`, () => moveGroup(gid, prev.id)]);
  if (up) { const p = state.groups.find(x => x.id === up); items.push([`Move out of “${truncate(p?.name || '', 30)}”`, () => moveGroup(gid, p?.parent_id ?? null, up, false)]); }
  items.push(['Add a sub-label…', () => createGroup(gid)], ['Rename…', () => renameGroup(gid)], ['Delete…', () => deleteGroup(gid)]);
  Drag.menu(e, items, g.name);
}

/* ---- the reading list in your own order: only the papers that move get a new place, so two computers do not disturb each other */
const canOrder = () => state.tab === 'library' && state.area === 'reading' && !PANEL && (state.arrange || {}).reading !== 'groups';
async function movePapers(ids, refId, before) {
  const ref = paperById(refId); if (!ref || ids.includes(refId)) return;
  const now = p => p.status === 'reading', mine = SORTS.mine[1], moved = ids.map(paperById).filter(Boolean);
  const part = areaPapers().filter(p => now(p) === now(ref) && !ids.includes(p.id)).sort(mine), i = part.indexOf(ref) + (before ? 0 : 1);
  const n = moved.length, a = part[i - 1] && queueKey(part[i - 1]), b = part[i] && queueKey(part[i]);
  const lo = a ?? b - n - 1, step = a == null || b == null ? 1 : (b - a) / (n + 1);
  let items = moved.map((p, k) => ({id: p.id, queue: lo + step * (k + 1)}));
  if ([a ?? -Infinity, ...items.map(x => x.queue), b ?? Infinity].some((x, k, L) => k && x <= L[k - 1])) {      // no room left between those two: the whole part is spaced again
    const all = [...part]; all.splice(i, 0, ...moved); const from = queueKey(part[0]); items = all.map((p, k) => ({id: p.id, queue: from + k}));
  }
  const was = moved.map(p => ({id: p.id, queue: queueKey(p), status: p.status})), other = moved.filter(p => now(p) !== now(ref));
  for (const x of items) if (other.some(p => p.id === x.id)) x.status = now(ref) ? 'reading' : 'to_read';
  const send = async L => { try { const d = await api('/api/papers/order', {method: 'POST', body: {items: L}}); d.papers.forEach(upsertPaper); renderAll(); return true; } catch (err) { toast(err.message, 'error'); return false; } };
  const first = state.sort !== 'mine';
  if (first) { state.sort = 'mine'; $('#sort').value = 'mine'; savePrefs(); }
  if (!(await send(items))) return;
  if (other.length) toast(`${other.length > 1 ? `${other.length} papers` : `“${truncate(other[0].title, 50)}”`} moved to ${now(ref) ? 'Reading now' : 'To read'}.`, 'ok', 7000, () => send(was));
  else if (first) toast('The reading list is now in your own order. To change it back, use the sort menu above the list.', 'ok', 7000);
}
// the same without dragging, from the menu of a paper: up, down, to the top, to the end of its part of the list
function stepPapers(ids, how) {
  const now = p => p.status === 'reading', p0 = paperById(ids[0]), part = state.visible.map(paperById).filter(p => p && now(p) === now(p0)), at = part.map((p, i) => ids.includes(p.id) ? i : -1).filter(i => i >= 0);
  const rest = part.filter(p => !ids.includes(p.id)); if (!rest.length) return;
  const ref = how === 'top' ? rest[0] : how === 'end' ? rest[rest.length - 1] : how === 'up' ? part.slice(0, at[0]).pop() : part.slice(at[at.length - 1] + 1)[0];
  if (ref) movePapers(ids, ref.id, how === 'top' || how === 'up');
}
async function setStatus(ids, changes, what) {      // papers dropped on Read, Starred… in the sidebar
  const was = ids.map(paperById).filter(Boolean).map(p => ({id: p.id, status: p.status, starred: p.starred})), n = was.length;
  const put = async (L, c) => { const d = await api('/api/papers/bulk', {method: 'POST', body: {ids: L, changes: c}}); d.papers.forEach(upsertPaper); };
  try {
    await put(ids, changes); renderAll();
    toast(`${n} paper${n > 1 ? 's' : ''} moved to ${what}.`, 'ok', 7000, async () => { try { for (const w of was) await put([w.id], 'status' in changes ? {status: w.status} : {starred: w.starred}); renderAll(); } catch (err) { toast(err.message, 'error'); } });
  } catch (err) { toast(err.message, 'error'); }
}
async function assign(gid, ids, action = 'add') {
  if (!ids.length) return;
  try {
    const d = await api(`/api/groups/${gid}/papers`, {method: 'POST', body: {paper_ids: ids, action}});
    d.papers.forEach(upsertPaper); renderAll();
    toast(`${ids.length} paper${ids.length > 1 ? 's' : ''} ${action === 'remove' ? 'removed from' : 'added to'} “${groupPath(gid)}”`, 'ok');
  } catch (err) { toast(err.message, 'error'); }
}

/* ------------------------------------------------------------------ filtering */
function haystack(p) {
  return [p.title, p.authors.map(a => `${a.given} ${a.family}`).join(' '), p.journal, p.year, p.doi,
    p.keywords.join(' '), p.abstract, p.notes, p.publisher, p.isbn, (p.isbn || '').replace(/[\s-]/g, ''), p.editors].join(' ').toLowerCase();
}
// two pages over the same library: the Reading list (to read + reading now) and the whole Library
const areaPapers = () => state.area === 'reading' ? state.papers.filter(p => p.status !== 'read') : state.papers;
function filteredPapers({ignoreKeyword = false} = {}) {
  let list = areaPapers();
  const v = state.view;
  if (v.type === 'starred') list = list.filter(p => p.starred);
  else if (v.type === 'status') list = list.filter(p => p.status === v.value);
  else if (v.type === 'unfiled') list = list.filter(p => !p.group_ids.length);
  else if (v.type === 'nopdf') list = list.filter(p => !p.pdf_exists);
  else if (v.type === 'attention') list = list.filter(Smart.attention);
  else if (v.type === 'group') {
    const ids = state.includeSub ? descendants(v.id) : new Set([v.id]);
    list = list.filter(p => p.group_ids.some(g => ids.has(g)));
  } else if (v.type === 'share') list = list.filter(p => (p.share_ids || []).includes(v.id));
  if (!ignoreKeyword && state.keyword) list = list.filter(p => p.keywords.some(k => k.toLowerCase() === state.keyword));
  const terms = state.search.toLowerCase().split(/\s+/).filter(Boolean);
  const ft = state.ftQuery === state.search ? (state.ftHits || {}) : {};
  if (terms.length) list = list.filter(p => { const h = haystack(p); return terms.every(t => h.includes(t)) || ft[p.id]; });
  return [...list].sort(SORTS[state.sort][1]);
}
function viewKey() {
  const v = state.view;
  return v.type === 'status' ? `status:${v.value}` : v.type === 'group' ? `group:${v.id}` : v.type === 'share' ? `share:${v.id}` : v.type;
}
function viewTitle() {
  const v = state.view;
  return {all: 'All papers', reading: 'Reading list', starred: 'Starred', unfiled: 'Unfiled papers', nopdf: 'Without PDF', attention: 'Needs attention'}[v.type]
    || (v.type === 'status' ? (v.value === 'reading' ? 'Reading now' : STATUS_LABEL[v.value]) : v.type === 'group' ? groupPath(v.id)
      : v.type === 'share' ? (state.shares.find(x => x.id === v.id)?.name || 'Group') : 'Papers');
}
// ⚙︎ Settings → General: Look (soft or flat) and Colour (the accent of buttons, tabs, selection)
const ACCENTS = [['green', '#b4dfc7', 'Green', '#2f7557'], ['teal', '#a6dcdc', 'Teal', '#12696d'], ['blue', '#b5d0f7', 'Blue', '#2f5cb8'], ['violet', '#cfc4f5', 'Violet', '#6249bd'],
  ['rose', '#f5bfd2', 'Rose', '#ad3562'], ['amber', '#f8d79c', 'Amber', '#945208'], ['graphite', '#c9cfd8', 'Graphite', '#464d59']];   // name, --fill and --accent of look.css
function applyLook(look, accent) {
  document.body.classList.toggle('look-glass', (look || 'glass') !== 'flat');
  const a = accent ?? state.settings?.accent;
  if (a && a !== 'green') document.body.dataset.accent = a; else delete document.body.dataset.accent;
  try {   // the tab icon follows the accent colour too
    const [, col, , deep] = ACCENTS.find(x => x[0] === (a || 'green')) || ACCENTS[0], fav = document.getElementById('fav-svg'), logo = document.querySelector('.brand .logo');
    if (fav && logo) {   // PNG (not SVG): Windows app windows and the taskbar show SVG icons as a blank page
      const svg = `<svg xmlns="http://www.w3.org/2000/svg" width="64" height="64" viewBox="0 0 512 512">${logo.innerHTML.replaceAll('var(--fill)', col).replaceAll('var(--logo-d)', deep)}</svg>`;
      const img = new Image();
      img.onload = () => { try { const c = document.createElement('canvas'); c.width = c.height = 64; c.getContext('2d').drawImage(img, 0, 0, 64, 64); fav.type = 'image/png'; fav.href = c.toDataURL('image/png'); } catch { /* keep the PNG file */ } };
      img.src = 'data:image/svg+xml,' + encodeURIComponent(svg);
    }
  } catch { /* ignore */ }
  try { localStorage.setItem('papershelf-look', JSON.stringify({look: look || 'glass', accent: a || 'green'})); } catch { /* ignore */ }
}
const treeOrder = (pid = null) => childrenOf(pid).flatMap(g => [g, ...treeOrder(g.id)]);   // labels as in the sidebar
const isDiscover = () => state.tab === 'library' && state.area === 'library' && state.mode === 'discover';
const homeView = () => ({type: state.area === 'reading' ? 'reading' : 'all'});   // the whole list of the page
function setView(view) {
  state.view = view; state.selected.clear(); state.selMode = false; state.keyword = null; state.lastIndex = null;
  renderSidebar(); renderList(); renderMode(true);
}

/* ------------------------------------------------------------------ sidebar */
/* ------------------------------------------------------------------ label colours */
const LABEL_COLORS = {red: '#e05252', coral: '#f07560', orange: '#e8833a', amber: '#d4a017', yellow: '#e3c52c', olive: '#8f9a2e',
  lime: '#84b93a', green: '#3a9d5d', mint: '#3fbf9f', teal: '#2a9d8f', cyan: '#2b9cc4', sky: '#5aaee8',
  blue: '#3f7be0', navy: '#2c4a8a', indigo: '#5b5fd6', violet: '#7d5ce0', purple: '#9256d6', magenta: '#c04fc0',
  pink: '#d65c9a', rose: '#e0708a', brown: '#9a6b4b', sand: '#c2a27a', grey: '#8a8f98', slate: '#4e5a6a'};
const lcol = c => LABEL_COLORS[c] || '';
// the same symbol for every label: grey when it has no colour, in its colour otherwise
const LABEL_SVG = {
  tag: '<path d="M2.2 2.2h5.4l6.2 6.2-5.4 5.4-6.2-6.2z" class="li-fill"/><circle cx="5.2" cy="5.2" r="1.1" class="li-dot"/>',
  link: '<path d="M6.6 9.4l2.8-2.8" class="li-line"/><path d="M7.4 4.6l1.3-1.3a2.6 2.6 0 0 1 3.7 3.7l-1.3 1.3M8.6 11.4l-1.3 1.3a2.6 2.6 0 0 1-3.7-3.7l1.3-1.3" class="li-line"/>',
  inbox: '<path d="M2.5 9.5l1.6-6h7.8l1.6 6v3.5h-11z" class="li-fill"/><path d="M2.5 9.5h3.3l.8 1.5h2.8l.8-1.5h3.3M8 4.5v3.6M6.5 6.7L8 8.2l1.5-1.5" class="li-line"/>',
  // a group: papers shared with other people
  group: '<circle cx="5.6" cy="5.4" r="2.2" class="li-fill"/><path d="M1.6 13.2c.3-2.4 1.9-3.8 4-3.8s3.7 1.4 4 3.8z" class="li-fill"/><circle cx="11" cy="6" r="1.8" class="li-line"/><path d="M10.6 9.6c1.9 0 3.4 1.2 3.8 3.6h-2.6" class="li-line"/>',
};
const labelIcon = (c, kind = 'tag') => `<span class="licon ${c && lcol(c) ? 'colored' : ''}"${c && lcol(c) ? ` style="--lc:${lcol(c)}"` : ''}><svg viewBox="0 0 16 16" aria-hidden="true">${LABEL_SVG[kind] || LABEL_SVG.tag}</svg></span>`;
const chipStyle = c => c && lcol(c) ? ` style="--lc:${lcol(c)}"` : '';
function pickColor(anchor, current, onPick) {
  document.querySelector('.color-pop')?.remove();
  const pop = document.createElement('div');
  pop.className = 'color-pop';
  pop.innerHTML = `<div class="cp-title">Label colour</div><div class="cp-grid">${Object.entries(LABEL_COLORS).map(([k, v]) =>
    `<button data-c="${k}" title="${k}" class="${k === current ? 'on' : ''}" style="background:${v}"></button>`).join('')}</div>
    <button class="cp-none ${current ? '' : 'on'}" data-c="">No colour (grey)</button>`;
  document.body.appendChild(pop);
  const r = anchor.getBoundingClientRect();
  pop.style.left = Math.min(r.left, window.innerWidth - pop.offsetWidth - 8) + 'px';
  pop.style.top = Math.min(r.bottom + 4, window.innerHeight - pop.offsetHeight - 8) + 'px';
  const close = () => { pop.remove(); document.removeEventListener('mousedown', out, true); };
  const out = e => { if (!pop.contains(e.target)) close(); };
  setTimeout(() => document.addEventListener('mousedown', out, true), 0);
  pop.addEventListener('click', e => { const b = e.target.closest('[data-c]'); if (!b) return; close(); onPick(b.dataset.c); });
}
async function setGroupColor(gid, color) {
  try { const d = await api(`/api/groups/${gid}`, {method: 'PUT', body: {color}}); const g = state.groups.find(x => x.id === gid); if (g) g.color = d.group.color; renderAll(); }
  catch (err) { toast(err.message, 'error'); }
}

function renderSidebar() {
  const P = state.papers, R = areaPapers(), reading = state.area === 'reading';
  // the reading list's sidebar has only labels and keywords: what you are reading is already on top of the list
  const main = reading ? [] : [
    ['all', 'All papers', ic('books'), P.length],
  ];
  const nAtt = reading ? 0 : R.filter(Smart.attention).length;   // retracted / corrected papers, preprints now published
  if (!reading && (nAtt || state.view.type === 'attention')) main.push(['attention', 'Needs attention', ic('alert'), nAtt]);
  const more = reading ? [] : [
    ['status:read', 'Read', ic('check'), P.filter(p => p.status === 'read').length],
    ['starred', 'Starred', ic('star'), P.filter(p => p.starred).length],
    ['status:to_read', 'To read', ic('circle'), P.filter(p => p.status === 'to_read').length],
    ['status:reading', 'Reading now', ic('half'), P.filter(p => p.status === 'reading').length],
    ['unfiled', 'Without labels', ic('tag'), P.filter(p => !p.group_ids.length).length],
    ['nopdf', 'Without PDF', ic('nofile'), P.filter(p => !p.pdf_exists).length],
  ];
  $('#nav-head').textContent = 'Library';
  $('#nav').hidden = reading;
  const key = viewKey();
  const open = state.navMore || more.some(([k]) => k === key);
  const item = ([k, label, ico, n]) => `<div class="nav-item ${key === k ? 'active' : ''}" data-view="${k}"><span class="ico">${ico}</span><span class="label">${label}</span><span class="count">${n}</span></div>`;
  $('#nav').innerHTML = main.map(item).join('')
    + (more.length ? `<div class="nav-item nav-more" data-navmore><span class="ico">${open ? '▾' : '▸'}</span><span class="label">${open ? 'Less' : 'More'}</span>${open ? '' : '<span class="count">read, starred…</span>'}</div>`
    + (open ? `<div class="nav-sub">${more.map(item).join('')}</div>` : '') : '');
  const tn = $('#scope-n'); if (tn) tn.textContent = P.filter(p => p.status !== 'read').length || '';
  // collapsible sections: Labels, and inside it Personal and Shared
  const C = state.closed || (state.closed = new Set());
    const nShared = (state.shares || []).length;
  // two separate sections: Labels (your own topics) and Groups (shared with other people)
  const secHead = (k, label, n, tip) => `<span class="sec-car">${C.has(k) ? '▸' : '▾'}</span> ${label}${C.has(k) && n ? ` <span class="sec-n">${n}</span>` : ''}`;
  const lh = $('#labels-head .sec-toggle'); lh.innerHTML = secHead('labels', 'Labels', state.groups.length); lh.title = 'Your own labels – topics, projects… Click to show / hide';
  const sh = $('#shares-head .sec-toggle'); sh.innerHTML = secHead('shared', 'Groups', nShared); sh.title = 'Groups: papers and notes you share with other people. Click to show / hide';
  $('#labels-body').hidden = C.has('labels'); $('#groups-body').hidden = C.has('shared');
  $('#tree').innerHTML = C.has('labels') ? '' : state.groups.length ? renderTree(null, 0)
    : `<div class="empty-hint">No labels yet. Click ＋ to create one, then drag papers onto it. A paper can have many labels; hover a label to add sub-labels.</div>`;
  if (typeof Shares !== 'undefined' && !C.has('shared')) Shares.renderSidebar();
  renderKeywords();
}
function renderTree(pid, depth) {
  return childrenOf(pid).map(g => {
    const kids = childrenOf(g.id); const collapsed = state.collapsed.has(g.id);
    const active = state.view.type === 'group' && state.view.id === g.id;
    return `<div class="nav-item group-item ${active ? 'active' : ''}" data-group="${g.id}" draggable="true" style="padding-left:${8 + depth * 16}px">
        <span class="caret ${kids.length ? '' : 'invisible'}" data-toggle="${g.id}">${collapsed ? '▸' : '▾'}</span>
        <span class="ico">${labelIcon(g.color, 'tag')}</span>
        <span class="label" title="${esc(groupPath(g.id))}">${esc(g.name)}</span>
        <span class="count">${groupCount(g.id)}</span>
        <span class="g-actions"><button title="Colour" data-gact="color" data-id="${g.id}">🎨</button><button title="Add sub-label" data-gact="sub" data-id="${g.id}">＋</button><button title="Rename" data-gact="rename" data-id="${g.id}">✎</button><button title="Delete label" data-gact="delete" data-id="${g.id}">🗑</button></span>
      </div>${kids.length && !collapsed ? renderTree(g.id, depth + 1) : ''}`;
  }).join('');
}
const KW_SHOW = 15;
function renderKeywords() {
  const counts = new Map();
  for (const p of filteredPapers({ignoreKeyword: true}))
    for (const k of p.keywords) {
      const key = k.toLowerCase();
      if (!counts.has(key)) counts.set(key, {label: k, n: 0});
      counts.get(key).n++;
    }
  const all = [...counts.entries()].sort((a, b) => b[1].n - a[1].n || a[0].localeCompare(b[0]));
  const head = $('#kw-head');
  if (head) head.innerHTML = `<span class="sec-toggle" data-kwtoggle><span class="sec-car">${state.kwOpen !== false ? '▾' : '▸'}</span> Keywords${all.length ? ` <span class="sec-n">${all.length}</span>` : ''}</span><button id="kw-manage" title="Rename, merge or delete keywords">✎</button>`;
  const box = $('#kwcloud');
  if (state.kwOpen === false) { box.innerHTML = ''; return; }
  if (!all.length) { box.innerHTML = '<div class="empty-hint">Keywords of the papers in this view appear here – click one to filter.</div>'; return; }
  const q = (state.kwFilter || '').toLowerCase();
  let shown = q ? all.filter(([k]) => k.includes(q)) : all;
  const total = shown.length;
  if (!state.kwAll) shown = shown.slice(0, KW_SHOW);
  else shown = shown.slice(0, 300);
  const active = state.keyword && !shown.some(([k]) => k === state.keyword) ? all.filter(([k]) => k === state.keyword) : [];
  const max = all[0][1].n;
  box.innerHTML = (all.length > KW_SHOW ? `<input class="kw-filter" id="kw-filter" type="search" placeholder="Filter ${all.length} keywords…" value="${esc(state.kwFilter || '')}">` : '')
    + [...active, ...shown].map(([key, {label, n}]) => `<button class="kw ${state.keyword === key ? 'active' : ''} ${n / max > .5 ? 'big' : ''}" data-kw="${esc(key)}">${esc(label)}<span>${n}</span></button>`).join('')
    + (total > KW_SHOW ? `<button class="linklike kw-more" data-kwall>${state.kwAll ? 'Show fewer' : `Show all ${total}`}</button>` : '')
    + (q && !total ? '<div class="empty-hint">No keyword matches.</div>' : '');
}

/* ------------------------------------------------------------------ list */
function shortAuthors(p) {
  const a = p.authors.filter(x => x.family);
  if (!a.length) return '';
  if (a.length === 1) return a[0].family;
  if (a.length === 2) return `${a[0].family} & ${a[1].family}`;
  return `${a[0].family} et al.`;
}
function pdfButton(p) {
  if (p.pdf_exists) return `<span class="pdf-wrap"><button class="pdf-btn has" data-pdfq title="Open the PDF">${ic('file')}PDF</button><button class="pdf-del" data-pdfdel title="Delete this PDF (moved to the Trash) – the paper, its notes and highlights stay">✕</button></span>`;
  if (!(p.doi || p.url || p.arxiv_id)) return '';
  return `<button class="pdf-btn get" data-pdfq title="Get the PDF: looks for a free copy and opens it; if there is none, opens the article page (log in with your university there – the downloaded PDF is attached automatically)">${ic('download')}PDF</button>`;
}
async function quickPdf(id, btn) {
  const p = paperById(id); if (!p) return;
  const startReading = () => { if (p.status === 'to_read' && state.area === 'reading') savePaper(id, {status: 'reading'}, {rerender: false}); };
  if (p.pdf_exists) { startReading(); Reader.open(id); return; }
  setBusy(btn, true, 'PDF');
  const t = toast('Looking for a free PDF…', 'info', 0);
  try {
    const d = await api(`/api/papers/${id}/pdf`, {method: 'POST'});
    upsertPaper(d.paper); t.close(); renderAll();
    toast(`PDF found via ${d.pdf.source} and saved.`, 'ok');
    startReading(); Reader.open(id);
  } catch (err) {
    t.close(); setBusy(btn, false);
    if (err.data?.paper) { upsertPaper(err.data.paper); renderAll(); }
    if (p.doi || p.url) openForLogin(id); else showPdfFail(id, err);
  }
}
let rowHide = null, rowHideS = null;  // while drawing a label's section, the chips of that section's labels are left out of its rows
function rowHtml(p) {
  const sel = state.selected.has(p.id);
  const chips = !state.details ? '' : p.keywords.slice(0, 5).map(k => `<span class="chip" data-kw="${esc(k.toLowerCase())}">${esc(k)}</span>`).join('');
  const meta = [shortAuthors(p), p.journal, p.year].filter(Boolean).map(esc).join(' · ');
  const groups = p.group_ids.filter(g => !(state.view.type === 'group' && g === state.view.id) && !(rowHide && [...rowHide].some(h => descendants(g).has(h))))
    .map(g => { const G = state.groups.find(x => x.id === g); return `<span class="gchip ${G?.color ? 'colored' : ''}"${chipStyle(G?.color)} data-goto="${g}" title="${esc(groupPath(g))}">${labelIcon(G?.color, 'tag')}${esc(G?.name || '')}</span>`; }).join('')
    + (p.share_ids || []).filter(sid => !(state.view.type === 'share' && sid === state.view.id) && !(rowHideS && rowHideS.has(sid)))
      .map(sid => { const sh = (state.shares || []).find(x => x.id === sid); return sh ? `<span class="schip ${sh.color ? 'colored' : ''}"${chipStyle(sh.color)} data-goto-share="${esc(sid)}" title="Group: ${esc(sh.name)}${sh.role === 'member' ? '' : ' (you read it)'}">${labelIcon(sh.color, 'group')}${esc(sh.name)}</span>` : ''; }).join('');
  // papers being read are marked in the app's green – or in the colour of their label
  const rc = p.status === 'reading' && !rowHide && !rowHideS ? p.group_ids.map(g => lcol(state.groups.find(x => x.id === g)?.color)).find(Boolean) : '';
  return `<div class="row ${sel ? 'selected' : ''} ${state.openId === p.id ? 'open' : ''} ${p.status === 'reading' ? 'is-reading' : ''}" data-id="${p.id}" draggable="true"${rc ? ` style="--rc:${rc}"` : ''}>
    <input type="checkbox" class="sel" ${sel ? 'checked' : ''} aria-label="Select">
    <button class="star ${p.starred ? 'on' : ''}" title="${p.starred ? 'Unstar' : 'Star'}">${p.starred ? '★' : '☆'}</button>
    <div><div class="row-title">${esc(p.title || 'Untitled')}${Smart.badges(p)}</div>${meta ? `<div class="row-meta">${meta}</div>` : ''}${Smart.progress(p)}${ftSnippet(p)}${chips || groups ? `<div class="row-chips">${groups}${chips}</div>` : ''}</div>
    <div class="row-side">${state.area === 'reading' ? '' : `<span class="pill s-${p.status}">${STATUS_LABEL[p.status] || ''}</span>`}<div class="row-acts">${citeBtn(p.id)}${state.area === 'reading' ? `<button class="done-btn" data-done title="Mark as read – it leaves the reading list (it stays in the Library)">✓ Read</button>` : ''}${p.annotation_count ? `<span class="hl-badge" title="${p.annotation_count} highlight(s)">🖍 ${p.annotation_count}</span>` : ''}${Notes.badge(p)}${pdfButton(p)}</div></div>
  </div>`;
}
function emptyHtml() {
  if (state.area === 'reading' && state.papers.length && !state.search && !state.keyword) return `<div class="empty"><div class="big">📖</div><h2>Nothing to read here</h2>
    <div>Papers you add are <b>To read</b> and appear here; when you mark them <b>Read</b> they stay in the <button class="linklike" data-goto-library>Library</button>.</div></div>`;
  if (!state.papers.length) return `<div class="empty"><div class="big">📄</div><h2>Your shelf is empty</h2>
    <div>Paste something in the <button class="linklike" data-focus-add>＋ Add a paper</button> box (top left) and press Enter. It understands:</div>
    <ul><li>DOIs – <code>10.1038/s41586-020-2649-2</code></li><li>arXiv links or IDs – <code>2106.09685</code></li>
    <li>publisher, PubMed or Google Scholar result links</li><li>a paper title, or a whole reference you copied</li></ul>
    <div style="margin-top:14px">You can also drop PDF files onto this window, or add the browser button from ⚙︎ Settings.</div>
    <div style="margin-top:18px"><button class="btn" data-help="start">📘 New here? Read the quick guide</button></div></div>`;
  if (state.search && state.search.length > 2) return `<div class="empty"><div class="big">🔍</div><h2>Not in your library</h2><div>No paper here matches “${esc(truncate(state.search, 90))}”.</div>
    <div style="margin-top:14px"><button class="btn primary" data-online-search>🔎 Search online and add it</button></div></div>`;
  return `<div class="empty"><div class="big">🔍</div><h2>Nothing here</h2><div>No papers match this view${state.search || state.keyword ? ' and filter' : ''}.</div></div>`;
}
function renderList() {
  const list = filteredPapers();
  state.visible = list.map(p => p.id);
  // the switch All papers | Reading list is the title; a name only appears when a label, group or list is selected
  $('#view-title').innerHTML = state.view.type === homeView().type ? ''
    : esc(viewTitle()) + ` <button class="view-clear" data-view-clear title="Back to ${state.area === 'reading' ? 'the reading list' : 'all papers'}">×</button>`;
  const total = filteredPapers({ignoreKeyword: true}).length;
  $('#view-sub').textContent = state.view.type === 'group' && state.includeSub && childrenOf(state.view.id).length
    ? 'Showing papers with this label and its sub-labels' : '';
  if (state.view.type === 'share' && typeof Shares !== 'undefined') $('#view-sub').innerHTML = Shares.viewSub(state.view.id);
  else if (state.area === 'reading' && state.view.type !== homeView().type) $('#view-sub').innerHTML = `In your reading list · <button class="linklike" data-goto-library>all papers</button>`;
  const chips = [];
  if (state.keyword) {
    const label = list[0]?.keywords.find(k => k.toLowerCase() === state.keyword) || state.keyword;
    chips.push(`<span class="fchip"><span class="fc-t">Keyword: ${esc(label)}</span> <button data-clear="kw" title="Clear">×</button></span>
      <button class="btn small" id="kw-to-group" title="Create a label for these papers">Make label from keyword</button>`);
  }
  if (state.search) {
    const fs = state.ftStatus, nft = Object.keys(state.ftQuery === state.search ? state.ftHits || {} : {}).length;
    chips.push(`<span class="fchip"><span class="fc-t" title="${esc(state.search)}">Search: ${esc(state.search)}</span> <button data-clear="search" title="Clear">×</button></span>`
      + (state.area === 'reading' ? `<button class="linklike small" data-goto-library title="Search all your papers, read ones included">search the whole library</button>` : '')
      + (fs && fs.with_pdf ? `<span class="muted small" title="The text of your PDFs is searched too (indexed on this computer)">📄 ${nft ? `${nft} found inside PDFs · ` : ''}searching the text of ${fs.indexed} of ${fs.with_pdf} PDFs${fs.indexed < fs.with_pdf - fs.unreadable ? ' (indexing…)' : ''}</span>` : ''));
  }
  $('#filters').innerHTML = chips.join('');

  const n = state.selected.size;
  $('#count-label').textContent = n ? `${n} selected` : `${list.length} paper${list.length === 1 ? '' : 's'}${list.length !== total ? ` (of ${total})` : ''}`;
  const all = $('#select-all');
  all.checked = state.selMode || n > 0;       // the square is "choose papers": boxes appear, none is ticked yet
  all.indeterminate = false;
  $('#sel-tools').hidden = !(state.selMode || n > 0);
  $('#sel-all-btn').hidden = list.length > 0 && list.every(p => state.selected.has(p.id));
  $('#sel-none-btn').hidden = n === 0;
  $('#bulk').classList.toggle('show', n > 0);
  $('#bulk-remove').style.display = state.view.type === 'group' || state.view.type === 'share' ? '' : 'none';
  $('#bulk-remove').textContent = 'Remove this label';
  $('#bulk-delpdf').style.display = [...state.selected].some(id => paperById(id)?.pdf_exists) ? '' : 'none';
  if (typeof Shares !== 'undefined') $('#bulk-share').innerHTML = Shares.bulkOptions();
  $('#bulk-group').innerHTML = `<option value="">Add label…</option>${groupOptions()}<option value="__new">＋ New label…</option>`;
  $('#incl-sub-wrap').style.display = state.view.type === 'group' && childrenOf(state.view.id).length ? '' : 'none';
  $('#incl-sub').checked = state.includeSub;
  const L = $('#list');
  L.classList.toggle('with-checks', state.settings.list_checkboxes === '1' || n > 0 || state.selMode);  // boxes appear while you select
  $('#list-toolbar').classList.toggle('has-sel', state.settings.list_checkboxes === '1' || n > 0 || state.selMode);
  $('#list-toolbar').classList.toggle('selecting', n > 0);
  L.classList.toggle('details', !!state.details);
  $('#details-toggle').checked = !!state.details;
  const grouped = (state.arrange || {})[state.area] === 'groups';
  $('#arr-sel').value = grouped ? (state.grpMode || 'each') : 'list';
  if (isDiscover()) {   // Discover is its own page: suggestions for the whole library, or for the label chosen on the left
    const g = state.view.type === 'group';
    $('#view-title').innerHTML = `Discover${g ? ` <span class="vt-scope">· ${esc(groupPath(state.view.id))}</span> <button class="view-clear" data-view-clear title="Suggestions for the whole library">×</button>` : ''}`;
    $('#view-sub').innerHTML = g ? 'Papers related to this label that you don\'t have yet' : 'Papers related to your library that you don\'t have yet – choose a label on the left to focus on one topic';
  }
  if (state.view.type === 'attention' && list.length) $('#view-sub').innerHTML = 'Retracted or corrected papers, and preprints now published in a journal – open a paper to see the details';
  Smart.gapsHint();
  const stale = state.area === 'reading' && ['reading', 'status'].includes(state.view.type) ? Smart.staleBanner() : '';
  if (grouped && list.length) { L.innerHTML = stale + groupedHtml(list); return; }
  if (state.area === 'reading' && list.length) {
    const now = list.filter(p => p.status === 'reading'), next = list.filter(p => p.status !== 'reading');
    state.visible = now.concat(next).map(p => p.id);
    const head = (t, n, tip) => `<div class="list-sec" title="${tip}">${t} <span>${n}</span></div>`;
    L.innerHTML = stale + (now.length ? head('📖 Reading now', now.length, 'Papers you are reading – open a PDF from the list and it moves here') + now.map(rowHtml).join('') : '')
      + (next.length ? (now.length ? head('To read', next.length, 'Papers waiting to be read') : '') + next.map(rowHtml).join('') : '');
  } else L.innerHTML = list.length ? list.map(rowHtml).join('') : emptyHtml();
}

/* ------------------------------------------------------------------ grouped by label */
// Papers grouped by their labels. A paper with several labels either appears under each of them
// (its other labels show as chips) or, with "combinations", once, under the exact set of its labels.
// Inside a label, the groups are its sub-labels. Reading-now papers come first in every group.
function groupedHtml(list) {
  const readingFirst = arr => state.area === 'reading' ? arr.filter(p => p.status === 'reading').concat(arr.filter(p => p.status !== 'reading')) : arr;
  const order = [], seen = new Set();
  const push = arr => arr.forEach(p => { if (!seen.has(p.id)) { seen.add(p.id); order.push(p.id); } });
  const C = state.grpClosed || (state.grpClosed = new Set());
  const NOCOL = 'var(--faint)';
  const gcol = g => {  // a sub-label without its own colour takes its parent's
    let x = state.groups.find(y => y.id === g), guard = 0;
    while (x && guard++ < 20) { if (lcol(x.color)) return lcol(x.color); x = state.groups.find(y => y.id === x.parent_id); }
    return NOCOL;
  };
  const scol = sid => lcol((state.shares || []).find(x => x.id === sid)?.color) || NOCOL;
  const stripe = cols => cols.length <= 1 ? (cols[0] || NOCOL) : `linear-gradient(to bottom, ${cols.map((c, i) => `${c} ${i * 100 / cols.length}% ${(i + 1) * 100 / cols.length}%`).join(', ')})`;
  const nRead = arr => arr.filter(p => p.status === 'reading').length;
  const section = (key, title, icon, arr, {depth = 0, sub = '', inner = '', count = null, cols = [], rd = 0, fixed = false} = {}) => {
    if (!arr.length && !inner) return '';
    const closed = C.has(key), n = count ?? arr.length;
    const body = closed ? '' : (arr.length ? `<div class="grp-rows">${readingFirst(arr).map(p => rowHtml(p)).join('')}</div>` : '') + inner;
    return `<div class="grp ${closed ? 'closed' : ''} ${depth ? 'nested' : ''}" style="--gc:${cols[0] || NOCOL};--stripe:${stripe(cols)};--rc:${cols[0] && cols[0] !== NOCOL ? cols[0] : 'var(--accent)'}"><div class="grp-head" data-grp="${esc(key)}" ${fixed ? 'title="Click to fold"' : 'draggable="true" title="Click to fold · drag to move this group"'}><span class="grp-car">${closed ? '▸' : '▾'}</span>${icon}<span class="grp-name">${title}</span><span class="grp-n">${n}</span>${rd ? `<span class="grp-rd" title="Papers you are reading in this group">📖 ${rd} reading</span>` : ''}${sub ? `<span class="grp-sub">${sub}</span>` : ''}</div>${body}</div>`;
  };
  // your own order (dragging a group's title) first, then the natural one
  const R = state.grpRank || (state.grpRank = {});
  const def = it => 1e6 + (it.rd ? 0 : 1e5) + it.i;  // groups with papers you are reading come first
  const ranked = items => items.map((it, i) => ({...it, i})).sort((a, b) => (R[a.key] ?? def(a)) - (R[b.key] ?? def(b))).map(it => it.html).join('');
  const scope = state.view.type === 'group' ? state.view.id : null;  // inside a label: its sub-labels
  // shared labels are groups too, except when you are already looking at one label
  const withShares = !['group', 'share'].includes(state.view.type) && (state.shares || []).length;
  const shareName = sid => (state.shares || []).find(x => x.id === sid)?.name || 'Group';
  const shareIcon = sid => { const x = (state.shares || []).find(y => y.id === sid); return labelIcon(x?.color, x?.role === 'member' ? 'link' : 'inbox'); };
  const shareIds = p => withShares ? (p.share_ids || []).filter(sid => (state.shares || []).some(x => x.id === sid)) : [];
  let html = '';
  if (state.grpMode === 'first' || state.grpMode === 'authors') {
    // by author, A–Z (the bar above says how); with all the authors, the ones of a single paper would be hundreds of groups: their papers are together at the end
    const all = Entry.people(list, state.grpMode === 'first' ? 'first' : 'all'), show = state.grpMode === 'first' ? all : all.filter(x => x.papers.length > 1), inOne = new Set(show.flatMap(x => x.papers));
    const icon = ic('user');
    for (const x of show) { push(readingFirst(x.papers)); html += section('a:' + x.key, esc(x.name), icon, x.papers, {rd: nRead(x.papers), fixed: true}); }
    const rest = list.filter(p => !inOne.has(p)), named = rest.filter(p => p.authors.some(a => a.family)), none = rest.filter(p => !named.includes(p));
    push(readingFirst(named)); html += section('a:rest', 'Authors with one paper', icon, named, {rd: nRead(named), fixed: true});
    push(readingFirst(none)); html += section('a:none', 'Without authors', icon, none, {rd: nRead(none), fixed: true});
  } else if (state.grpMode === 'combo') {
    // each paper once, under the exact combination of its labels (personal + shared)
    const allowed = scope ? descendants(scope) : null;
    const buckets = new Map();
    for (const p of list) {
      const gs = p.group_ids.filter(g => (!allowed || allowed.has(g)) && g !== scope).sort((a, b) => groupPath(a).localeCompare(groupPath(b)));
      const ss = shareIds(p).sort((a, b) => shareName(a).localeCompare(shareName(b)));
      const k = gs.join(',') + '|' + ss.join(',');
      if (!buckets.has(k)) buckets.set(k, {gs, ss, papers: []});
      buckets.get(k).papers.push(p);
    }
    const keys = [...buckets.keys()].sort((a, b) => (a === '|') - (b === '|') || buckets.get(b).papers.length - buckets.get(a).papers.length);
    const items = [];
    for (const k of keys) {
      const {gs, ss, papers} = buckets.get(k); push(papers);
      // a label and its own sub-label read as one: "Thesis › Methods"
      const shown = gs.filter(g => !gs.some(o => o !== g && descendants(g).has(o)));
      const parts = shown.map(g => `<span class="grp-part">${labelIcon(state.groups.find(x => x.id === g)?.color, 'tag')}${esc(groupPath(g))}</span>`)
        .concat(ss.map(sid => `<span class="grp-part">${shareIcon(sid)}${esc(shareName(sid))}</span>`));
      const title = parts.length ? parts.join('<span class="grp-plus">+</span>') : esc(scope ? `Only “${state.groups.find(x => x.id === scope)?.name || ''}”` : 'Without labels');
      rowHide = new Set(gs); rowHideS = new Set(ss);
      const key = 'c:' + (scope || '') + ':' + k;
      const rd = nRead(papers);
      items.push({key, rd, html: section(key, title, '', papers, {cols: shown.map(gcol).concat(ss.map(scol)), rd})});
    }
    html = ranked(items);
  } else {
    const drawItems = (pid, depth) => childrenOf(pid).map(g => {
      const ids = descendants(g.id);
      const all = list.filter(p => p.group_ids.some(x => ids.has(x)));
      if (!all.length) return null;
      const kids = childrenOf(g.id);
      const direct = kids.length ? all.filter(p => !p.group_ids.some(x => x !== g.id && ids.has(x))) : all;
      rowHide = new Set([g.id]); rowHideS = null; push(direct);
      const inner = kids.length ? ranked(drawItems(g.id, depth + 1)) : '';
      rowHide = new Set([g.id]); rowHideS = null;
      const multi = all.filter(p => p.group_ids.some(x => !ids.has(x)) || shareIds(p).length).length;
      const rd = nRead(all);
      return {key: 'g:' + g.id, rd, html: section('g:' + g.id, esc(g.name), labelIcon(g.color, 'tag'), direct, {depth, inner, count: all.length, cols: [gcol(g.id)], rd,
        sub: [kids.length ? 'with its sub-labels' : '', multi ? `${multi} also in other labels` : ''].filter(Boolean).join(' · ')})};
    }).filter(Boolean);
    const items = drawItems(scope, 0);
    if (withShares) for (const x of [...state.shares].sort((a, b) => a.name.localeCompare(b.name))) {
      const arr = list.filter(p => (p.share_ids || []).includes(x.id)); if (!arr.length) continue;
      rowHide = null; rowHideS = new Set([x.id]); push(arr);
      const multi = arr.filter(p => p.group_ids.length || shareIds(p).length > 1).length;
      items.push({key: 's:' + x.id, rd: nRead(arr), html: section('s:' + x.id, esc(x.name), shareIcon(x.id), arr, {cols: [scol(x.id)], rd: nRead(arr), sub: ['group', multi ? `${multi} also in other labels` : ''].filter(Boolean).join(' · ')})});
    }
    const scopeIds = scope ? descendants(scope) : null;
    const none = list.filter(p => scope ? !p.group_ids.some(x => x !== scope && scopeIds.has(x)) : !p.group_ids.length && !shareIds(p).length);
    rowHide = scope ? new Set([scope]) : null; rowHideS = null; push(none);
    const nk = 'g:none:' + (scope || '');
    const nh = section(nk, esc(scope ? `Only “${state.groups.find(x => x.id === scope)?.name || ''}”` : 'Without labels'), '', none, {rd: nRead(none)});
    if (nh) items.push({key: nk, rd: nRead(none), html: nh});
    html = ranked(items);
  }
  rowHide = null; rowHideS = null;
  state.visible = order; const byAu = ['first', 'authors'].includes(state.grpMode);
  return `<div class="grp-bar muted small">${list.length} paper${list.length === 1 ? '' : 's'} ${byAu ? (state.grpMode === 'first' ? 'by first author' : 'by author – a paper appears under each author who has more than one') : state.grpMode === 'combo' ? 'in groups of labels – each paper once' : 'in labels – a paper with several labels appears in each'} · <button class="linklike" data-grp-all="close">fold all</button> · <button class="linklike" data-grp-all="open">unfold all</button>${byAu ? '' : " · drag a group's title to move it"}${!byAu && Object.keys(state.grpRank || {}).length ? ' · <button class="linklike" data-grp-reset>reset order</button>' : ''}</div>` + html;
}

/* ------------------------------------------------------------------ detail */
// "Family, Given" per line is the safe form, but a whole list on one line is understood too:
// "Rossi M, Bianchi L" · "Rossi, M., Bianchi, L." · "Marco Rossi and Luca Bianchi" · "Rossi M; Bianchi L"
function parseAuthors(text) {
  const initials = t => /^(?:[A-Z]\.?-?){1,4}$/.test(t.replace(/\s+/g, ''));      // "M", "M.", "J.K.", "JK"
  const one = s => {
    s = s.trim().replace(/\.$/, '');
    if (s.includes(',')) { const i = s.indexOf(','); return {family: s.slice(0, i).trim(), given: s.slice(i + 1).trim()}; }
    const p = s.split(/\s+/);
    if (p.length === 1) return {family: p[0], given: ''};
    if (p.length > 1 && initials(p[p.length - 1]) && !initials(p[0])) return {family: p.slice(0, -1).join(' '), given: p[p.length - 1]};   // "Rossi M"
    return {family: p.pop(), given: p.join(' ')};                                                                                 // "Marco Rossi"
  };
  const out = [];
  for (const chunk of text.split(/\n|;|\s+&\s+|\s+and\s+|\s+e\s+(?=[A-Z])/)) {
    const c = chunk.trim(); if (!c) continue;
    const parts = c.split(',').map(x => x.trim()).filter(Boolean);
    if (parts.length <= 1) { out.push(one(c)); continue; }
    if (parts.length === 2 && !(/\s/.test(parts[0]) && /\s/.test(parts[1]))) { out.push(one(c)); continue; }   // "Rossi, Marco" (but not "Rossi M, Bianchi L")
    if (parts.length > 2 && parts.length % 2 === 0 && (parts.filter((_, i) => i % 2).every(initials) || parts.every(x => !/\s/.test(x)))) {              // "Rossi, M., Bianchi, L."
      for (let i = 0; i < parts.length; i += 2) out.push({family: parts[i], given: parts[i + 1].replace(/\.$/, '')});
    } else parts.forEach(x => out.push(one(x)));                                              // "Rossi M, Bianchi L"
  }
  return out.filter(a => a.family);
}
function groupChecks(p, pid = null, depth = 0) {
  return childrenOf(pid).map(g => `<label style="padding-left:${depth * 18}px"><input type="checkbox" data-gcheck="${g.id}" ${p.group_ids.includes(g.id) ? 'checked' : ''}> ${labelIcon(g.color, 'tag')} ${esc(g.name)}</label>` + groupChecks(p, g.id, depth + 1)).join('');
}
function linkFor(p) { return p.doi ? `https://doi.org/${p.doi}` : p.url; }

const inDetail = () => $('#detail-body').contains(document.activeElement) && /INPUT|TEXTAREA|SELECT/.test(document.activeElement.tagName);      // a field is being written
let pressIn = false, drawLater = false;      // the mouse is pressed inside the details: they are drawn again after the click, not under it
let saves = 0, saveQ = Promise.resolve();
function openDetail(id) {
  if (!paperById(id)) return;
  state.openId = id;
  renderDetail();
  $('#detail').classList.add('open'); document.body.classList.add('detail-open');
  $$('.row').forEach(r => r.classList.toggle('open', +r.dataset.id === id));
}
function closeDetail() {
  state.openId = null; delete $('#detail-body').dataset.paper;
  $('#detail').classList.remove('open'); document.body.classList.remove('detail-open', 'ref-open');
  $$('.row.open').forEach(r => r.classList.remove('open'));
}
function renderDetail() {
  const p = paperById(state.openId);
  if (!p) { closeDetail(); return; }
  const link = linkFor(p);
  const authorsText = p.authors.map(a => a.given ? `${a.family}, ${a.given}` : a.family).join('\n');
  const box = $('#detail-body'), same = box.dataset.paper === String(p.id);
  // drawn again while it is being changed: what is written and not saved yet stays (a name without its surname, a list just pasted, the field with the cursor)
  const names = L => JSON.stringify(L.filter(a => a.family).map(a => [a.given || '', a.family])), n = same ? $$('#au-rows .au-row').length : 0;
  const rows = same && (n > Math.max(1, p.authors.length) || readAuthors().some(a => !a.family)) && names(readAuthors()) === names(p.authors) ? $('#au-rows') : null;
  const kept = same ? ['#au-paste', '#kw-input'].map(s => [s, $(s)?.value]).filter(x => x[1]) : [];
  const act = same && inDetail() && document.activeElement.dataset.f && document.activeElement.tagName !== 'SELECT' ? document.activeElement : null, cur = act && {f: act.dataset.f, v: act.value, a: act.selectionStart, b: act.selectionEnd};
  box.innerHTML = detailHead(p) + detailRest(p, link, authorsText); box.dataset.paper = p.id;
  if (rows) $('#au-rows').replaceWith(rows);
  kept.forEach(([s, v]) => { $(s).value = v; if (s === '#au-paste') $('.au-bulk').open = true; });
  if (cur) { const x = $(`[data-f="${cur.f}"]`, box); if (x) { x.focus({preventScroll: true}); if (x.value !== cur.v) document.execCommand('selectAll'), document.execCommand('insertText', false, cur.v); try { x.setSelectionRange(cur.a, cur.b); } catch (e) { /* not a text */ } } }
  $('#d-edit').addEventListener('toggle', e => { state.editOpen = e.target.open; });
  loadCitation(p.id);
  Smart.labelSuggestions(p);
}
function detailHead(p) {
  const meta = [p.journal, p.year, TYPE_LABEL[p.type] && p.type !== 'article' ? TYPE_LABEL[p.type] : ''].filter(Boolean).map(esc).join(' · ');
  const authorsLine = p.authors.length ? esc(p.authors.slice(0, 6).map(a => `${a.given ? a.given.split(/[\s.-]+/).filter(Boolean).map(x => x[0] + '.').join(' ') + ' ' : ''}${a.family}`).join(', ')) + (p.authors.length > 6 ? ` <span class="muted">+${p.authors.length - 6} more</span>` : '') : '<span class="muted">No authors</span>';
  return `
    <div class="d-head">
      <h2 class="d-title">${esc(p.title || 'Untitled')}</h2>
      <div class="d-authors">${authorsLine}</div>
      ${meta ? `<div class="d-meta">${meta}${p.doi ? ` · <a href="https://doi.org/${esc(p.doi)}" target="_blank" rel="noopener">${esc(p.doi)}</a>` : ''}</div>` : ''}
    </div>`;
}
// the authors of a paper as rows (given name, surname): nobody has to guess where a name ends
const authorRow = (a = {}) => `<div class="au-row">${Drag.grip('Drag to change the order')}<input class="input" data-au="given" placeholder="First name(s) or initials" value="${esc(a.given || '')}" maxlength="120" autocomplete="off">
  <input class="input" data-au="family" placeholder="Surname" value="${esc(a.family || '')}" maxlength="120" autocomplete="off">
  <button class="btn small au-b" data-audel type="button" title="Remove this author" aria-label="Remove this author">${ic('trash')}</button></div>`;
const authorRows = list => (list && list.length ? list : [{}]).map(authorRow).join('');
const readAuthors = () => $$('#au-rows .au-row').map(r => ({given: r.querySelector('[data-au=given]').value.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim(), family: r.querySelector('[data-au=family]').value.replace(/[,;]+/g, ' ').replace(/\s+/g, ' ').trim()})).filter(a => a.family || a.given);
function detailRest(p, link, authorsText) {
  return `${Smart.detailBanners(p)}
    <div class="d-actions">
      ${citeBtn(p.id, 'btn')}${p.pdf_exists
        ? `<button class="btn primary" data-act="read">📖 Read &amp; highlight</button><button class="btn" data-act="openapp" title="Open in Preview / your default PDF app">Open in app</button><button class="btn" data-act="reveal">${finderLabel()}</button>`
        : `<button class="btn primary" data-act="findpdf">⬇ Find &amp; download PDF</button>`}
      <button class="btn" data-act="attach">📎 ${p.pdf_exists ? 'Replace' : 'Attach'} PDF…</button>
      ${p.pdf_exists ? '<button class="btn danger-soft" data-act="delpdf" title="Move the PDF file to the Trash – the paper, its notes and highlights stay">🗑 Delete PDF</button>' : ''}
      ${link ? `<a class="btn" href="${esc(link)}" target="_blank" rel="noopener">🔗 Article page</a>` : ''}
      <button class="btn" data-act="copy">❝ Copy citation</button>
    </div>
    ${!p.pdf_exists && (p.doi || p.url) ? `<div class="lib-btns"><button class="btn small" data-act="institution" title="Opens the article on the publisher's site: use its “Access through your institution” / “Log in via your university” option, then download the PDF – it is attached automatically">🔐 Open article &amp; log in with my university</button>${(state.settings.proxies || []).map(x => `<button class="btn small" data-act="viaproxy" data-proxy="${esc(x.id)}" title="Open the article through ${esc(x.name)}, then download the PDF: it is attached automatically">🏛 Via ${esc(x.name)}</button>`).join('')}</div>` : ''}
    <div class="d-status-row"><div class="seg">${Object.keys(STATUS_LABEL).map(s => `<button data-status="${s}" class="${p.status === s ? 'on' : ''}">${STATUS_LABEL[s]}</button>`).join('')}</div>
      <button class="btn star-btn ${p.starred ? 'on' : ''}" data-act="star" title="${p.starred ? 'Starred – click to unstar' : 'Star this paper'}">${p.starred ? '★ Starred' : '☆ Star'}</button></div>
    ${Notes.detailField(p)}
    <div class="fld"><span>Labels</span><div class="group-checks">${state.groups.length ? groupChecks(p) : '<span class="muted">No labels yet – create one with ＋ next to Labels in the sidebar.</span>'}</div><div class="lsugg" id="lsugg"></div></div>
    ${typeof Shares !== 'undefined' ? Shares.detailField(p) : ''}
    ${p.annotation_count ? `<div class="fld"><span>Highlights</span><div class="hl-summary">🖍 ${p.annotation_count} highlight${p.annotation_count > 1 ? 's' : ''} in the PDF · <button class="linklike" data-act="read">open reader</button> · <button class="linklike" data-act="hl-notes">copy them into a note</button></div></div>` : ''}
    ${Abstracts.field(p)}
    <div class="fld"><span>Keywords</span><div class="kw-edit">${p.keywords.map((k, i) => `<span class="chip">${esc(k)}<button data-kwdel="${i}" title="Remove">×</button></span>`).join('')}<input id="kw-input" placeholder="Add keyword + Enter"></div></div>
    <div class="fld"><span class="fld-row">Reference <select id="cite-style" title="Citation style (also used for exports)">${state.styles.map(s => `<option value="${s.id}" ${s.id === state.settings.default_style ? 'selected' : ''}>${esc(s.name)}</option>`).join('')}</select></span><div class="cite-box" id="cite-box"><span class="muted">…</span></div></div>
    ${citationSection(p)}
    <details class="fld d-sec" id="d-edit" ${state.editOpen ? 'open' : ''}><summary>✎ Edit details <span class="muted small">title, authors, type, DOI…</span></summary>
    <label class="fld"><span>Title</span><textarea data-f="title" rows="2">${esc(p.title)}</textarea></label>
    <div class="fld" id="au-fld"><span>Authors <em>– one person per row: first name(s) or initials, then surname. The first row is the first author.</em></span>
      <div id="au-rows">${authorRows(p.authors)}</div>
      <div class="au-acts"><button class="btn small" id="au-add" type="button">${ic('plus')}Add author</button>
        <details class="au-bulk"><summary class="muted small">Paste a list instead</summary><textarea id="au-paste" rows="3" placeholder="Rossi M, Bianchi L, Verdi G&#10;or: Marco Rossi and Luca Bianchi"></textarea><button class="btn small" id="au-paste-go" type="button">Add these authors</button></details></div></div>
    <div class="grid3">
      <label class="fld"><span>Year</span><input data-f="year" inputmode="numeric" value="${esc(p.year ?? '')}"></label>
      <label class="fld span2"><span>Type</span><select data-f="type">${Object.entries(TYPE_LABEL).map(([k, v]) => `<option value="${k}" ${p.type === k ? 'selected' : ''}>${v}</option>`).join('')}</select></label>
    </div>
    <div id="en-fields">${Entry.fields(p)}</div>
    </details>
    <div class="d-foot"><div class="d-foot-btns"><button class="btn small" data-act="refresh">↻ Update metadata</button><button class="btn small danger" data-act="delete">Delete paper</button></div>
      Added ${esc(new Date(p.added_at).toLocaleString())}${p.read_at ? ` · read ${esc(new Date(p.read_at).toLocaleDateString())}` : ''}${Smart.footNote(p)}${p.pdf_exists ? `<br>PDF: ${esc(p.pdf_path)} · <button class="linklike" data-act="detach">unlink PDF</button>` : ''}</div>`;
}
async function loadCitation(id) {
  try {
    const c = await api(`/api/papers/${id}/cite?style=${encodeURIComponent(state.settings.default_style || 'apa')}`);
    if (state.openId === id && $('#cite-box')) $('#cite-box').innerHTML = c.html;
  } catch (e) { /* ignore */ }
}
let savedTimer = null;
function flashSaved() {
  $('#saved').classList.add('show');
  clearTimeout(savedTimer); savedTimer = setTimeout(() => $('#saved').classList.remove('show'), 1400);
}
// one after the other, so that an older answer never comes after a newer one
function savePaper(id, changes, opts) { saves++; return saveQ = saveQ.then(() => savePaperNow(id, changes, opts)); }
async function savePaperNow(id, changes, {rerender = true} = {}) {
  try {
    const d = await api(`/api/papers/${id}`, {method: 'PUT', body: changes});
    saves++; upsertPaper(d.paper); renderSidebar(); renderList(); Abstracts.watch();
    if (state.openId === id) { if (rerender) renderDetail(); else { loadCitation(id); const h = $('#detail-body .d-head'); if (h) h.outerHTML = detailHead(d.paper); } flashSaved(); }
    return d.paper;
  } catch (err) { toast(err.message, 'error'); return null; }
}

/* ------------------------------------------------------------------ actions */
async function addOne(text, {downloadPdf = false} = {}) {
  return api('/api/papers', {method: 'POST', body: {input: text, group_id: currentGroupId(), download_pdf: downloadPdf}});
}
async function findPdf(id) {
  const t = toast('Looking for a freely available PDF…', 'info', 0);
  try {
    const d = await api(`/api/papers/${id}/pdf`, {method: 'POST'});
    upsertPaper(d.paper); renderAll(); t.close();
    toast(`PDF saved (found via ${d.pdf.source}).`, 'ok');
  } catch (err) {
    t.close();
    if (err.data?.paper) { upsertPaper(err.data.paper); renderAll(); }
    showPdfFail(id, err);
  }
}
function showPdfFail(id, err) {
  const tried = err.data?.tried || [];
  const landing = err.data?.landing;
  const m = modal(`<h3>No free PDF found <button class="help-q" data-help="pdfs" title="Explain this">?</button></h3><p class="muted">${esc(err.message)}</p>
    ${tried.length ? `<div class="section-label">Places checked</div><ul class="tried">${tried.map(t => `<li><b>${esc(t.source)}</b> – ${esc(t.error)}</li>`).join('')}</ul>` : ''}
    <div class="modal-actions"><button class="btn" data-close>Close</button>
      ${landing ? `<a class="btn" href="${esc(landing)}" target="_blank" rel="noopener">🔗 Open article page</a>` : ''}
      <button class="btn" id="pf-inst">🔐 Open &amp; log in with my university</button>
      ${(state.settings.proxies || []).map(x => `<button class="btn" data-pfproxy="${esc(x.id)}">🏛 Via ${esc(x.name)}</button>`).join('')}
      <button class="btn primary" id="pf-attach">📎 Attach a PDF I downloaded…</button></div>
    <p class="muted small">“Open &amp; log in” opens the publisher's page: choose “Access through your institution” (or similar), log in with your university account, then download the PDF – PaperShelf attaches it automatically. Your credentials are typed only on your university's page; PaperShelf never sees them.</p>`, {wide: true});
  $('#pf-attach', m.el).onclick = () => { m.close(); pickAttach(id); };
  $$('[data-pfproxy]', m.el).forEach(b => b.onclick = () => { m.close(); getVia(id, b.dataset.pfproxy); });
  $('#pf-inst', m.el).onclick = () => { m.close(); openForLogin(id); };
}
let attachFor = null;
function pickAttach(id) { attachFor = id; $('#attach-input').value = ''; $('#attach-input').click(); }
async function uploadAttach(id, file) {
  const fd = new FormData(); fd.append('file', file);
  try {
    const d = await api(`/api/papers/${id}/pdf/upload`, {method: 'POST', form: fd});
    upsertPaper(d.paper); renderAll(); toast('PDF attached and saved in your PDF folder.', 'ok');
  } catch (err) { toast(err.message, 'error'); }
}
async function copyCitation(id) {
  try {
    const c = await api(`/api/papers/${id}/cite?style=${encodeURIComponent(state.settings.default_style || 'apa')}`);
    try {
      if (window.ClipboardItem && navigator.clipboard?.write) {
        await navigator.clipboard.write([new ClipboardItem({
          'text/plain': new Blob([c.text], {type: 'text/plain'}), 'text/html': new Blob([c.html], {type: 'text/html'})})]);
      } else { await navigator.clipboard.writeText(c.text); }
    } catch (e) {
      const ta = document.createElement('textarea'); ta.value = c.text; document.body.appendChild(ta); ta.select();
      document.execCommand('copy'); ta.remove();
    }
    toast(`Citation copied (${styleName(state.settings.default_style)}) – paste it in Word, Pages or Google Docs, formatting included.`, 'ok');
  } catch (err) { toast(err.message, 'error'); }
}
async function refreshMeta(id) {
  const p = paperById(id);
  const input = await askText('Update metadata', {
    label: 'Looks up the details again. Leave as is to re-check, or paste a DOI, ISBN, link or title to replace them. Your notes, status, labels and keywords are kept.',
    value: p.doi || p.arxiv_id || p.isbn || p.url || p.title, ok: 'Look up'});
  if (input === null) return;
  const t = toast('Looking up details…', 'info', 0);
  try {
    const d = await api(`/api/papers/${id}/refresh`, {method: 'POST', body: {input}});
    upsertPaper(d.paper); renderAll(); renderDetail(); t.close(); toast('Details updated.', 'ok');
  } catch (err) { t.close(); toast(err.message, 'error', 9000); }
}
async function deletePapers(ids) {
  if (!ids.length) return;
  const withPdf = ids.filter(id => paperById(id)?.pdf_exists).length;
  const one = ids.length === 1 ? paperById(ids[0]) : null;
  const editable = new Set((state.shares || []).filter(x => x.role === 'member').map(x => x.id));
  const inShared = ids.filter(id => (paperById(id)?.share_ids || []).some(sid => editable.has(sid))).length;
  const res = await confirmBox(one ? 'Delete this paper?' : `Delete ${ids.length} papers?`,
    one ? `“${truncate(one.title, 120)}” will be removed from your library.` : 'They will be removed from your library and from all labels.',
    {ok: 'Delete', danger: true, checkbox: withPdf ? `Also move ${withPdf > 1 ? `the ${withPdf} PDF files` : 'the PDF file'} to the Trash` : '',
     checkbox2: inShared ? `Also remove ${inShared > 1 ? 'them from their groups' : 'it from its group'} for everybody – the others keep their copy` : '', checked2: true});
  if (!res) return;
  try {
    await api('/api/papers/delete', {method: 'POST', body: {ids, delete_files: res.checked, unshare: inShared ? res.checked2 : true}});
    ids.forEach(id => state.selected.delete(id));
    if (ids.includes(state.openId)) closeDetail();
    await loadLibrary();
    toast(`Deleted ${ids.length} paper${ids.length > 1 ? 's' : ''}.`, 'ok');
  } catch (err) { toast(err.message, 'error'); }
}
async function deletePdfs(ids) {
  ids = ids.filter(id => paperById(id)?.pdf_exists);
  if (!ids.length) { toast('No PDF to delete.'); return; }
  const one = ids.length === 1 ? paperById(ids[0]) : null;
  const trash = /Win/.test(navigator.platform) ? 'Recycle Bin' : 'Trash';
  const ok = await confirmBox(one ? 'Delete this PDF?' : `Delete ${ids.length} PDFs?`,
    `${one ? `The PDF of “${truncate(one.title || 'Untitled', 90)}” is` : 'The PDF files are'} moved to the ${trash} – you can still restore ${one ? 'it' : 'them'} from there. ${one ? 'The paper stays' : 'The papers stay'} in your library, with notes, highlights and labels; you can download the PDF again any time.`,
    {ok: `🗑 Move to the ${trash}`, danger: true});
  if (!ok) return;
  try {
    if (one) { const d = await api(`/api/papers/${one.id}/pdf`, {method: 'DELETE'}); upsertPaper(d.paper); }
    else {
      const d = await api('/api/papers/pdf/delete', {method: 'POST', body: {ids}});
      d.papers.forEach(upsertPaper);
      if (d.errors.length) toast(`${d.errors.length} PDF${d.errors.length > 1 ? 's' : ''} could not be deleted: ${d.errors[0]}`, 'error', 9000);
    }
    if (Reader.isOpen() && ids.includes(Reader.paperId?.())) Reader.close();
    renderAll(); if (state.openId && ids.includes(state.openId)) renderDetail();
    toast(one ? 'PDF moved to the ' + trash + '.' : `${ids.length} PDFs moved to the ${trash}.`, 'ok');
  } catch (err) { toast(err.message, 'error', 9000); }
}
async function bulkFindPdf(ids) {
  const todo = ids.filter(id => !paperById(id)?.pdf_exists);
  if (!todo.length) { toast('All selected papers already have a PDF.'); return; }
  const t = toast(`Finding PDFs… 0/${todo.length}`, 'info', 0);
  let ok = 0;
  for (const [i, id] of todo.entries()) {
    t.set(`Finding PDFs… ${i + 1}/${todo.length}`);
    try { const d = await api(`/api/papers/${id}/pdf`, {method: 'POST'}); upsertPaper(d.paper); ok++; }
    catch (err) { if (err.data?.paper) upsertPaper(err.data.paper); }
    renderList();
  }
  t.close(); renderAll();
  toast(`Downloaded ${ok} of ${todo.length} PDF${todo.length > 1 ? 's' : ''}.` +
    (ok < todo.length ? ' The others have no free version – use “Attach PDF” if you have access.' : ''), ok ? 'ok' : 'info', 9000);
}
async function importPdfs(files) {
  files = [...files].filter(f => f.type === 'application/pdf' || /\.pdf$/i.test(f.name));
  if (!files.length) { toast('Only PDF files can be imported.', 'error'); return; }
  const t = toast(`Importing ${files.length} PDF${files.length > 1 ? 's' : ''}…`, 'info', 0);
  let ok = 0, unknown = 0, lastId = null; const how = {doi: 0, arxiv: 0, title: 0, text: 0, name: 0};
  for (const [i, f] of files.entries()) {
    t.set(`Importing ${i + 1}/${files.length}: ${truncate(f.name, 50)}`);
    const fd = new FormData(); fd.append('file', f);
    if (currentGroupId()) fd.append('group_id', currentGroupId());
    try { const d = await api('/api/import-pdf', {method: 'POST', form: fd}); upsertPaper(d.paper); ok++; lastId = d.paper.id; if (!d.identified) unknown++; if (d.how in how) how[d.how]++; }
    catch (err) { toast(`${f.name}: ${err.message}`, 'error', 8000); }
  }
  t.close(); await loadLibrary();
  if (ok) {
    const parts = [];
    const ident = how.doi + how.arxiv; if (ident) parts.push(`${ident} identified by DOI`); if (how.title) parts.push(`${how.title} found by title`);
    if (how.text) parts.push(`${how.text} read from the text only – please check ${how.text > 1 ? 'them' : 'it'}`); if (how.name) parts.push(`${how.name} named from the file name`);
    toast(`Imported ${ok} PDF${ok > 1 ? 's' : ''}${parts.length ? ': ' + parts.join(', ') : ''}.` + (unknown ? ' Open the unsure ones and use “Update metadata” to complete them.' : ''), unknown ? 'info' : 'ok', 11000);
  }
  if (ok === 1 && lastId) openDetail(lastId);
}

/* ------------------------------------------------------------------ dialogs */
function openAddPaper() {
  const g = currentGroupId();
  const m = modal(`<h3>＋ Add a paper</h3>
    <p class="muted small">Paste a DOI, an ISBN (books), a link, an arXiv ID or the title${g ? ` – it goes into “${esc(groupPath(g))}”` : ''}.</p>
    <form id="ap-form" autocomplete="off"><div style="display:flex;gap:8px"><input class="input" id="ap-input" style="flex:1" placeholder="10.1038/… · https://arxiv.org/abs/… · a title"><button class="btn primary" id="ap-go" type="submit">Add</button></div></form>
    <div class="add-drop" id="ap-drop" tabindex="0" role="button"><b>Or drop PDF files here</b>PaperShelf reads each PDF (DOI, title, abstract) and adds it to your library. Click to choose files.</div>
    <div class="modal-actions"><button class="btn small" id="ap-many">Add many at once…</button><button class="btn small" id="ap-manual">Type the details myself</button><span class="grow"></span><button class="btn" data-close>Close</button></div>`);
  const inp = $('#ap-input', m.el); setTimeout(() => inp.focus(), 40);
  $('#ap-form', m.el).addEventListener('submit', async e => {
    e.preventDefault(); const v = inp.value.trim(); if (!v) return;
    const lines = v.split(/\r?\n/).filter(Boolean); if (lines.length > 1) { m.close(); openBulkAdd(v); return; }
    const btn = $('#ap-go', m.el); setBusy(btn, true, 'Looking up…');
    try {
      const d = await addOne(v); m.close(); upsertPaper(d.paper); renderAll(); openDetail(d.paper.id);
      toast(d.duplicate ? 'Already in your library – opened it.' : `Added: ${truncate(d.paper.title, 80)}${g ? ` → ${groupPath(g)}` : ''}`, d.duplicate ? 'info' : 'ok');
    } catch (err) {
      setBusy(btn, false);
      if (err.data?.nomatch && typeof Suggest !== 'undefined') { m.close(); $('#add-input').value = v; Suggest.show(v, {fromError: true}); }
      else toast(err.message, 'error', 9000);
    }
  });
  const drop = $('#ap-drop', m.el);
  drop.addEventListener('click', () => { $('#import-input').value = ''; $('#import-input').click(); m.close(); });
  ['dragenter', 'dragover'].forEach(n => drop.addEventListener(n, e => { e.preventDefault(); drop.classList.add('over'); }));
  drop.addEventListener('dragleave', () => drop.classList.remove('over'));
  drop.addEventListener('drop', e => { e.preventDefault(); e.stopPropagation(); m.close(); $('#drop-overlay').classList.remove('show'); importPdfs(e.dataTransfer.files); });
  $('#ap-many', m.el).onclick = () => { m.close(); openBulkAdd(); };
  $('#ap-manual', m.el).onclick = () => { m.close(); addManual(); };
}
async function addManual() {
  try { const d = await api('/api/papers', {method: 'POST', body: {manual: {title: 'Untitled paper'}, group_id: currentGroupId()}});
    upsertPaper(d.paper); renderAll(); openDetail(d.paper.id); setTimeout(() => { const t = $('#detail-body textarea[data-f=title]'); t?.focus(); t?.select(); }, 60);
  } catch (err) { toast(err.message, 'error'); }
}
function fillAddMenu() {
  const it = (k, i, t, s) => `<button type="button" data-va="${k}"><span class="mi">${ic(i)}</span><span><b>${t}</b><small>${s}</small></span></button>`;
  $('#more-menu').innerHTML = `${it('pdf', 'file', 'PDF files from this computer…', 'Or drop them anywhere in the window – PaperShelf reads them')}
    ${it('many', 'list', 'Add many papers at once…', 'One link, DOI or title per line')}
    ${it('manual', 'pen', 'Type the details myself', 'For something without a DOI or link')}<hr>
    ${it('label', 'tag', 'New label', state.view.type === 'group' ? 'Inside the label you are viewing' : 'To sort your papers')}
    ${it('share', 'group', 'New group or join one…', 'Share papers and notes with other people')}
    ${it('groups', 'users', 'My groups…', 'Their libraries, lab and chats')}`;
}
function openBulkAdd(prefill = '') {
  const m = modal(`<h3>Add many papers</h3><p class="muted">One per line: links, DOIs, arXiv IDs or titles.</p>
    <textarea class="input" id="bulk-text" rows="9" placeholder="10.1038/s41586-020-2649-2&#10;https://arxiv.org/abs/1706.03762&#10;Attention is all you need">${esc(prefill)}</textarea>
    <div class="section-label">Put them in</div>
    <select class="input" id="bulk-target" style="width:100%"><option value="">No label</option>${groupOptions()}</select>
    <label class="opt" style="margin-top:10px"><input type="checkbox" id="bulk-dl"><span>Also try to download free PDFs<small>Slower – each paper is checked on arXiv, Unpaywall, OpenAlex…</small></span></label>
    <div class="progress-list" id="bulk-progress"></div>
    <div class="modal-actions"><button class="btn" data-close>Close</button><button class="btn primary" id="bulk-go">Add all</button></div>`, {wide: true});
  if (currentGroupId()) $('#bulk-target', m.el).value = currentGroupId();
  $('#bulk-go', m.el).onclick = async () => {
    const lines = $('#bulk-text', m.el).value.split('\n').map(s => s.trim()).filter(Boolean);
    if (!lines.length) return;
    const go = $('#bulk-go', m.el); setBusy(go, true, 'Adding…');
    const prog = $('#bulk-progress', m.el); prog.innerHTML = '';
    const gid = $('#bulk-target', m.el).value || null; const dl = $('#bulk-dl', m.el).checked;
    let ok = 0;
    for (const line of lines) {
      const row = document.createElement('div'); row.textContent = `… ${line}`; prog.appendChild(row); row.scrollIntoView({block: 'nearest'});
      try {
        const d = await api('/api/papers', {method: 'POST', body: {input: line, group_id: gid, download_pdf: dl}});
        upsertPaper(d.paper); ok++;
        row.textContent = `${d.duplicate ? '↺ already in library' : '✓'} ${truncate(d.paper.title, 90)}${dl ? (d.pdf?.ok ? ' · PDF ✓' : ' · no free PDF') : ''}`;
      } catch (err) { row.textContent = `✗ ${line} – ${err.message}`; row.style.color = 'var(--danger)'; }
    }
    setBusy(go, false); go.textContent = 'Add more';
    renderAll(); toast(`Added ${ok} of ${lines.length}.`, ok === lines.length ? 'ok' : 'info');
  };
}

/* ------------------------------------------------------------------ a text list of the selected papers, to paste into an e-mail */
function paperLink(p) {
  if (p.doi) return 'https://doi.org/' + String(p.doi).replace(/^https?:\/\/(dx\.)?doi\.org\//i, '');
  if (p.arxiv_id) return 'https://arxiv.org/abs/' + p.arxiv_id;
  return p.url || '';
}
function listLines(ids, o) {
  const ini = g => (g || '').split(/[\s.-]+/).filter(Boolean).map(x => x[0].toUpperCase() + '.').join('');
  return ids.map(paperById).filter(Boolean).map((p, i) => {
    const A = (p.authors || []).filter(a => a.family).map(a => `${a.family}${a.given ? ' ' + ini(a.given) : ''}`);
    const au = !A.length ? '' : (o.all || A.length <= 3) ? (A.length > 1 ? A.slice(0, -1).join(', ') + ' & ' + A[A.length - 1] : A[0]) : A.slice(0, 3).join(', ') + ', et al.';
    const venue = [p.journal, p.volume ? (p.issue ? `${p.volume}(${p.issue})` : p.volume) : '', p.pages].filter(Boolean).join(', ');
    const parts = [au && (au + (p.year ? ` (${p.year})` : '')) || (p.year ? `(${p.year})` : ''), p.title ? p.title.replace(/\.$/, '') : 'Untitled'];
    if (o.full && venue) parts.push(venue); else if (!o.full && p.journal) parts.push(p.journal);
    let line = (o.num ? `${i + 1}. ` : '- ') + parts.filter(Boolean).join('. ') + '.';
    const l = o.link ? paperLink(p) : '';
    if (l) line += `\n   ${l}`;
    return line;
  }).join('\n\n');
}
function openShareList() {
  const ids = [...state.selected].filter(id => paperById(id));
  if (!ids.length) { toast('Select some papers first.'); return; }
  const m = modal(`<h3>List of ${ids.length} paper${ids.length === 1 ? '' : 's'} for an e-mail</h3>
    <p class="muted small">Authors, year, title and a link for each paper, so the other person can find them. Nothing is sent: you copy the text or open it in your own mail program.</p>
    <label class="fld"><span>A line above the list <small class="muted">(optional)</small></span><input class="input" id="sl-intro" placeholder="e.g. Here are the papers we talked about:"></label>
    <div class="sl-opts"><label class="opt"><input type="checkbox" id="sl-full"><span>Full reference<small>Adds volume, issue and pages</small></span></label>
      <label class="opt"><input type="checkbox" id="sl-link" checked><span>Link (DOI, arXiv or web page)</span></label>
      <label class="opt"><input type="checkbox" id="sl-num" checked><span>Numbered</span></label>
      <label class="opt"><input type="checkbox" id="sl-all"><span>All authors<small>Otherwise the first three and “et al.”</small></span></label></div>
    <textarea class="input" id="sl-text" rows="14" spellcheck="false" aria-label="The list"></textarea>
    <p class="muted small" id="sl-n"></p>
    <div class="modal-actions"><button class="btn" data-close>Close</button><span class="grow"></span><button class="btn" id="sl-dl">Save as .txt</button><button class="btn" id="sl-mail">Open in e-mail</button><button class="btn primary" id="sl-copy">Copy</button></div>`, {wide: true});
  const ta = $('#sl-text', m.el);
  const build = () => {
    const body = listLines(ids, {full: $('#sl-full', m.el).checked, link: $('#sl-link', m.el).checked, num: $('#sl-num', m.el).checked, all: $('#sl-all', m.el).checked});
    const intro = $('#sl-intro', m.el).value.trim();
    ta.value = (intro ? intro + '\n\n' : '') + body + '\n';
    const noLink = ids.map(paperById).filter(p => !paperLink(p)).length;
    $('#sl-n', m.el).textContent = noLink && $('#sl-link', m.el).checked ? `${noLink} paper${noLink === 1 ? ' has' : 's have'} no DOI or web link: the title is all the other person gets.` : '';
  };
  $$('input', m.el).forEach(i => i.addEventListener('input', build)); build();
  $('#sl-copy', m.el).onclick = async () => { try { await navigator.clipboard.writeText(ta.value); toast('Copied. Paste it into your e-mail.', 'ok'); } catch { ta.select(); document.execCommand?.('copy'); toast('Copied.', 'ok'); } };
  $('#sl-mail', m.el).onclick = async () => {
    const body = ta.value;
    if (body.length > 1800) { try { await navigator.clipboard.writeText(body); } catch { /* ignore */ } toast('The list is long for a link, so it is copied: paste it into the new e-mail.', 'ok'); window.location.href = 'mailto:?subject=' + encodeURIComponent('Papers'); return; }
    window.location.href = 'mailto:?subject=' + encodeURIComponent('Papers') + '&body=' + encodeURIComponent(body);
  };
  $('#sl-dl', m.el).onclick = () => { const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([ta.value], {type: 'text/plain;charset=utf-8'})); a.download = 'papers.txt'; document.body.appendChild(a); a.click(); a.remove(); };
}
function openExport() {
  const vis = state.visible || []; const sel = [...state.selected].filter(id => paperById(id));
  const groupName = state.view.type === 'group' ? state.groups.find(g => g.id === state.view.id)?.name : '';
  const styleOpts = state.styles.map(s => `<option value="${s.id}" ${s.id === state.settings.default_style ? 'selected' : ''}>${esc(s.name)} – ${esc(s.journals)}</option>`).join('');
  const m = modal(`<h3>Export references <button class="help-q" data-help="export" title="Explain this">?</button></h3>
    <div class="exp-cols"><div>
    <div class="section-label">Which papers</div>
    <label class="opt ${sel.length ? '' : 'disabled'}"><input type="radio" name="scope" value="sel" ${sel.length ? 'checked' : ''}><span>Selected papers <small>${sel.length} selected</small></span></label>
    <label class="opt"><input type="radio" name="scope" value="view" ${sel.length ? '' : 'checked'}><span>Current view: ${esc(viewTitle())}<small>${vis.length} paper${vis.length === 1 ? '' : 's'}${state.keyword || state.search ? ', with the active filters' : ''}</small></span></label>
    <label class="opt"><input type="radio" name="scope" value="all"><span>Whole library<small>${state.papers.length} papers</small></span></label>
    ${state.groups.length || (state.shares || []).length ? `<label class="opt"><input type="radio" name="scope" value="labels"><span>Papers with these labels<small id="exp-lab-n">Pick one or more – a paper with any of them is included</small>
      <span class="exp-labels">${treeOrder().map(g => `<button type="button" class="exp-lab"${chipStyle(g.color)} data-explab="g:${g.id}" title="${esc(groupPath(g.id))}">${labelIcon(g.color, 'tag')}${esc(g.name)}</button>`).join('')}${(state.shares || []).map(x => `<button type="button" class="exp-lab"${chipStyle(x.color)} data-explab="s:${esc(x.id)}">${labelIcon(x.color, 'group')}${esc(x.name)}</button>`).join('')}</span></span></label>` : ''}
    <div id="exp-style-box">
      <div class="section-label">Style</div>
      <select class="input wide" id="exp-style">${styleOpts}</select>
      <label class="opt" style="margin-top:8px"><input type="checkbox" id="exp-order"><span>Keep the order shown on screen<small>Otherwise alphabetical by first author; numbered styles get 1, 2, 3…</small></span></label>
    </div>
    <label class="opt" id="exp-tags-box" style="display:none"><input type="checkbox" id="exp-tags" checked><span>Add my labels as tags<small>e.g. “PaperShelf/Thesis/Chapter 1”, to find them in Zotero</small></span></label>
    </div><div>
    <div class="section-label">Format</div>
    <label class="opt"><input type="radio" name="fmt" value="txt" checked><span>Reference list – text (.txt)<small>Ready to paste anywhere</small></span></label>
    <label class="opt"><input type="radio" name="fmt" value="rtf"><span>Reference list – Word / Pages (.rtf)<small>With italics, bold, hanging indent and double spacing</small></span></label>
    <label class="opt"><input type="radio" name="fmt" value="ris"><span>For Zotero / EndNote / Mendeley (.ris) – recommended<small>Keeps keywords and notes, links your PDF files; labels can become tags</small></span></label>
    <label class="opt"><input type="radio" name="fmt" value="bibtex"><span>BibTeX (.bib)<small>LaTeX / Overleaf</small></span></label>
    <label class="opt"><input type="radio" name="fmt" value="csljson"><span>CSL-JSON (.json)<small>Most precise import into Zotero (no tags)</small></span></label>
    <label class="opt"><input type="radio" name="fmt" value="csv"><span>Spreadsheet (.csv)<small>All fields, opens in Excel or Numbers</small></span></label>
    </div></div>
    <div class="modal-actions"><span class="muted small">📝 Notes too? <button class="linklike" id="exp-notes">Export notes with their references…</button></span><span class="grow"></span><button class="btn" data-close>Cancel</button><button class="btn primary" id="exp-go">⤓ Download</button></div>`, {wide: true});
  const sync = () => {
    const fmt = $('input[name=fmt]:checked', m.el).value;
    $('#exp-style-box', m.el).style.display = ['txt', 'rtf', 'csv'].includes(fmt) ? '' : 'none';
    $('#exp-tags-box', m.el).style.display = ['ris', 'bibtex'].includes(fmt) ? '' : 'none';
  };
  $$('input[name=fmt]', m.el).forEach(r => r.addEventListener('change', sync)); sync();
  // export a subset: the papers with any of the chosen labels (sub-labels included) or groups
  const picked = new Set();
  const labelIds = () => {
    const out = new Set();
    for (const k of picked) {
      if (k.startsWith('g:')) { const ids = descendants(+k.slice(2)); state.papers.forEach(p => { if (p.group_ids.some(g => ids.has(g))) out.add(p.id); }); }
      else { const sid = k.slice(2); state.papers.forEach(p => { if ((p.share_ids || []).includes(sid)) out.add(p.id); }); }
    }
    return [...out];
  };
  m.el.addEventListener('click', e => {
    const b = e.target.closest('[data-explab]'); if (!b) return;
    e.preventDefault();
    const k = b.dataset.explab; picked.has(k) ? picked.delete(k) : picked.add(k); b.classList.toggle('on', picked.has(k));
    const r = $('input[name=scope][value=labels]', m.el); if (r) r.checked = picked.size > 0 || r.checked;
    const n = labelIds().length;
    $('#exp-lab-n', m.el).textContent = picked.size ? `${n} paper${n === 1 ? '' : 's'} with ${picked.size === 1 ? 'this label' : 'any of these labels'}` : 'Pick one or more – a paper with any of them is included';
  });
  $('#exp-notes', m.el).onclick = () => {
    const scope = $('input[name=scope]:checked', m.el).value;
    m.close(); Notes.exportDialog(scope === 'sel' ? sel : scope === 'view' ? vis : state.papers.map(p => p.id));
  };
  $('#exp-go', m.el).onclick = async () => {
    const scope = $('input[name=scope]:checked', m.el).value; const fmt = $('input[name=fmt]:checked', m.el).value;
    const ids = scope === 'sel' ? sel : scope === 'view' ? vis : scope === 'labels' ? labelIds() : state.papers.map(p => p.id);
    if (!ids.length) { toast(scope === 'labels' ? 'Pick at least one label with papers.' : 'There are no papers to export.', 'error'); return; }
    const style = $('#exp-style', m.el).value;
    const labName = scope === 'labels' ? [...picked].map(k => k.startsWith('g:') ? state.groups.find(g => g.id === +k.slice(2))?.name : state.shares.find(x => x.id === k.slice(2))?.name).filter(Boolean).slice(0, 3).join('+') : '';
    const name = 'references' + (scope === 'view' && groupName ? '_' + groupName : '') + (labName ? '_' + labName : '') + (['txt', 'rtf'].includes(fmt) ? '_' + style : '');
    try {
      const r = await fetch('/api/export', {method: 'POST', headers: {'Content-Type': 'application/json'},
        body: JSON.stringify({ids, format: fmt, name, style, order: $('#exp-order', m.el).checked ? 'list' : 'alpha', group_tags: $('#exp-tags', m.el).checked})});
      if (!r.ok) throw new Error('Export failed');
      const blob = await r.blob();
      const fn = (r.headers.get('Content-Disposition') || '').match(/filename="([^"]+)"/)?.[1] || 'references.txt';
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = fn; document.body.appendChild(a); a.click();
      setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 1500);
      m.close();
      toast(`Exported ${ids.length} reference${ids.length > 1 ? 's' : ''} to ${fn} (in your Downloads).` +
        (fmt === 'ris' || fmt === 'csljson' ? ' In Zotero: File → Import… and pick this file.' : ''), 'ok', 9000);
    } catch (err) { toast(err.message, 'error'); }
  };
}

function openSettings(startTab) {
  const s = state.settings; const o = location.origin;
  const bm = pdf => `javascript:(function(){window.open('${o}/quickadd?url='+encodeURIComponent(location.href)${pdf ? "+'&pdf=1'" : ''},'_blank');})();`;
  const TABS = [['general', 'General'], ['pdfs', 'PDFs & sources'], ['sync', 'My computers'], ['sharing', 'Groups']];
  let tab = 'general'; try { tab = localStorage.getItem('papershelf-settings-tab') || 'general'; } catch (e) { /* ignore */ }
  if (tab === 'github') tab = 'sync'; if (tab === 'data') tab = 'pdfs'; if (tab === 'updates') tab = 'general';
  if (typeof startTab === 'string') tab = startTab;
  if (!TABS.some(t => t[0] === tab)) tab = 'general';
  const m = modal(`<h3>Settings <span class="grow"></span><button class="btn small" data-help="status" title="Check that everything works: Git, GitHub, sources…">🩺 System check</button> <button class="btn small" data-close title="Close the settings">Close</button></h3>
    <div class="stabs">${TABS.map(([id, label]) => `<button data-stab="${id}" class="${id === tab ? 'on' : ''}">${label}</button>`).join('')}</div>
    <div class="stab-panels">

    <div class="stab-panel" data-panel="general">
    <div class="section-label">Start on</div>
    <select class="input wide" id="set-start">${[['home', 'Home'], ['reading', 'Library – reading list'], ['library', 'Library – all papers'], ['write', 'Write'], ['lab', 'Lab'], ['people', 'Researchers']].map(([v, l]) => `<option value="${v}" ${(s.start_page || 'home') === v ? 'selected' : ''}>${l}</option>`).join('')}</select>
    <div class="section-label">Look & colour</div>
    <div class="seg look-seg"><button type="button" data-look="glass" class="${s.look !== 'flat' ? 'on' : ''}">Soft</button><button type="button" data-look="flat" class="${s.look === 'flat' ? 'on' : ''}">Flat</button></div>
        <div class="acc-row">${ACCENTS.map(([k, c, l]) => `<button type="button" class="acc-sw ${(s.accent || 'green') === k ? 'on' : ''}" data-accent="${k}" style="--c:${c}" title="${l}" aria-label="${l}"></button>`).join('')}</div>
    <details class="more"><summary>App, window & shortcuts</summary>
    <div id="ia-section"><p class="muted small">…</p></div>
      <label class="opt"><input type="checkbox" id="set-ownwin" ${s.own_window !== '' ? 'checked' : ''}><span>Open in its own window<small>Chrome, Edge or Brave only.</small></span></label>
      <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><button class="btn small" id="set-shortcut">Create a desktop icon</button><span class="muted small" id="set-shortcut-res">${state.platform === 'win32' ? 'Desktop and Start menu' : state.platform === 'darwin' ? 'Applications folder and Desktop' : 'Applications menu'}</span></div>
    </details>
    <div class="section-label">Reading</div>
    <label class="opt-row">Remind me of papers waiting in the reading list for
      <select class="input" id="set-stale">${[['', 'never'], ['30', '1 month'], ['60', '2 months'], ['90', '3 months'], ['180', '6 months']].map(([v, l]) => `<option value="${v}" ${(s.stale_days || '') === v ? 'selected' : ''}>${l}</option>`).join('')}</select></label>
    <label class="opt"><input type="checkbox" id="set-libcheck" ${s.lib_check !== '' ? 'checked' : ''}><span>Warn me about retracted papers <button class="help-q" data-help="smart" title="Explain this">?</button><small>On ⟳. Only DOIs are sent.</small></span></label>
    <label class="opt"><input type="checkbox" id="set-checks" ${s.list_checkboxes === '1' ? 'checked' : ''}><span>Always show selection boxes</span></label>
    <div class="section-label">Citations & files</div>
    <div class="set-grid"><span class="muted small">Citation style</span><select class="input" id="set-style">${state.styles.map(x => `<option value="${x.id}" ${x.id === s.default_style ? 'selected' : ''}>${esc(x.name)} – ${esc(x.journals)}</option>`).join('')}</select>
      <span class="muted small">PDF folder</span><div style="display:flex;gap:6px"><input class="input" id="set-dir" style="flex:1" value="${esc(s.pdf_dir)}"><button class="btn" id="open-dir">Open</button><button class="btn" id="open-storage" title="See how much room the PDFs take and clear some">Storage…</button></div></div>
    <details class="more"><summary>Browser buttons</summary>
      <p class="muted small" style="margin-bottom:4px">Drag these onto your bookmarks bar; on any article page, click one to save it here.</p>
      <a class="bookmarklet" href="${esc(bm(false))}" onclick="return false">＋ Save to PaperShelf</a>
      <a class="bookmarklet" href="${esc(bm(true))}" onclick="return false">⬇ Save + PDF</a></details>
    <div class="section-label">Updates – PaperShelf ${esc(state.version || '')} <button class="help-q" data-help="updates" title="Explain this">?</button></div>
    <div style="display:flex;gap:8px;align-items:center;flex-wrap:wrap"><span class="muted small">${Updates.info && Updates.info.available ? `<b>${esc(Updates.info.latest)} is available.</b>` : 'Up to date, or not checked yet.'}</span><button class="btn small" id="set-updates" title="A new version is installed at once, and PaperShelf restarts by itself">Check for updates</button><button class="linklike small" id="set-updmore">What's new, zip file, backups…</button></div>
    <label class="opt" style="margin-top:10px"><input type="checkbox" id="set-upd-check" ${s.update_check !== '' ? 'checked' : ''}><span>Check for updates automatically<small>Anonymous request to GitHub.</small></span></label>
    <label class="opt"><input type="checkbox" id="set-upd-auto" ${s.update_auto !== '' ? 'checked' : ''}><span>Install them automatically<small>At start-up; a backup is kept. Off: you choose when.</small></span></label>
    <p class="muted small set-privacy">Your library, notes and settings stay on this computer (<code>${esc(state.dataDir)}</code>) – and in your own private GitHub repository if you sync. <button class="linklike" data-help="privacy">Privacy details</button></p>
    <div class="section-label">PaperShelf on this computer</div>
    <p class="muted small">Stops PaperShelf completely (the app stops running in the background). Your library stays as it is; start it again from its icon.</p>
    <button class="btn small" id="set-quit" title="Stop PaperShelf on this computer">⏻ Quit PaperShelf</button>
    </div>

    <div class="stab-panel" data-panel="pdfs">
    <div class="section-label">University access <button class="help-q" data-help="university" title="Explain this">?</button></div>
        <p class="muted small">Paywalled papers open through your library; you log in there as usual. Your password is never stored.</p>
    <div id="proxy-rows">${(s.proxies || []).map(proxyRow).join('')}</div>
    <div style="display:flex;gap:6px;flex-wrap:wrap"><button class="btn small" id="proxy-add">＋ Add a library</button>
      <select class="input" id="proxy-preset" style="padding:4px 8px"><option value="">Templates…</option><option value="https://ezproxy.YOUR-UNIVERSITY.edu/login?url=">EZproxy (…/login?url=)</option><option value="https://YOUR-UNIVERSITY.idm.oclc.org/login?url=">EZproxy hosted by OCLC</option><option value="https://go.openathens.net/redirector/YOUR-UNIVERSITY.edu?url={url}">OpenAthens redirector</option></select></div>
    <details class="help"><summary>Where do I find my library's address?</summary>
      <p>Search your library site for “off-campus access”, “EZproxy” or “OpenAthens”. The address looks like <code>https://ezproxy.uni.edu/login?url=</code>; <code>{url}</code> and <code>{doi}</code> are allowed. Click <b>Test</b> to check it.</p></details>
    <details class="more"><summary>Optional keys – more free PDFs and data</summary>
    <div class="section-label">E-mail for Unpaywall</div>
    <input class="input wide" id="set-email" type="email" value="${esc(s.email)}" placeholder="leave empty to skip Unpaywall">
    <p class="muted small">Needed by Unpaywall (legal free PDFs). Sent only to Unpaywall, only when you look for a PDF.</p>
    <div class="section-label">CORE key</div>
    <input class="input wide" id="set-core" type="password" autocomplete="off" placeholder="${s.has_core_key ? '•••••••• key saved – paste a new one to replace it' : 'Free key from core.ac.uk/services/api'}">
    <p class="muted small">Lets “Find PDF” search university repositories.</p>
    <div class="section-label">OpenAlex key <button class="help-q" data-help="keys" title="Explain this">?</button></div>
    <input class="input wide" id="set-oakey" type="password" autocomplete="off" placeholder="${s.has_openalex_key ? '•••••••• key saved – paste a new one to replace it' : 'Free key from openalex.org/settings/api'}">
    <p class="muted small">Without a key there is a small free daily allowance; a free key gives ten times more.</p>
    <div class="section-label">Journal rankings (SCImago) <button class="help-q" data-help="journal-metrics" title="Explain this">?</button></div>
    <p class="muted small">Impact-factor columns and quartiles. Downloaded automatically; if scimagojr.com refuses, download the tables there and import them here.</p>
    <div style="display:flex;gap:6px;align-items:center;flex-wrap:wrap"><button class="btn small" id="sjr-file-btn">Import tables…</button><button class="btn small" id="sjr-dir-btn" title="SCImago tables downloaded by your browser are moved here and used automatically">Open tables folder</button><input type="file" id="sjr-file" accept=".csv,.txt,.xls" multiple hidden><span class="muted small" id="sjr-loaded"></span></div>
    </details>
    <div class="section-label">Downloaded PDFs</div>
    <label class="opt"><input type="checkbox" id="set-auto-import" ${s.auto_import === '1' ? 'checked' : ''}><span>Always attach PDFs I download<small>New PDFs in the downloads folder are matched by DOI.</small></span></label>
    <label class="opt"><input type="checkbox" id="set-remove-dl" ${s.remove_downloads === '1' ? 'checked' : ''}><span>Move the download to the Trash once attached</span></label>
    <div style="display:flex;gap:6px;align-items:center"><span class="muted small" style="white-space:nowrap">Downloads folder</span><input class="input" id="set-watch" style="flex:1" value="${esc(s.watch_dir)}"></div>
    ${state.platform === 'darwin' ? '<p class="muted small">macOS may ask to allow access to Downloads: click Allow.</p>' : ''}
    </div>

    <div class="stab-panel" data-panel="sync">
    <div class="set-intro sync"><b>One library on all your computers</b> – papers, labels, highlights, researcher profiles and your CVs. Goes through a private GitHub repository only you can see. With one computer you don't need it. <button class="help-q" data-help="sync" title="Explain this">?</button></div>
    <div class="set-status ${s.sync_repo && s.has_sync_token ? (s.last_sync_error ? 'bad' : 'ok') : ''}">${s.sync_repo && s.has_sync_token
      ? `${s.last_sync_error ? `⚠ Last sync failed: ${esc(s.last_sync_error)}` : `✓ On – ${s.last_sync ? `last sync ${esc(new Date(s.last_sync).toLocaleString())}` : 'not synced yet'}`} · <span class="muted">${esc(s.sync_repo.replace(/^https?:\/\/github\.com\//, ''))}</span>`
      : 'Not set up yet: about 3 minutes, once on each computer.'}</div>
    ${s.sync_repo && s.has_sync_token ? '' : '<div class="gh-login"><button class="btn primary" id="sync-signin">Sign in with GitHub</button> <span class="muted small">The short way: PaperShelf creates the private repository and turns sync on.</span></div>'}
    <details class="more" ${s.last_sync_error || (s.sync_repo && !s.has_sync_token) ? 'open' : ''}><summary>${s.sync_repo && s.has_sync_token ? 'Repository and token' : 'Use a token instead'}</summary>
    <ol class="gh-steps">
      <li><b>A GitHub account</b> – free; skip if you have one. <a class="btn small" href="https://github.com/signup" target="_blank" rel="noopener">Create an account</a></li>
      <li><b>A private repository</b> named <code>papershelf-library</code>: your library is kept there. <a class="btn small" href="https://github.com/new?name=papershelf-library&visibility=private&description=My%20PaperShelf%20library%20(private)" target="_blank" rel="noopener">Create it on GitHub</a> <button class="linklike small" data-help="gh-repo">Show me how</button></li>
      <li><b>A token</b> – a password just for PaperShelf. <a class="btn small" href="https://github.com/settings/personal-access-tokens/new?name=PaperShelf&description=PaperShelf%3A%20sync%20my%20library%20and%20groups&expires_in=366&contents=write&gists=write" target="_blank" rel="noopener">Create it on GitHub</a> <button class="linklike small" data-help="gh-token">Show me how</button>
        <small>The page opens filled in; you only choose <i>Repository access → Only select repositories → papershelf-library</i>, then <i>Generate token</i> and copy it. The same token works for 👥 Groups too.</small></li>
      <li><b>Paste them here</b> and click <i>Test</i>:
        <input class="input wide" id="set-token" type="password" autocomplete="off" placeholder="${s.has_sync_token ? '•••••••• token saved – paste a new one to replace it' : 'Token (github_pat_…)'}">
        <input class="input wide" id="set-repo" value="${esc(s.sync_repo)}" placeholder="Repository address, e.g. https://github.com/your-name/papershelf-library">
        <div class="sync-actions"><button class="btn small" id="sync-test">Test</button><span id="sync-test-res" class="muted small"></span></div></li>
    </ol></details>
    ${s.has_git === false ? `<p class="warn-box small"><b>Git is needed</b> and isn't installed on this computer. ${state.platform === 'darwin' ? 'Open the Terminal app, type <code>xcode-select --install</code>, press Enter and accept.' : 'Install it from <a href="https://git-scm.com/download/win" target="_blank" rel="noopener">git-scm.com</a> (default options), then restart PaperShelf.'}</p>` : ''}
    <label class="opt"><input type="checkbox" id="set-sync-auto" ${s.sync_auto === '1' ? 'checked' : ''}><span>Sync automatically<small>At start-up, every 5 minutes and when you come back to the app.</small></span></label>
    <label class="opt"><input type="checkbox" id="set-sync-pdfs" ${s.sync_pdfs === '1' ? 'checked' : ''}><span>Also sync PDF files<small>Best under ~1 GB (≈ 400 papers).</small></span></label>
    <p class="muted small"><b>Second computer:</b> install PaperShelf there and sign in with the same GitHub account (or use the same token and repository).</p>
    </div>

    <div class="stab-panel" data-panel="sharing">
    ${typeof Shares !== 'undefined' ? Shares.settingsHtml(s) : ''}
    </div>


    </div>
    <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="set-save">Save</button></div>`, {wide: true, nofocus: true});
  m.el.querySelector('.modal').classList.add('settings-modal');
  const showTab = id => {
    $$('[data-stab]', m.el).forEach(b => b.classList.toggle('on', b.dataset.stab === id));
    $$('.stab-panel', m.el).forEach(p => { p.hidden = p.dataset.panel !== id; });
    try { localStorage.setItem('papershelf-settings-tab', id); } catch (e) { /* ignore */ }
  };
  showTab(tab);
  m.el.addEventListener('click', e => { const b = e.target.closest('[data-stab]'); if (b) showTab(b.dataset.stab); });
  $('#set-shortcut', m.el).onclick = async () => {
    const b = $('#set-shortcut', m.el); setBusy(b, true, 'Creating…');
    try { const d = await api('/api/shortcut', {method: 'POST', body: {desktop: true}}); $('#set-shortcut-res', m.el).innerHTML = `<span style="color:var(--ok)">✓ Done.</span> ${esc(d.hint)}`; }
    catch (err) { $('#set-shortcut-res', m.el).innerHTML = `<span style="color:var(--danger)">✗ ${esc(err.message)}</span>`; }
    finally { setBusy(b, false); }
  };
  if (typeof AppInstall !== 'undefined') AppInstall.settingsHtml().then(h => { const el = $('#ia-section', m.el); if (el) { el.innerHTML = h; AppInstall.settingsBind(m); } });
  $('#set-start', m.el).onchange = async e => {
    try { const d = await api('/api/settings', {method: 'PUT', body: {start_page: e.target.value}}); state.settings = d.settings; toast('Saved – PaperShelf will open there next time.', 'ok'); }
    catch (err) { toast(err.message, 'error'); }
  };
  m.el.addEventListener('click', async e => {
    const ac = e.target.closest('.acc-sw[data-accent]');
    if (ac) {
      $$('.acc-sw', m.el).forEach(x => x.classList.toggle('on', x === ac)); applyLook(state.settings.look, ac.dataset.accent);
      try { const d = await api('/api/settings', {method: 'PUT', body: {accent: ac.dataset.accent}}); state.settings = d.settings; } catch (err) { toast(err.message, 'error'); }
      return;
    }
    const b = e.target.closest('[data-look]'); if (!b) return;
    $$('[data-look]', m.el).forEach(x => x.classList.toggle('on', x === b)); applyLook(b.dataset.look, state.settings.accent);
    try { const d = await api('/api/settings', {method: 'PUT', body: {look: b.dataset.look}}); state.settings = d.settings; } catch (err) { toast(err.message, 'error'); }
  });
  $('#set-stale', m.el).onchange = async e => {
    try { const d = await api('/api/settings', {method: 'PUT', body: {stale_days: e.target.value}}); state.settings = d.settings; renderList(); }
    catch (err) { toast(err.message, 'error'); }
  };
  $('#set-libcheck', m.el).onchange = async e => {
    try { const d = await api('/api/settings', {method: 'PUT', body: {lib_check: e.target.checked}}); state.settings = d.settings; }
    catch (err) { toast(err.message, 'error'); }
  };
  $('#set-checks', m.el).onchange = async e => {
    try { const d = await api('/api/settings', {method: 'PUT', body: {list_checkboxes: e.target.checked}}); state.settings = d.settings; renderList(); }
    catch (err) { toast(err.message, 'error'); }
  };
  $('#set-ownwin', m.el).onchange = async e => {
    try { const d = await api('/api/settings', {method: 'PUT', body: {own_window: e.target.checked}}); state.settings = d.settings; }
    catch (err) { toast(err.message, 'error'); }
  };
  $('#set-quit', m.el).onclick = () => { m.close(); quitApp(); };
  if (typeof Shares !== 'undefined') Shares.settingsBind(m);
  $('#set-updates', m.el).onclick = () => { m.close(); Updates.quick(); };
  $('#set-updmore', m.el).onclick = () => { m.close(); Updates.open(); };
  $('#open-storage', m.el).onclick = () => openStorage();
  $('#open-dir', m.el).onclick = () => api('/api/open-folder', {method: 'POST'}).catch(e => toast(e.message, 'error'));
  $('#sync-signin', m.el)?.addEventListener('click', () => { m.close(); Account.open(); });
  $('#sync-test', m.el).onclick = async () => {
    const res = $('#sync-test-res', m.el); res.textContent = 'Testing…';
    try {
      const d = await api('/api/sync/test', {method: 'POST', body: {sync_repo: $('#set-repo', m.el).value, sync_token: $('#set-token', m.el).value}});
      res.innerHTML = `<span style="color:var(--ok)">✓ Works${d.empty ? ' – repository still empty, it will be filled at the first sync' : ''}. Click Save.</span>`;
    } catch (err) { res.innerHTML = `<span style="color:var(--danger)">✗ ${esc(err.message)}</span>`; }
  };
  $('#sjr-file-btn', m.el).onclick = () => $('#sjr-file', m.el).click();
  $('#sjr-dir-btn', m.el).onclick = () => api('/api/sjr/open-folder', {method: 'POST'}).catch(err => toast(err.message, 'error'));
  $('#sjr-file', m.el).onchange = async e => { await importSjrFiles([...e.target.files]); e.target.value = ''; showSjrLoaded(); };
  const showSjrLoaded = () => api('/api/sjr/status').then(st => { const el = $('#sjr-loaded', m.el); if (el) el.textContent = st.loaded.length ? `Loaded: ${compactYears(st.loaded)}` : 'No tables loaded yet.'; }).catch(() => {});
  showSjrLoaded();
  const addRow = tpl => { $('#proxy-rows', m.el).insertAdjacentHTML('beforeend', proxyRow({id: '', name: '', template: tpl || ''})); $$('.proxy-row .px-name', m.el).pop().focus(); };
  $('#proxy-add', m.el).onclick = () => addRow('');
  $('#proxy-preset', m.el).onchange = e => { if (e.target.value) { addRow(e.target.value); e.target.value = ''; } };
  $('#proxy-rows', m.el).addEventListener('click', e => {
    const r = e.target.closest('.proxy-row'); if (!r) return;
    if (e.target.closest('[data-pxdel]')) r.remove();
    if (e.target.closest('[data-pxtest]')) {
      const tpl = $('.px-tpl', r).value.trim();
      if (!/^https?:\/\//.test(tpl) || /YOUR-UNIVERSITY/.test(tpl)) { toast('Enter your library\'s address first.', 'error'); return; }
      window.open(proxiedUrl(tpl, {doi: '10.1126/science.1127647'}), '_blank', 'noopener');
    }
  });
  $('#set-save', m.el).onclick = async () => {
    try {
      const d = await api('/api/settings', {method: 'PUT', body: {
        email: $('#set-email', m.el).value, pdf_dir: $('#set-dir', m.el).value, default_style: $('#set-style', m.el).value,
        sync_repo: $('#set-repo', m.el).value, sync_token: $('#set-token', m.el).value,
        sync_pdfs: $('#set-sync-pdfs', m.el).checked, sync_auto: $('#set-sync-auto', m.el).checked,
        proxies: $$('.proxy-row', m.el).map(r => ({id: r.dataset.id, name: $('.px-name', r).value, template: $('.px-tpl', r).value.trim()})).filter(x => x.template),
        auto_import: $('#set-auto-import', m.el).checked, remove_downloads: $('#set-remove-dl', m.el).checked,
        watch_dir: $('#set-watch', m.el).value, openalex_key: $('#set-oakey', m.el).value, core_key: $('#set-core', m.el).value,
        update_check: $('#set-upd-check', m.el).checked, update_auto: $('#set-upd-auto', m.el).checked,
        ...(typeof Shares !== 'undefined' ? Shares.settingsValues(m) : {})}});
      const firstSync = !state.settings.sync_repo && d.settings.sync_repo;
      state.settings = d.settings; updateSyncButton(); m.close(); toast('Settings saved.', 'ok');
      if (state.openId) loadCitation(state.openId);
      if (firstSync) syncNow();
    } catch (err) { toast(err.message, 'error'); }
  };
}

/* ------------------------------------------------------------------ keyword manager */
async function manageKeywords() {
  let data;
  try { data = await api('/api/keywords'); } catch (err) { toast(err.message, 'error'); return; }
  const sel = new Set();
  const m = modal(`<h3>Keywords <span class="grow"></span><button class="btn small" data-help="organising">📘 Guide</button></h3>
    <p class="muted small">${data.keywords.length} keywords in your library. Tidy them up: <b>merge</b> variants of the same idea, <b>rename</b> or <b>delete</b>. Changes apply to every paper.</p>
    ${data.variants.length ? `<div class="kwm-variants"><div class="section-label">Probably the same keyword (${data.variants.length})</div>
      ${data.variants.slice(0, 30).map((v, i) => `<div class="kwm-var"><span>${v.map(esc).join(' · ')}</span><button class="btn small" data-mergev="${i}">Merge into “${esc(v[0])}”</button></div>`).join('')}
      ${data.variants.length > 1 ? `<button class="btn small" id="kwm-all">Merge all ${data.variants.length} suggestions</button>` : ''}</div>` : ''}
    <input class="input wide" id="kwm-q" type="search" placeholder="Search keywords…" style="margin-top:8px">
    <div class="kwm-list" id="kwm-list"></div>
    <div class="kwm-actions"><span class="muted small" id="kwm-n">Select keywords to change them</span><span class="grow"></span>
      <input class="input" id="kwm-to" placeholder="New name / merge into…" style="width:220px">
      <button class="btn small" id="kwm-apply" disabled>Rename / merge</button><button class="btn small danger" id="kwm-del" disabled>Delete</button></div>
    <div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
  const list = () => {
    const q = $('#kwm-q', m.el).value.toLowerCase();
    const rows = data.keywords.filter(k => !q || k.keyword.toLowerCase().includes(q)).slice(0, 400);
    $('#kwm-list', m.el).innerHTML = rows.map(k => `<label class="kwm-row"><input type="checkbox" data-kwsel="${esc(k.keyword)}" ${sel.has(k.keyword) ? 'checked' : ''}><span>${esc(k.keyword)}</span><span class="muted small">${k.count}</span></label>`).join('')
      || '<div class="muted small" style="padding:8px">No keyword matches.</div>';
    $('#kwm-n', m.el).textContent = sel.size ? `${sel.size} selected` : 'Select keywords to change them';
    $('#kwm-apply', m.el).disabled = $('#kwm-del', m.el).disabled = !sel.size;
    $('#kwm-apply', m.el).textContent = sel.size > 1 ? 'Merge' : 'Rename';
  };
  const run = async (action, keywords, to = '') => {
    try {
      const d = await api('/api/keywords', {method: 'POST', body: {action, keywords, to}});
      toast(`${action === 'delete' ? 'Deleted' : action === 'merge' ? 'Merged' : 'Renamed'} – ${d.papers} paper${d.papers === 1 ? '' : 's'} updated.`, 'ok');
      await loadLibrary(); m.close(); manageKeywords();
    } catch (err) { toast(err.message, 'error'); }
  };
  list();
  $('#kwm-q', m.el).addEventListener('input', list);
  $('#kwm-list', m.el).addEventListener('change', e => {
    const k = e.target.dataset.kwsel; if (k == null) return;
    e.target.checked ? sel.add(k) : sel.delete(k);
    if (!$('#kwm-to', m.el).value && sel.size) $('#kwm-to', m.el).value = [...sel][0];
    list();
  });
  $('#kwm-apply', m.el).onclick = () => { const to = $('#kwm-to', m.el).value.trim(); if (!to) { $('#kwm-to', m.el).focus(); return; } run(sel.size > 1 ? 'merge' : 'rename', [...sel], to); };
  $('#kwm-del', m.el).onclick = async () => {
    const ok = await confirmBox(`Delete ${sel.size} keyword${sel.size > 1 ? 's' : ''}?`, 'They are removed from every paper. The papers themselves stay.', {ok: 'Delete', danger: true});
    if (ok) run('delete', [...sel]);
  };
  m.el.addEventListener('click', async e => {
    const b = e.target.closest('[data-mergev]');
    if (b) { const v = data.variants[+b.dataset.mergev]; run('merge', v, v[0]); }
    if (e.target.id === 'kwm-all') {
      const ok = await confirmBox(`Merge ${data.variants.length} groups of variants?`, 'Each group becomes its most used spelling.', {ok: 'Merge all'});
      if (!ok) return;
      for (const v of data.variants) { try { await api('/api/keywords', {method: 'POST', body: {action: 'merge', keywords: v, to: v[0]}}); } catch (err) { /* continue */ } }
      toast('Variants merged.', 'ok'); await loadLibrary(); m.close(); manageKeywords();
    }
  });
}

/* ------------------------------------------------------------------ search inside PDFs */
let ftSeq = 0;
async function searchPdfs() {
  const q = state.search, my = ++ftSeq;
  if (q.length < 2) { state.ftHits = {}; state.ftQuery = q; return; }
  try {
    const d = await api('/api/fulltext?q=' + encodeURIComponent(q));
    if (my !== ftSeq) return;
    state.ftHits = d.hits; state.ftStatus = d.status; state.ftQuery = q;
    renderList(); renderKeywords();
  } catch (e) { /* the metadata search still works */ }
}
function snippetHtml(s) { return esc(s).replace(/\[\[/g, '<mark>').replace(/\]\]/g, '</mark>'); }
function ftSnippet(p) {
  if (!state.search || state.ftQuery !== state.search) return '';
  const h = (state.ftHits || {})[p.id]; if (!h || !h.hits?.length) return '';
  const first = h.hits[0];
  return `<div class="row-ft" data-ftpage="${first.page}" title="Open the PDF at this page">📄 <b>p. ${first.page}</b>${h.pages > 1 ? ` <span class="muted">(+${h.pages - 1} more page${h.pages > 2 ? 's' : ''})</span>` : ''} – ${snippetHtml(first.snippet)}</div>`;
}

/* ------------------------------------------------------------------ quit */
/* ------------------------------------------------------------------ sidebar: pinned or auto-hide */
// The Library and Researchers remember whether its sidebar stays open. Unpinned, the sidebar
// hides and slides in when the mouse reaches the left edge, with ☰, or while dragging papers there.
const Side = {
  timer: null,
  key: () => state.tab === 'people' ? 'people' : 'library',  // Library / Researchers, each remembered
  el: () => $(state.tab === 'people' ? '#people-side' : '#sidebar'),
  pinned: () => { const v = (state.sidePin || {})[Side.key()]; return v === undefined ? window.innerWidth >= 1100 : !!v; },   // open by default on a wide window: the labels and the ＋ are always in sight
  apply() {
    const auto = !Side.pinned();
    document.body.classList.toggle('side-auto', auto);
    if (!auto) document.body.classList.remove('side-open');
    const where = {library: 'the Library', people: 'Researchers'}[Side.key()];
    $$('#side-toggle, #people-side-toggle').forEach(t => { t.classList.toggle('on', Side.pinned()); t.title = Side.pinned() ? 'Hide the sidebar (it slides in when you move the mouse to the left edge)' : 'Keep the sidebar open (now it slides in when you move the mouse to the left edge)'; });
    $$('[data-sidepin]').forEach(b => { b.classList.toggle('on', Side.pinned()); b.title = Side.pinned() ? `The sidebar stays open on ${where} – click to hide it automatically` : `Keep the sidebar open on ${where}`; });
  },
  toggle() { state.sidePin = {...(state.sidePin || {}), [Side.key()]: !Side.pinned()}; savePrefs(); Side.apply(); },
  open() { clearTimeout(Side.timer); if (document.body.classList.contains('side-auto')) document.body.classList.add('side-open'); },
  close(delay = 350) {
    clearTimeout(Side.timer);
    Side.timer = setTimeout(() => {
      const sb = Side.el();
      if (!sb || sb.matches(':hover') || sb.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName) || $('.color-pop')) return;
      document.body.classList.remove('side-open');
    }, delay);
  },
};

/* ------------------------------------------------------------------ right-click menu on a paper */
function rowMenu(e, id) {
  e.preventDefault();
  document.querySelector('.ctx-menu')?.remove();
  const ids = state.selected.has(id) ? [...state.selected] : [id];
  const P = ids.map(paperById).filter(Boolean); if (!P.length) return;
  const one = P.length === 1 ? P[0] : null;
  const has = gid => P.every(p => p.group_ids.includes(gid));
  const some = gid => P.some(p => p.group_ids.includes(gid));
  const labelItems = (pid = null, depth = 0) => childrenOf(pid).map(g => `<button class="ctx-item ctx-check ${has(g.id) ? 'on' : some(g.id) ? 'part' : ''}" data-cl="${g.id}" style="padding-left:${10 + depth * 14}px"><span class="ctx-tick">${has(g.id) ? '✓' : some(g.id) ? '–' : ''}</span>${labelIcon(g.color, 'tag')}<span>${esc(g.name)}</span></button>` + labelItems(g.id, depth + 1)).join('');
  const shares = (state.shares || []).filter(x => x.role === 'member');
  const shHas = sid => P.every(p => (p.share_ids || []).includes(sid));
  const m = document.createElement('div');
  m.className = 'ctx-menu';
  m.innerHTML = `<div class="ctx-head">${one ? esc(truncate(one.title || 'Untitled', 60)) : `${P.length} papers`}</div>
    <div class="ctx-item ctx-parent">🏷 Labels<span class="ctx-arrow">›</span><div class="ctx-sub">${state.groups.length ? labelItems() : '<div class="ctx-empty">No labels yet</div>'}<div class="ctx-sep"></div><button class="ctx-item" data-c="newlabel">＋ New label…</button></div></div>
    ${shares.length ? `<div class="ctx-item ctx-parent">👥 Groups<span class="ctx-arrow">›</span><div class="ctx-sub">${shares.map(x => `<button class="ctx-item ctx-check ${shHas(x.id) ? 'on' : ''}" data-cs="${esc(x.id)}"><span class="ctx-tick">${shHas(x.id) ? '✓' : ''}</span>${labelIcon(x.color, 'link')}<span>${esc(x.name)}</span></button>`).join('')}</div></div>` : ''}
    <div class="ctx-item ctx-parent">◐ Status<span class="ctx-arrow">›</span><div class="ctx-sub">${Object.entries({to_read: 'To read', reading: 'Reading now', read: 'Read'}).map(([k, l]) => `<button class="ctx-item ctx-check ${P.every(p => p.status === k) ? 'on' : ''}" data-cst="${k}"><span class="ctx-tick">${P.every(p => p.status === k) ? '✓' : ''}</span><span>${l}</span></button>`).join('')}</div></div>
    ${canOrder() && state.visible.length > ids.length ? `<div class="ctx-item ctx-parent">↕ Move<span class="ctx-arrow">›</span><div class="ctx-sub">${[['top', 'To the top'], ['up', 'Up'], ['down', 'Down'], ['end', 'To the end']].map(([k, l]) => `<button class="ctx-item" data-cmv="${k}">${l}</button>`).join('')}</div></div>` : ''}
    <div class="ctx-sep"></div>
    ${one ? `<button class="ctx-item" data-c="pdf">📄 ${one.pdf_exists ? 'Open PDF' : 'Get the PDF'}</button>${one.pdf_exists ? '<button class="ctx-item" data-c="delpdf">🗑 Delete the PDF…</button>' : ''}<button class="ctx-item" data-c="notes">📝 Notes</button><button class="ctx-item" data-c="details">ⓘ Details</button><button class="ctx-item" data-c="cite">❝ Copy citation</button>` : `<button class="ctx-item" data-c="export">⤓ Export references</button>${P.some(p => p.pdf_exists) ? `<button class="ctx-item" data-c="delpdf">🗑 Delete ${P.filter(p => p.pdf_exists).length} PDF${P.filter(p => p.pdf_exists).length > 1 ? 's' : ''}…</button>` : ''}`}
    <button class="ctx-item" data-c="star">${P.every(p => p.starred) ? '☆ Unstar' : '★ Star'}</button>
    <div class="ctx-sep"></div>
    <button class="ctx-item ctx-danger" data-c="delete">🗑 Delete${one ? '' : ` ${P.length} papers`}…</button>`;
  document.body.appendChild(m);
  const W = window.innerWidth, H = window.innerHeight;
  m.style.left = Math.min(e.clientX, W - m.offsetWidth - 8) + 'px';
  m.style.top = Math.min(e.clientY, H - m.offsetHeight - 8) + 'px';
  if (e.clientX + m.offsetWidth + 240 > W) m.classList.add('flip');
  const close = () => { m.remove(); document.removeEventListener('mousedown', out, true); document.removeEventListener('keydown', esc_, true); };
  const out = ev => { if (!m.contains(ev.target)) close(); };
  const esc_ = ev => { if (ev.key === 'Escape') { ev.stopPropagation(); close(); } };
  setTimeout(() => { document.addEventListener('mousedown', out, true); document.addEventListener('keydown', esc_, true); }, 0);
  m.addEventListener('click', async ev => {
    const b = ev.target.closest('button'); if (!b) return;
    if (b.dataset.cl) {  // toggle a label, keep the menu open to tick more
      const gid = +b.dataset.cl, on = has(gid);
      await assign(gid, ids, on ? 'remove' : 'add');
      P.forEach((p, i) => { P[i] = paperById(p.id) || p; });
      const tick = !on; b.classList.toggle('on', tick); b.classList.remove('part'); b.querySelector('.ctx-tick').textContent = tick ? '✓' : '';
      return;
    }
    if (b.dataset.cs) { close(); shHas(b.dataset.cs) ? Shares.removePapers(b.dataset.cs, ids) : Shares.addPapers(b.dataset.cs, ids); return; }
    if (b.dataset.cmv) { close(); stepPapers(ids, b.dataset.cmv); return; }
    if (b.dataset.cst) {
      close();
      try { const d = await api('/api/papers/bulk', {method: 'POST', body: {ids, changes: {status: b.dataset.cst}}}); d.papers.forEach(upsertPaper); renderAll(); }
      catch (err) { toast(err.message, 'error'); }
      return;
    }
    const c = b.dataset.c; if (!c) return;
    close();
    if (c === 'newlabel') { const g = await createGroup(null); if (g) assign(g.id, ids); }
    if (c === 'pdf') quickPdf(id, $(`.row[data-id="${id}"] [data-pdfq]`));
    if (c === 'notes') Notes.open(id);
    if (c === 'details') openDetail(id);
    if (c === 'cite') copyCitation(id);
    if (c === 'export') { openExport(); }
    if (c === 'star') { const v = !P.every(p => p.starred); try { const d = await api('/api/papers/bulk', {method: 'POST', body: {ids, changes: {starred: v}}}); d.papers.forEach(upsertPaper); renderAll(); } catch (err) { toast(err.message, 'error'); } }
    if (c === 'delete') deletePapers(ids);
    if (c === 'delpdf') deletePdfs(ids);
  });
}

/* ------------------------------------------------------------------ the PaperShelf menu (logo) */
async function brandMenu() {
  const menu = $('#brand-menu');
  if (menu.classList.contains('open')) { menu.classList.remove('open'); return; }
  const upd = Updates.info && Updates.info.available;
  let installed = true;
  try { installed = !!(await api('/api/app-status')).installed; } catch (e) { /* ignore */ }
  const item = (act, icon, label, small = '') => `<button type="button" data-bm="${act}"><span class="mi">${ic(icon)}</span><span><b>${label}</b>${small ? `<small>${small}</small>` : ''}</span></button>`;
  const here = ['people', 'lab', 'home', 'write'].includes(state.tab) ? state.tab : isDiscover() ? 'discover' : 'library';
  const tool = (act, icon, label, small) => item(act, icon, label, small).replace('<button ', `<button class="${here === act ? 'on' : ''}" `);
  menu.innerHTML = `<div class="bm-head"><img src="/static/icons/icon-64.png" alt=""><div><b>PaperShelf ${esc(state.version || '')}</b><small>${state.papers.length} papers · ${state.groups.length} labels · ${(state.shares || []).length} groups</small></div></div>
    ${upd ? item('install-update', 'upload', `Install PaperShelf ${esc(Updates.info.latest)}`, 'A new version is available') + '<div class="bm-sep"></div>' : ''}
    <div class="bm-title">The places of PaperShelf</div>
    ${tool('home', 'home', 'Home', 'Your desk: what to read, what to write, what needs you, and every tool')}
    ${tool('library', 'books', 'Library', 'Your papers: reading list, all papers, labels, citation map, review tables – and Discover')}
    ${tool('write', 'pen', 'Write', 'The documents of all your groups: write together, comment, cite your papers')}
    ${tool('lab', 'flask', 'Lab', 'The research space of your groups: ideas, plans, tasks, documents')}
    ${tool('people', 'user', 'Researchers', 'Profiles of the people you follow: publications, citations, h-index')}
    <div class="bm-sep"></div>
    ${item('groups', 'group', 'Groups', 'Create or join a group, open its library, lab and chats')}
    ${item('export', 'export', 'Export references or notes', 'All papers, a view, or chosen labels')}
    ${item('stats', 'chart', 'Reading stats')}
    <div class="bm-sep"></div>
    ${installed ? '' : item('app', 'download', 'Install PaperShelf as an app', 'Own icon in the Dock / taskbar')}
    ${item('quit', 'power', 'Quit PaperShelf', 'Stops it on this computer')}`;
  menu.classList.add('open');
  menu.onclick = async e => {
    const b = e.target.closest('[data-bm]'); if (!b) return;
    menu.classList.remove('open');
    const a = b.dataset.bm;
    if (a === 'update') syncNow();
    if (a === 'install-update' || a === 'check') Updates.quick();
    if (a === 'topic') { setTab('discover'); setTimeout(() => (document.querySelector('#t-q') || document.querySelector('[data-topic]'))?.focus?.(), 300); }
    if (a === 'bulk') { if (state.tab !== 'library') setTab(state.libScope === 'library' ? 'library' : 'reading'); openBulkAdd(); }
    if (a === 'export') openExport();
    if (a === 'feed') Feed.open();
    if (a === 'stats') Stats.open();
    if (a === 'checklib') { const t = toast('Checking your library…', 'info', 0); Smart.runChecks({force: true}).catch(err => toast(err.message, 'error')).finally(() => t.close()); }
    if (a === 'shares' || a === 'groups') Shares.page();
    if (a === 'home') setTab('home');
    if (a === 'write') setTab('write');
    if (a === 'library') setTab(state.libScope === 'library' ? 'library' : 'reading');
    if (a === 'discover') setTab('discover');
    if (a === 'people') setTab('people');
    if (a === 'lab') setTab('lab');
    if (a === 'app') { openSettings('general'); }
    if (a === 'settings') openSettings();
    if (a === 'guide') Help.open('start');
    if (a === 'status') Help.open('status');
    if (a === 'quit') quitApp();
  };
}

async function quitApp() {
  const ok = await confirmBox('Quit PaperShelf?', 'PaperShelf stops on this computer. Everything is already saved. Start it again with its icon or with start.command / start.bat.', {ok: 'Quit'});
  if (!ok) return;
  try { await api('/api/quit', {method: 'POST'}); }
  catch (err) { toast(err.message, 'info', 8000); return; }
  document.body.innerHTML = `<div class="quit-screen"><img src="/static/icons/icon-192.png" alt="" width="96" height="96"><h2>PaperShelf has been closed</h2><p>You can close this window. Start PaperShelf again with its icon or with start.command / start.bat.</p></div>`;
  setTimeout(() => { try { window.close(); } catch (e) { /* not allowed */ } }, 600);
}

/* ------------------------------------------------------------------ SCImago tables imported by hand */
function compactYears(ys) {
  const a = [...ys].sort((x, y) => x - y); const out = [];
  for (let i = 0; i < a.length; i++) { let j = i; while (j + 1 < a.length && a[j + 1] === a[j] + 1) j++; out.push(j > i ? `${a[i]}–${a[j]}` : `${a[i]}`); i = j; }
  return out.join(', ');
}
async function importSjrFiles(files) {
  if (!files.length) return null;
  const fd = new FormData(); files.forEach(f => fd.append('file', f));
  if (files.length === 1 && !/(19|20)\d\d/.test(files[0].name)) {
    const y = await askText('Which year is this table?', {label: 'The year is not in the file name.', placeholder: 'e.g. 2024', ok: 'Import'});
    if (!y) return null; fd.append('year', y);
  }
  try {
    const d = await api('/api/sjr/import', {method: 'POST', form: fd});
    toast(`Imported ${d.imported.map(x => x.year).join(', ')} (${d.imported.reduce((n, x) => n + x.journals, 0).toLocaleString()} journal rows).${d.problems.length ? ' ' + d.problems.join(' ') : ''}`, d.problems.length ? 'info' : 'ok', 9000);
    return d;
  } catch (err) { toast(err.message, 'error', 12000); return null; }
}

/* ------------------------------------------------------------------ library access */
function proxyRow(x) {
  return `<div class="proxy-row" data-id="${esc(x.id || '')}"><input class="input px-name" placeholder="Name, e.g. My University" value="${esc(x.name)}">
    <input class="input px-tpl" placeholder="https://ezproxy.uni.edu/login?url=" value="${esc(x.template)}">
    <button class="btn small" data-pxtest title="Open a subscription-only article through this library">Test</button><button class="btn small" data-pxdel title="Remove">✕</button></div>`;
}
function proxiedUrl(tpl, p) {
  const target = p.doi ? `https://doi.org/${p.doi}` : p.url;
  if (tpl.includes('{doi}') && p.doi) return tpl.replace('{doi}', encodeURIComponent(p.doi));
  if (tpl.includes('{url}')) return tpl.replace('{url}', encodeURIComponent(target));
  return tpl + target;
}
async function openForLogin(id) {
  const p = paperById(id);
  const link = p.doi ? `https://doi.org/${p.doi}` : p.url;
  if (!link) { toast('This paper has no DOI or link to open.', 'error'); return; }
  window.open(link, '_blank', 'noopener');
  try { await api(`/api/papers/${id}/await`, {method: 'POST'}); } catch (e) { /* ignore */ }
  toast('On the publisher page choose “Access through your institution” / “Log in via your university”, sign in, and download the PDF – PaperShelf will attach it automatically.', 'info', 15000);
  schedulePoll(1500);
}
async function getVia(id, proxyId) {
  const p = paperById(id);
  const px = (state.settings.proxies || []).find(x => x.id === proxyId) || (state.settings.proxies || [])[0];
  if (!px || !(p.doi || p.url)) { toast('This paper has no DOI or link to open.', 'error'); return; }
  window.open(proxiedUrl(px.template, p), '_blank', 'noopener');
  try { await api(`/api/papers/${id}/await`, {method: 'POST'}); } catch (e) { /* ignore */ }
  toast(`Opened through ${px.name}. Log in if asked, then download the PDF – PaperShelf will attach it automatically.`, 'info', 12000);
  schedulePoll(1500);
}
let lastEvent = 0, pollTimer = null, warnedFolder = false;
function schedulePoll(ms) { clearTimeout(pollTimer); pollTimer = setTimeout(pollEvents, ms); }
async function pollEvents() {
  let next = 15000;
  try {
    const d = await api(`/api/events?after=${lastEvent}`);
    for (const e of d.events) { lastEvent = Math.max(lastEvent, e.id); handleEvent(e); }
    if (d.error && d.watching && !warnedFolder) {
      warnedFolder = true;
      toast(`PaperShelf can't read your Downloads folder. On a Mac: System Settings → Privacy & Security → Files and Folders → allow Terminal to access “Downloads”. (${d.error})`, 'error', 15000);
    }
    if (d.watching) next = 3000;
  } catch (e) { /* server stopped */ }
  schedulePoll(next);
}
async function handleEvent(e) {
  if (PANEL) { if (e.type === 'attached') await loadLibrary().catch(() => {}); return; }      // the main window tells
  if (e.type === 'attached') {
    await loadLibrary().catch(() => {});
    toast(`📎 PDF attached to “${truncate(e.title, 70)}” (${e.file}).`, 'ok', 8000);
  } else if (e.type === 'unmatched' && e.candidates?.length) {
    const m = modal(`<h3>New PDF in your Downloads</h3><p class="muted"><b>${esc(e.file)}</b> doesn't contain a DOI PaperShelf recognises. Is it one of these?</p>
      ${e.candidates.map(c => `<button class="btn" style="display:block;width:100%;text-align:left;margin-bottom:6px" data-attach="${c.id}">📎 ${esc(truncate(c.title, 110))}</button>`).join('')}
      <div class="modal-actions"><button class="btn" data-close>No, ignore it</button></div>`);
    $$('[data-attach]', m.el).forEach(b => b.onclick = async () => {
      try { const d = await api('/api/watcher/attach', {method: 'POST', body: {path: e.path, paper_id: +b.dataset.attach}}); upsertPaper(d.paper); renderAll(); m.close(); toast('PDF attached.', 'ok'); }
      catch (err) { toast(err.message, 'error'); }
    });
  }
}
// in the panel next to a document: put the citation of a paper in the text (docs.js, citeFromPanel)
function citeInText(id) { const p = paperById(id); if (p) window.parent.postMessage({papershelf: 'cite', id, groups: p.share_ids || []}, location.origin); }
const citeBtn = (id, cls = 'btn small') => PANEL ? `<button class="${cls} cite-in" data-citein="${id}" title="Cite this paper in the text, where the cursor is">❝ Cite</button>` : '';
function setTab(tab, {keepView = false} = {}) {
  if (PANEL && tab === 'home') tab = 'library';
  if (state.tab === 'write' && tab !== 'write' && typeof Write !== 'undefined') Write.leave();
  if (tab === 'reading' || tab === 'library' || tab === 'discover') {
    // each button shows its whole page (no label or keyword selected) – Discover can keep the label you were looking at
    const area = tab === 'reading' ? 'reading' : 'library';
    const keep = keepView && ['group', 'share'].includes(state.view.type);
    state.area = area; if (tab !== 'discover') state.libScope = area; state.selected.clear(); state.keyword = null; state.lastIndex = null;
    if (!keep) state.view = homeView();
    if (tab === 'discover') state.mode = 'discover';
    else if (tab === 'reading' || state.mode === 'discover') state.mode = 'list';
    state.tab = 'library';
  } else state.tab = tab;
  savePrefs();
  document.body.classList.toggle('tab-people', state.tab === 'people');
  document.body.classList.toggle('tab-home', state.tab === 'home');
  document.body.classList.toggle('tab-write', state.tab === 'write');
  document.body.classList.toggle('tab-lab', state.tab === 'lab');
  document.body.classList.toggle('area-reading', state.tab === 'library' && state.area === 'reading');
  document.body.classList.toggle('tab-discover', isDiscover());
  const on = ['people', 'lab', 'write'].includes(state.tab) ? state.tab : state.tab === 'home' ? '' : 'library';   // Home is the logo; Discover is a part of the Library
  $('#brand-btn').classList.toggle('on', state.tab === 'home');   // Reading list and All papers are two views of the Library
  $$('#tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === on));
  $$('#scope-seg [data-scope]').forEach(b => b.classList.toggle('on', b.dataset.scope === (isDiscover() ? 'discover' : state.area)));
  document.body.classList.remove('side-open'); Side.apply();
  if (state.tab === 'home') { Graph.stop(); closeDetail(); Docs.leave(); Home.show(); }
  else if (state.tab === 'write') { Graph.stop(); closeDetail(); Write.show(); }
  else if (state.tab === 'people') { Graph.stop(); Docs.leave(); People.show(); }
  else if (state.tab === 'lab') { Graph.stop(); closeDetail(); Lab.show(); }
  else { closeDetail(); renderAll(); renderMode(true); }
}

/* ------------------------------------------------------------------ styles, sync, citations */
async function setDefaultStyle(style) {
  try { const d = await api('/api/settings', {method: 'PUT', body: {default_style: style}}); state.settings = d.settings; }
  catch (err) { toast(err.message, 'error'); }
}

function updateSyncButton() {
  const b = $('#sync-btn'); const s = state.settings;
  b.style.display = '';
  const what = [s.sync_repo ? 'sync your library with your other computers' : '', ((state.shares || []).length || s.share_gist) ? 'update your groups' : '', 'check for a new version of PaperShelf'].filter(Boolean);
  b.title = syncStep ? syncStep : (s.last_sync_error ? `⚠ Last library sync failed: ${s.last_sync_error}\n` : '') + 'Update now: ' + what.join(', ') +
    (s.last_sync ? `\n(last library sync: ${new Date(s.last_sync).toLocaleString()})` : '') + (syncDone ? `\n${syncDone}` : '');
  b.classList.toggle('warn', !!s.last_sync_error);
  if (typeof Account !== 'undefined') Account.paint();
}
let syncing = false, lastQuiet = Date.now();
// An update shows only the turning arrows: what it is doing, and what the last one found, are in the button's tooltip.
let syncRuns = 0, syncStep = '', syncDone = '';
function syncStart(step) { syncRuns++; $('#sync-btn').classList.add('spinning'); syncSay(step); }
function syncSay(step) { syncStep = step; updateSyncButton(); }
function syncEnd(done) {
  syncRuns = Math.max(0, syncRuns - 1);
  if (done) syncDone = `Last update, ${new Date().toLocaleTimeString([], {hour: '2-digit', minute: '2-digit'})}: ${done}`;
  if (!syncRuns) { $('#sync-btn').classList.remove('spinning'); syncStep = ''; }
  updateSyncButton();
}
// What an update has to say: in the free space of the header, next to the name, so it covers nothing. A problem stays until closed or until
// the next update. opt: ok (not a problem), pct (a progress bar: 0–100, or null while the length is not known), click, ms (goes away by itself)
let noticeT = null;
function notice(msg, opt = {}) {
  if (!opt.up && typeof Updates !== 'undefined' && Updates.busy) return;      // a new version is being installed: its progress stays
  const el = $('#notice'), bar = opt.pct !== undefined; clearTimeout(noticeT);
  if (!(msg && bar && el.classList.contains('prog'))) el.innerHTML = !msg ? '' : bar ? '<span class="nc-t"></span><span class="nc-bar" role="progressbar" aria-label="Update"><i></i></span>'
    : '<button type="button" class="nc-t"></button><button type="button" class="nc-x" aria-label="Close" title="Close">×</button>';
  el.classList.toggle('show', !!msg); el.classList.toggle('ok', !!opt.ok || bar); el.classList.toggle('prog', !!msg && bar);
  if (!msg) return;
  const t = el.querySelector('.nc-t'); t.textContent = msg; t.title = msg;
  if (bar) { const b = el.querySelector('.nc-bar'); b.classList.toggle('indet', opt.pct == null); b.firstChild.style.width = (opt.pct == null ? 100 : opt.pct) + '%'; return; }
  t.onclick = opt.click || (() => modal(`<h3>Update</h3><p style="overflow-wrap:anywhere">${esc(msg)}</p><div class="modal-actions"><button class="btn primary" data-close>OK</button></div>`));
  el.querySelector('.nc-x').onclick = () => notice('');
  if (opt.ms) noticeT = setTimeout(() => notice(''), opt.ms);
}
document.addEventListener('visibilitychange', async () => {   // coming back to the app: fetch what the other computers did (quietly)
  const s = state.settings || {};
  if (document.visibilityState !== 'visible' || syncing || !s.sync_repo || s.sync_auto !== '1' || Date.now() - lastQuiet < 120000) return;
  lastQuiet = Date.now();
  try { const d = await api('/api/sync', {method: 'POST'}); state.settings = d.settings; const st = d.stats;
    if (st.added || st.updated || st.removed) { await loadLibrary(); syncDone = `Library updated from your other computers (${[st.added && st.added + ' new', st.updated && st.updated + ' updated', st.removed && st.removed + ' removed'].filter(Boolean).join(', ')}).`; }
    updateSyncButton(); } catch (e) { /* silent */ }
});
async function syncNow() {
  // one button for everything: your library on your other computers, shared labels & notes, new app versions
  if (syncing) return;
  syncing = true; notice(''); syncStart('Updating…');
  const done = [], problems = []; let newVersion = null;
  if (state.settings.sync_repo) {
    syncSay('Syncing your library with your other computers…');
    try {
      const d = await api('/api/sync', {method: 'POST'});
      state.settings = d.settings; const st = d.stats;
      const bits = [st.added && `${st.added} new`, st.updated && `${st.updated} updated`, st.removed && `${st.removed} removed`,
        st.pdfs_down && `${st.pdfs_down} PDFs received`, st.pdfs_up && `${st.pdfs_up} PDFs sent`].filter(Boolean);
      done.push(`library synced${bits.length ? ' (' + bits.join(', ') + ')' : ''}`);
      if (st.clock) problems.push(st.clock);
    } catch (err) {
      problems.push('library sync: ' + err.message);
      try { const d = await api('/api/settings'); state.settings = d.settings; } catch (e) { /* ignore */ }
    }
  }
  if ((state.shares || []).length || state.settings.share_gist) {
    syncSay('Updating groups…');
    try {
      const d = await api('/api/shares/sync', {method: 'POST', body: {}});
      const L = Object.values(d.result.lists || {});
      const added = L.reduce((n, r) => n + (r.added || 0), 0);
      done.push(`groups updated${added ? ` (${added} new paper${added > 1 ? 's' : ''})` : ''}`);
      const bad = Object.entries(d.result.lists || {}).filter(([, r]) => r.error || (r.errors || []).length);
      if (bad.length) {
        const [sid, r] = bad[0], nm = (state.shares || []).find(x => x.id === sid)?.name || 'a group', why = String(r.error || (r.errors || [])[0] || '').slice(0, 160);
        problems.push(`group “${nm}”: ${why}${bad.length > 1 ? ` (and ${bad.length - 1} more group${bad.length > 2 ? 's' : ''})` : ''}`);
      }
    } catch (err) { problems.push('groups: ' + err.message); }
  }
  const fd = Feed.data;
  if (!fd || fd.followed.some(f => !f.muted) || fd.topics.length) {
    syncSay('Looking for new papers by the researchers you follow…');
    try { const d = await Feed.check({quiet: true}); if (d && d.new) done.push(`${d.new} new paper${d.new > 1 ? 's' : ''} in What's new`); }
    catch (err) { problems.push("What's new: " + err.message); }
  }
  if (state.settings.lib_check !== '') {
    syncSay('Checking your library (retractions, published versions)…');
    try { const d = await Smart.runChecks({quiet: true}); if (d.summary && d.summary.length) done.push(...d.summary); }
    catch (err) { problems.push('library check: ' + err.message); }
  }
  syncSay('Checking for a new version of PaperShelf…');
  try { const d = await Updates.check({force: true}); if (d.available) newVersion = d; else if (d.configured !== false) done.push(`PaperShelf ${d.current} is the latest version`); }
  catch (err) { problems.push('update check: ' + err.message); }
  try { await loadLibrary(); } catch (e) { /* ignore */ }
  syncing = false; syncEnd(done.length ? done.join(' · ') + '.' : '');
  if (problems.length) notice('⚠ ' + problems.join(' · '));
  if (newVersion && state.settings.update_auto !== '') Updates.quick();      // otherwise the ⬆ Update button is there
}

function citationSection(p) {
  if (!p.openalex_id) {
    return `<div class="fld"><span>Citation network</span><div class="net-box muted">${p.doi || p.arxiv_id
      ? `No citation data yet. <button class="btn small" data-act="getcites">Get citation data</button>`
      : 'Needs a DOI or arXiv ID to look up citations.'}</div></div>`;
  }
  const byOa = new Map(state.papers.filter(x => x.openalex_id).map(x => [x.openalex_id, x]));
  const cites = (p.refs || []).map(r => byOa.get(r)).filter(Boolean);
  const citedBy = state.papers.filter(x => x.id !== p.id && (x.refs || []).includes(p.openalex_id));
  const li = arr => arr.slice(0, 12).map(x => `<li><button class="linklike" data-open="${x.id}">${esc(truncate(x.title, 90))}</button> <span class="muted">${esc(shortAuthors(x))} ${x.year || ''}</span></li>`).join('') + (arr.length > 12 ? `<li class="muted">…and ${arr.length - 12} more</li>` : '');
  return `<div class="fld"><span>Citation network</span><div class="net-box">
    <div>Cited <b>${(p.cited_by_count ?? 0).toLocaleString()}</b> times overall · cites <b>${(p.refs || []).length}</b> works</div>
    ${cites.length ? `<div class="net-sub">Cites ${cites.length} paper${cites.length > 1 ? 's' : ''} in your library:</div><ul>${li(cites)}</ul>` : ''}
    ${citedBy.length ? `<div class="net-sub">Cited by ${citedBy.length} paper${citedBy.length > 1 ? 's' : ''} in your library:</div><ul>${li(citedBy)}</ul>` : ''}
    ${!cites.length && !citedBy.length ? '<div class="muted">Not connected to other papers in your library yet.</div>' : ''}
  </div></div>`;
}

async function fetchCitations(ids, {quiet = false} = {}) {
  let ok = 0; const t = ids.length > 1 ? toast(`Getting citation data… 0/${ids.length}`, 'info', 0) : null;
  for (const [i, id] of ids.entries()) {
    t?.set(`Getting citation data… ${i + 1}/${ids.length}`);
    try { const d = await api(`/api/papers/${id}/citations`, {method: 'POST'}); upsertPaper(d.paper); ok++; }
    catch (err) { if (err.data?.paper) upsertPaper(err.data.paper); if (ids.length === 1 && !quiet) toast(err.message, 'error'); }
  }
  t?.close(); renderAll();
  if (ids.length > 1 && !quiet) toast(`Citation data found for ${ok} of ${ids.length} papers.`, ok ? 'ok' : 'info');
  return ok;
}

async function highlightsToNotes(id, shareId = null) {
  try {
    const d = await api(`/api/papers/${id}/annotations`);
    if (!d.annotations.length) { toast('No highlights yet.'); return; }
    if (shareId === null) {  // paper in a shared label: ask where the note goes
      const T = await Notes.targets(id);
      shareId = T.length > 1 ? await chooseNoteTarget(T, 'Copy the highlights into a note') : '';
      if (shareId === null) return;
    }
    const block = '### Highlights\n' + d.annotations.map(a => `- **p. ${a.page}**: ==${a.text.trim().replace(/\s+/g, ' ')}==${a.note ? ` → ${a.note}` : ''}`).join('\n');
    const r = await Notes.add(id, block, shareId);
    if (r) toast(shareId ? 'Highlights added as a public note – the group will see it.' : 'Highlights copied into a private note.', 'ok', 6000);
  } catch (err) { toast(err.message, 'error'); }
}
function chooseNoteTarget(T, title) {
  return new Promise(resolve => {
    const m = modal(`<h3>${esc(title)}</h3><p class="muted small">This paper is in a group: the note can stay private or be seen by the group.</p>
      <div class="note-targets">${T.map(t => `<button class="share-opt" data-t="${esc(t.v)}"><b>${esc(t.label)}</b><small>${t.v ? 'All members see it, with your name' : 'Only in your library'}</small></button>`).join('')}</div>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button></div>`);
    let res = null; m.onclose = () => resolve(res);
    m.el.addEventListener('click', e => { const b = e.target.closest('[data-t]'); if (b) { res = b.dataset.t; m.close(); } });
  });
}

/* ------------------------------------------------------------------ modes */
function renderMode(scopeChanged = false) {
  $('#mode-seg').style.visibility = state.area === 'reading' || state.mode === 'discover' ? 'hidden' : '';   // the reading list is just the list; Discover is a page of its own
  if (state.area === 'reading') state.mode = 'list';
  $$('#mode-seg [data-mode]').forEach(b => b.classList.toggle('on', b.dataset.mode === state.mode));
  $('#list').style.display = state.mode === 'list' ? '' : 'none';
  $('#list-toolbar').style.display = state.mode === 'list' ? '' : 'none';
  $('#map-view').style.display = state.mode === 'map' ? 'flex' : 'none';
  $('#discover-view').style.display = state.mode === 'discover' ? 'block' : 'none';
  $('#review-view').style.display = state.mode === 'table' ? 'block' : 'none';
  if (state.mode === 'table') Review.render();
  if (state.mode === 'map') Graph.render(filteredPapers(), scopeChanged);
  else Graph.stop();
  if (state.mode === 'discover') Discover.render(scopeChanged);
}
function setMode(mode) { state.mode = mode; savePrefs(); renderMode(true); }

/* ------------------------------------------------------------------ events */
function bind() {
  // the header can be one or two rows: the panels that start below it follow its real height
  const hdr = document.querySelector('header');
  if (hdr && window.ResizeObserver) new ResizeObserver(() => document.documentElement.style.setProperty('--hdr', hdr.offsetHeight + 'px')).observe(hdr);
  // Add bar
  $('#add-form').addEventListener('submit', async e => {
    e.preventDefault();
    const inp = $('#add-input'); const v = inp.value.trim(); if (!v) { inp.focus(); return; }
    if (typeof Suggest !== 'undefined') Suggest.close();
    const btn = $('#add-btn'); setBusy(btn, true, 'Looking up…');
    try {
      const d = await addOne(v); inp.value = '';
      upsertPaper(d.paper); renderAll(); openDetail(d.paper.id);
      const g = currentGroupId() ? ` → ${groupPath(currentGroupId())}` : '';
      toast(d.duplicate ? 'Already in your library – opened it.' : `Added: ${truncate(d.paper.title, 80)}${g}`, d.duplicate ? 'info' : 'ok');
    } catch (err) {
      if (err.data?.nomatch && typeof Suggest !== 'undefined') { inp.focus(); Suggest.show(v, {fromError: true}); }
      else toast(err.message, 'error', 9000);
    }
    finally { setBusy(btn, false); }
  });
  $('#add-input').addEventListener('paste', e => {
    const text = (e.clipboardData || window.clipboardData)?.getData('text') || '';
    const lines = text.split(/\r?\n/).map(s => s.trim()).filter(Boolean);
    if (lines.length > 1) { e.preventDefault(); openBulkAdd(lines.join('\n')); }
  });
  document.addEventListener('click', e => { const b = e.target.closest('[data-citein]'); if (b) { e.preventDefault(); e.stopPropagation(); citeInText(+b.dataset.citein); } }, true);
  $('#panel-back').addEventListener('click', () => setTab(state.libScope === 'reading' ? 'reading' : 'library'));
  $('#brand-btn').addEventListener('click', () => { $('#more-menu').classList.remove('open'); setTab('home'); });
  document.addEventListener('click', e => { if (!e.target.closest('#brand-menu')) $('#brand-menu').classList.remove('open'); });
  document.addEventListener('keydown', e => { if (e.key === 'Escape') $$('.menu.open').forEach(m => m.classList.remove('open')); });
  $('#more-btn').addEventListener('click', e => { e.stopPropagation(); fillAddMenu(); $('#more-menu').classList.toggle('open'); });
  document.addEventListener('click', () => $('#more-menu').classList.remove('open'));
  $('#more-menu').addEventListener('click', e => {
    const b = e.target.closest('[data-va]'); if (!b) return;
    $('#more-menu').classList.remove('open');
    const k = b.dataset.va;
    if (k === 'pdf') { $('#import-input').value = ''; $('#import-input').click(); }
    if (k === 'many') openBulkAdd();
    if (k === 'manual') addManual();
    if (k === 'label') createGroup(state.view.type === 'group' ? state.view.id : null);
    if (k === 'share') Shares.startMenu();
    if (k === 'groups') Shares.page();
  });
  $('#import-input').addEventListener('change', e => importPdfs(e.target.files));
  $('#attach-input').addEventListener('change', e => { if (e.target.files[0] && attachFor) uploadAttach(attachFor, e.target.files[0]); });

  // Search & sort
  let st = null;
  $('#search').addEventListener('input', e => { clearTimeout(st); st = setTimeout(() => { state.search = e.target.value.trim(); renderList(); renderKeywords(); searchPdfs(); }, 120); });
  $('#sort').innerHTML = Object.entries(SORTS).map(([k, [label]]) => `<option value="${k}">${label}</option>`).join('');
  $('#sort').value = state.sort;
  $('#sort').addEventListener('change', e => { state.sort = e.target.value; savePrefs(); renderList(); });
  $('#details-toggle').addEventListener('change', e => { state.details = e.target.checked; savePrefs(); renderList(); });
  $('#arr-sel').addEventListener('change', e => {
    const v = e.target.value;
    state.arrange = {...(state.arrange || {}), [state.area]: v === 'list' ? 'list' : 'groups'};
    if (v !== 'list') state.grpMode = v;
    savePrefs(); renderList();
  });
  // moving a group: drag its title onto another group of the same level
  let grpDrag = null;
  const grpSiblings = head => [...head.parentElement.parentElement.children].filter(el => el.classList.contains('grp')).map(el => el.querySelector(':scope > .grp-head'));
  $('#list').addEventListener('dragstart', e => {
    const h = e.target.closest('.grp-head'); if (!h) return;
    grpDrag = h; e.dataTransfer.setData('text/plain', h.dataset.grp); e.dataTransfer.effectAllowed = 'move';
    e.stopPropagation(); h.parentElement.classList.add('grp-dragging');
  });
  $('#list').addEventListener('dragover', e => {
    if (!grpDrag) return;
    const sib = grpSiblings(grpDrag);
    let g = e.target.closest('.grp'), h = null;
    while (g) { const hh = g.querySelector(':scope > .grp-head'); if (sib.includes(hh)) { h = hh; break; } g = g.parentElement.closest('.grp'); }
    $$('#list .grp-drop-before, #list .grp-drop-after').forEach(x => x.classList.remove('grp-drop-before', 'grp-drop-after'));
    if (!h || h === grpDrag) return;
    e.preventDefault();
    const r = h.parentElement.getBoundingClientRect();
    h.parentElement.classList.add(e.clientY < r.top + Math.min(r.height / 2, 40) ? 'grp-drop-before' : 'grp-drop-after');
  });
  $('#list').addEventListener('drop', e => {
    if (!grpDrag) return;
    const target = $('#list .grp-drop-before, #list .grp-drop-after'); e.preventDefault();
    if (target) {
      const before = target.classList.contains('grp-drop-before');
      const keys = grpSiblings(grpDrag).map(h => h.dataset.grp).filter(k => k !== grpDrag.dataset.grp);
      const t = target.querySelector(':scope > .grp-head').dataset.grp;
      keys.splice(keys.indexOf(t) + (before ? 0 : 1), 0, grpDrag.dataset.grp);
      state.grpRank = {...(state.grpRank || {})}; keys.forEach((k, i) => { state.grpRank[k] = i; });
      savePrefs();
    }
    grpDrag = null; renderList();
  });
  $('#list').addEventListener('dragend', () => { if (grpDrag) { grpDrag = null; renderList(); } });
  $('#list').addEventListener('click', e => {
    if (e.target.closest('[data-grp-reset]')) { state.grpRank = {}; savePrefs(); renderList(); return; }
    const h = e.target.closest('[data-grp]');
    if (h) { const k = h.dataset.grp; state.grpClosed.has(k) ? state.grpClosed.delete(k) : state.grpClosed.add(k); savePrefs(); renderList(); return; }
    const a = e.target.closest('[data-grp-all]');
    if (a) { const keys = $$('#list [data-grp]').map(x => x.dataset.grp); if (a.dataset.grpAll === 'close') keys.forEach(k => state.grpClosed.add(k)); else { keys.forEach(k => state.grpClosed.delete(k)); state.grpClosed.clear(); } savePrefs(); renderList(); }
  });
  // clicking anywhere outside the details panel closes it (rows open another paper instead)
  // …but not while a field is being written: that click only leaves the field. Nor when the mouse was pressed inside, as when a text is selected and the mouse goes out
  let from = false, writing = false;
  document.addEventListener('pointerdown', e => { from = pressIn = !!e.target.closest?.('#detail'); writing = inDetail(); }, true);
  ['pointerup', 'pointercancel', 'dragend'].forEach(n => document.addEventListener(n, () => setTimeout(() => { pressIn = false; if (drawLater) { drawLater = false; if (state.openId && !inDetail()) renderDetail(); } }, 0), true));
  document.addEventListener('click', e => {
    if (!state.openId || !e.isTrusted || from || (writing && e.detail)) return;
    const t = e.target;
    if (t.closest('#detail, .row, .modal-wrap, .toast, .color-pop, .menu, .ctx-menu, #toasts, .reader, #reader, .help-panel, #help')) return;
    if (topModal() || Reader.isOpen() || Help.isOpen()) return;
    closeDetail();
  }, true);
  $('#incl-sub').addEventListener('change', e => { state.includeSub = e.target.checked; savePrefs(); renderAll(); });
  $('#filters').addEventListener('click', async e => {
    const c = e.target.closest('[data-clear]');
    if (c?.dataset.clear === 'kw') { state.keyword = null; renderList(); renderKeywords(); }
    if (c?.dataset.clear === 'search') { state.search = ''; $('#search').value = ''; state.ftHits = {}; renderList(); renderKeywords(); }
    if (e.target.id === 'kw-to-group') {
      const ids = state.visible.slice(); const label = paperById(ids[0])?.keywords.find(k => k.toLowerCase() === state.keyword) || state.keyword;
      const name = await askText('New label from keyword', {value: label, ok: 'Create', label: `Creates a label${currentGroupId() ? ' inside the current one' : ''} for the ${ids.length} papers shown.`});
      if (!name) return;
      const g = await createGroup(currentGroupId(), name);
      if (g) await assign(g.id, ids);
    }
  });

  // Sidebar
  $('#sidebar').addEventListener('click', e => {
    const tog = e.target.closest('[data-toggle]');
    if (tog) { const id = +tog.dataset.toggle; state.collapsed.has(id) ? state.collapsed.delete(id) : state.collapsed.add(id); savePrefs(); renderSidebar(); return; }
    const act = e.target.closest('[data-gact]');
    if (act) { const id = +act.dataset.id; ({sub: () => createGroup(id), rename: () => renameGroup(id), delete: () => deleteGroup(id),
      color: () => pickColor(act, state.groups.find(g => g.id === id)?.color || '', c => setGroupColor(id, c))})[act.dataset.gact](); return; }
    const kw = e.target.closest('[data-kw]');
    if (kw) { state.keyword = state.keyword === kw.dataset.kw ? null : kw.dataset.kw; state.selected.clear(); renderList(); renderKeywords(); return; }
    if (e.target.closest('[data-navmore]')) { state.navMore = !state.navMore; savePrefs(); renderSidebar(); return; }
    const sec = e.target.closest('[data-sec]');
    if (sec) { const k = sec.dataset.sec; state.closed.has(k) ? state.closed.delete(k) : state.closed.add(k); savePrefs(); renderSidebar(); return; }
    if (e.target.closest('[data-kwtoggle]')) { state.kwOpen = state.kwOpen === false; savePrefs(); renderKeywords(); return; }
    if (e.target.closest('[data-kwall]')) { state.kwAll = !state.kwAll; renderKeywords(); return; }
    if (e.target.closest('#kw-manage')) { manageKeywords(); return; }
    const nav = e.target.closest('[data-view]');
    if (nav) { const [type, value] = nav.dataset.view.split(':'); setView(value ? {type, value} : {type}); return; }
    const grp = e.target.closest('[data-group]');   // a click on the selected label deselects it
    if (grp) { const id = +grp.dataset.group; setView(state.view.type === 'group' && state.view.id === id ? homeView() : {type: 'group', id}); }
    const sh = e.target.closest('[data-share]');
    if (sh && !e.target.closest('button')) setView(state.view.type === 'share' && state.view.id === sh.dataset.share ? homeView() : {type: 'share', id: sh.dataset.share});
  });
  $('#sidebar').addEventListener('input', e => {
    if (e.target.id !== 'kw-filter') return;
    state.kwFilter = e.target.value; const pos = e.target.selectionStart;
    renderKeywords(); const f = $('#kw-filter'); if (f) { f.focus(); f.setSelectionRange(pos, pos); }
  });
  $('#sidebar').addEventListener('dblclick', e => { const grp = e.target.closest('[data-group]'); if (grp && !e.target.closest('button')) renameGroup(+grp.dataset.group); });
  $('#new-group').addEventListener('click', e => { e.stopPropagation(); createGroup(null); });

  // Drag & drop: papers -> groups, groups -> groups
  let dragKind = null, dragIds = [], dragId = 0;      // the papers, or the label
  document.addEventListener('dragstart', e => {
    const row = e.target.closest?.('.row');
    const grp = e.target.closest?.('.group-item');
    if (row) {
      const id = +row.dataset.id;
      const ids = state.selected.has(id) ? [...state.selected] : [id];
      dragKind = 'papers'; dragIds = ids; e.dataTransfer.setData('text/plain', JSON.stringify(ids));
      e.dataTransfer.setData('application/x-papershelf-papers', JSON.stringify(ids.map(i => ({id: i, groups: paperById(i)?.share_ids || []}))));      // into the text of a document: a citation (docs.js)
      e.dataTransfer.effectAllowed = 'copyMove';
      // a small label instead of the whole row, so you can see where you drop it
      const gh = document.createElement('div'); gh.className = 'drag-ghost';
      gh.textContent = ids.length > 1 ? `📄 ${ids.length} papers` : `📄 ${truncate(paperById(id)?.title || 'Paper', 42)}`;
      document.body.appendChild(gh); e.dataTransfer.setDragImage(gh, 14, 14); setTimeout(() => gh.remove(), 0);
    } else if (grp) {
      dragKind = 'group'; dragId = +grp.dataset.group; e.dataTransfer.setData('text/plain', grp.dataset.group); e.dataTransfer.effectAllowed = 'move';
    }
  });
  document.addEventListener('dragend', () => { dragKind = null; $$('.drop').forEach(x => x.classList.remove('drop')); Side.close(600); });
  // sidebar that hides by itself
  document.addEventListener('click', e => { if (e.target.closest('[data-sidepin], #side-toggle, #people-side-toggle')) { e.stopPropagation(); Side.toggle(); } }, true);  // ☰ / 📌: always open or hides by itself
  $('#side-hot').addEventListener('mouseenter', () => Side.open());
  $('#side-hot').addEventListener('dragenter', () => Side.open());
  document.addEventListener('mousemove', e => {  // moving away (a drag whose origin was drawn again ends without a word: here it is over)
    if (dragKind && !e.buttons) { dragKind = null; Drag.hideLine(); $$('.drop').forEach(x => x.classList.remove('drop')); }
    // from the open sidebar hides it again
    if (!dragKind && e.clientX > 300 && document.body.classList.contains('side-open') && !Side.timer2) {
      Side.timer2 = setTimeout(() => { Side.timer2 = null; }, 120); Side.close(250);
    }
  }, {passive: true});
  for (const sel of ['#sidebar', '#people-side']) {
    $(sel).addEventListener('mouseenter', () => clearTimeout(Side.timer));
    $(sel).addEventListener('mouseleave', () => { if (!dragKind) Side.close(); });
  }
  $('#people-side').addEventListener('click', e => { if (e.target.closest('[data-pid]')) Side.close(150); });
  $('#sidebar').addEventListener('dragenter', () => clearTimeout(Side.timer));
  $('#sidebar').addEventListener('click', e => {  // choosing a list or label closes the auto-hiding sidebar
    if (e.target.closest('button, .caret, [data-sec], [data-kwtoggle], [data-navmore], input')) return;
    if (e.target.closest('[data-view], [data-group], [data-share]')) Side.close(150);
  });
  $('#list').addEventListener('contextmenu', e => { const row = e.target.closest('.row'); if (row) rowMenu(e, +row.dataset.id); });
  $('#sidebar').addEventListener('contextmenu', e => { const g = e.target.closest('.group-item'); if (g) groupMenu(e, +g.dataset.group); });
  const SHELF = '.nav-item[data-view^="status:"], .nav-item[data-view="starred"]';      // where papers can be put, besides labels and groups
  // a label over another one: near its edges it goes before or after it, in the middle inside it. null: not there
  const labelSpot = e => {
    if (e.target.closest('#labels-head')) return {el: $('#labels-head'), into: null};
    const el = e.target.closest('.group-item'), id = el && +el.dataset.group; if (!el || descendants(dragId).has(id)) return null;
    const r = el.getBoundingClientRect(), y = (e.clientY - r.top) / r.height, g = state.groups.find(x => x.id === id), open = childrenOf(id).some(x => x.id !== dragId) && !state.collapsed.has(id);
    return y < .28 ? {el, ref: g, before: true} : y > .72 && !open ? {el, ref: g, before: false} : {el, into: id};
  };
  // what is folded opens when you stay on it
  let foldAt = null, foldT = 0;
  const unfold = e => {
    const el = e.target.closest('.nav-more, .group-item'), k = !el ? null : el.matches('.nav-more') ? 'more' : +el.dataset.group;
    if (k === foldAt) return; clearTimeout(foldT); foldAt = k;
    if (k === 'more' ? !state.navMore : k && k !== dragId && state.collapsed.has(k) && childrenOf(k).length) foldT = setTimeout(() => { if (!dragKind) return; if (k === 'more') state.navMore = true; else state.collapsed.delete(k); savePrefs(); renderSidebar(); }, 650);
  };
  $('#sidebar').addEventListener('dragover', e => {
    if (!dragKind) return; unfold(e);
    const s = dragKind === 'group' ? labelSpot(e) : null;
    const target = s ? (s.ref ? null : s.el) : dragKind === 'papers' ? e.target.closest('.group-item, .share-item.editable') || e.target.closest(SHELF) : null;
    $$('.drop').forEach(x => x !== target && x.classList.remove('drop'));
    if (s?.ref) Drag.showLine(s.el, s.before); else Drag.hideLine();
    if (target) target.classList.add('drop');
    if (target || s) e.preventDefault();
  });
  $('#sidebar').addEventListener('dragleave', e => { if (dragKind && !$('#sidebar').contains(e.relatedTarget)) { Drag.hideLine(); $$('.drop').forEach(x => x.classList.remove('drop')); clearTimeout(foldT); foldAt = null; } });
  $('#sidebar').addEventListener('drop', e => {
    $$('.drop').forEach(x => x.classList.remove('drop')); Drag.hideLine(); clearTimeout(foldT); foldAt = null;
    if (!dragKind) return;
    const kind = dragKind, s = kind === 'group' ? labelSpot(e) : null, id = dragId; dragKind = null;
    if (kind === 'group') { if (!s) return; e.preventDefault(); if (s.ref) moveGroup(id, s.ref.parent_id ?? null, s.ref.id, s.before); else moveGroup(id, s.into); return; }
    const target = e.target.closest('.group-item, .share-item.editable') || e.target.closest(SHELF); if (!target) return;
    e.preventDefault(); const ids = dragIds;
    if (target.dataset.share) Shares.addPapers(target.dataset.share, ids);
    else if (target.dataset.group) assign(+target.dataset.group, ids);
    else if (target.dataset.view === 'starred') setStatus(ids, {starred: true}, 'Starred');
    else { const v = target.dataset.view.split(':')[1]; setStatus(ids, {status: v}, v === 'reading' ? 'Reading now' : STATUS_LABEL[v]); }
  });
  Drag.sort($('#sharelist'), {item: '.share-item', key: el => el.dataset.share, move(el, ref, before) {
    state.shareRank = Drag.reorder(state.shares.map(x => x.id), el.dataset.share, ref.dataset.share, before); state.shares = byRank(state.shares); savePrefs(); renderSidebar();
  }});
  // the reading list in your own order
  const rowSpot = e => { if (dragKind !== 'papers' || !canOrder()) return null; const p = Drag.place($$('#list .row'), e); return p && !dragIds.includes(+p.ref.dataset.id) ? p : null; };
  $('#list').addEventListener('dragover', e => { if (dragKind !== 'papers') return; const p = rowSpot(e); if (!p) { Drag.hideLine(); return; } e.preventDefault(); Drag.showLine(p.ref, p.before); });
  $('#list').addEventListener('dragleave', e => { if (dragKind === 'papers' && !$('#list').contains(e.relatedTarget)) Drag.hideLine(); });
  $('#list').addEventListener('drop', e => { const p = rowSpot(e); if (!p) return; e.preventDefault(); Drag.hideLine(); dragKind = null; movePapers(dragIds, +p.ref.dataset.id, p.before); });

  // Files dropped on the window -> import
  let dragDepth = 0;
  const hasFiles = e => [...(e.dataTransfer?.types || [])].includes('Files');
  window.addEventListener('dragenter', e => { if (hasFiles(e)) { dragDepth++; $('#drop-overlay').classList.add('show'); } });
  window.addEventListener('dragleave', e => { if (hasFiles(e) && --dragDepth <= 0) { dragDepth = 0; $('#drop-overlay').classList.remove('show'); } });
  window.addEventListener('dragover', e => { if (hasFiles(e)) e.preventDefault(); });
  window.addEventListener('drop', e => {
    if (!hasFiles(e)) return;
    e.preventDefault(); dragDepth = 0; $('#drop-overlay').classList.remove('show'); if (e.dxDone) return;      // a picture for a document (docs.js)
    const row = e.target.closest?.('#detail') && state.openId;
    if (row && e.dataTransfer.files.length === 1) uploadAttach(state.openId, e.dataTransfer.files[0]);
    else importPdfs(e.dataTransfer.files);
  });

  // List
  $('#list').addEventListener('click', e => {
    if (e.target.closest('[data-stale-review]')) { Smart.staleReview(); return; }
    if (e.target.closest('[data-stale-hide]')) { try { localStorage.setItem('papershelf-stale-hidden', Date.now()); } catch (err) { /* ignore */ } renderList(); return; }
    const row = e.target.closest('.row'); if (!row) return;
    const id = +row.dataset.id; const p = paperById(id);
    if (e.target.closest('[data-alert]')) { openDetail(id); return; }
    if (e.target.closest('.star')) { savePaper(id, {starred: !p.starred}); return; }
    if (e.target.closest('[data-notes]')) { Notes.open(id); return; }
    if (e.target.closest('[data-pdfdel]')) { deletePdfs([id]); return; }
    const pq = e.target.closest('[data-pdfq]'); if (pq) { quickPdf(id, pq); return; }
    if (e.target.closest('[data-done]')) { savePaper(id, {status: 'read'}).then(pp => { if (pp) toast(`Marked as read: ${truncate(pp.title, 60)} – it is in the Library.`, 'ok'); }); return; }
    const chip = e.target.closest('[data-kw]');
    if (chip) { state.keyword = chip.dataset.kw; renderList(); renderKeywords(); return; }
    const gchip = e.target.closest('[data-goto]');
    if (gchip) { setView({type: 'group', id: +gchip.dataset.goto}); return; }
    const ftp = e.target.closest('[data-ftpage]');
    if (ftp) { Reader.open(id, +ftp.dataset.ftpage); return; }
    const schip = e.target.closest('[data-goto-share]');
    if (schip) { setView({type: 'share', id: schip.dataset.gotoShare}); return; }
    const idx = state.visible.indexOf(id);
    if (e.target.classList.contains('sel') || e.metaKey || e.ctrlKey || e.shiftKey) {
      if (e.shiftKey && state.lastIndex !== null) {
        const [a, b] = [state.lastIndex, idx].sort((x, y) => x - y);
        state.visible.slice(a, b + 1).forEach(i => state.selected.add(i));
      } else {
        state.selected.has(id) ? state.selected.delete(id) : state.selected.add(id);
      }
      state.lastIndex = idx; renderList(); return;
    }
    state.lastIndex = idx; openDetail(id);
  });
  document.addEventListener('click', e => { if (!e.target.closest('[data-online-search]')) return; e.preventDefault(); const q = state.search; $('#search').value = ''; state.search = ''; renderAll();
    const i = $('#add-input'); i.value = q; i.focus(); Suggest.show(q); });
  document.addEventListener('click', e => { if (e.target.closest('[data-goto-library]')) { e.preventDefault(); setTab('library'); } });
  document.addEventListener('click', e => { if (e.target.closest('[data-focus-add]')) { e.preventDefault(); if (state.tab === 'library' && !isDiscover()) $('#add-input').focus(); else openAddPaper(); } });
  $('#view-sub').addEventListener('click', e => { if (e.target.closest('[data-gaps]')) setTab('discover', {keepView: true}); });
  $('#view-title').addEventListener('click', e => { if (e.target.closest('[data-view-clear]')) setView(homeView()); });
  // the square at the top left switches "choose papers" on (boxes appear, nothing ticked) or off; Select all is a separate button
  $('#select-all').addEventListener('change', e => {
    state.selMode = e.target.checked; if (!state.selMode) state.selected.clear();
    renderList();
  });
  $('#sel-all-btn').addEventListener('click', () => { state.selMode = true; state.visible.forEach(id => state.selected.add(id)); renderList(); });
  $('#sel-none-btn').addEventListener('click', () => { state.selected.clear(); renderList(); });
  $('#sel-done-btn').addEventListener('click', () => { state.selMode = false; state.selected.clear(); renderList(); });
  $('#bulk-group').addEventListener('change', async e => {
    const v = e.target.value; e.target.value = '';
    const ids = [...state.selected];
    if (v === '__new') { const g = await createGroup(null); if (g) assign(g.id, ids); }
    else if (v) assign(+v, ids);
  });
  $('#bulk-remove').addEventListener('click', () => state.view.type === 'share'
    ? Shares.removePapers(state.view.id, [...state.selected]) : assign(state.view.id, [...state.selected], 'remove'));
  $('#bulk-share').addEventListener('change', e => { const v = e.target.value; e.target.value = ''; if (v) Shares.bulk(v, [...state.selected]); });
  $('#bulk-status').addEventListener('change', async e => {
    const status = e.target.value; e.target.value = ''; if (!status) return;
    try { const d = await api('/api/papers/bulk', {method: 'POST', body: {ids: [...state.selected], changes: {status}}}); d.papers.forEach(upsertPaper); renderAll(); }
    catch (err) { toast(err.message, 'error'); }
  });
  $('#bulk-pdf').addEventListener('click', () => bulkFindPdf([...state.selected]));
  $('#bulk-delpdf').addEventListener('click', () => deletePdfs([...state.selected]));
  $('#bulk-delete').addEventListener('click', () => deletePapers([...state.selected]));
  $('#bulk-notes').addEventListener('click', () => Notes.exportDialog([...state.selected]));
  $('#bulk-list').addEventListener('click', openShareList);
  $('#export-btn').addEventListener('click', openExport);
  $('#refcheck-btn').addEventListener('click', () => RefCheck.open());
  $('#abstracts-btn').addEventListener('click', () => Abstracts.open());
  $('#settings-btn').addEventListener('click', openSettings);
  $('#sync-btn').addEventListener('click', syncNow);
  $('#tabs').addEventListener('click', e => { const b = e.target.closest('[data-tab]'); if (b) setTab(b.dataset.tab === 'library' ? (state.libScope === 'library' ? 'library' : 'reading') : b.dataset.tab); });
  $('#scope-seg').addEventListener('click', e => { const b = e.target.closest('[data-scope]'); if (!b) return; if (b.dataset.scope === 'discover') { if (!isDiscover()) setTab('discover', {keepView: true}); return; } if (state.area === b.dataset.scope && !isDiscover()) return; setTab(b.dataset.scope === 'reading' ? 'reading' : 'library', {keepView: true}); });
  $('#mode-seg').addEventListener('click', e => { const b = e.target.closest('[data-mode]'); if (b) setMode(b.dataset.mode); });

  // Detail panel
  $('#close-detail').addEventListener('click', closeDetail);
  const body = $('#detail-body'); Entry.bind(body);
  body.addEventListener('change', e => {
    const id = state.openId; if (!id) return;
    if (e.target.id === 'cite-style') { setDefaultStyle(e.target.value).then(() => loadCitation(id)); return; }
    const gc = e.target.dataset.gcheck;
    if (gc) { const ids = $$('[data-gcheck]', body).filter(x => x.checked).map(x => +x.dataset.gcheck); savePaper(id, {group_ids: ids}, {rerender: false}); return; }
    if (e.target.dataset.au) {   // a name was typed in a row: a row with only a first name is not saved until the surname is there
      const rows = readAuthors(), bad = rows.filter(x => !x.family).length;
      $$('#au-rows .au-row').forEach(r => r.classList.toggle('bad', !r.querySelector('[data-au=family]').value.trim() && !!r.querySelector('[data-au=given]').value.trim()));
      if (!bad) savePaper(id, {authors: rows}, {rerender: false});
      return;
    }
    const f = e.target.dataset.f; if (!f) return;
    let v = e.target.value;
    if (f === 'authors') v = parseAuthors(v);
    if (f === 'type') Entry.retype(paperById(id), v);
    if (f === 'editors') { v = Entry.editors(v); e.target.value = v; }
    if (f === 'year') v = parseInt(v, 10) || null;
    savePaper(id, {[f]: v}, {rerender: false});
  });
  body.addEventListener('keydown', e => {
    if (e.target.id === 'kw-input' && e.key === 'Enter') {
      e.preventDefault();
      const words = e.target.value.split(/[;,]/).map(s => s.trim()).filter(Boolean); if (!words.length) return; e.target.value = '';
      const p = paperById(state.openId); const have = new Set(p.keywords.map(k => k.toLowerCase()));
      savePaper(p.id, {keywords: [...p.keywords, ...words.filter(w => !have.has(w.toLowerCase()))]}).then(() => $('#kw-input')?.focus());
    }
  });
  Drag.sort(body, {item: '.au-row', grip: '.dg', move(el, ref, before) {
    ref.parentNode.insertBefore(el, before ? ref : ref.nextSibling);
    const rows = readAuthors(); if (!rows.some(x => !x.family)) return savePaper(state.openId, {authors: rows}, {rerender: false});
  }});
  body.addEventListener('click', async e => {
    const id = state.openId; if (!id) return;
    const p = paperById(id);
    const jump = e.target.closest('[data-open]');
    if (jump) { openDetail(+jump.dataset.open); return; }
    const rowOf = el => el.closest('.au-row'), rowsEl = $('#au-rows');
    const saveAu = () => { const rows = readAuthors(); if (!rows.some(x => !x.family)) savePaper(id, {authors: rows}, {rerender: false}); };
    if (e.target.closest('#au-add')) { rowsEl.insertAdjacentHTML('beforeend', authorRow()); rowsEl.lastElementChild.querySelector('input').focus(); return; }
    if (e.target.closest('[data-audel]')) { const r = rowOf(e.target); if (rowsEl.children.length > 1) r.remove(); else r.querySelectorAll('input').forEach(x => { x.value = ''; }); saveAu(); return; }
    if (e.target.closest('#au-paste-go')) {
      const add = parseAuthors($('#au-paste').value); if (!add.length) return;
      const have = readAuthors(); rowsEl.innerHTML = authorRows([...have, ...add]); $('#au-paste').value = ''; saveAu(); return;
    }
    const del = e.target.closest('[data-kwdel]');
    if (del) { const kws = p.keywords.filter((_, i) => i !== +del.dataset.kwdel); savePaper(id, {keywords: kws}); return; }
    const s = e.target.closest('[data-status]');
    if (s) { savePaper(id, {status: s.dataset.status}); return; }
    const ls = e.target.closest('[data-lsugg]');
    if (ls) { savePaper(id, {group_ids: [...p.group_ids, +ls.dataset.lsugg]}).then(pp => { if (pp) toast(`Label added: ${groupPath(+ls.dataset.lsugg)}`, 'ok'); }); return; }
    const a = e.target.closest('[data-act]'); if (!a) return;
    const act = a.dataset.act;
    if (await Smart.detailAct(act, p)) return;
    if (act === 'findpdf') { setBusy(a, true, 'Searching…'); await findPdf(id); setBusy(a, false); }
    if (act === 'findabs') { Abstracts.look(id); return; }
    if (act === 'attach') pickAttach(id);
    if (act === 'openapp' || act === 'reveal') api(`/api/papers/${id}/open`, {method: 'POST', body: {reveal: act === 'reveal'}}).catch(err => toast(err.message, 'error'));
    if (act === 'copy') copyCitation(id);
    if (act === 'refresh') refreshMeta(id);
    if (act === 'star') savePaper(id, {starred: !p.starred});
    if (act === 'delete') deletePapers([id]);
    if (act === 'read') { if (e.shiftKey || e.metaKey || e.ctrlKey) Reader.popout(id); else Reader.open(id); }
    if (act === 'viaproxy') getVia(id, a.dataset.proxy);
    if (act === 'institution') openForLogin(id);
    if (act === 'getcites') { setBusy(a, true, 'Fetching…'); await fetchCitations([id]); setBusy(a, false); }
    if (act === 'hl-notes') highlightsToNotes(id);
    if (act === 'notes') Notes.open(id);
    if (act === 'delpdf') { deletePdfs([id]); return; }
    if (act === 'detach') { const ok = await confirmBox('Unlink the PDF?', 'The file stays in your PDF folder; it just won’t be linked to this paper anymore.', {ok: 'Unlink'}); if (ok) savePaper(id, {pdf_path: ''}); }
  });

  // Keyboard
  document.addEventListener('keydown', e => {
    const typing = /INPUT|TEXTAREA|SELECT/.test(document.activeElement?.tagName) || !!document.activeElement?.isContentEditable;
    if (e.key === 'Escape') {
      const m = topModal();
      if (Help.isOpen()) { Help.close(); return; }
      if (!m && Reader.isOpen()) { if (typing && document.activeElement.closest('#reader')) { document.activeElement.blur(); return; } Reader.close(); return; }
      if (m) { m.dispatchEvent(new MouseEvent('mousedown', {bubbles: true})); return; }
      if (typing) { document.activeElement.blur(); return; }
      if (state.openId) closeDetail(); else if (state.selected.size || state.selMode) { state.selected.clear(); state.selMode = false; renderList(); }
    }
    if (typing || topModal() || Reader.isOpen() || Help.isOpen() || state.tab === 'people' || state.tab === 'lab') return;
    if (e.key === '/') { e.preventDefault(); $('#search').focus(); }
    if (e.key === 'n') { e.preventDefault(); if (state.tab === 'library' && !isDiscover()) $('#add-input').focus(); else openAddPaper(); }
    if ((e.key === 'Backspace' || e.key === 'Delete') && state.selected.size) deletePapers([...state.selected]);
  });

  // Refresh when coming back to the tab (e.g. after using the browser button)
  document.addEventListener('visibilitychange', () => { if (!document.hidden) loadLibrary().catch(() => {}); });
}

function handleHash() {
  if (!location.hash) return;
  const h = new URLSearchParams(location.hash.slice(1));
  if (h.get('msg')) toast(h.get('msg'), 'ok', 7000);
  if (h.get('error')) toast(h.get('error'), 'error', 12000);
  if (h.has('install-app') && typeof AppInstall !== 'undefined') setTimeout(() => AppInstall.installPage(), 300);
  const pid = parseInt(h.get('paper'), 10);
  if (pid) openDetail(pid);
  const person = parseInt(h.get('person'), 10);
  if (person) { state.tab = 'people'; document.body.classList.add('tab-people'); $$('#tabs [data-tab]').forEach(b => b.classList.toggle('on', b.dataset.tab === 'people')); savePrefs(); People.openById(person); toast('Google Scholar data imported.', 'ok'); }
  history.replaceState(null, '', location.pathname);
}

// start once every script of the page has loaded (notes.js, shares.js… come after this file)
async function init() {
  loadPrefs(); bind();
  try { await loadLibrary(); } catch (err) { toast(err.message, 'error', 0); }
  if (PANEL) { state.mode = 'list'; setTab(state.libScope === 'reading' ? 'reading' : 'library'); }
  const start = PANEL ? '' : state.settings.start_page || 'home';  // Settings → General → Open PaperShelf on
  if (!PANEL) setTab(['home', 'library', 'write', 'people', 'lab'].includes(start) ? start : 'reading');
  handleHash();
  if (!PANEL) Updates.comeBack();
  try { lastEvent = (await api('/api/events?after=999999999')).last_id || 0; } catch (e) { /* ignore */ }
  schedulePoll(3000);
  if (PANEL) return;
  Help.welcome();
  storageCheck();
}
const sizeTxt = n => n >= 2 ** 30 ? (n / 2 ** 30).toFixed(1) + ' GB' : n >= 2 ** 20 ? Math.round(n / 2 ** 20) + ' MB' : (n ? Math.max(1, Math.round(n / 1024)) : 0) + ' KB';
/* once a day, only when the disk is nearly full: a hint where to clear room (nothing is ever deleted by itself) */
async function storageCheck() {
  try {
    const day = new Date().toISOString().slice(0, 10);
    if (localStorage.getItem('papershelf-storage-day') === day) return;
    const r = await api('/api/storage'); if (!r.low) return;
    localStorage.setItem('papershelf-storage-day', day);
    toast(`This computer is almost full (${sizeTxt(r.disk.free)} free); your PDFs use ${sizeTxt(r.total)}. Settings → Storage… shows which ones you could clear.`, 'info', 12000);
  } catch (e) { /* not important */ }
}
async function openStorage() {
  let r; try { r = await api('/api/storage'); } catch (e) { toast(e.message, 'error'); return; }
  const m = modal(`<h3>Storage</h3><div id="st-body"></div>`, {wide: true});
  let view = r.suggest_bytes ? 'suggest' : 'all'; const sel = new Set();
  const draw = () => {
    const used = r.disk.total ? Math.round(100 * (r.disk.total - r.disk.free) / r.disk.total) : 0;
    const rows = r.pdfs.filter(x => view === 'all' || x.suggest);
    const idle = d => d >= 365 ? `${Math.floor(d / 365)} y` : d >= 60 ? `${Math.floor(d / 30)} months` : d >= 14 ? `${Math.floor(d / 7)} weeks` : d + ' days';
    $('#st-body', m.el).innerHTML = `
      <p class="muted small">${r.count} PDF${r.count === 1 ? '' : 's'} use <b>${sizeTxt(r.total)}</b> in <code>${esc(r.folder)}</code>. ${r.disk.total ? `The disk has ${sizeTxt(r.disk.free)} free of ${sizeTxt(r.disk.total)} (${used}% used).` : ''}</p>
      ${r.disk.total ? `<div class="st-bar" title="Disk used"><i style="width:${used}%"></i></div>` : ''}
      <div class="st-tabs"><button class="btn small ${view === 'suggest' ? 'primary' : ''}" data-v="suggest">Could be cleared (${r.pdfs.filter(x => x.suggest).length} · ${sizeTxt(r.suggest_bytes)})</button><button class="btn small ${view === 'all' ? 'primary' : ''}" data-v="all">All PDFs, largest first</button></div>
      <p class="muted small">${view === 'suggest' ? 'Not opened for 3 months or more, not in your reading queue, and PaperShelf can find them again (DOI, arXiv or link).' : 'Marked <b>only copy</b>: no DOI or link to download it again.'} The papers, notes and highlights stay; PDFs go to the Trash, so you can still get them back.</p>
      <div class="st-list">${rows.map(x => `<label class="st-row"><input type="checkbox" data-id="${x.id}" ${sel.has(x.id) ? 'checked' : ''}><span class="st-t">${esc(x.title)}${x.year ? ` <small>(${x.year})</small>` : ''}</span><span class="st-m">${x.again ? '' : '<b class="st-only">only copy</b> '}${idle(x.idle_days)} ago</span><span class="st-s">${sizeTxt(x.size)}</span></label>`).join('') || '<p class="muted small" style="padding:14px 4px">Nothing to suggest right now.</p>'}</div>
      <div class="modal-actions"><span class="muted small" style="margin-right:auto">${sel.size ? `${sel.size} selected · ${sizeTxt(r.pdfs.filter(x => sel.has(x.id)).reduce((a, x) => a + x.size, 0))}` : ''}</span><button class="btn" data-close>Close</button><button class="btn danger" id="st-del" ${sel.size ? '' : 'disabled'}>Move to Trash</button></div>`;
  };
  draw();
  m.el.addEventListener('click', async e => {
    const v = e.target.closest('[data-v]')?.dataset.v; if (v) { view = v; draw(); return; }
    const cb = e.target.closest('input[data-id]'); if (cb) { const id = +cb.dataset.id; cb.checked ? sel.add(id) : sel.delete(id); draw(); return; }
    if (e.target.id === 'st-del' && sel.size) {
      const only = r.pdfs.filter(x => sel.has(x.id) && !x.again).length;
      if (!await confirmBox(`Move ${sel.size} PDF${sel.size === 1 ? '' : 's'} to the Trash?`, only ? `${only} of them can't be downloaded again by PaperShelf (no DOI or link): they stay in the Trash until you empty it.` : 'PaperShelf can download them again whenever you open the paper.', {ok: 'Move to Trash', danger: true})) return;
      try { const d = await api('/api/papers/pdf/delete', {method: 'POST', body: {ids: [...sel]}}); toast(`${d.deleted} PDF${d.deleted === 1 ? '' : 's'} moved to the Trash.`); await loadLibrary(); r = await api('/api/storage'); sel.clear(); draw(); }
      catch (err) { toast(err.message, 'error'); }
    }
  });
}
let ready; if (document.readyState === 'loading') ready = new Promise(ok => document.addEventListener('DOMContentLoaded', () => ok(init()))); else ready = init();
/* the document next to this panel asks for one paper (docs.js, showPaper) */
if (PANEL) window.showInPanel = async id => {
  await ready; await loadLibrary();      // it may have been added or corrected a moment ago
  if (!paperById(id)) throw new Error('That paper is not in your library any more.');
  if (Reader.isOpen() && Reader.paperId() !== id) await Reader.close();
  if (Reader.isOpen()) return;
  if (state.tab !== 'library') setTab('library');
  openDetail(id); $('#detail-body').scrollTop = 0;
};

/* ------------------------------------------------------------------ names cut short: full text at once on hover */
(() => {
  let tip = null, host = null;
  const hide = () => { if (host && host.dataset.ttl !== undefined) { host.title = host.dataset.ttl; delete host.dataset.ttl; } host = null; tip?.remove(); tip = null; };
  document.addEventListener('mouseover', e => {
    const el = e.target.closest?.('[title]');
    if (!el || el === host || !el.title || el.closest('button, .btn') && !el.matches('.hb-l, .label, .pi-sub, .ho-title')) return;
    const cut = el.scrollWidth > el.clientWidth + 1 || el.scrollHeight > el.clientHeight + 2;
    if (!cut) return;
    hide();
    host = el; el.dataset.ttl = el.title; el.title = '';
    tip = document.createElement('div'); tip.className = 'tip-pop'; tip.textContent = el.dataset.ttl; document.body.appendChild(tip);
    const r = el.getBoundingClientRect(), t = tip.getBoundingClientRect();
    tip.style.left = `${Math.max(8, Math.min(window.innerWidth - t.width - 8, r.left - 4))}px`;
    tip.style.top = `${r.bottom + 6 + t.height > window.innerHeight ? r.top - t.height - 6 : r.bottom + 6}px`;
  });
  document.addEventListener('mouseout', e => { if (host && (e.target === host || host.contains(e.target)) && !host.contains(e.relatedTarget)) hide(); });
  document.addEventListener('scroll', hide, true);
})();

/* a narrow list (details panel open, small window): icons only in the view buttons */
document.addEventListener('DOMContentLoaded', () => {
  const m = document.querySelector('main.tab-library-only'); if (!m || !window.ResizeObserver) return;
  new ResizeObserver(() => m.classList.toggle('narrow', m.clientWidth < 760)).observe(m);
  { const vh = document.querySelector('.view-head');   // the header adapts to ITS OWN width (the detail panel takes space from the list, not from the window)
    if (vh) new ResizeObserver(() => { const w = vh.clientWidth; vh.classList.toggle('vh-mid', w < 1300); vh.classList.toggle('vh-tiny', w < 680); }).observe(vh); }
});
