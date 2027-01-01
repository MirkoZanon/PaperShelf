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
      if (d.pubs_info) { S.cur.pubs_info = d.pubs_info; drawPubInfo(); }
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
    S.el.querySelectorAll('[data-pi],[data-one],[data-grow],.cv-sec-body textarea.wide').forEach(autosize);
    const ed = S.el.querySelector('.cv-ed'); if (ed) ed.scrollTop = scroll;
    refreshPreview();
  }
  const newPubItem = (title = '') => ({id: Math.random().toString(16).slice(2, 12), start: (title.match(/\b(19|20)\d\d\b/) || [''])[0], end: '', title, org: '', location: '', description: '', url: ''});
  function insertByYear(items, it) {
    const y = +it.start || 0;
    const k = items.findIndex(x => (+x.start || 0) < y);
    items.splice(k < 0 ? items.length : k, 0, it);
  }
  async function pubButton(b) {
    const d = b.dataset;
    if (d.missopen !== undefined) { S.missOpen = S.missOpen === d.missopen ? null : d.missopen; drawPubInfo(); return; }
    if (d.pubrm !== undefined) {
      if (S.timer) await save();
      try { S.cur = await api(`/api/cv/${S.cur.id}/pubs`, {method: 'POST', body: {skip: [d.pubrm]}}); draw(); schedulePages(); toast('Taken out of the CV. You can add it back from “Add or remove contributions…”.', 'ok'); }
      catch (err) { toast(err.message, 'error'); }
      return;
    }
    const [i, j] = (d.pidel || d.piadd || d.pipaste || d.pisort || d.pubaddrec || (d.pubadd || '').split(':')[0] || '').split(':').map(Number);
    const s = cv().sections[i]; if (!s) return;
    if (d.pidel !== undefined) { s.items.splice(j, 1); await saveNow(); return; }
    if (d.piadd !== undefined) { s.items.unshift(newPubItem()); draw(); S.el.querySelector(`[data-pi="${i}:0"]`)?.focus(); return; }
    if (d.pisort !== undefined) { s.items.sort((a, b) => (+b.start || 0) - (+a.start || 0)); await saveNow(); return; }
    if (d.pipaste !== undefined) {
      const txt = await new Promise(res => {
        const m = modal(`<h3>Paste a list of references</h3><p class="muted small">One reference per line: numbers and bullets at the start are removed, each line becomes an entry you can still edit.</p>
          <textarea class="input wide mono" rows="14" id="pi-paste" placeholder="Paste here…"></textarea>
          <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="pi-ok">Add</button></div>`, {wide: true});
        let v = null; m.onclose = () => res(v);
        $('#pi-ok', m.el).onclick = () => { v = $('#pi-paste', m.el).value; m.close(true); };
      });
      if (!txt) return;
      for (const ln of txt.split(/\n+/).map(x => x.replace(/^\s*(\[?\d{1,3}[.)\]]|[•●▪◦\-–*])\s+/, '').trim()).filter(x => x.length > 10)) insertByYear(s.items, newPubItem(ln));
      await saveNow(); return;
    }
    const miss = ((S.cur.pubs_info || {})[s.id] || {}).missing || [];
    const add = d.pubaddrec !== undefined ? miss.filter(m => m.rec) : miss.filter(m => m.key === d.pubadd.split(':').slice(1).join(':'));
    for (const m of add) insertByYear(s.items, {...newPubItem(m.ref), start: String(m.year || '')});
    await saveNow();
    if (add.length > 1) toast(`${add.length} references added: check and adjust them in the list.`, 'ok');
  }
  function autosize(t) { t.style.height = 'auto'; t.style.height = (t.scrollHeight + 2) + 'px'; }
  function drawPubInfo() {
    cv().sections.forEach((s, i) => {
      if (s.type !== 'publications') return;
      const a = S.el?.querySelector(`[data-pinfo="${i}"]`); if (a) a.innerHTML = pubListHtml(s, i, s.pubs.source === 'curated');
      const b = S.el?.querySelector(`[data-pmiss="${i}"]`); if (b) b.innerHTML = missingHtml(s, i);
      S.el?.querySelectorAll(`[data-pi^="${i}:"]`).forEach(t => {
        const j = +t.dataset.pi.split(':')[1], it = s.items[j], info = S.cur.pubs_info[s.id] || {groups: []};
        for (const g of info.groups) for (const r of g.rows) if (r.item === it?.id && r.n != null) t.previousElementSibling.textContent = r.n + '.';
      });
    });
  }
  function drawBar() { const b = S.el?.querySelector('#cv-bar'); if (b) b.innerHTML = barHtml(); }
  function drawSuggestions() { const b = S.el?.querySelector('#cv-sug'); if (b) b.innerHTML = suggestionsHtml(); }

  function emptyView() {
    const me = S.person.is_me;
    return `<div class="cv-empty">
      <h2>Your scientific CV <button class="help-q" data-help="cv" title="How the CV works">?</button></h2>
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
      <button class="help-q" data-help="cv" title="How the CV works">?</button>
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
      <div class="cv-sec-head">${Drag.grip('Drag to move the section')}
        <button class="iconbtn" data-cvtoggle="${esc(s.id)}" title="${on ? 'Close' : 'Edit'}">${on ? '▾' : '▸'}</button>
        <input class="input cv-sec-title" data-b="sections.${i}.title" value="${esc(s.title)}" title="Section heading (as it appears in the CV)">
        <span class="muted small cv-sec-kind" title="Kind of section">${s.title !== TYPE(s.type).title ? esc(TYPE(s.type).title) : ''}${n !== '' ? `${s.title !== TYPE(s.type).title ? ' · ' : ''}${n === 0 ? 'empty' : n === '✓' ? 'filled' : `${n} entr${n === 1 ? 'y' : 'ies'}`}` : ''}</span>
        <span style="flex:1"></span>
                <button class="iconbtn" data-sechide title="${s.hidden ? 'Show in the CV' : 'Hide from the CV (kept here)'}">${s.hidden ? '◌' : '◉'}</button>
        <button class="iconbtn" data-secdel title="Delete the section">✕</button>
      </div>
      ${on ? `<div class="cv-sec-body">${TYPE(s.type).hint ? `<div class="muted small cv-hint">${esc(TYPE(s.type).hint)}</div>` : ''}${bodyHtml(s, i, k)}</div>` : ''}
    </div>`;
  }
  function bodyHtml(s, i, k) {
    if (k === 'text') return `<textarea class="input wide" rows="6" data-b="sections.${i}.text">${esc(s.text)}</textarea><div class="muted small">**bold**, *italic*; lines starting with “• ” become a list.</div>`;
    if (k === 'tags') return tagsHtml(s, i);
    if (k === 'metrics') {
      const m = S.cur.metrics || {};
      const L = [['works_count', 'Publications'], ['cited_by_count', 'Citations'], ['h_index', 'h-index'], ['i10_index', 'i10-index']];
      return `<div class="row-chips">${L.map(([key, l]) => `<label class="cv-chk"><input type="checkbox" data-metric="${key}" ${(s.metrics || []).includes(key) ? 'checked' : ''}> ${l} <b>${m[key] ?? '–'}</b></label>`).join('')}</div>
        <div class="muted small">From OpenAlex; updated every time you refresh your profile.</div>`;
    }
    if (k === 'pubs') return pubsHtml(s, i);
    const label = ['skills', 'languages'].includes(s.type);
    const F = FIELDS[s.type] || FIELDS.custom;
    const ta = (path, v, ph, cls = '') => `<textarea class="input one ${cls}" rows="1" data-b="${path}" data-one placeholder="${esc(ph)}">${esc(v)}</textarea>`;
    return `<div class="cv-items">${s.items.map((it, j) => label ? `<div class="cv-item kv" data-item="${j}">${Drag.grip()}
        <label class="fl"><span>${s.type === 'languages' ? 'Language' : 'Group'}</span>${ta(`sections.${i}.items.${j}.title`, it.title, s.type === 'languages' ? 'Italian' : 'Programming')}</label>
        <label class="fl grow"><span>${s.type === 'languages' ? 'Level' : 'Skills'}</span>${ta(`sections.${i}.items.${j}.description`, it.description, s.type === 'languages' ? 'native, C1, B2…' : 'Python, MATLAB, R')}</label>
        <span class="cv-item-act"><button class="iconbtn" data-itdel title="Delete">✕</button></span></div>`
      : `<div class="cv-item" data-item="${j}">
        <div class="cv-item-row">${Drag.grip()}
          ${F.dates || it.start || it.end ? `<label class="fl dt"><span>${F.dates === 1 ? 'Date' : 'From'}</span><input class="input" data-b="sections.${i}.items.${j}.start" value="${esc(it.start)}" placeholder="2020-06" title="2020, 2020-06 or any text"></label>
          ${F.dates !== 1 || it.end ? `<label class="fl dt"><span>To</span><input class="input" data-b="sections.${i}.items.${j}.end" value="${esc(it.end)}" placeholder="present" title="A date, “present”, or empty"></label>` : ''}` : ''}
          <label class="fl grow"><span>${F.t}</span>${ta(`sections.${i}.items.${j}.title`, it.title, F.tp, 'b')}</label>
          <span class="cv-item-act"><button class="iconbtn" data-itdel title="Delete">✕</button></span></div>
        <div class="cv-item-row"><label class="fl grow"><span>${F.o}</span>${ta(`sections.${i}.items.${j}.org`, it.org, F.op)}</label>
          ${F.loc === false && !it.location ? '' : `<label class="fl loc"><span>Place</span><input class="input" data-b="sections.${i}.items.${j}.location" value="${esc(it.location)}" placeholder="City, country"></label>`}</div>
        <label class="fl"><span>${F.d}</span><textarea class="input wide" rows="1" data-b="sections.${i}.items.${j}.description" data-grow placeholder="${esc(F.dp)}">${esc(it.description)}</textarea></label>
      </div>`).join('')}</div>
      <button class="btn small" data-itadd>＋ Add ${label ? 'a line' : 'an entry'}</button>
      ${s.items.length > 1 && !label && F.dates ? '<button class="btn small" data-itsort title="Most recent first">Sort by date</button>' : ''}`;
  }
  /* what each field means, per kind of section */
  const FIELDS = {
    positions: {dates: 2, t: 'Position', tp: 'Postdoctoral researcher', o: 'Institution', op: 'University, department, lab', d: 'Details', dp: 'Group leader, project, main results (optional)'},
    education: {dates: 2, t: 'Degree', tp: 'PhD in Physics', o: 'University', op: 'University and department', d: 'Details', dp: 'Thesis title, supervisor, final mark (optional)'},
    grants: {dates: 2, t: 'Grant / fellowship', tp: 'MSCA Postdoctoral Fellowship – project title', o: 'Funder', op: 'European Commission', loc: false, d: 'Details', dp: 'Amount, your role (PI, co-PI), grant number (optional)'},
    awards: {dates: 1, t: 'Award', tp: 'Best poster award', o: 'Awarded by', op: 'Society, conference, institution', loc: false, d: 'Details', dp: 'Why, amount (optional)'},
    talks: {dates: 1, t: 'Title of the talk / poster', tp: 'Invited talk: …', o: 'Event', op: 'Conference, seminar series, institution', d: 'Details', dp: 'Invited / oral / poster (optional)'},
    teaching: {dates: 2, t: 'Course', tp: 'Neuroscience methods (24 h)', o: 'Institution', op: 'University, programme', d: 'Details', dp: 'Level, hours, your role (optional)'},
    supervision: {dates: 2, t: 'Student', tp: 'Name – MSc thesis', o: 'Institution', op: 'University', loc: false, d: 'Details', dp: 'Thesis title, co-supervisors (optional)'},
    service: {dates: 2, t: 'Role', tp: 'Reviewer / editorial board / organiser', o: 'Journal or organisation', op: 'Journals, committee, meeting', loc: false, d: 'Details', dp: 'Optional'},
    collaborations: {dates: 0, t: 'Collaborator / group', tp: 'Prof. Name — topic', o: 'Institution', op: 'University', d: 'Details', dp: 'What you do together (optional)'},
    training: {dates: 2, t: 'Course / school', tp: 'Summer school on …', o: 'Organised by', op: 'School, institution', d: 'Details', dp: 'Optional'},
    memberships: {dates: 2, t: 'Society / network', tp: 'Society for Neuroscience', o: 'Role', op: 'Member, board…', loc: false, d: 'Details', dp: 'Optional'},
    outreach: {dates: 2, t: 'Activity', tp: 'Science festival, interview, podcast…', o: 'Where / with whom', op: 'Event, outlet', d: 'Details', dp: 'Optional (lines starting with • become a list)'},
    references: {dates: 0, t: 'Name and title', tp: 'Prof. Name Surname', o: 'Institution', op: 'University, department', loc: false, d: 'Contact', dp: 'E-mail, phone, relation (e.g. PhD supervisor)'},
    custom: {dates: 2, t: 'Title', tp: 'Title', o: 'Organisation', op: 'Institution / organisation', d: 'Details', dp: 'Optional'},
  };
  /* keywords: one chip each, easy to remove, reorder or add */
  const tagList = s => (s.text || '').split(/\s*[,;\n]\s*/).map(x => x.trim()).filter(Boolean);
  function tagsHtml(s, i) {
    const tags = tagList(s);
    return `<div class="cv-tagsed">${tags.map((t, j) => `<span class="cv-tag" draggable="true" data-tag="${i}:${j}">${esc(t)}<button class="iconbtn" data-tagdel="${i}:${j}" title="Remove">✕</button></span>`).join('')}
        <input class="input cv-tag-in" data-tagin="${i}" placeholder="${tags.length ? 'Add…' : 'Type a keyword and press Enter'}"></div>
      <div class="muted small">${tags.length} keyword${tags.length === 1 ? '' : 's'}. Enter or comma adds one (you can paste a whole list); drag a keyword to move it; double-click to change it.</div>`;
  }
  function setTags(i, tags) { cv().sections[i].text = tags.join(', '); }
  function pubsHtml(s, i) {
    const p = s.pubs, works = S.cur.works || [];
    if (p.source === 'curated') return curatedHtml(s, i);
    const prof = p.source === 'profile';
    const counts = {}; for (const w of works) counts[w.category] = (counts[w.category] || 0) + 1;
    return `${srcChoice(p, i)}
      ${prof ? `<div class="cv-sub">Include</div><div class="row-chips">${Object.entries(S.meta.pub_labels).map(([c, l]) => `<label class="cv-chk"><input type="checkbox" data-pubcat="${c}" ${p.cats.includes(c) ? 'checked' : ''}> ${esc(l)} <span class="muted">${counts[c] || 0}</span></label>`).join('')}</div>
        <div class="row-chips">
          <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.only_selected" ${p.only_selected ? 'checked' : ''}> only selected papers</label>
          ${p.only_selected ? `<button class="btn small" data-pubpick>Choose papers… (${(p.selected || []).length})</button>` : ''}</div>
        <div class="cv-sub">In the CV now</div><div data-pinfo="${i}">${pubListHtml(s, i, false)}</div>` : ''}
      ${prof ? '' : `<div data-pmiss="${i}">${missingHtml(s, i)}</div>`}
      ${pubOptions(s, i, !prof)}
      <div class="cv-sub">${prof ? 'Extra entries not in the profile (in press, submitted…)' : 'Your list'}</div>
      ${itemsEditor(s, i)}`;
  }

  function srcChoice(p, i) {
    const n = (S.cur.works || []).length;
    return `<div class="cv-pubsrc three">
      <label class="opt"><input type="radio" name="cv-src-${i}" data-pubsrc="curated" ${p.source === 'curated' ? 'checked' : ''}><span><b>Chosen by me</b><small>From your profile, one by one. New ones wait for your OK. Recommended.</small></span></label>
      <label class="opt"><input type="radio" name="cv-src-${i}" data-pubsrc="profile" ${p.source === 'profile' ? 'checked' : ''}><span><b>Everything, automatically</b><small>All ${n} works of the chosen types, as the profile has them.</small></span></label>
      <label class="opt"><input type="radio" name="cv-src-${i}" data-pubsrc="manual" ${p.source === 'manual' ? 'checked' : ''}><span><b>Typed by hand</b><small>Your own list, entry by entry. What your profile has and the list doesn't is suggested.</small></span></label></div>`;
  }
  function curatedHtml(s, i) {
    const R = S.cur.review || [];
    const pend = R.filter(r => r.state === 'new').length, out = R.filter(r => r.state === 'skipped').length;
    return `${srcChoice(s.pubs, i)}
      <div class="cv-curbar">
        ${pend ? `<button class="btn small primary" data-pubreview="new">Review ${pend} new contribution${pend > 1 ? 's' : ''}…</button>` : ''}
        <button class="btn small" data-pubreview="all">＋ Add or remove contributions…</button>
        <span class="muted small">${out ? `${out} left out (duplicates, repository files, preprints already published…)` : ''}</span></div>
      <div data-pinfo="${i}">${pubListHtml(s, i, true)}</div>
      ${pubOptions(s, i, false)}
      <div class="cv-sub">Extra entries not in the profile (in press, submitted…)</div>
      ${itemsEditor(s, i)}`;
  }
  /* the list as the PDF numbers it, divided by type */
  function pubListHtml(s, i, editable) {
    const info = (S.cur.pubs_info || {})[s.id], p = s.pubs;
    if (!info) return '<div class="muted small">…</div>';
    const rows = info.groups.filter(g => g.rows.some(r => r.key));
    const excl = editable ? [] : (S.cur.works || []).filter(w => (p.excluded || []).includes(w.key));
    const only = `<label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.papers_only" ${p.papers_only ? 'checked' : ''}> Only papers <span class="muted">(leave out abstracts, posters, data and other items)</span></label>`;
    const custom = (p.order || []).length || (p.group_order || []).length;
    const tools = `<div class="cv-pl-tools">${only}<span style="flex:1"></span>
      <span class="muted small">Order:</span><div class="seg small-seg">
        <button data-pubsort="${i}:newest" class="${!custom && p.sort !== 'oldest' ? 'on' : ''}" title="By publication date, the most recent first">Newest first</button>
        <button data-pubsort="${i}:oldest" class="${!custom && p.sort === 'oldest' ? 'on' : ''}" title="By publication date, the oldest first">Oldest first</button>
        ${custom ? '<button class="on" disabled title="The order you set by dragging">Your order</button>' : ''}</div></div>
      <div class="muted small cv-pl-hint">Drag a paper (⠿) to move it${editable ? ', also into another group to change its type' : ''}; drag a group's title to move the whole group.</div>`;
    if (!rows.length) return tools + `<div class="cv-empty-list muted small">No contribution in the CV yet.${editable ? ' Use “Add or remove contributions…”.' : ''}</div>` + exclHtml(excl, i);
    return tools + `<div class="cv-publist">${info.groups.map(g => {
      const rr = g.rows.filter(r => r.key);
      if (!rr.length) return '';
      return `${g.label ? `<div class="cv-pl-group" draggable="${g.cat ? 'true' : 'false'}" data-dgroup="${i}:${g.cat || ''}" title="Drag to move the whole group">${g.cat ? '<span class="cv-grip">⠿</span>' : ''}${esc(g.label)} <span class="muted">${rr.length}</span></div>` : ''}` + rr.map((r, k) => `<div class="cv-pl-row" draggable="true" data-dpub="${i}" data-dkey="${esc(r.key)}" data-dcat="${esc(g.cat || '')}">
        <span class="cv-grip" title="Drag to move">⠿</span>
        <span class="cv-pl-n">${r.n != null ? r.n + '.' : '•'}</span><span class="cv-pl-t">${mdHtml(r.text)}</span>
        ${editable ? `<select class="input small cv-pl-cat" data-pubcatk="${esc(r.key)}" title="Type: the group it appears in">${Object.entries(S.meta.pub_labels).map(([k2, l]) => `<option value="${k2}" ${r.cat === k2 ? 'selected' : ''}>${esc(l)}</option>`).join('')}</select>
          <button class="iconbtn" data-pubrm="${esc(r.key)}" title="Take it out of the CV (it will not be proposed again)">✕</button>`
        : `<button class="iconbtn" data-pubexcl="${i}:${esc(r.key)}" title="Leave this one out (new papers keep coming in)">✕</button>`}</div>`).join('');
    }).join('')}</div>` + exclHtml(excl, i);
  }
  function exclHtml(excl, i) {
    if (!excl.length) return '';
    return `<details class="cv-pubopts"><summary>${excl.length} left out by you</summary><div class="cv-publist">${excl.map(w => `<div class="cv-pl-row dim">
      <span class="cv-pl-t">${esc(w.title || '')} <span class="muted">${esc(w.venue || '')} ${w.year || ''}</span></span>
      <button class="btn small" data-pubincl="${i}:${esc(w.key)}">Put back</button></div>`).join('')}</div></details>`;
  }
  async function pubListAction(b) {
    const d = b.dataset;
    if (d.pubsort !== undefined) { const [si, how] = d.pubsort.split(':'); const p = cv().sections[+si].pubs; p.order = []; p.group_order = []; p.sort = how; await saveNow(); return; }
    const [si, rest] = [(d.pubexcl || d.pubincl).split(':')[0], (d.pubexcl || d.pubincl).split(':').slice(1).join(':')];
    const s = cv().sections[+si], p = s.pubs;
    if (d.pubexcl !== undefined) { p.excluded = [...new Set([...(p.excluded || []), rest])]; await saveNow(); return; }
    if (d.pubincl !== undefined) { p.excluded = (p.excluded || []).filter(k => k !== rest); await saveNow(); return; }
  }
  function mdHtml(t) {
    return esc(t || '').replace(/\*\*(.+?)\*\*/g, '<b>$1</b>').replace(/(^|[^\w*])_(?!\s)(.+?)(?<!\s)_(?![\w*])/g, '$1<i>$2</i>');
  }
  function pubOptions(s, i, manual) {
    const p = s.pubs;
    return `<details class="cv-pubopts"><summary>Format: ${esc((S.meta.cite_styles.find(x => x.id === p.style) || {}).name || p.style)}${p.numbered ? ', numbered' : ''}${p.group && !manual ? ', by type' : ''}${p.highlight ? ', your name in bold' : ''}</summary>
      <div class="cv-fields three">
        <label><span>Reference style${manual ? ' (for what you add from the profile)' : ''}</span><select class="input" data-b="sections.${i}.pubs.style">${S.meta.cite_styles.map(st => `<option value="${st.id}" ${st.id === p.style ? 'selected' : ''}>${esc(st.name)}</option>`).join('')}</select></label>
        ${manual ? '' : `<label><span>Mark authorship</span><select class="input" data-b="sections.${i}.pubs.roles"><option value="first" ${p.roles === 'first' || p.roles === true ? 'selected' : ''}>* first / co-first</option><option value="both" ${p.roles === 'both' ? 'selected' : ''}>* first, † last</option><option value="none" ${p.roles === 'none' || p.roles === false ? 'selected' : ''}>no marks</option></select></label>
        <label><span>At most</span><input class="input" type="number" min="0" data-b="sections.${i}.pubs.max" value="${p.max || ''}" placeholder="all"></label>`}</div>
      <div class="row-chips">
        ${manual ? '' : `<label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.group" ${p.group ? 'checked' : ''}> divided by type</label>`}
        <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.numbered" ${p.numbered ? 'checked' : ''}> numbered</label>
        <label class="cv-chk"><input type="checkbox" data-b="sections.${i}.pubs.highlight" ${p.highlight ? 'checked' : ''}> my name in bold</label></div></details>`;
  }
  /* hand-typed references: one editable box each, numbered as in the PDF */
  function itemsEditor(s, i) {
    const info = (S.cur.pubs_info || {})[s.id] || {groups: []};
    const num = {}; for (const g of info.groups) for (const r of g.rows) if (r.item) num[r.item] = r.n;
    return `<div class="cv-pitems">${s.items.map((it, j) => `<div class="cv-pitem" data-pit="${j}">${Drag.grip()}
        <span class="cv-pl-n">${num[it.id] != null ? num[it.id] + '.' : j + 1 + '.'}</span>
        <textarea class="input" rows="${Math.max(1, Math.ceil((it.title || '').length / 55))}" data-pi="${i}:${j}" placeholder="Authors (year). Title. _Journal_, volume(issue), pages.">${esc(it.title)}</textarea>
        <span class="cv-pi-act"><button class="iconbtn" data-pidel="${i}:${j}" title="Delete">✕</button></span>
      </div>`).join('')}</div>
      <div class="row-chips"><button class="btn small" data-piadd="${i}">＋ Add a reference</button><button class="btn small" data-pipaste="${i}">Paste a list…</button>
        ${s.items.length > 1 ? `<button class="btn small" data-pisort="${i}" title="Most recent first">Sort by year</button>` : ''}</div>
      <div class="muted small">_italic_ and **bold** are kept; your own name is put in bold by itself.</div>`;
  }
  /* hand-typed list: what the profile has and the list doesn't */
  function missingHtml(s, i) {
    const miss = ((S.cur.pubs_info || {})[s.id] || {}).missing || [];
    if (!miss.length) return (S.cur.works || []).length ? '<div class="cv-miss ok muted small">✓ Every work of your profile is in this list (or recognised as not needed).</div>' : '';
    const rec = miss.filter(m => m.rec);
    const open = S.missOpen === s.id;
    return `<div class="cv-miss">
      <div class="cv-miss-head"><span><b>${miss.length}</b> work${miss.length > 1 ? 's' : ''} of your profile ${miss.length > 1 ? 'are' : 'is'} not in this list${!rec.length ? ` (${miss.length > 1 ? 'they look' : 'it looks'} like duplicates, data or preprints of published papers)` : rec.length < miss.length ? ` (${rec.length} worth adding; the others look like duplicates, data or preprints of published papers)` : ''}.</span>
        ${rec.length ? `<button class="btn small primary" data-pubaddrec="${i}">Add ${rec.length === miss.length ? 'them' : `the ${rec.length}`}</button>` : ''}
        <button class="btn small" data-missopen="${esc(s.id)}">${open ? 'Hide' : 'Show them'}</button></div>
      ${open ? `<div class="cv-miss-list">${miss.map(m => `<div class="cv-pl-row ${m.rec ? '' : 'dim'}"><span class="cv-pl-t">${mdHtml(m.ref)}${m.why ? ` <span class="rv-tag warn">${esc(m.why)}</span>` : ''}</span>
        <button class="btn small" data-pubadd="${i}:${esc(m.key)}">Add</button></div>`).join('')}</div>` : ''}
      <div class="muted small">They are added as text in the right place (by year): change them as you like afterwards.</div></div>`;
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
  const ykey = it => { const e = (it.end || '').toLowerCase(); return [!it.start && !it.end ? 0 : 1, e === 'present' || (!e && it.start) ? '9999' : (e || it.start || ''), it.start || '']; };

  function bind(el) {
    el.addEventListener('input', e => {
      const t = e.target;
      if (t.dataset.b !== undefined) {
        if (t.tagName === 'TEXTAREA') autosize(t);
        let v = t.type === 'checkbox' ? t.checked : t.type === 'number' ? (t.value ? +t.value : 0) : t.value;
        if (t.dataset.one !== undefined && /\n/.test(v)) { v = v.replace(/\s*\n\s*/g, ' '); t.value = v; }
        setPath(t.dataset.b, v); scheduleSave(t.tagName === 'SELECT' || t.type === 'checkbox' ? 50 : 650); return;
      }
      if (t.dataset.pi !== undefined) {
        const [i, j] = t.dataset.pi.split(':').map(Number), it = cv().sections[i].items[j];
        it.title = t.value.replace(/\s*\n\s*/g, ' '); it.start = (it.title.match(/\b(19|20)\d\d\b/) || [''])[0];
        autosize(t); scheduleSave(); return;
      }
      if (t.id === 'cv-acc-any') { cv().accent = t.value; scheduleSave(200); }
    });
    el.addEventListener('keydown', async e => {
      const t = e.target;
      if (t.dataset.one !== undefined && e.key === 'Enter') { e.preventDefault(); return; }
      if (t.dataset.tagin === undefined) return;
      const i = +t.dataset.tagin, tags = tagList(cv().sections[i]);
      if ((e.key === 'Enter' || e.key === ',') && t.value.trim()) {
        e.preventDefault();
        for (const x of t.value.split(/\s*[,;\n]\s*/).map(y => y.trim()).filter(Boolean)) if (!tags.some(y => y.toLowerCase() === x.toLowerCase())) tags.push(x);
        t.value = ''; setTags(i, tags); await saveNow(); S.el.querySelector(`[data-tagin="${i}"]`)?.focus();
      } else if (e.key === 'Backspace' && !t.value && tags.length) { tags.pop(); setTags(i, tags); await saveNow(); S.el.querySelector(`[data-tagin="${i}"]`)?.focus(); }
    });
    el.addEventListener('focusout', async e => {   // a keyword typed and left without Enter is kept
      const t = e.target;
      if (t.dataset.tagin === undefined || !t.value.trim()) return;
      const i = +t.dataset.tagin, tags = tagList(cv().sections[i]);
      for (const x of t.value.split(/\s*[,;\n]\s*/).map(y => y.trim()).filter(Boolean)) if (!tags.some(y => y.toLowerCase() === x.toLowerCase())) tags.push(x);
      setTags(i, tags); t.value = ''; scheduleSave(100);
      setTimeout(() => { if (!S.el.querySelector('[data-tagin]:focus')) draw(); }, 150);
    });
    el.addEventListener('dblclick', async e => {
      const c = e.target.closest('[data-tag]'); if (!c) return;
      const [i, j] = c.dataset.tag.split(':').map(Number), tags = tagList(cv().sections[i]);
      const v = await askText('Change the keyword', {value: tags[j], ok: 'Save'});
      if (v === null) return;
      if (v) tags[j] = v; else tags.splice(j, 1);
      setTags(i, tags); await saveNow();
    });
    // sections, entries of a section, references typed by hand
    const secOf = x => +x.closest('[data-sec]').dataset.sec;
    const moveTo = (L, a, b, before) => { const x = L[a], ref = L[b]; L.splice(a, 1); L.splice(L.indexOf(ref) + (before ? 0 : 1), 0, x); return saveNow(); };
    Drag.sort(el, {item: '.cv-sec-card', grip: '.cv-sec-head .dg', key: x => cv().sections[secOf(x)], move: (x, ref, before) => moveTo(cv().sections, secOf(x), secOf(ref), before)});
    Drag.sort(el, {item: '.cv-item', grip: '.cv-item .dg', list: secOf, key: x => cv().sections[secOf(x)].items[+x.dataset.item], move: (x, ref, before) => moveTo(cv().sections[secOf(x)].items, +x.dataset.item, +ref.dataset.item, before)});
    Drag.sort(el, {item: '.cv-pitem', grip: '.cv-pitem .dg', list: secOf, key: x => cv().sections[secOf(x)].items[+x.dataset.pit], move: (x, ref, before) => moveTo(cv().sections[secOf(x)].items, +x.dataset.pit, +ref.dataset.pit, before)});
    let dragPub = null;   // {i, key, cat} or {i, group}
    el.addEventListener('dragstart', e => {
      const r = e.target.closest?.('[data-dkey]'), g = e.target.closest?.('[data-dgroup]');
      if (r) dragPub = {i: +r.dataset.dpub, key: r.dataset.dkey, cat: r.dataset.dcat};
      else if (g && g.getAttribute('draggable') === 'true') { const [gi, cat] = g.dataset.dgroup.split(':'); dragPub = {i: +gi, group: cat}; }
      else return;
      e.dataTransfer.effectAllowed = 'move'; e.dataTransfer.setData('text/plain', 'cv');
      (r || g).classList.add('dragging');
    });
    const dropTarget = e => {
      if (!dragPub) return null;
      if (dragPub.group) { const g = e.target.closest('[data-dgroup]'); return g && +g.dataset.dgroup.split(':')[0] === dragPub.i && g.dataset.dgroup.split(':')[1] ? g : null; }
      const r = e.target.closest('[data-dkey]') || e.target.closest('[data-dgroup]');
      if (!r) return null;
      const ri = +(r.dataset.dpub ?? r.dataset.dgroup.split(':')[0]), rc = r.dataset.dcat ?? r.dataset.dgroup.split(':')[1];
      const curated = cv().sections[dragPub.i]?.pubs.source === 'curated';
      return ri === dragPub.i && (rc === dragPub.cat || (curated && rc)) ? r : null;
    };
    el.addEventListener('dragover', e => {
      const r = dropTarget(e); if (!r) return;
      e.preventDefault();
      S.el.querySelectorAll('.drop-before,.drop-after').forEach(x => x.classList.remove('drop-before', 'drop-after'));
      const box = r.getBoundingClientRect();
      r.classList.add(e.clientY < box.top + box.height / 2 && (r.dataset.dkey !== undefined || dragPub.group) ? 'drop-before' : 'drop-after');
    });
    el.addEventListener('dragend', () => { dragPub = null; S.el.querySelectorAll('.dragging,.drop-before,.drop-after').forEach(x => x.classList.remove('dragging', 'drop-before', 'drop-after')); });
    el.addEventListener('drop', async e => {
      const r = dropTarget(e); if (!r) return;
      e.preventDefault();
      const before = r.classList.contains('drop-before'), dp = dragPub; dragPub = null;
      S.el.querySelectorAll('.dragging,.drop-before,.drop-after').forEach(x => x.classList.remove('dragging', 'drop-before', 'drop-after'));
      const s = cv().sections[dp.i], p = s.pubs;
      const groups = ((S.cur.pubs_info || {})[s.id] || {groups: []}).groups.filter(g => g.cat && g.rows.some(x => x.key));
      if (dp.group) {                       // a whole group
        const cats = groups.map(g => g.cat), to = r.dataset.dgroup.split(':')[1];
        if (to === dp.group) return;
        cats.splice(cats.indexOf(dp.group), 1);
        cats.splice(cats.indexOf(to) + (before ? 0 : 1), 0, dp.group);
        p.group_order = cats; await saveNow(); return;
      }
      const seqs = Object.fromEntries(groups.map(g => [g.cat, g.rows.filter(x => x.key).map(x => x.key)]));
      const toCat = r.dataset.dcat ?? r.dataset.dgroup.split(':')[1];
      if (r.dataset.dkey === dp.key) return;
      seqs[dp.cat] = (seqs[dp.cat] || []).filter(k => k !== dp.key);
      const tgt = seqs[toCat] = seqs[toCat] || [];
      const at = r.dataset.dkey !== undefined ? tgt.indexOf(r.dataset.dkey) + (before ? 0 : 1) : 0;   // on a group's title: at its top
      tgt.splice(at, 0, dp.key);
      p.order = groups.map(g => g.cat).flatMap(c => seqs[c] || []);
      if (toCat !== dp.cat) {               // into another group: its type changes (Chosen by me)
        if (S.timer) await save();
        try { S.cur = await api(`/api/cv/${S.cur.id}/pubs`, {method: 'POST', body: {cats: {[dp.key]: toCat}}}); } catch (err) { toast(err.message, 'error'); return; }
        cv().sections[dp.i].pubs.order = p.order;
      }
      await saveNow();
    });
    let dragTag = null;
    el.addEventListener('dragstart', e => { const c = e.target.closest?.('[data-tag]'); if (c) { dragTag = c.dataset.tag; e.dataTransfer.effectAllowed = 'move'; } });
    el.addEventListener('dragover', e => { if (dragTag && e.target.closest('[data-tag]')) e.preventDefault(); });
    el.addEventListener('drop', async e => {
      const c = e.target.closest('[data-tag]'); if (!dragTag || !c) return;
      e.preventDefault();
      const [i, a] = dragTag.split(':').map(Number), [i2, b] = c.dataset.tag.split(':').map(Number); dragTag = null;
      if (i !== i2 || a === b) return;
      const tags = tagList(cv().sections[i]); const [x] = tags.splice(a, 1); tags.splice(b, 0, x);
      setTags(i, tags); await saveNow();
    });
    el.addEventListener('change', async e => {
      const t = e.target;
      if (t.dataset.pubcatk !== undefined) {
        try { S.cur = await api(`/api/cv/${S.cur.id}/pubs`, {method: 'POST', body: {cats: {[t.dataset.pubcatk]: t.value}}}); draw(); schedulePages(); }
        catch (err) { toast(err.message, 'error'); }
        return;
      }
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
      if (t.closest('[data-sechide]')) { s.hidden = !s.hidden; await saveNow(); return; }
      if (t.closest('[data-secdel]')) {
        const has = s.items.length || (s.text || '').trim();
        if (has && !(await confirmBox(`Delete “${s.title}”?`, 'Its content is deleted from this CV. To leave it out only for now, hide it with ◉ instead.', {ok: 'Delete', danger: true}))) return;
        cv().sections.splice(i, 1); await saveNow(); return;
      }
      if (t.closest('[data-pubpick]')) { pickPapers(i); return; }
      const td = t.closest('[data-tagdel]');
      if (td) { const [i, j] = td.dataset.tagdel.split(':').map(Number), tags = tagList(cv().sections[i]); tags.splice(j, 1); setTags(i, tags); await saveNow(); return; }
      const pl = t.closest('[data-pubexcl],[data-pubincl],[data-pubsort]');
      if (pl) { if (S.timer) await save(); await pubListAction(pl); return; }
      const pb = t.closest('[data-pidel],[data-piadd],[data-pipaste],[data-pisort],[data-pubaddrec],[data-pubadd],[data-missopen],[data-pubrm]');
      if (pb) { await pubButton(pb); return; }
      const rvb = t.closest('[data-pubreview]'); if (rvb) { if (S.timer) await save(); reviewPubs(rvb.dataset.pubreview); return; }
      if (t.closest('[data-itadd]')) { s.items.push({id: Math.random().toString(16).slice(2, 12), start: '', end: '', title: '', org: '', location: '', description: '', url: ''}); draw(); const rows = sec.ownerDocument.querySelectorAll(`[data-sec="${i}"] .cv-item`); rows[rows.length - 1]?.querySelector('input:not(.dt), input')?.focus(); scheduleSave(); return; }
      if (t.closest('[data-itsort]')) { s.items.sort((a, b) => { const x = ykey(a), y = ykey(b); return (y[0] - x[0]) || y[1].localeCompare(x[1]) || y[2].localeCompare(x[2]); }); await saveNow(); return; }
      const itEl = t.closest('[data-item]'); if (!itEl) return;
      const j = +itEl.dataset.item;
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
