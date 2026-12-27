/* PaperShelf – updates: check GitHub for a newer version, install it, restart. */
'use strict';

const Updates = (() => {
  let info = null;      // last result of /api/update/check
  let dialog = null;
  let busy = false;     // a new version is being installed

  function notesHtml(text) {
    // tiny, safe renderer for release notes: headings, bullets, bold, line breaks
    const lines = esc(text || '').split(/\r?\n/);
    let html = '', inList = false;
    for (const raw of lines) {
      const l = raw.replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/`([^`]+)`/g, '<code>$1</code>');
      const li = l.match(/^\s*[-*]\s+(.*)/);
      if (li) { if (!inList) { html += '<ul>'; inList = true; } html += `<li>${li[1]}</li>`; continue; }
      if (inList) { html += '</ul>'; inList = false; }
      const h = l.match(/^#{1,6}\s+(.*)/);
      if (h) html += `<div class="un-h">${h[1]}</div>`;
      else if (l.trim()) html += `<p>${l}</p>`;
    }
    return html + (inList ? '</ul>' : '');
  }

  function badge() {
    const b = $('#update-btn'); if (!b) return;
    const on = !!(info && info.available) && !busy;
    b.style.display = on ? '' : 'none';
    if (on) b.title = `PaperShelf ${info.latest} is available (you have ${info.current}) – click to update`;
  }

  async function check({force = false, auto = false} = {}) {
    const q = force ? '?force=1' : (auto ? '?auto=1' : '');
    const d = await api('/api/update/check' + q);
    if (!d.skipped) info = d;
    badge();
    return d;
  }

  function statusHtml() {
    if (!info) return '<p class="muted">Not checked yet.</p>';
    if (!info.configured) return `<p class="muted">This copy doesn't know where to look for updates: the file <code>update.json</code> in the app folder has no GitHub repository. Download new versions by hand, or install one from a zip file below.</p>`;
    const src = `<a href="${esc(info.page || ('https://github.com/' + info.repo))}" target="_blank" rel="noopener">github.com/${esc(info.repo)}</a>`;
    if (!info.available) return `<p class="up-ok">✓ You have the latest version (${esc(info.current)}). <span class="muted small">Source: ${src}</span></p>`;
    const when = info.published ? ` – published ${esc(new Date(info.published).toLocaleDateString())}` : '';
    return `<div class="up-new"><b>PaperShelf ${esc(info.latest)} is available</b>${when}. You have ${esc(info.current)}.
      <div class="muted small">Source: ${src}${info.git ? ' · this folder is a git copy: it will be updated with “git pull”' : ''}</div></div>
      ${info.notes ? `<div class="up-notes">${notesHtml(info.notes)}</div>` : ''}`;
  }

  function render() {
    if (!dialog) return;
    $('#up-status', dialog.el).innerHTML = statusHtml();
    $('#up-install', dialog.el).style.display = info && info.available ? '' : 'none';
  }

  async function open() {
    const s = state.settings || {};
    dialog = modal(`<h3>Updates <span class="grow"></span><button class="btn small" data-help="updates">📘 How updates work</button></h3>
      <p class="muted small">Installed version: <b>${esc(state.version || '')}</b>. Updating replaces only the app's own files – your library, PDFs, notes, profiles and settings (in <code>${esc(state.dataDir)}</code>) are never touched, and a backup of the current app is kept.</p>
      <div id="up-status"><p class="muted">Checking GitHub…</p></div>
      <div class="up-actions">
        <button class="btn primary" id="up-install" style="display:none">⬆ Install update and restart</button>
        <button class="btn" id="up-check">Check now</button>
        <button class="btn" id="up-file-btn" title="Use a PaperShelf .zip you downloaded yourself, e.g. from the Releases page">Install from a zip file…</button>
        <input type="file" id="up-file" accept=".zip" hidden>
        <button class="btn" id="up-backups" title="Earlier versions of the app, one zip per update">Backups</button>
      </div>
      <label class="opt"><input type="checkbox" id="up-auto" ${s.update_check !== '' ? 'checked' : ''}><span>Check for updates automatically<small>When PaperShelf starts and twice a day. It's an anonymous request to GitHub – nothing about you or your library is sent.</small></span></label>
      <label class="opt"><input type="checkbox" id="up-autoinst" ${s.update_auto !== '' ? 'checked' : ''}><span>Install updates automatically<small>A new version is installed when PaperShelf starts, before it opens (a backup of the old one is kept). Off: the ⬆ Update button appears and you choose when.</small></span></label>
      <div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
    const m = dialog; m.onclose = () => { dialog = null; };
    $('#up-check', m.el).onclick = () => run(true);
    $('#up-install', m.el).onclick = () => { m.close(); quick(); };
    $('#up-file-btn', m.el).onclick = () => $('#up-file', m.el).click();
    $('#up-file', m.el).onchange = e => { const f = e.target.files[0]; if (f) { m.close(); installFile(f); } e.target.value = ''; };
    $('#up-backups', m.el).onclick = () => api('/api/open-backups', {method: 'POST'}).catch(err => toast(err.message, 'error'));
    const save = async body => {
      try { const d = await api('/api/settings', {method: 'PUT', body}); state.settings = d.settings; }
      catch (err) { toast(err.message, 'error'); }
    };
    $('#up-auto', m.el).onchange = e => { save({update_check: e.target.checked}); $('#up-autoinst', m.el).disabled = !e.target.checked; };
    $('#up-autoinst', m.el).onchange = e => save({update_auto: e.target.checked});
    $('#up-autoinst', m.el).disabled = !$('#up-auto', m.el).checked;
    if (info && !info.cached_result) render(); else run(false);
  }

  async function run(force) {
    if (dialog) $('#up-status', dialog.el).innerHTML = '<p class="muted">Checking GitHub…</p>';
    try { await check({force}); render(); }
    catch (err) { if (dialog) $('#up-status', dialog.el).innerHTML = `<p class="up-err">✗ ${esc(err.message)}</p>`; }
  }

  /* ---- installing: no window, only a bar next to the name; the restart comes by itself, when nothing would be lost */
  const say = (text, pct = null) => notice(text, {pct, up: true});

  const mb = n => (n / 1048576).toFixed(n < 10485760 ? 1 : 0);
  const STAGES = {start: ['Contacting GitHub…', 2], download: ['Downloading', 4], unpack: ['Checking the new version…', 80],
    backup: ['Keeping a backup of the current version…', 84], git: ['Updating with git…', 60],
    files: ['Replacing the app files', 88], libraries: ['Installing new libraries… (can take a minute)', 97], done: ['Finishing…', 100]};

  function bar(p) {
    const [label, base] = STAGES[p.stage] || ['Working…', 2], v = p.latest ? ' ' + p.latest : '';
    if (p.stage === 'download') {
      if (!p.total) return say(`Downloading PaperShelf${v}: ${mb(p.done || 0)} MB`);
      const pct = 4 + 74 * Math.min(1, p.done / p.total); return say(`Downloading PaperShelf${v}: ${Math.round(pct)}%`, pct);
    }
    if (p.stage === 'files' && p.total) { const pct = 88 + 8 * (p.done / p.total); return say(`Installing PaperShelf${v}: ${Math.round(pct)}%`, pct); }
    if (p.stage === 'libraries' || p.stage === 'git' || p.stage === 'start') return say(label);
    say(label, base);
  }
  function fail(msg) { busy = false; badge(); notice('⚠ Update: ' + msg); }

  // one click: look for a new version, install it, restart, and come back to the same place
  async function quick() {
    if (busy) return;
    busy = true; badge(); say('Checking for updates…');
    try {
      const d = await check({force: true});
      if (!d.configured) { busy = false; notice(''); open(); return; }
      if (!d.available && d.current !== state.version) { await finish({installed: d.current, restart: true}); return; }      // updated from another window: only this page is old
      if (!d.available) { busy = false; badge(); notice(`✓ You have the latest version (${d.current}).`, {ok: true, ms: 5000}); return; }
      bar({stage: 'start'});
      const r = await api('/api/update/install?background=1', {method: 'POST'});
      let res = r.started ? null : r;      // an older server answers directly
      while (!res) {
        await sleep(250);
        const p = await api('/api/update/progress');
        if (p.error) throw new Error(p.error);
        if (p.result) res = p.result; else bar(p);
      }
      await finish(res);
    } catch (err) { fail(err.message); }
  }
  async function installFile(file) {
    if (busy) return;
    busy = true; badge(); say(`Installing ${file.name}…`);
    const fd = new FormData(); fd.append('file', file);
    try { await finish(await api('/api/update/upload', {method: 'POST', form: fd})); }
    catch (err) { fail(err.message); }
  }

  const sleep = ms => new Promise(r => setTimeout(r, ms));
  let lastKey = 0; const key = () => { lastKey = Date.now(); };
  // this page, and the library shown next to a document
  const pages = () => [window, ...$$('#dx-lib iframe').map(f => f.contentWindow)].filter(w => { try { return !!w?.document?.body; } catch (e) { return false; } });
  // boxes that PaperShelf saves by itself; what is in any other box is lost if the page is loaded again
  const SAVED = '#dx-text, #dx-saff, [data-f], [data-b], [data-pi], [data-cell], [readonly]';
  function unfinished() {
    for (const w of pages()) {
      const d = w.document;
      if (d.querySelector('.modal-wrap')) return 'when you close the open window';
      if (d.body.classList.contains('reader-open')) return 'when you close the PDF';
      if ([...d.querySelectorAll('textarea, #lc-title')].some(e => e.value.trim() && !e.matches(SAVED) && e.getClientRects().length)) return 'when you send or clear your text';
    }
    return Docs.unsaved() ? 'when you save the authors of the document' : '';
  }
  const working = () => syncRuns > 0 || pages().some(w => w.api?.running > 0 || Date.now() - (w.api?.last || 0) < 1500);
  async function calm(ready) {
    pages().forEach(w => { if (!w._upd) { w._upd = true; w.document.addEventListener('input', key, true); w.document.addEventListener('keydown', key, true); } });
    for (;;) {
      const why = unfinished();
      if (!why && !working() && Date.now() - lastKey > 2000) {
        const back = where();
        pages().forEach(w => { const e = w.document.activeElement; if (e?.matches?.('[data-f], [data-b], [data-pi], [data-cell]')) e.blur(); });      // a detail being typed is saved when it is left
        const at = lastKey; await CV.flush(); const ok = await Docs.save();
        while (pages().some(w => w.api?.running > 0)) await sleep(100);
        if (ok && at === lastKey && !unfinished()) return back;
      }
      say(why ? `${ready}: it starts ${why}.` : `${ready}: it starts in a moment…`, 100);
      await sleep(500);
    }
  }

  async function finish(res) {
    info = null;
    const v = res.installed;
    if (!res.restart) { busy = false; badge(); notice(`✓ Version ${v} is installed.`, {ok: true, ms: 5000}); return; }
    await calm(`PaperShelf ${v} is ready`);
    say(`Starting PaperShelf ${v}…`);
    const t0 = Date.now(), now = await api('/api/version');
    if (now.version !== v || res.git && now.version === state.version) { await api('/api/update/restart', {method: 'POST'}); await sleep(1200); }      // another window may have done it already
    while (Date.now() - t0 < 90000) {
      try {
        const r = await (await fetch('/api/version', {cache: 'no-store'})).json();
        if (!v || r.version === v || Date.now() - t0 > 20000) {
          const back = await calm(`PaperShelf ${v} is ready`);      // something may have been written meanwhile
          try { sessionStorage.setItem(BACK, JSON.stringify({...back, at: Date.now()})); } catch (e) { /* ignore */ }
          location.reload(); return;
        }
      } catch (e) { /* still restarting */ }
      await sleep(500);
    }
    throw new Error('the new version is installed, but PaperShelf did not come back by itself. Open it again from its icon (or the start file). If this happens every time, send the file papershelf.log from your library folder.');
  }

  /* ---- the same place, after the restart */
  const BACK = 'papershelf-back';
  function where() {
    const b = {tab: state.tab, area: state.area, mode: state.mode, view: state.view, paper: state.openId};
    if (b.tab === 'write') b.doc = Docs.spot();
    if (b.tab === 'lab') b.lab = Lab.where();
    if (b.tab === 'people') b.person = People.where();
    return b;
  }
  async function comeBack() {
    let b = null;
    try { b = JSON.parse(sessionStorage.getItem(BACK) || 'null'); sessionStorage.removeItem(BACK); } catch (e) { /* ignore */ }
    if (!b || Date.now() - b.at > 300000) return;
    try {
      if (b.tab === 'library') {
        setTab(b.mode === 'discover' ? 'discover' : b.area === 'reading' ? 'reading' : 'library');
        if (b.view && ['group', 'share'].includes(b.view.type)) setView(b.view);
        if (b.mode === 'map') setMode('map');
      } else if (b.doc) { await Write.open(b.doc.sid, b.doc.did); await Docs.toSpot(b.doc); }
      else if (b.lab?.cal) Lab.openCalendar();
      else if (b.lab?.sid) await Lab.openGroup(b.lab.sid, {sub: b.lab.sub});
      else if (b.person) { setTab('people'); await People.openById(b.person); }
      else setTab(b.tab);
      if (b.paper && b.tab === 'library') openDetail(b.paper);
    } catch (e) { /* the start page is fine too */ }
  }

  // after an update: say so once, next to the name; a click shows what's new
  async function announce() {
    if (PANEL || new URLSearchParams(location.search).has('doc')) return;      // the main window says it
    let j = null;
    try { j = JSON.parse((state.settings || {}).just_updated || 'null'); } catch (e) { j = null; }
    if (!j || !j.version) return;
    try { await api('/api/update/seen', {method: 'POST'}); } catch (e) { /* ignore */ }
    if (state.settings) state.settings.just_updated = '';
    const news = () => { notice(''); modal(`<h3>PaperShelf was updated to ${esc(j.version)}</h3>
      <p class="muted small">${j.previous ? `Previous version: ${esc(j.previous)}. ` : ''}Your library, PDFs and settings are unchanged.</p>
      ${j.notes ? `<div class="up-notes">${notesHtml(j.notes)}</div>` : ''}
      ${j.warning ? `<p class="up-err small">${esc(j.warning)}</p>` : ''}
      <div class="modal-actions"><button class="btn primary" data-close>OK</button></div>`); };
    notice(`✓ Updated to ${j.version}. ${j.warning ? 'There is a note: click to read it.' : "See what's new"}`, {ok: true, click: news, ms: j.warning ? 0 : 15000});
  }

  async function autoCheck() {
    try { await check({auto: true}); } catch (e) { /* offline or GitHub unreachable: stay quiet */ }
  }

  return {open, quick, check, autoCheck, announce, comeBack, get info() { return info; }, get busy() { return busy; }};
})();

document.addEventListener('DOMContentLoaded', () => {
  $('#update-btn')?.addEventListener('click', () => Updates.quick());
});
(function waitForSettings(n) {
  if (PANEL) return;
  if (state.settings && state.settings.update_check !== undefined) { Updates.announce(); return; }
  if (n < 40) setTimeout(() => waitForSettings(n + 1), 250);
})(0);
if (!PANEL) setTimeout(() => Updates.autoCheck(), 5000);
