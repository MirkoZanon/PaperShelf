'use strict';
/* Researchers tab → your profile → CV: a scientific CV kept up to date from the profile.
   Several copies, each with its own style; import from PDF / Word / LaTeX / Europass; export PDF, Word, text… */
const CV = (() => {
  const S = {person: null, list: [], cur: null, meta: null, open: new Set(), panel: 'content', timer: null, pagesTimer: null,
    pages: null, el: null, sugOpen: true, saving: false};
  const KIND = t => S.meta?.types.find(x => x.id === t)?.kind || 'entries';
  const TYPE = t => S.meta?.types.find(x => x.id === t) || {title: t, hint: ''};
  const cv = () => S.cur?.cv;

  /* ---------------------------------------------------------------- data */
  async function loadMeta() { if (!S.meta) S.meta = await api('/api/cv/meta'); }
  async function loadList() { S.list = (await api(`/api/cv?person=${S.person.id}`)).cvs; }
  async function open(id) {
    S.cur = await api(`/api/cv/${id}`); S.pages = null;
    try { localStorage.setItem('papershelf-cv', String(id)); } catch (e) { /* ignore */ }
    draw(); schedulePages();
  }
  async function mount(el, person) {
    S.el = el; S.person = person;
    el.innerHTML = '<div class="empty"><div class="spin big-spin"></div></div>';
    try { await loadMeta(); await loadList(); }
    catch (err) { el.innerHTML = `<div class="warn-box">${esc(err.message)}</div>`; return; }
    if (!S.list.length) { S.cur = null; draw(); return; }
    let want = null; try { want = +localStorage.getItem('papershelf-cv'); } catch (e) { /* ignore */ }
    const id = S.list.some(c => c.id === want) ? want : S.list[0].id;
    if (S.cur && S.cur.id === id && S.cur.person_id === person.id) { draw(); return; }
    await open(id);
  }
  function setPath(path, value) {
    const parts = path.split('.'); let o = cv();
    for (const p of parts.slice(0, -1)) o = o[/^\d+$/.test(p) ? +p : p];
    o[parts[parts.length - 1]] = value;
  }
  function getPath(path) { return path.split('.').reduce((o, p) => o?.[/^\d+$/.test(p) ? +p : p], cv()); }
  function scheduleSave(delay = 650) { clearTimeout(S.timer); S.timer = setTimeout(save, delay); markDirty(true); }
  async function save() {
    clearTimeout(S.timer); if (!S.cur) return;
    S.saving = true;
    try {
      const d = await api(`/api/cv/${S.cur.id}`, {method: 'PUT', body: {cv: cv()}});
      S.cur.suggestions = d.suggestions; S.cur.cv.updated = d.cv.updated;
      // the server keeps the chosen-contributions lists (it fills them the first time)
      for (const k of ['pubs_list', 'pubs_skipped', 'pubs_known']) if (d.cv[k] !== undefined) S.cur.cv[k] = d.cv[k];
      if (d.review) S.cur.review = d.review;
      drawSuggestions(); markDirty(false); refreshPreview(); schedulePages();
      const li = S.list.find(x => x.id === S.cur.id); if (li && li.name !== cv().name) { li.name = cv().name; drawBar(); }
    } catch (err) { toast(err.message, 'error'); }
    S.saving = false;
  }
  async function saveNow() { await save(); draw(); }
  function markDirty(on) { const s = S.el?.querySelector('#cv-state'); if (s) s.textContent = on ? 'Saving…' : 'Saved'; }
  async function applyOps(ops, extra = {}) {
    clearTimeout(S.timer);
    if (S.timer) await save();
    const d = await api(`/api/cv/${S.cur.id}/apply`, {method: 'POST', body: {ops, ...extra}});
    S.cur = d; draw(); schedulePages(); return d;
  }

  /* ---------------------------------------------------------------- preview */
  function refreshPreview() {
    const f = S.el?.querySelector('#cv-frame'); if (!f || !S.cur) return;
    let y = 0; try { y = f.contentWindow.scrollY; } catch (e) { /* ignore */ }
    f.onload = () => { try { fit(); f.contentWindow.scrollTo(0, y); } catch (e) { /* ignore */ } };
    f.src = `/api/cv/${S.cur.id}/preview?t=${Date.now()}`;
  }
  function fit() {
    const f = S.el?.querySelector('#cv-frame'); if (!f?.contentDocument?.body) return;
    const z = Math.min(1.2, Math.max(.35, (f.clientWidth - 24) / 830));
    f.contentDocument.body.style.zoom = z;
  }
  function schedulePages() {
    clearTimeout(S.pagesTimer);
    S.pagesTimer = setTimeout(async () => {
      if (!S.cur) return;
      try { S.pages = (await api(`/api/cv/${S.cur.id}/export/pdf?check=1`)).pages; } catch (e) { S.pages = null; }
      const p = S.el?.querySelector('#cv-pages'); if (p) p.textContent = S.pages ? `${S.pages} page${S.pages > 1 ? 's' : ''} (A4)` : 'A4';
    }, 2500);
  }

  /* ---------------------------------------------------------------- drawing */
  function draw() {
    if (!S.el) return;
    if (!S.cur) { S.el.innerHTML = emptyView(); return; }
    draw0();
  }
  function draw0() {
    if (!S.el || !S.cur) return;
    const scroll = S.el.querySelector('.cv-ed')?.scrollTop || 0;
    S.el.innerHTML = `<div class="cvw">
      <div class="cv-bar" id="cv-bar">${barHtml()}</div>
      <div class="cv-grid">
        <div class="cv-ed">
          <div id="cv-sug">${suggestionsHtml()}</div>
          <div class="seg cv-tabs"><button data-cvpanel="content" class="${S.panel === 'content' ? 'on' : ''}">Content</button><button data-cvpanel="design" class="${S.panel === 'design' ? 'on' : ''}">Design &amp; photo</button></div>
          ${S.panel === 'design' ? designHtml() : contentHtml()}
        </div>
        <div class="cv-pv">
          <div class="cv-pv-bar"><span id="cv-state" class="muted small">Saved</span><span class="muted small" id="cv-pages">${S.pages ? `${S.pages} page${S.pages > 1 ? 's' : ''} (A4)` : 'A4'}</span>
            <span style="flex:1"></span><button class="btn small" id="cv-fullview" title="Open the PDF in a new window">⤢ Open PDF</button></div>
          <iframe id="cv-frame" title="CV preview"></iframe>
        </div>
      </div></div>`;
    const ed = S.el.querySelector('.cv-ed'); if (ed) ed.scrollTop = scroll;
    refreshPreview();
  }
  function drawBar() { const b = S.el?.querySelector('#cv-bar'); if (b) b.innerHTML = barHtml(); }
  function drawSuggestions() { const b = S.el?.querySelector('#cv-sug'); if (b) b.innerHTML = suggestionsHtml(); }

  function emptyView() {
    const me = S.person.is_me;
    return `<div class="cv-empty">
      <h2>Your scientific CV</h2>
      <p class="muted">PaperShelf builds a clean CV from your profile and keeps it up to date: when the profile brings a new affiliation, paper or grant, it suggests the change. You can keep several copies, each with its own style, and export them as PDF, Word or text.</p>
      ${me ? '' : `<div class="warn-box">This is not marked as your profile. Click “This is me” above if it is yours, so that its updates are suggested for your CV.</div>`}
      <div class="cv-start">
        <button class="cv-startcard" data-cvnew="profile"><b>✦ Build it from my profile</b><span>Positions, education, funding, awards and publications from ORCID and OpenAlex, your GitHub picture as photo. You then add what the profile doesn't have.</span><em>Recommended</em></button>
        <button class="cv-startcard" data-cvnew="import"><b>⇪ Import my current CV</b><span>PDF, Word (.docx), OpenDocument, LaTeX, Europass (XML or PDF), JSON Resume or text. You choose whether to keep its look or convert it to the PaperShelf style.</span></button>
        <button class="cv-startcard" data-cvnew="blank"><b>＋ Start from scratch</b><span>An empty CV with the usual sections of a scientific CV.</span></button>
      </div></div>`;
  }

  function barHtml() {
    const c = cv();
    return `<select class="input" id="cv-pick" title="Your CVs">${S.list.map(x => `<option value="${x.id}" ${x.id === S.cur.id ? 'selected' : ''}>${esc(x.name)}${x.updates ? ` (${x.updates} update${x.updates > 1 ? 's' : ''})` : ''}</option>`).join('')}</select>
      <div class="cv-menu-wrap"><button class="btn small" data-cvmenu="new">＋ New ▾</button></div>
      <button class="btn small" id="cv-rename" title="Rename this CV">Rename</button>
      <button class="btn small danger" id="cv-del" title="Delete this CV">Delete</button>
      <span class="muted small cv-origin">${c.origin?.file ? `from ${esc(c.origin.file)}` : ''}</span>
      <span style="flex:1"></span>
      <button class="btn primary small" id="cv-pdf" title="A PDF ready to send or print">⬇ PDF</button>
      <div class="cv-menu-wrap"><button class="btn small" data-cvmenu="export">Export ▾</button></div>`;
  }
  function menu(anchor, kind) {
    document.querySelectorAll('.cv-menu').forEach(m => m.remove());
    const items = kind === 'new'
      ? [['profile', 'From my profile'], ['import', 'Import a CV file…'], ['copy', 'Duplicate this CV (e.g. in another style)'], ['blank', 'Blank CV']]
      : [['docx', 'Word (.docx)'], ['txt', 'Plain text (.txt)'], ['md', 'Markdown (.md)'], ['tex', 'LaTeX (.tex)'], ['html', 'Web page (.html)'], ['print', 'Print…'], ['json', 'PaperShelf CV backup (.json)']]
        .concat(cv().tex?.source ? [['mytex', `LaTeX in your template (${cv().tex.file})`]].concat((S.meta.tex_engines || []).length ? [['texpdf', 'PDF from your LaTeX template']] : []) : [])
        .concat(S.cur.has_original ? [['original', `Original file (${S.cur.file_name})`]] : []);
    const m = document.createElement('div'); m.className = 'cv-menu';
    m.innerHTML = items.map(([k, l]) => `<button data-${kind === 'new' ? 'cvnew' : 'cvexp'}="${k}">${esc(l)}</button>`).join('');
    anchor.parentElement.appendChild(m);
    setTimeout(() => document.addEventListener('click', function off(e) { if (!m.contains(e.target)) { m.remove(); document.removeEventListener('click', off); } }), 0);
  }

  function suggestionsHtml() {
    const s = S.cur.suggestions || {updates: [], fill: []};
    if (!s.updates.length && !s.fill.length) return '';
    const row = (x, kind) => `<div class="cv-sg" data-sid="${esc(x.id)}">
      <div class="cv-sg-t"><div>${esc(x.text)}</div>${x.detail ? `<div class="muted small">${esc(x.detail)}</div>` : ''}</div>
      <div class="cv-sg-a">${x.op.op === 'none' ? '' : `<button class="btn small ${kind === 'u' ? 'primary' : ''}" data-sgapply="${esc(x.id)}">${kind === 'u' ? 'Apply' : x.op.op === 'review_pubs' ? 'Review' : x.op.op === 'focus' ? 'Go' : 'Add'}</button>`}<button class="iconbtn" data-sgdismiss="${esc(x.id)}" title="Don't suggest this again">✕</button></div></div>`;
    return `<div class="p-card cv-sgbox">
      <div class="cv-sg-head"><button class="linkbtn" id="cv-sgtoggle">${S.sugOpen ? '▾' : '▸'} <b>Suggestions</b></button>
        <span class="muted small">${s.updates.length ? `${s.updates.length} update${s.updates.length > 1 ? 's' : ''} from your profile` : ''}${s.updates.length && s.fill.length ? ' · ' : ''}${s.fill.length ? `${s.fill.length} to complete` : ''}</span>
        <span style="flex:1"></span>${s.updates.length > 1 ? '<button class="btn small" id="cv-applyall">Apply all updates</button>' : ''}</div>
      ${S.sugOpen ? `${s.updates.length ? `<div class="cv-sg-sec">From your profile (refresh it with ↻ to look for news)</div>${s.updates.map(x => row(x, 'u')).join('')}` : ''}
        ${s.fill.length ? `<div class="cv-sg-sec">To complete a scientific CV</div>${s.fill.map(x => row(x, 'f')).join('')}` : ''}` : ''}</div>`;
  }

  const HEAD_FIELDS = [['name', 'Name', 'e.g. Mirko Zanon, Ph.D.'], ['title', 'Position / title', 'e.g. Postdoctoral researcher'], ['affiliation', 'Affiliation', 'Department, institution'],
    ['email', 'E-mail', ''], ['phone', 'Phone', ''], ['website', 'Website', 'https://…'], ['orcid', 'ORCID iD', '0000-0000-0000-0000'],
    ['github', 'GitHub', 'user name'], ['scholar', 'Google Scholar', 'profile address'], ['linkedin', 'LinkedIn', 'profile address'],
    ['address', 'Address', 'city, country'], ['extra', 'Other', 'e.g. Bluesky: @name']];
  function contentHtml() {
    const c = cv();
    return `<div class="p-card cv-card"><h3>Header</h3><div class="cv-fields">
        ${HEAD_FIELDS.map(([k, l, ph]) => `<label><span>${l}</span><input class="input" data-b="header.${k}" id="cv-h-${k}" value="${esc(c.header[k] || '')}" placeholder="${esc(ph)}"></label>`).join('')}
      </div></div>
      ${c.sections.map((s, i) => sectionHtml(s, i)).join('')}
      <div class="cv-addsec"><select class="input" id="cv-addsec"><option value="">＋ Add a section…</option>
        ${S.meta.types.map(t => `<option value="${t.id}">${esc(t.title)}${c.sections.some(s => s.type === t.id) && t.id !== 'custom' ? ' (again)' : ''}</option>`).join('')}</select></div>
      <div class="p-card cv-card"><h3>Closing note <span class="muted small">(optional, small print at the end: e.g. the consent to personal data processing)</span></h3>
        <textarea class="input wide" rows="2" data-b="footnote" placeholder="I authorise the processing of my personal data according to Regulation (EU) 2016/679 (GDPR).">${esc(c.footnote || '')}</textarea></div>`;
  }
  function sectionHtml(s, i) {
    const k = KIND(s.type), on = S.open.has(s.id);
    const n = k === 'entries' ? s.items.filter(it => it.title || it.org || it.description).length : k === 'pubs' ? '' : (s.text || '').trim() ? '✓' : '';
    return `<div class="p-card cv-card cv-sec-card ${s.hidden ? 'hidden-sec' : ''}" data-sec="${i}" id="cv-sec-${esc(s.id)}">
      <div class="cv-sec-head">
        <button class="iconbtn" data-cvtoggle="${esc(s.id)}" title="${on ? 'Close' : 'Edit'}">${on ? '▾' : '▸'}</button>
        <input class="input cv-sec-title" data-b="sections.${i}.title" value="${esc(s.title)}" title="Section heading (as it appears in the CV)">
        <span class="muted small cv-sec-kind" title="Kind of section">${s.title !== TYPE(s.type).title ? esc(TYPE(s.type).title) : ''}${n !== '' ? `${s.title !== TYPE(s.type).title ? ' · ' : ''}${n}` : ''}</span>
        <span style="flex:1"></span>
        <button class="iconbtn" data-secmove="-1" title="Move up">↑</button><button class="iconbtn" data-secmove="1" title="Move down">↓</button>
        <button class="iconbtn" data-sechide title="${s.hidden ? 'Show in the CV' : 'Hide from the CV (kept here)'}">${s.hidden ? '◌' : '◉'}</button>
        <button class="iconbtn" data-secdel title="Delete the section">✕</button>
      </div>
      ${on ? `<div class="cv-sec-body">${TYPE(s.type).hint ? `<div class="muted small cv-hint">${esc(TYPE(s.type).hint)}</div>` : ''}${bodyHtml(s, i, k)}</div>` : ''}
    </div>`;
  }
  function bodyHtml(s, i, k) {
    if (k === 'text') return `<textarea class="input wide" rows="6" data-b="sections.${i}.text">${esc(s.text)}</textarea><div class="muted small">**bold**, *italic*; lines starting with “• ” become a list.</div>`;
    if (k === 'tags') return `<input class="input wide" data-b="sections.${i}.text" value="${esc(s.text)}" placeholder="numerical cognition, calcium imaging, zebrafish">`;
    if (k === 'metrics') {
      const m = S.cur.metrics || {};
      const L = [['works_count', 'Publications'], ['cited_by_count', 'Citations'], ['h_index', 'h-index'], ['i10_index', 'i10-index']];
      return `<div class="row-chips">${L.map(([key, l]) => `<label class="cv-chk"><input type="checkbox" data-metric="${key}" ${(s.metrics || []).includes(key) ? 'checked' : ''}> ${l} <b>${m[key] ?? '–'}</b></label>`).join('')}</div>
        <div class="muted small">From OpenAlex; updated every time you refresh your profile.</div>`;
    }
    if (k === 'pubs') return pubsHtml(s, i);
    const label = ['skills', 'languages'].includes(s.type);
    return `<div class="cv-items">${s.items.map((it, j) => label ? `<div class="cv-item kv" data-item="${j}">
        <input class="input" data-b="sections.${i}.items.${j}.title" value="${esc(it.title)}" placeholder="${s.type === 'languages' ? 'Language' : 'Group (e.g. Programming)'}">
        <input class="input" data-b="sections.${i}.items.${j}.description" value="${esc(it.description)}" placeholder="${s.type === 'languages' ? 'Level (native, C1…)' : 'Python, MATLAB, R'}">
        <span class="cv-item-act"><button class="iconbtn" data-itmove="-1" title="Up">↑</button><button class="iconbtn" data-itmove="1" title="Down">↓</button><button class="iconbtn" data-itdel title="Delete">✕</button></span></div>`
      : `<div class="cv-item" data-item="${j}">
        <div class="cv-item-row"><input class="input dt" data-b="sections.${i}.items.${j}.start" value="${esc(it.start)}" placeholder="from (2020-06)" title="Start: 2020, 2020-06 or any text">
          <input class="input dt" data-b="sections.${i}.items.${j}.end" value="${esc(it.end)}" placeholder="to / present" title="End: a date, “present”, or empty">
          <input class="input grow" data-b="sections.${i}.items.${j}.title" value="${esc(it.title)}" placeholder="Title / role / degree">
          <span class="cv-item-act"><button class="iconbtn" data-itmove="-1" title="Up">↑</button><button class="iconbtn" data-itmove="1" title="Down">↓</button><button class="iconbtn" data-itdel title="Delete">✕</button></span></div>
        <div class="cv-item-row"><input class="input grow" data-b="sections.${i}.items.${j}.org" value="${esc(it.org)}" placeholder="Institution / organisation">
          <input class="input" style="width:30%" data-b="sections.${i}.items.${j}.location" value="${esc(it.location)}" placeholder="City, country"></div>
        <textarea class="input wide" rows="${Math.min(8, Math.max(1, Math.ceil((it.description || '').length / 70) + (it.description || '').split('\n').length - 1))}" data-b="sections.${i}.items.${j}.description" placeholder="Details (optional)">${esc(it.description)}</textarea>
      </div>`).join('')}</div>
      <button class="btn small" data-itadd>＋ Add ${label ? 'a line' : 'an entry'}</button>
      ${s.items.length > 1 && !label ? '<button class="btn small" data-itsort title="Most recent first">Sort by date</button>' : ''}`;
  }
  function pubsHtml(s, i) {
    const p = s.pubs, works = S.cur.works || [];
    if (p.source === 'curated') return curatedHtml(s, i);
    const prof = p.source === 'profile';
    const counts = {}; for (const w of works) counts[w.category] = (counts[w.category] || 0) + 1;
    return `${srcChoice(p, i)}
      ${prof ? `<div class="cv-sub">Include</div><div class="row-chips">${Object.entries(S.meta.pub_labels).map(([c, l]) => `<label class="cv-chk"><input type="checkbox" data-pubcat="${c}" ${p.cats.includes(c) ? 'checked' : ''}> ${esc(l)} <span class="muted">${counts[c] || 0}</span></label>`).join('')}</div>
        <div class="cv-fields three">
          <label><span>Reference style</span><select class="input" data-b="sections.${i}.pubs.style">${S.meta.cite_styles.map(st => `<option value="${st.id}" ${st.id === p.style ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}</select></label>
          <label><span>Mark authorship</span><select class="input" data-b="sections.${i}.pubs.roles"><option value="first" ${p.roles === 'first' || p.roles === true ? 'selected' : ''}>* first / co-first</option><option value="both" ${p.roles === 'both' ? 'selected' : ''}>* first, † last</option><option value="none" ${p.roles === 'none' || p.roles === false ? 'selected' : ''}>no marks</option></select></label>
          <label><span>At most</span><input class="input" type="number" min="0" data-b="sections.${i}.pubs.max" value="${p.max || ''}" placeholder="all"></label></div>
        <div class="row-chips">
          <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.group" ${p.group ? 'checked' : ''}> group by type</label>
          <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.numbered" ${p.numbered ? 'checked' : ''}> numbered</label>
          <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.highlight" ${p.highlight ? 'checked' : ''}> my name in bold</label>
          <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.only_selected" ${p.only_selected ? 'checked' : ''}> only selected papers</label>
          ${p.only_selected ? `<button class="btn small" data-pubpick>Choose papers… (${(p.selected || []).length})</button>` : ''}</div>
        <div class="cv-sub">Extra entries not in the profile (in press, submitted…), one per line</div>` : ''}
      <textarea class="input wide mono" rows="${prof ? 3 : 10}" data-publines="${i}" placeholder="Zanon, M., & Vallortigara, G. (2026). Title. _Journal_, 1(2), 3–4.">${esc(s.items.map(it => it.title).join('\n'))}</textarea>
      <div class="muted small">_italic_ and **bold** are kept.</div>`;
  }

  function srcChoice(p, i) {
    const n = (S.cur.works || []).length;
    return `<div class="cv-pubsrc three">
      <label class="opt"><input type="radio" name="cv-src-${i}" data-pubsrc="curated" ${p.source === 'curated' ? 'checked' : ''}><span><b>Chosen by me</b><small>From your profile, one by one. New ones wait for your OK. Recommended.</small></span></label>
      <label class="opt"><input type="radio" name="cv-src-${i}" data-pubsrc="profile" ${p.source === 'profile' ? 'checked' : ''}><span><b>Everything, automatically</b><small>All ${n} works of the chosen types, as the profile has them.</small></span></label>
      <label class="opt"><input type="radio" name="cv-src-${i}" data-pubsrc="manual" ${p.source === 'manual' ? 'checked' : ''}><span><b>Typed by hand</b><small>One reference per line.</small></span></label></div>`;
  }
  function curatedHtml(s, i) {
    const p = s.pubs, R = S.cur.review || [];
    const n = st => R.filter(r => r.state === st).length;
    const inCv = R.filter(r => r.state === 'in');
    const byCat = {}; for (const r of inCv) byCat[r.cat] = (byCat[r.cat] || 0) + 1;
    const pend = n('new');
    return `${srcChoice(p, i)}
      <div class="cv-curbox">
        <div><b>${inCv.length}</b> contributions in this CV${Object.keys(byCat).length ? ': ' + Object.entries(S.meta.pub_labels).filter(([c]) => byCat[c]).map(([c, l]) => `${byCat[c]} ${esc(l.toLowerCase())}`).join(', ') : ''}.
          <span class="muted">${n('skipped')} left out (duplicates, repository files, preprints already published…).</span></div>
        <div class="row-chips" style="margin-top:8px">
          <button class="btn small ${pend ? 'primary' : ''}" data-pubreview="${pend ? 'new' : 'in'}">${pend ? `Review ${pend} new contribution${pend > 1 ? 's' : ''}…` : 'Choose contributions…'}</button>
          ${pend ? '<button class="btn small" data-pubreview="in">Show what is in the CV</button>' : ''}</div>
        <div class="muted small" style="margin-top:6px">Each contribution keeps its own copy in the CV, so a profile refresh never removes or rewrites what you chose; new papers only wait here for your OK.</div>
      </div>
      <div class="cv-fields three">
        <label><span>Reference style</span><select class="input" data-b="sections.${i}.pubs.style">${S.meta.cite_styles.map(st => `<option value="${st.id}" ${st.id === p.style ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}</select></label>
        <label><span>Mark authorship</span><select class="input" data-b="sections.${i}.pubs.roles"><option value="first" ${p.roles === 'first' || p.roles === true ? 'selected' : ''}>* first / co-first</option><option value="both" ${p.roles === 'both' ? 'selected' : ''}>* first, † last</option><option value="none" ${p.roles === 'none' || p.roles === false ? 'selected' : ''}>no marks</option></select></label>
        <label><span>At most</span><input class="input" type="number" min="0" data-b="sections.${i}.pubs.max" value="${p.max || ''}" placeholder="all"></label></div>
      <div class="row-chips">
        <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.group" ${p.group ? 'checked' : ''}> divided by type</label>
        <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.numbered" ${p.numbered ? 'checked' : ''}> numbered</label>
        <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.highlight" ${p.highlight ? 'checked' : ''}> my name in bold</label></div>
      <div class="cv-sub">Extra entries not in the profile (in press, submitted…), one per line</div>
      <textarea class="input wide mono" rows="3" data-publines="${i}" placeholder="Zanon, M., & Vallortigara, G. (2026). Title. _Journal_ (in press).">${esc(s.items.map(it => it.title).join('\n'))}</textarea>`;
  }

  /* contributions: what goes in the CV, one by one */
  function reviewPubs(filter = 'new') {
    const R = S.cur.review || [];
    const ch = {state: {}, cat: {}};      // your changes, saved together
    let tab = R.some(r => r.state === 'new') ? filter : (filter === 'new' ? 'in' : filter), q = '';
    const m = modal('<div id="rv"></div>', {wide: true, nofocus: true});
    m.el.querySelector('.modal').classList.add('cv-rv-modal');
    const st = r => ch.state[r.key] || r.state;
    const cat = r => ch.cat[r.key] || r.cat;
    const titleOf = k => R.find(x => x.key === k)?.title || '';
    const nChanges = () => Object.keys(ch.state).length + Object.keys(ch.cat).length;
    const auth = r => r.authors?.length ? esc(r.authors.slice(0, 3).join(', ') + (r.n_authors > 3 ? ' et al.' : '')) : '';
    function draw() {
      const rows = R.filter(r => (tab === 'all' || st(r) === tab || (tab === 'new' && r.state === 'new')) &&
        (!q || `${r.title} ${r.venue} ${r.year}`.toLowerCase().includes(q)));
      const cnt = k => R.filter(r => st(r) === k).length;
      const groups = Object.keys(S.meta.pub_labels).map(c => [c, rows.filter(r => cat(r) === c)]).filter(([, g]) => g.length);
      $('#rv', m.el).innerHTML = `<h3>Contributions in your CV</h3>
        <p class="muted small">Tick what belongs in the CV. Duplicates, repository files and preprints of published papers are recognised and left out unless you add them. The type decides the group they appear in.</p>
        <div class="rv-bar"><div class="seg small-seg">${[['new', 'To review', R.filter(r => r.state === 'new').length], ['in', 'In the CV', cnt('in')], ['skipped', 'Left out', cnt('skipped')], ['all', 'All', R.length]]
          .map(([k, l, n]) => `<button data-rvtab="${k}" class="${tab === k ? 'on' : ''}">${l} <span class="cnt">${n}</span></button>`).join('')}</div>
          <input class="input" id="rv-q" placeholder="Search…" value="${esc(q)}">
          ${tab === 'new' && rows.length ? '<button class="btn small" id="rv-rec">Accept the recommendations</button>' : ''}</div>
        <div class="rv-list">${groups.map(([c, g]) => `<div class="rv-group">${esc(S.meta.pub_labels[c])} <span class="muted">${g.length}</span></div>` + g.map(r => {
          const s1 = st(r), dupT = r.dup_of ? titleOf(r.dup_of) : '';
          return `<div class="rv-row ${s1}" data-k="${esc(r.key)}">
            <label class="rv-tick" title="${s1 === 'in' ? 'In the CV: untick to leave it out' : 'Add to the CV'}"><input type="checkbox" ${s1 === 'in' ? 'checked' : ''}></label>
            <div class="rv-main"><div class="rv-t">${esc(r.title || '(no title)')}</div>
              <div class="muted small">${auth(r)}${auth(r) ? ' · ' : ''}${esc(r.venue || '')} ${r.year || ''}${['first', 'co-first', 'sole'].includes(r.role) ? ' · <b>first author</b>' : ''}</div>
              <div class="rv-tags">${r.state === 'new' ? '<span class="rv-tag new">new</span>' : ''}${r.state === 'new' && r.rec ? '<span class="rv-tag ok">recommended</span>' : ''}
                ${r.why ? `<span class="rv-tag warn" title="${esc(dupT)}">${esc(r.why)}${dupT ? `: “${esc(truncate(dupT, 60))}”` : ''}</span>` : ''}${r.orphan ? '' : ''}</div></div>
            <select class="input small rv-cat" title="Type: the group it appears in">${Object.entries(S.meta.pub_labels).map(([k, l]) => `<option value="${k}" ${cat(r) === k ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
            ${s1 === 'new' ? '<button class="btn small" data-rvskip title="Leave it out (it will not be proposed again)">Leave out</button>' : ''}
          </div>`;
        }).join('')).join('') || `<div class="muted" style="padding:24px;text-align:center">${tab === 'new' ? 'Nothing new to review: your CV is up to date with the profile.' : 'Nothing here.'}</div>`}</div>
        <div class="modal-actions"><span class="muted small rv-unsaved" style="flex:1">${nChanges() ? `${nChanges()} change${nChanges() > 1 ? 's' : ''} not saved yet` : ''}</span>
          <button class="btn" data-close>Cancel</button><button class="btn primary" id="rv-save" ${nChanges() ? '' : 'disabled'}>Save</button></div>`;
    }
    let warned = false;   // first close with unsaved changes only warns; the second one discards
    m.guard = () => {
      if (!nChanges() || warned) return true;
      warned = true;
      const w = $('.rv-unsaved', m.el); if (w) { w.textContent = 'Unsaved changes: click Save, or Cancel again to discard them.'; w.classList.add('warn'); }
      return false;
    };
    m.el.addEventListener('click', async e => {
      const t = e.target;
      const tb = t.closest('[data-rvtab]'); if (tb) { tab = tb.dataset.rvtab; draw(); return; }
      if (t.id === 'rv-rec') { for (const r of R.filter(x => x.state === 'new')) ch.state[r.key] = r.rec ? 'in' : 'skipped'; draw(); return; }
      const row = t.closest('.rv-row');
      if (row && t.closest('[data-rvskip]')) { ch.state[row.dataset.k] = 'skipped'; draw(); return; }
      if (t.id === 'rv-save') {
        const inc = [], skip = [];
        for (const [k, v] of Object.entries(ch.state)) (v === 'in' ? inc : skip).push(k);
        setBusy(t, true, 'Saving…');
        try {
          S.cur = await api(`/api/cv/${S.cur.id}/pubs`, {method: 'POST', body: {include: inc, skip, cats: ch.cat}});
          ch.state = {}; ch.cat = {}; m.close(true); draw0(); schedulePages();
          toast('Contributions saved.', 'ok');
        } catch (err) { setBusy(t, false); toast(err.message, 'error'); }
      }
    });
    m.el.addEventListener('change', e => {
      const t = e.target, row = t.closest('.rv-row'); if (!row) return;
      const r = R.find(x => x.key === row.dataset.k);
      if (t.type === 'checkbox') { const want = t.checked ? 'in' : 'skipped'; if (want === r.state) delete ch.state[r.key]; else ch.state[r.key] = want; draw(); }
      if (t.classList.contains('rv-cat')) { if (t.value === r.cat) delete ch.cat[r.key]; else ch.cat[r.key] = t.value; draw(); }
    });
    m.el.addEventListener('input', e => { if (e.target.id === 'rv-q') { q = e.target.value.toLowerCase(); const pos = e.target.selectionStart; draw(); const f = $('#rv-q', m.el); f.focus(); f.setSelectionRange(pos, pos); } });
    draw();
  }

  function texCard() {
    const T = cv().tex || {};
    const eng = (S.meta.tex_engines || []).length;
    return `<div class="p-card cv-card"><h3>Your LaTeX template</h3>
      ${T.source ? `<p class="small">Using <b>${esc(T.file)}</b>. Exporting fills it with this CV as it is now: the preamble, the header and every section you didn't change stay exactly as you wrote them; changed sections and new publications are written with the commands your file uses.</p>
        <div class="row-chips"><button class="btn small primary" data-tex="download">⬇ .tex</button>
          ${eng ? '<button class="btn small" data-tex="pdf">⬇ PDF (compiled here)</button>' : ''}
          <button class="btn small" data-tex="edit">Edit the source…</button><button class="btn small" data-tex="attach">Use another file…</button>
          <button class="btn small danger" data-tex="remove">Remove</button></div>
        ${eng ? '' : '<div class="muted small" style="margin-top:6px">No LaTeX installation found on this computer: compile the .tex where you usually do (e.g. Overleaf), or install MacTeX / MiKTeX to get the PDF from here.</div>'}`
      : `<p class="muted small">If you write your CV in LaTeX, give PaperShelf the .tex file: your style stays exactly as it is, and PaperShelf keeps the content up to date (new positions, chosen publications…) inside it.</p>
        <button class="btn small" data-tex="attach">Attach my LaTeX CV (.tex)…</button>`}
      <input type="file" id="cv-tex-file" accept=".tex,.latex" hidden></div>`;
  }
  async function texAction(what) {
    if (what === 'download') { exportAs('mytex'); return; }
    if (what === 'pdf') { exportAs('texpdf'); return; }
    if (S.timer) await save();
    if (what === 'remove') {
      if (!(await confirmBox('Remove the LaTeX template?', 'The CV itself is not touched; only the .tex kept as template is removed.', {ok: 'Remove', danger: true}))) return;
      S.cur = await api(`/api/cv/${S.cur.id}/tex`, {method: 'DELETE'}); draw(); return;
    }
    if (what === 'attach') {
      const inp = S.el.querySelector('#cv-tex-file');
      inp.onchange = async () => {
        const f = inp.files[0]; if (!f) return;
        const fd = new FormData(); fd.append('file', f);
        try {
          const r = await fetch(`/api/cv/${S.cur.id}/tex`, {method: 'POST', body: fd}); const d = await r.json();
          if (!r.ok) throw new Error(d.error || 'The file could not be used.');
          S.cur = d; draw(); toast('LaTeX template attached.', 'ok');
        } catch (err) { toast(err.message, 'error', 8000); }
        inp.value = '';
      };
      inp.click(); return;
    }
    if (what === 'edit') {
      const m = modal(`<h3>LaTeX source – ${esc(cv().tex.file)}</h3>
        <p class="muted small">Change the preamble, the commands or the header as you like: PaperShelf keeps your changes and only rewrites the sections whose content changed.</p>
        <textarea class="input wide mono cv-tex-src" spellcheck="false">${esc(cv().tex.source)}</textarea>
        <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="tex-save">Save</button></div>`, {wide: true, nofocus: true});
      m.el.querySelector('.modal').classList.add('cv-rv-modal');
      $('#tex-save', m.el).onclick = async e => {
        setBusy(e.target, true, 'Saving…');
        try { S.cur = await api(`/api/cv/${S.cur.id}/tex`, {method: 'PUT', body: {source: $('.cv-tex-src', m.el).value}}); m.close(true); draw(); toast('Saved.', 'ok'); }
        catch (err) { setBusy(e.target, false); toast(err.message, 'error', 8000); }
      };
    }
  }
  // "Like the original": for CVs imported from a PDF or Word file
  function hasLook() { return Object.keys(cv().look || {}).length > 0 || (S.cur.has_original && /\.(pdf|docx|dotx)$/i.test(S.cur.file_name || '')); }
  function designHtml() {
    const c = cv(), o = c.options || {};
    const photo = c.photo?.data;
    return `<div class="p-card cv-card"><h3>Style</h3><div class="cv-styles">
        ${S.meta.styles.filter(st => st.id !== 'original' || hasLook()).map(st => `<button class="cv-style ${c.style === st.id ? 'on' : ''}" data-cvstyle="${st.id}"><span class="sw sw-${st.id}"><i></i><i></i><i></i></span><b>${esc(st.name)}</b><small>${esc(st.note)}</small></button>`).join('')}</div>
        <div class="cv-sub">Colour</div><div class="cv-accents">${S.meta.accents.map(a => `<button class="cv-acc ${c.accent === a ? 'on' : ''}" data-cvacc="${a}" style="background:${a}" title="${a}"></button>`).join('')}
          <label class="cv-acc custom" title="Any colour"><input type="color" id="cv-acc-any" value="${esc(c.accent)}"></label></div>
        <div class="cv-sub">Font</div><div class="seg small-seg">${[['', 'Style default'], ['sans', 'Sans-serif'], ['serif', 'Serif']].map(([v, l]) => `<button data-cvfont="${v}" class="${(c.font || '') === v ? 'on' : ''}">${l}</button>`).join('')}</div>
      </div>
      <div class="p-card cv-card"><h3>Photo</h3><div class="cv-photo-row">
        ${photo ? `<img class="cv-ph ${o.photo_shape === 'square' ? 'sq' : ''}" src="${esc(photo)}" alt="">` : '<span class="cv-ph none">no photo</span>'}
        <div><div class="row-chips">
          <button class="btn small ${c.photo?.source === 'github' ? 'primary' : ''}" data-photo="github" ${S.cur.github ? '' : 'disabled title="Sign in with GitHub in Settings → Groups to use your GitHub picture"'}>GitHub${S.cur.github ? ` (${esc(S.cur.github)})` : ''}</button>
          <button class="btn small ${c.photo?.source === 'profile' ? 'primary' : ''}" data-photo="profile" ${S.cur.profile_photo ? '' : 'disabled title="Your researcher profile has no photo"'}>Profile photo</button>
          <button class="btn small ${c.photo?.source === 'custom' ? 'primary' : ''}" data-photo="custom">Upload…</button>
          <button class="btn small" data-photo="none">No photo</button></div>
          <div class="row-chips" style="margin-top:8px"><label class="cv-chk"><input type="checkbox" data-b="options.photo" ${o.photo !== false ? 'checked' : ''}> show the photo</label>
          <label class="cv-chk"><input type="radio" name="cv-shape" data-shape="round" ${o.photo_shape !== 'square' ? 'checked' : ''}> round</label>
          <label class="cv-chk"><input type="radio" name="cv-shape" data-shape="square" ${o.photo_shape === 'square' ? 'checked' : ''}> square</label></div>
          <div class="muted small">Many countries (e.g. UK, US) prefer CVs without a photo: you can hide it in one copy and keep it in another.</div></div>
        <input type="file" id="cv-photo-file" accept="image/*" hidden></div></div>
      ${texCard()}
      <div class="p-card cv-card"><h3>Page</h3><div class="row-chips">
        <label class="cv-chk"><input type="checkbox" data-b="options.page_numbers" ${o.page_numbers !== false ? 'checked' : ''}> page numbers</label>
        <label class="cv-chk"><input type="checkbox" data-b="options.updated" ${o.updated !== false ? 'checked' : ''}> “updated month year” in the footer</label>
        <label class="cv-chk"><input type="checkbox" data-b="options.links" ${o.links !== false ? 'checked' : ''}> clickable links (e-mail, DOI…)</label></div></div>`;
  }

  /* ---------------------------------------------------------------- import */
  function pickFile() {
    const inp = document.createElement('input'); inp.type = 'file';
    inp.accept = '.pdf,.docx,.odt,.tex,.xml,.json,.txt,.md';
    inp.onchange = () => { if (inp.files[0]) importFile(inp.files[0]); };
    inp.click();
  }
  async function importFile(file) {
    const t = toast(`Reading ${file.name}…`, 'info', 0);
    const form = new FormData(); form.append('file', file);
    let d;
    try { d = await api('/api/cv/import/parse', {method: 'POST', form}); }
    catch (err) { t.close(); toast(err.message, 'error', 9000); return; }
    t.close();
    const s = d.summary, nworks = S.cur?.works?.length ?? (S.person.works || 0);
    const hasPubs = s.sections.some(x => x.type === 'publications');
    const m = modal(`<h3>Import ${esc(file.name)}</h3>
      <p class="muted">Recognised as <b>${esc(s.format_name)}</b>${s.name ? ` – CV of <b>${esc(s.name)}</b>` : ''}${/[.!?]$/.test(s.name || '') ? '' : '.'} ${esc(s.note || '')}</p>
      <div class="cv-imp-secs">${s.sections.map(x => `<div><span>${esc(x.title)}</span><span class="muted">${x.type === 'custom' ? 'kept as it is' : '→ ' + esc(x.standard)}${x.n ? ` · ${x.n}` : ''}${x.hidden ? ' · hidden' : ''}</span></div>`).join('') || '<div class="muted">No sections recognised: you will be able to complete the CV by hand.</div>'}</div>
      <h4 style="margin:14px 0 6px">How do you want to import it?</h4>
      <label class="opt"><input type="radio" name="cv-imode" value="papershelf" checked><span><b>Convert to the PaperShelf style</b><small>Standard section names and order of a scientific CV, the clean PaperShelf layout. Nothing of your text is lost.</small></span></label>
      <label class="opt"><input type="radio" name="cv-imode" value="faithful"><span><b>Keep it consistent with the file</b><small>Your headings, order and wording exactly as in the file, with the layout closest to it (${s.format === 'europass' ? 'Europass layout' : s.look ? 'fonts, sizes, colours and date position read from the file' : 'classic academic'}). The original file stays attached and can be downloaded.</small></span></label>
      ${s.tex ? '<div class="warn-box ok small">Your .tex is kept as a template in both cases: “Export → LaTeX in your template” gives back your own file, same style, with the content kept up to date.</div>' : ''}
      ${nworks ? `<label class="cv-chk block"><input type="checkbox" id="cv-ipubs" ${hasPubs ? '' : 'checked'}> Use the publication list of my profile (${nworks} works, kept up to date) instead of the one in the file</label>` : ''}
      ${nworks || S.person ? `<label class="cv-chk block"><input type="checkbox" id="cv-ifill" checked> Add what my profile has and the file doesn't (positions, education, grants, awards: you see them as suggestions otherwise)</label>` : ''}
      ${s.photo ? '<div class="muted small">The photo in the file is used.</div>' : `<label class="cv-chk block">Photo: <select class="input small" id="cv-iphoto"><option value="github">my GitHub picture</option><option value="profile">my profile photo</option><option value="none">none</option></select></label>`}
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="cv-idone">Import</button></div>`, {nofocus: true});
    $('#cv-idone', m.el).onclick = async e => {
      const mode = $('input[name=cv-imode]:checked', m.el).value;
      setBusy(e.target, true, 'Importing…');
      try {
        const out = await api('/api/cv/import/create', {method: 'POST', body: {token: d.token, person: S.person.id, mode,
          profile_pubs: !!$('#cv-ipubs', m.el)?.checked, fill: !!$('#cv-ifill', m.el)?.checked,
          photo: $('#cv-iphoto', m.el)?.value || 'none'}});
        m.close(true); await loadList(); S.cur = null; await open(out.id);
        toast(mode === 'faithful' ? 'Imported as in the file. Check each section: reading a CV file is never perfect.' : 'Imported in the PaperShelf style. Check each section: reading a CV file is never perfect.', 'ok', 8000);
      } catch (err) { setBusy(e.target, false); toast(err.message, 'error', 9000); }
    };
  }

  /* ---------------------------------------------------------------- actions */
  async function create(how) {
    if (how === 'import') { pickFile(); return; }
    const body = {person: S.person.id, from: how};
    if (how === 'copy') {
      const name = await askText('Duplicate this CV', {value: `${cv().name} (copy)`, label: 'A copy you can change freely, e.g. in another style or shorter for a specific application.', ok: 'Duplicate'});
      if (!name) return; body.copy_of = S.cur.id; body.name = name;
    }
    const t = toast(how === 'profile' ? 'Building the CV from your profile…' : 'Creating…', 'info', 0);
    try { const d = await api('/api/cv', {method: 'POST', body}); await loadList(); S.cur = null; await open(d.id); }
    catch (err) { toast(err.message, 'error'); }
    t.close();
  }
  async function exportAs(fmt) {
    if (S.timer) await save();
    if (fmt === 'print') { window.open(`/api/cv/${S.cur.id}/preview?print=1`, '_blank'); return; }
    if (fmt === 'original') { location.href = `/api/cv/${S.cur.id}/original`; return; }
    if (fmt !== 'pdf' && fmt !== 'texpdf') { location.href = `/api/cv/${S.cur.id}/export/${fmt}`; return; }
    const btn = S.el.querySelector('#cv-pdf'); setBusy(btn, true, 'PDF…');
    if (fmt === 'texpdf') toast('Compiling your LaTeX…', 'info', 4000);
    try {
      const r = await fetch(`/api/cv/${S.cur.id}/export/${fmt}`);
      if (!r.ok) {
        const e = await r.json().catch(() => ({}));
        if (e.fallback) { toast('No Chrome/Edge/Brave found: choose “Save as PDF” in the print window.', 'info', 9000); window.open(`/api/cv/${S.cur.id}/preview?print=1`, '_blank'); }
        else toast(e.error || 'The PDF could not be made.', 'error', fmt === 'texpdf' ? 15000 : 6000);
        return;
      }
      const blob = await r.blob();
      const name = (r.headers.get('Content-Disposition') || '').match(/filename\*?=(?:UTF-8'')?"?([^";]+)/)?.[1] || 'CV.pdf';
      const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = decodeURIComponent(name);
      document.body.appendChild(a); a.click(); setTimeout(() => { URL.revokeObjectURL(a.href); a.remove(); }, 2000);
      const pg = r.headers.get('X-Pages'); toast(`PDF saved${pg ? ` (${pg} page${pg > 1 ? 's' : ''})` : ''}: look in your Downloads folder.`, 'ok');
    } finally { setBusy(btn, false); }
  }
  function photoUpload() {
    const inp = S.el.querySelector('#cv-photo-file');
    inp.onchange = () => {
      const f = inp.files[0]; if (!f) return;
      const img = new Image(); const url = URL.createObjectURL(f);
      img.onload = async () => {
        const side = Math.min(img.width, img.height), out = 600;
        const cnv = document.createElement('canvas'); cnv.width = cnv.height = Math.min(out, side);
        // square crop around the upper middle (faces are usually there)
        const sx = (img.width - side) / 2, sy = Math.max(0, (img.height - side) / 3);
        cnv.getContext('2d').drawImage(img, sx, sy, side, side, 0, 0, cnv.width, cnv.height);
        URL.revokeObjectURL(url);
        try { await applyOps([{op: 'photo', source: 'custom', data: cnv.toDataURL('image/jpeg', 0.9)}]); } catch (err) { toast(err.message, 'error'); }
      };
      img.onerror = () => toast('This image could not be read.', 'error');
      img.src = url;
    };
    inp.click();
  }
  function pickPapers(i) {
    const s = cv().sections[i], p = s.pubs, sel = new Set(p.selected || []);
    const works = (S.cur.works || []).filter(w => p.cats.includes(w.category)).sort((a, b) => (b.year || 0) - (a.year || 0));
    const m = modal(`<h3>Papers in this CV</h3><p class="muted">Tick the papers to show (e.g. “Selected publications” for a short CV).</p>
      <div class="row-chips" style="margin-bottom:8px"><button class="btn small" id="pp-all">All</button><button class="btn small" id="pp-none">None</button><button class="btn small" id="pp-first">First/co-first author only</button></div>
      <div class="cv-pp">${works.map(w => `<label class="cv-pp-row"><input type="checkbox" value="${esc(w.key)}" ${sel.has(w.key) ? 'checked' : ''}><span><b>${w.year || ''}</b> ${esc(w.title)} <span class="muted">${esc(w.venue || '')}${['first', 'co-first', 'sole'].includes(w.role) ? ' · first' : ''}</span></span></label>`).join('')}</div>
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pp-ok">Use these</button></div>`, {wide: true, nofocus: true});
    const boxes = () => [...m.el.querySelectorAll('.cv-pp input')];
    $('#pp-all', m.el).onclick = () => boxes().forEach(b => { b.checked = true; });
    $('#pp-none', m.el).onclick = () => boxes().forEach(b => { b.checked = false; });
    $('#pp-first', m.el).onclick = () => boxes().forEach(b => { b.checked = ['first', 'co-first', 'sole'].includes(works.find(w => w.key === b.value)?.role); });
    $('#pp-ok', m.el).onclick = () => { p.selected = boxes().filter(b => b.checked).map(b => b.value); m.close(true); saveNow(); };
  }
  function moveIn(arr, i, d) { const j = i + d; if (j < 0 || j >= arr.length) return false; [arr[i], arr[j]] = [arr[j], arr[i]]; return true; }
  const ykey = it => { const e = (it.end || '').toLowerCase(); return [!it.start && !it.end ? 0 : 1, e === 'present' || (!e && it.start) ? '9999' : (e || it.start || ''), it.start || '']; };

  function bind(el) {
    el.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.b !== undefined) {
        let v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value ? +t.value : 0) : t.value;
        setPath(t.dataset.b, v); scheduleSave(t.tagName === 'SELECT' || t.type === 'checkbox' ? 50 : 650); return;
      }
      if (t.dataset.publines !== undefined) {
        const s = cv().sections[+t.dataset.publines];
        const lines = t.value.split('\n');
        s.items = lines.map((ln, j) => ({...(s.items[j] || {id: Math.random().toString(16).slice(2, 12), start: '', end: '', org: '', location: '', description: '', url: ''}), title: ln.trim()})).filter(x => x.title);
        scheduleSave(); return;
      }
      if (t.id === 'cv-acc-any') { cv().accent = t.value; scheduleSave(200); }
    });
    el.addEventListener('change', async e => {
      const t = e.target;
      if (t.id === 'cv-pick') { await save(); await open(+t.value); return; }
      if (t.id === 'cv-addsec' && t.value) {
        const s = {id: Math.random().toString(16).slice(2, 12), type: t.value, title: TYPE(t.value).title, hidden: false, items: [], text: ''};
        cv().sections.push(s); S.open.add(s.id); await save();
        await applyOps([]); // the server fills the defaults of the new section
        document.getElementById(`cv-sec-${s.id}`)?.scrollIntoView({behavior: 'smooth', block: 'center'}); return;
      }
      const sec = t.closest('[data-sec]'); const i = sec ? +sec.dataset.sec : -1;
      if (t.dataset.pubsrc) { cv().sections[i].pubs.source = t.dataset.pubsrc; await saveNow(); return; }
      if (t.dataset.pubcat) { const p = cv().sections[i].pubs; p.cats = t.checked ? [...new Set([...p.cats, t.dataset.pubcat])] : p.cats.filter(c => c !== t.dataset.pubcat); scheduleSave(50); return; }
      if (t.dataset.metric) { const s = cv().sections[i]; s.metrics = t.checked ? [...new Set([...(s.metrics || []), t.dataset.metric])] : (s.metrics || []).filter(x => x !== t.dataset.metric); scheduleSave(50); return; }
      if (t.dataset.shape) { cv().options.photo_shape = t.dataset.shape; await saveNow(); return; }
      if (t.dataset.b !== undefined && (t.type === 'checkbox' && /only_selected/.test(t.dataset.b))) { await saveNow(); }
    });
    el.addEventListener('click', async e => {
      const t = e.target;
      const nw = t.closest('[data-cvnew]'); if (nw) { document.querySelectorAll('.cv-menu').forEach(m => m.remove()); create(nw.dataset.cvnew); return; }
      const ex = t.closest('[data-cvexp]'); if (ex) { document.querySelectorAll('.cv-menu').forEach(m => m.remove()); exportAs(ex.dataset.cvexp); return; }
      const mn = t.closest('[data-cvmenu]'); if (mn) { menu(mn, mn.dataset.cvmenu); return; }
      if (t.closest('#cv-pdf')) { exportAs('pdf'); return; }
      const tx = t.closest('[data-tex]'); if (tx) { texAction(tx.dataset.tex); return; }
      if (t.closest('#cv-fullview')) { if (S.timer) await save(); window.open(`/api/cv/${S.cur.id}/export/pdf?view=1`, '_blank'); return; }
      if (t.closest('#cv-rename')) { const n = await askText('Rename this CV', {value: cv().name, ok: 'Rename'}); if (n) { cv().name = n; await save(); drawBar(); } return; }
      if (t.closest('#cv-del')) {
        const ok = await confirmBox(`Delete “${cv().name}”?`, 'This copy of your CV is deleted from PaperShelf (your profile and the other copies stay).', {ok: 'Delete', danger: true});
        if (!ok) return;
        await api(`/api/cv/${S.cur.id}`, {method: 'DELETE'}); await loadList(); S.cur = null;
        if (S.list.length) await open(S.list[0].id); else draw(); return;
      }
      const pn = t.closest('[data-cvpanel]'); if (pn) { S.panel = pn.dataset.cvpanel; draw(); fit(); return; }
      if (t.closest('#cv-sgtoggle')) { S.sugOpen = !S.sugOpen; drawSuggestions(); return; }
      if (t.closest('#cv-applyall')) { try { await applyOps(S.cur.suggestions.updates.map(x => x.op)); toast('Updates applied.', 'ok'); } catch (err) { toast(err.message, 'error'); } return; }
      const ap = t.closest('[data-sgapply]');
      if (ap) {
        const all = [...S.cur.suggestions.updates, ...S.cur.suggestions.fill]; const sg = all.find(x => x.id === ap.dataset.sgapply); if (!sg) return;
        if (sg.op.op === 'review_pubs') { reviewPubs('new'); return; }
        if (sg.op.op === 'focus') {
          if (sg.op.field) { S.panel = 'content'; draw(); const f = document.getElementById(`cv-h-${sg.op.field}`); f?.focus(); f?.scrollIntoView({block: 'center'}); return; }
          S.panel = 'content'; S.open.add(sg.op.section); draw(); document.getElementById(`cv-sec-${sg.op.section}`)?.scrollIntoView({behavior: 'smooth', block: 'start'}); return;
        }
        try { await applyOps([sg.op]); } catch (err) { toast(err.message, 'error'); }
        if (sg.op.op === 'add_section') { const s = cv().sections.find(x => x.type === sg.op.type); if (s) { S.open.add(s.id); draw(); document.getElementById(`cv-sec-${s.id}`)?.scrollIntoView({block: 'center'}); } }
        return;
      }
      const dm = t.closest('[data-sgdismiss]'); if (dm) { await applyOps([], {dismiss: dm.dataset.sgdismiss}); return; }
      const st = t.closest('[data-cvstyle]');
      if (st) {
        if (st.dataset.cvstyle === 'original' && !Object.keys(cv().look || {}).length) { try { await applyOps([{op: 'look'}]); } catch (err) { toast(err.message, 'error', 8000); } return; }
        cv().style = st.dataset.cvstyle; await saveNow(); return;
      }
      const ac = t.closest('[data-cvacc]'); if (ac) { cv().accent = ac.dataset.cvacc; await saveNow(); return; }
      const fo = t.closest('[data-cvfont]'); if (fo) { cv().font = fo.dataset.cvfont; await saveNow(); return; }
      const ph = t.closest('[data-photo]');
      if (ph) { if (ph.dataset.photo === 'custom') { photoUpload(); return; } try { await applyOps([{op: 'photo', source: ph.dataset.photo}]); } catch (err) { toast(err.message, 'error', 8000); } return; }
      const tg = t.closest('[data-cvtoggle]'); if (tg) { const id = tg.dataset.cvtoggle; S.open.has(id) ? S.open.delete(id) : S.open.add(id); draw(); return; }
      const sec = t.closest('[data-sec]'); if (!sec) return;
      const i = +sec.dataset.sec, s = cv().sections[i];
      if (t.closest('[data-secmove]')) { if (moveIn(cv().sections, i, +t.closest('[data-secmove]').dataset.secmove)) await saveNow(); return; }
      if (t.closest('[data-sechide]')) { s.hidden = !s.hidden; await saveNow(); return; }
      if (t.closest('[data-secdel]')) {
        const has = s.items.length || (s.text || '').trim();
        if (has && !(await confirmBox(`Delete “${s.title}”?`, 'Its content is deleted from this CV. To leave it out only for now, hide it with ◉ instead.', {ok: 'Delete', danger: true}))) return;
        cv().sections.splice(i, 1); await saveNow(); return;
      }
      if (t.closest('[data-pubpick]')) { pickPapers(i); return; }
      const rvb = t.closest('[data-pubreview]'); if (rvb) { if (S.timer) await save(); reviewPubs(rvb.dataset.pubreview); return; }
      if (t.closest('[data-itadd]')) { s.items.push({id: Math.random().toString(16).slice(2, 12), start: '', end: '', title: '', org: '', location: '', description: '', url: ''}); draw(); const rows = sec.ownerDocument.querySelectorAll(`[data-sec="${i}"] .cv-item`); rows[rows.length - 1]?.querySelector('input:not(.dt), input')?.focus(); scheduleSave(); return; }
      if (t.closest('[data-itsort]')) { s.items.sort((a, b) => { const x = ykey(a), y = ykey(b); return (y[0] - x[0]) || y[1].localeCompare(x[1]) || y[2].localeCompare(x[2]); }); await saveNow(); return; }
      const itEl = t.closest('[data-item]'); if (!itEl) return;
      const j = +itEl.dataset.item;
      if (t.closest('[data-itmove]')) { if (moveIn(s.items, j, +t.closest('[data-itmove]').dataset.itmove)) await saveNow(); return; }
      if (t.closest('[data-itdel]')) { s.items.splice(j, 1); await saveNow(); }
    });
  }
  window.addEventListener('resize', () => fit());

  let boundEl = null;
  function show(el, person) {
    if (boundEl !== el) { bind(el); boundEl = el; }
    return mount(el, person);
  }
  return {show, flush: () => (S.timer ? save() : null)};
})();
