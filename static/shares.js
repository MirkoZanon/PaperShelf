/* PaperShelf – groups: papers (titles / DOIs only) and public notes shared with other people.
   Your labels are your own topics; a group is something you share ("lab journal club", "papers with
   Anna"). A paper can have both. Papers that arrive stay in your library; if a group drops a paper,
   it only loses the group. People in a group are editors (add papers, write notes – they need a free
   GitHub account) or readers (see everything, change nothing – they need nothing). */
'use strict';

const Shares = (() => {
  const APP_URL = 'https://github.com/MirkoZanon/PaperShelf';
  const TOKEN_URL = 'https://github.com/settings/personal-access-tokens/new?name=PaperShelf%20groups&description=PaperShelf%3A%20groups&expires_in=366&gists=write';
  const byId = id => (state.shares || []).find(x => x.id === id) || (state.docShares || []).find(x => x.id === id);   // groups, and documents shared on their own
  const editable = () => (state.shares || []).filter(x => x.role === 'member');
  const ago = iso => {
    if (!iso) return 'never';
    const s = (Date.now() - new Date(iso).getTime()) / 1000;
    return s < 90 ? 'just now' : s < 3600 ? `${Math.round(s / 60)} min ago` : s < 86400 ? `${Math.round(s / 3600)} h ago` : new Date(iso).toLocaleDateString();
  };
  const connected = () => !!(state.settings.share_gist && state.settings.share_user);
  const me = () => state.settings.share_user || '';
  /* your own GitHub username, to give to who wants to invite you */
  const meRow = () => connected() ? `<div class="me-row"><span><small>Your GitHub username</small><b>${esc(me())}</b></span><button class="btn small" type="button" data-copy-me title="Copy your GitHub username">📋 Copy</button><span class="muted small">${state.settings.share_inbox !== '' ? 'Give it to anyone who wants to invite you: the invitation appears in your PaperShelf.' : 'Invitations by username are off: people send you a code.'}</span></div>` : '';
  const hue = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  const initials = n => (String(n || '?').match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const pname = p => p.id.startsWith('local-') ? (p.you ? (state.settings.display_name || 'You') : 'someone (not online)') : (p.name || p.id);
  const pTip = p => [p.id.startsWith('local-') ? '' : `GitHub: ${p.id}`, p.creator ? 'created this group' : '', p.joined ? (p.since ? `editor since ${new Date(p.since).toLocaleDateString()}` : 'editor') : 'invited as editor – not joined yet',
    `${p.papers} paper${p.papers === 1 ? '' : 's'} added`, `${p.notes} public note${p.notes === 1 ? '' : 's'}`].filter(Boolean).join(' · ');
  function personChip(p, {remove = false, sid = ''} = {}) {
    return `<span class="person ${p.joined ? '' : 'invited'}" title="${esc(pTip(p))}">${Live.mark(sid, p.id, `<span class="p-av" style="background:hsl(${hue(p.id)} 55% 46%)">${esc(initials(pname(p)))}</span>`)}
      <span class="p-name">${esc(pname(p))}</span>${p.you ? '<span class="p-tag">you</span>' : ''}${p.creator ? '<span class="p-tag">creator</span>' : ''}${p.joined ? '' : '<span class="p-tag">invited</span>'}
      ${remove && !p.you && !p.id.startsWith('local-') ? `<button data-mrm="${esc(p.id)}" title="Remove this editor">×</button>` : ''}</span>`;
  }
  function peopleList(x, opts = {}) {
    const P = x.people || [], online = Live.online(x.id).filter(p => p.reader);
    return `<div class="people-list">${P.map(p => `<div class="person-row">${personChip(p, {...opts, sid: x.id})}<span class="muted small">${esc(p.id.startsWith('local-') ? '' : '@' + p.id)}${p.joined ? '' : ' · not joined yet'} · ${p.papers} paper${p.papers === 1 ? '' : 's'} · ${p.notes} note${p.notes === 1 ? '' : 's'}</span></div>`).join('')}</div>
      <p class="muted small">These are the <b>editors</b>. Readers aren't listed: they only read, so nothing of theirs is published.${online.length ? ` Online now as readers: ${esc(online.map(p => p.name).join(', '))}.` : ''}</p>`;
  }
  const roleTag = x => x.role === 'member' ? '' : '<span class="role-tag" title="You can see the papers and public notes but not change them">reader</span>';

  /* ------------------------------------------------------------ sidebar & list */
  function renderSidebar() {
    const el = $('#sharelist'); if (!el) return;
    const L = state.shares || [];
    el.innerHTML = L.length ? L.map(x => {
      const active = state.view.type === 'share' && state.view.id === x.id;
      const n = (typeof areaPapers === 'function' ? areaPapers() : state.papers).filter(p => (p.share_ids || []).includes(x.id)).length;
      return `<div class="nav-item share-item ${x.role === 'member' ? 'editable' : 'reader'} ${active ? 'active' : ''}" draggable="true" data-share="${esc(x.id)}"
          title="${x.role === 'member' ? 'Group – drag papers here to share them' : 'Group – you are a reader (read-only)'}${x.creator && x.creator.by ? '\nCreated by ' + esc(x.creator.name || x.creator.by) : ''}${x.last_error ? '\n⚠ ' + esc(x.last_error) : ''}">
          <span class="caret invisible"></span><span class="ico">${labelIcon(x.color, 'group')}</span><span class="label">${esc(x.name)}</span>
          ${x.last_error ? '<span class="warn-dot" title="Last update had a problem">!</span>' : ''}${Live.count(x.id)}<span class="count">${n}</span>
          <span class="g-actions"><button title="Colour (only on this computer)" data-sact="color" data-id="${esc(x.id)}">🎨</button>${x.role === 'member' ? `<button title="Invite someone" data-sact="invite" data-id="${esc(x.id)}">＋👤</button>` : ''}<button title="People and options" data-sact="manage" data-id="${esc(x.id)}">⚙︎</button></span></div>`;
    }).join('') : '<div class="empty-hint">Share papers and notes with other people. ＋ to create a group or join one.</div>';
  }

  function viewSub(id) {
    const x = byId(id); if (!x) return '';
    const P = x.people || [];
    const ppl = P.length ? `<span class="share-people" data-sact="people" data-id="${esc(id)}" title="Who takes part – click for details">${P.slice(0, 8).map(p => personChip(p, {sid: id})).join('')}${P.length > 8 ? `<span class="muted small">+${P.length - 8}</span>` : ''}</span>` : '';
    return `<span class="share-sub">${ppl}${x.role === 'member' ? (P.length > 1 ? '' : 'Only you so far · ') : '<b>You are a reader</b> (read-only) · '}updated ${ago(x.last_pull || x.updated_at)}
      ${x.last_error ? ` · <span class="warn-txt" title="${esc(x.last_error)}">⚠ ${esc(truncate(x.last_error, 70))}</span>` : ''}
      · <button class="linklike" data-sact="manage" data-id="${esc(id)}">People & options</button>
      ${x.role === 'member' ? `<button class="btn small primary invite-btn" data-sact="invite" data-id="${esc(id)}">＋ Invite someone</button>` : ''}</span>`;
  }

  function bulkOptions() {
    const ed = editable();
    return `<option value="">Share in a group…</option>${ed.map(x => `<option value="add:${esc(x.id)}">Add to “${esc(x.name)}”</option>`).join('')}<option value="__new">＋ New group with these…</option>`;
  }
  function bulk(v, ids) {
    if (v === '__new') return newDialog({paperIds: ids});
    if (v.startsWith('add:')) return addPapers(v.slice(4), ids);
  }

  function detailField(p) {
    const mine = (p.share_ids || []).map(byId).filter(x => x && x.kind !== 'doc');      // a document that cites it is not a group
    const can = editable().filter(x => !mine.includes(x));
    if (!mine.length && !(state.shares || []).length) return '';
    return `<div class="fld"><span>Groups <button class="help-q" data-help="sharing" title="Explain this">?</button></span><div class="share-chips">
      ${mine.map(x => `<span class="schip ${x.color ? 'colored' : ''}"${chipStyle(x.color)} title="${x.role === 'member' ? 'Remove from this group for everybody (their copies stay, without the group)' : 'Hide this group on this paper, for you only'}">${labelIcon(x.color, 'group')}${esc(x.name)}<button data-share-rm="${esc(x.id)}" title="Remove">×</button></span>`).join('')}
      ${can.length ? `<select class="share-add" data-share-add><option value="">＋ Share in…</option>${can.map(x => `<option value="${esc(x.id)}">${esc(x.name)}</option>`).join('')}</select>` : ''}
      ${!mine.length && !can.length ? '<span class="muted small">Not shared.</span>' : ''}</div>
      ${pdfToggles(p, mine)}</div>`;
  }
  function pdfToggles(p, mine) {
    if (!p.pdf_exists) return '';
    const w = mine.filter(x => x.pdf_folder); if (!w.length) return '';
    const on = new Set(p.pdf_shared || []);
    return `<div class="muted small" style="margin-top:6px">PDF file: ${w.map(x => on.has(x.id)
      ? `<button class="linklike" data-pdf-off="${esc(x.id)}" title="Remove your copy from the group's PDF folder">✓ shared with ${esc(x.name)} – stop</button>`
      : `<button class="linklike" data-pdf-on="${esc(x.id)}" title="Copy this PDF into the folder you chose for ${esc(x.name)}">Share the PDF with ${esc(x.name)}</button>`).join(' · ')}</div>`;
  }
  async function pdfToggle(gid, pid, on) {
    try {
      await api(`/api/shares/${gid}/pdfs/${on ? 'share' : 'unshare'}`, {method: 'POST', body: {paper_ids: [pid]}});
      await refresh(); if (state.openId === pid) openDetail(pid);
      toast(on ? 'PDF copied into the group folder.' : 'PDF removed from the group folder.', 'ok');
    } catch (err) { toast(err.message, 'error', 9000); }
  }

  /* ------------------------------------------------------------ actions */
  async function refresh() { await loadLibrary(); }

  async function addPapers(id, ids) {
    const x = byId(id); if (!x || !ids.length) return;
    try {
      await api(`/api/shares/${id}/papers`, {method: 'POST', body: {paper_ids: ids}});
      await refresh();
      toast(`${ids.length} paper${ids.length > 1 ? 's' : ''} shared in “${x.name}”${connected() ? ' – publishing…' : ''}.`, 'ok');
    } catch (err) { toast(err.message, 'error', 9000); }
  }
  async function removePapers(id, ids) {
    const x = byId(id); if (!x || !ids.length) return;
    const ok = await confirmBox(`Remove ${ids.length > 1 ? `${ids.length} papers` : 'this paper'} from the group “${x.name}”?`,
      x.role === 'member' ? 'It goes out of the group for everybody. The papers stay in your library and in everybody else’s.'
        : 'You are a reader: it is hidden only for you. The papers stay in your library.', {ok: 'Remove'});
    if (!ok) return;
    try { await api(`/api/shares/${id}/papers`, {method: 'POST', body: {paper_ids: ids, action: 'remove'}}); state.selected.clear(); await refresh(); }
    catch (err) { toast(err.message, 'error'); }
  }
  async function syncNow(id = null, quiet = false) {
    let done = '';
    if (!quiet) { notice(''); syncStart('Updating groups…'); }
    try {
      const d = await api('/api/shares/sync', {method: 'POST', body: id ? {id} : {}});
      let gotPdf = 0;
      for (const x of (state.shares || []).filter(s => s.pdf_folder && (!id || s.id === id))) {
        try { const r = await api(`/api/shares/${x.id}/pdfs/sync`, {method: 'POST'}); gotPdf += r.received || 0; } catch (_) { /* a folder that is not reachable is shown in the group's window */ }
      }
      await refresh();
      const L = Object.values(d.result.lists);
      const added = L.reduce((n, r) => n + (r.added || 0), 0), un = L.reduce((n, r) => n + (r.untagged || 0), 0);
      const errs = L.filter(r => r.error || (r.errors || []).length).length;
      done = `groups updated${added ? ` · ${added} new paper${added > 1 ? 's' : ''}` : ''}${gotPdf ? ` · ${gotPdf} PDF${gotPdf > 1 ? 's' : ''} received` : ''}${un ? ` · ${un} left a group` : ''}${d.result.restored ? ` · ${d.result.restored} group(s) restored from your GitHub` : ''}.`;
      if (!quiet && errs) notice('⚠ Groups: some people could not be read (see the group).');
    } catch (err) { if (!quiet) notice('⚠ Groups: ' + err.message); }
    if (!quiet) syncEnd(done);
  }

  /* ------------------------------------------------------------ dialogs */
  /* ------------------------------------------------------------ the Groups page */
  function page() {
    const L = state.shares || [];
    const card = x => {
      const member = x.role === 'member';
      const ppl = (x.members || []).length;
      return `<div class="gp-card" data-gid="${esc(x.id)}">
        <div class="gp-top"><div class="gp-name">${labelIcon(x.color, 'group')}<b>${esc(x.name)}</b> ${Vault.lock(x)} ${roleTag(x)}</div>
          <span class="muted small">${x.papers} paper${x.papers === 1 ? '' : 's'}${ppl ? ` · ${ppl} editor${ppl === 1 ? '' : 's'}` : ''}${x.notes ? ` · ${x.notes} note${x.notes === 1 ? '' : 's'}` : ''}</span></div>
        ${x.description ? `<div class="muted small gp-desc">${esc(x.description)}</div>` : ''}
        <div class="gp-acts">
          <button class="btn small" data-gp="library">${ic('books')}Library</button>
          <button class="btn small" data-gp="ideas">${ic('chat')}Ideas &amp; chat</button>
          <button class="btn small" data-gp="plans">${ic('check')}Plans &amp; tasks</button>
          <span class="grow"></span>
          ${member ? `<button class="btn small" data-gp="invite">${ic('plus')}Invite</button>` : ''}
          <button class="btn small" data-gp="manage">${ic('gear')}Manage</button>
        </div></div>`;
    };
    const m = modal(`<h3>${ic('group')} Groups <span class="grow"></span><button class="btn small" data-help="sharing">${ic('help')}How groups work</button></h3>
      <p class="muted small">A group is a set of papers, notes and a research space (ideas, plans, tasks) that you share with other people – a lab, a journal club, a co-author. Only titles, authors, journal and DOI travel; never PDFs unless each member chooses so.</p>
      <div class="gp-new">
        <button class="gp-opt" data-gp="new"><span class="mi">${ic('plus')}</span><span><b>Create a group</b><small>From a label, from selected papers, or empty</small></span></button>
        <button class="gp-opt" data-gp="join"><span class="mi">${ic('users')}</span><span><b>Join a group</b><small>You received an invitation code</small></span></button>
        <button class="gp-opt" data-gp="file"><span class="mi">${ic('file')}</span><span><b>Open a group file</b><small>A .papershelf file received by e-mail</small></span></button>
      </div>
      ${connected() ? '' : `<p class="warn-box small">Creating groups, and adding papers or notes in them, needs GitHub connected once – ⚙︎ Settings → <button class="linklike" data-open-groups-settings>Groups</button> (3 minutes). Joining as a reader needs nothing.</p>`}
      ${meRow()}
      <div data-invites></div>
      <div class="section-label">Your groups</div>
      ${L.length ? `<div class="gp-list">${L.map(card).join('')}</div>` : '<div class="muted gp-empty">No groups yet. Create one, or join one with the code you received.</div>'}
      <div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
    loadInvites(true);
    m.el.addEventListener('click', e => {
      if (e.target.closest('[data-open-groups-settings]')) { m.close(); openSettings('sharing'); return; }
      if (e.target.closest('[data-inv]')) { m.close(); return; }
      const b = e.target.closest('[data-gp]'); if (!b) return;
      const id = b.closest('[data-gid]')?.dataset.gid, k = b.dataset.gp;
      m.close();
      if (k === 'new') newDialog({paperIds: [...state.selected]});
      if (k === 'join') joinDialog();
      if (k === 'file') pickFile();
      if (k === 'library') { setTab('library'); setView({type: 'share', id}); }
      if (k === 'ideas') Lab.openGroup(id, {sub: 'ideas'});
      if (k === 'plans') Lab.openGroup(id, {sub: 'plans'});
      if (k === 'manage') manageDialog(id);
      if (k === 'invite') inviteDialog(id);
    });
  }

  /* ------------------------------------------------------------ invitations that arrived (sent with your GitHub username) */
  const INV = {list: [], told: new Set(), busy: 0};
  const invWho = i => i.name && i.name.toLowerCase() !== i.from.toLowerCase() ? `${i.name} (@${i.from})` : '@' + i.from;
  const invWhat = i => i.kind === 'doc' ? `shared a document with you` : `invited you to a group`;
  function invitesHtml() {
    return INV.list.map(i => `<div class="inv-card" role="group" aria-label="Invitation"><span class="inv-ic">${ic(i.kind === 'doc' ? 'file' : 'group')}</span>
      <span class="inv-t"><span><b>${esc(invWho(i))}</b> ${invWhat(i)}</span><b class="inv-n">${esc(i.title)}</b><small class="muted">${i.role === 'editor' ? (i.kind === 'doc' ? 'You can write in it' : 'You can add papers and write notes') : 'You can read it'}${i.at ? ' · ' + ago(i.at) : ''}</small></span>
      <span class="inv-b"><button class="btn small primary" data-inv="accept|${i.id}" ${INV.busy ? 'disabled' : ''}>${INV.busy === i.id ? 'Opening…' : 'Accept'}</button><button class="btn small" data-inv="ignore|${i.id}" ${INV.busy ? 'disabled' : ''}>Ignore</button></span></div>`).join('');
  }
  function paintInvites() {
    const h = invitesHtml();
    $$('[data-invites]').forEach(e => { if (e._h !== h) { e._h = h; e.innerHTML = h; } });
    if (typeof Bell !== 'undefined') Bell.badge();
  }
  async function loadInvites(now = false) {
    if (!connected()) { INV.list = []; paintInvites(); return; }
    try {
      INV.list = (await api('/api/invitations' + (now ? '?now=1' : ''))).invitations;
    } catch (e) { return; }
    const fresh = INV.list.filter(i => !INV.told.has(i.id)); fresh.forEach(i => INV.told.add(i.id));
    paintInvites();
    if (fresh.length && !now) toast(fresh.length === 1 ? `📨 ${invWho(fresh[0])} ${invWhat(fresh[0])}: “${truncate(fresh[0].title, 60)}”. Click the bell to answer.` : `📨 ${fresh.length} new invitations. Click the bell to answer.`, 'ok', 12000);
  }
  async function answerInvite(what, id) {
    const i = INV.list.find(x => x.id === id); if (!i || INV.busy) return;
    INV.busy = id; paintInvites();
    try {
      const d = await api(`/api/invitations/${id}/${what}`, {method: 'POST'});
      INV.list = INV.list.filter(x => x.id !== id);
      if (what === 'accept') { if (typeof Bell !== 'undefined') Bell.close(); await joined(d); }
      else toast('Invitation ignored. They are not told.', 'info');
    } catch (err) { toast(err.message, 'error', 9000); }
    INV.busy = 0; paintInvites();
  }

  function startMenu() {
    const m = modal(`<h3>👥 Groups <span class="grow"></span><button class="btn small" data-help="sharing">📘 How groups work</button></h3>
      <p class="muted small">Share papers and notes with other people – a lab, a journal club, a co-author. Only titles, authors, journal and DOI travel, plus the notes you make public; never PDFs, private notes or the rest of your library.</p>
      <div data-invites></div>
      <div class="share-start">
        <button class="share-opt" data-o="join"><b>⤵ Join a group</b><small>You received an invitation with a code</small></button>
        <button class="share-opt" data-o="new"><b>＋ Create a group</b><small>From one of your labels, from selected papers, or empty</small></button>
        <button class="share-opt" data-o="file"><b>📄 Open a group file</b><small>A .papershelf file received by e-mail</small></button>
      </div>
      ${connected() ? '' : `<p class="warn-box small">Creating groups, and adding papers or notes in them, needs GitHub connected once – ⚙︎ Settings → <button class="linklike" data-open-groups-settings>👥 Groups</button> (3 minutes). Joining as a reader needs nothing.</p>`}
      <div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
    loadInvites(true);
    m.el.addEventListener('click', e => {
      if (e.target.closest('[data-open-groups-settings]')) { m.close(); openSettings('sharing'); return; }
      if (e.target.closest('[data-inv]')) { m.close(); return; }
      const o = e.target.closest('[data-o]')?.dataset.o; if (!o) return;
      m.close();
      if (o === 'new') newDialog({paperIds: [...state.selected]});
      if (o === 'join') joinDialog();
      if (o === 'file') pickFile();
    });
  }

  function newDialog({paperIds = [], fromGroup = null} = {}) {
    const gid = fromGroup ?? (state.view.type === 'group' ? state.view.id : null);
    const m = modal(`<h3>＋ Create a group</h3>
      <label class="fld"><span>Name</span><input class="input wide" id="sh-name" placeholder="e.g. Journal club – visual cortex" value="${gid && !paperIds.length ? esc(state.groups.find(g => g.id === gid)?.name || '') : ''}"></label>
      <label class="fld"><span>Description <em>(optional)</em></span><input class="input wide" id="sh-desc" placeholder="What is this group for?"></label>
      <div class="fld"><span>Start with</span>
        ${paperIds.length ? `<label class="opt"><input type="radio" name="sh-src" value="sel" checked><span>The ${paperIds.length} selected paper${paperIds.length > 1 ? 's' : ''}</span></label>` : ''}
        ${state.groups.length ? `<label class="opt"><input type="radio" name="sh-src" value="group" ${!paperIds.length && gid ? 'checked' : ''}><span>The papers with my label <select id="sh-group">${groupOptions()}</select><small>Those it has today – later, drag papers onto the group.</small></span></label>` : ''}
        <label class="opt"><input type="radio" name="sh-src" value="empty" ${!paperIds.length && !gid ? 'checked' : ''}><span>Empty – I'll drag papers onto it</span></label></div>
      ${connected() ? '<p class="muted small">Next you invite people: you choose who can edit and who can only read.</p>'
        : '<p class="warn-box small">GitHub isn’t connected yet: the group is kept here and can be sent as a file. Connect it in ⚙︎ Settings → 👥 Groups to invite people.</p>'}
      <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="sh-create">Create group</button></div>`);
    if (gid && $('#sh-group', m.el)) $('#sh-group', m.el).value = gid;
    $('#sh-create', m.el).onclick = async () => {
      const name = $('#sh-name', m.el).value.trim(); if (!name) { $('#sh-name', m.el).focus(); return; }
      const src = $('input[name=sh-src]:checked', m.el)?.value;
      if (connected() && typeof Notes !== 'undefined' && !(await Notes.ensureName('the groups you create'))) return;
      const body = {name, description: $('#sh-desc', m.el).value};
      if (src === 'sel') body.paper_ids = paperIds;
      if (src === 'group') body.from_group = +$('#sh-group', m.el).value;
      await Vault.before('This group');
      try {
        const d = await api('/api/shares', {method: 'POST', body});
        m.close(); await refresh(); setView({type: 'share', id: d.share.id});
        toast(`Group “${d.share.name}” created with ${d.share.papers} paper${d.share.papers === 1 ? '' : 's'}.`, 'ok');
        if (connected()) inviteDialog(d.share.id);
      } catch (err) { toast(err.message, 'error'); }
    };
  }

  /* you are in: show the group, or open the document */
  async function joined(d) {
    await refresh();
    if (d.share.kind === 'doc') {      // a document shared on its own: open it in Write
      try { const dl = await api(`/api/shares/${encodeURIComponent(d.share.id)}/docs`); const doc = (dl.docs || [])[0]; if (doc) Write.open(d.share.id, doc.id); } catch (e) { /* it is in Write */ }
      toast(`“${d.share.name}” is now in Write${d.share.role !== 'member' ? ' (to read: to write in it, connect GitHub in ⚙︎ Settings → Groups and ask for your username to be added)' : ''}.`, 'ok', 9000); return;
    }
    setView({type: 'share', id: d.share.id});
    const reader = d.share.role !== 'member';
    toast(`Joined “${d.share.name}”${reader ? ' as a reader' : ' as an editor'}: ${d.stats.added} new paper${d.stats.added === 1 ? '' : 's'}, ${d.stats.tagged} you already had.`
      + (reader ? (connected() ? ` If you were invited as editor, ask them to add your GitHub username “${me()}”.` : ' Invited as editor? Connect GitHub in ⚙︎ Settings → 👥 Groups.') : ''), 'ok', 11000);
  }
  function joinDialog(prefill = '', {doc = false} = {}) {
    const m = modal(`<h3>⤵ ${doc ? 'Open a shared document' : 'Join a group'}</h3>
      <p class="muted small">Paste the <b>code</b> from your invitation – it looks like <code>MarioRossi/1a2b…/9f8e…</code>. Copy all of it: it can be long. ${doc ? 'The document appears in Write.' : 'The group\'s papers are added to your library.'}</p>
      <div data-invites></div>
      <div style="display:flex;gap:6px"><input class="input" id="sh-code" style="flex:1" placeholder="MarioRossi/1a2b3c…/9f8e7d…" value="${esc(prefill)}"><button class="btn primary" id="sh-look">Join</button></div>
      <div id="sh-found" style="margin-top:10px"></div>
      <p class="muted small">Invited as <b>editor</b>? ${connected() ? `You are connected to GitHub as <b>${esc(me())}</b>: this must be the username the person who invited you typed.` : 'Also connect GitHub once (⚙︎ Settings → 👥 Groups): until then you join as a reader, and you become editor by yourself afterwards.'}</p>
      ${state.groups.length && !doc ? `<label class="opt" style="margin-top:8px"><input type="checkbox" id="sh-g-on"><span>Also give the papers I receive my label <select id="sh-g">${groupOptions()}</select></span></label>` : ''}
      <div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
    const join = async (code, id = null) => {
      const res = $('#sh-found', m.el); res.innerHTML = '<p class="muted">Looking on GitHub…</p>';
      const body = {code, id};
      if ($('#sh-g-on', m.el)?.checked) body.group_id = +$('#sh-g', m.el).value;
      try {
        const d = await api('/api/shares/join', {method: 'POST', body});
        if (d.choose) {
          res.innerHTML = d.choose.length ? `<p class="muted small">Groups of <b>${esc(d.owner)}</b>:</p>` + d.choose.map(x => `<div class="share-found">
              <div><b>${esc(x.name)}</b><div class="muted small">${x.papers} paper${x.papers === 1 ? '' : 's'} · editors: ${esc((x.members || []).join(', '))}${x.description ? ' · ' + esc(x.description) : ''}</div></div>
              ${x.joined ? '<span class="muted small">already joined</span>' : `<button class="btn small primary" data-join="${esc(x.id)}">Join</button>`}</div>`).join('')
            : `<p class="muted">${esc(d.owner)} has no groups yet.</p>`;
          return;
        }
        m.close(); await joined(d);
      } catch (err) { res.innerHTML = `<p class="up-err">✗ ${esc(err.message)}</p>`; }
    };
    $('#sh-look', m.el).onclick = () => { const c = $('#sh-code', m.el).value.trim(); if (c) join(c); };
    $('#sh-code', m.el).addEventListener('keydown', e => { if (e.key === 'Enter') $('#sh-look', m.el).click(); });
    $('#sh-found', m.el).addEventListener('click', e => { const b = e.target.closest('[data-join]'); if (b) join($('#sh-code', m.el).value.trim(), b.dataset.join); });
    if (prefill) join(prefill);
    m.el.addEventListener('click', e => { if (e.target.closest('[data-inv]')) m.close(); });
    loadInvites(true);
  }

  function pickFile() {
    const inp = document.createElement('input'); inp.type = 'file'; inp.accept = '.papershelf,.json';
    inp.onchange = async () => {
      const f = inp.files[0]; if (!f) return;
      const fd = new FormData(); fd.append('file', f);
      try {
        const d = await api('/api/shares/import', {method: 'POST', form: fd});
        await refresh(); setView({type: 'share', id: d.share.id});
        toast(`Group “${d.share.name}” opened: ${d.stats.added} new paper${d.stats.added === 1 ? '' : 's'}, ${d.stats.tagged} already in your library.`, 'ok', 9000);
      } catch (err) { toast(err.message, 'error'); }
    };
    inp.click();
  }

  const copy = (text, what) => {
    const ok = () => toast(`${what} copied.`, 'ok');
    if (navigator.clipboard?.writeText) navigator.clipboard.writeText(text).then(ok).catch(() => fallbackCopy(text, ok));
    else fallbackCopy(text, ok);
  };
  function fallbackCopy(text, ok) {
    const ta = document.createElement('textarea'); ta.value = text; document.body.appendChild(ta); ta.select();
    try { document.execCommand('copy'); ok(); } catch (e) { toast('Select the text and copy it with ⌘C / Ctrl+C.', 'info'); }
    ta.remove();
  }

  /* a document shared on its own: the same code, a message about the document */
  function docInvitation(x, {who, role, gh, from}) {
    const editor = role === 'editor';
    return {subject: `“${x.name}” – a document shared with you in PaperShelf`, body: `Hi${who ? ' ' + who : ''},\n\n` +
      `${from ? from + ' has' : 'I have'} shared the document “${x.name}” with you in PaperShelf, ${editor ? 'to write in it together (edit, comment and suggest changes)' : 'to read it'}.\n\n` +
      `To open it:\n1. In PaperShelf, Write → “Open a shared document”, and paste this code:\n   ${x.code}\n` +
      (editor ? `2. To write in it, connect your GitHub account once: ⚙︎ Settings → Groups (about 3 minutes, the steps are there).${gh ? ` Use the GitHub account “${gh}”.` : ''}\n` : '') +
      `\nNo PaperShelf yet? It's free, for Mac and Windows: ${APP_URL}\n` +
      `Download it (green “Code” button → Download ZIP), unzip it and double-click start.command (Mac) or start.bat (Windows). Then do the steps above.\n\n` +
      `Only this document is shared – nothing else of my library.`};
  }
  /* the invitation: short, the steps in the order the person needs them */
  function invitation(x, {who = '', role = 'editor', gh = ''} = {}) {
    const from = state.settings.display_name || me();
    const editor = role === 'editor';
    if (x.kind === 'doc') return docInvitation(x, {who, role, gh, from});
    const subject = `Invitation to the PaperShelf group “${x.name}”`;
    const body = `Hi${who ? ' ' + who : ''},\n\n` +
      `${from ? from + ' has' : 'I have'} invited you to the group “${x.name}” in PaperShelf, as ${editor ? 'an editor: you can add papers and write notes' : 'a reader: you see the papers and our public notes'}.\n\n` +
      `To join:\n` +
      `1. In PaperShelf, sidebar → Groups ＋ → “Join a group”, and paste this code:\n   ${x.code}\n` +
      (editor ? `2. To add papers and notes, connect your GitHub account once: ⚙︎ Settings → Groups (about 3 minutes, the steps are there).${gh ? ` Use the GitHub account “${gh}”.` : ''}\n` : '') +
      `\nNo PaperShelf yet? It's free, for Mac and Windows: ${APP_URL}\n` +
      `Download it (green “Code” button → Download ZIP), unzip it and double-click start.command (Mac) or start.bat (Windows). Then do the steps above.\n\n` +
      `Only titles, DOIs and the notes we make public are shared – never PDFs or private notes.`;
    return {subject, body};
  }

  async function inviteDialog(id) {
    let x = byId(id); if (!x) return;
    if (x.role !== 'member') {
      toast(`Only editors can invite people to “${x.name}”. Ask one of them (People & options).`, 'info', 8000); return;
    }
    if (x.can_publish && !x.published) { await syncNow(id, true); x = byId(id) || x; }  // publish before giving the code
    const ready = !!x.code && x.can_publish;
    const isDoc = x.kind === 'doc';
    const m = modal(`<h3>＋ ${isDoc ? 'Share' : 'Invite someone to'} “${esc(x.name)}”${isDoc ? ' with someone' : ''} <span class="grow"></span><button class="btn small" data-help="sharing">📘 Guide</button></h3>
      ${ready ? `<div id="iv-form">
        <label class="fld"><span>Their GitHub username</span><input class="input wide" id="iv-gh" placeholder="e.g. AnnaBianchi" autocomplete="off" spellcheck="false" autocapitalize="off"></label>
        <p class="muted small" id="iv-hint">If they use PaperShelf connected to GitHub, the invitation appears in their app: no code to send. Otherwise you get a message with the code.</p>
        <div class="fld"><span>They can</span>
          <label class="iv-role"><input type="radio" name="iv-role" value="editor" checked><span><b>Edit</b> – ${isDoc ? 'write, comment and suggest changes' : 'add papers and write notes'}<small>They need a free GitHub account.</small></span></label>
          <label class="iv-role"><input type="radio" name="iv-role" value="reader"><span><b>Only read</b> – ${isDoc ? 'read the document' : 'see the papers and the public notes'}<small>No GitHub? Leave the username empty and send them the code. Anyone with the code can read ${isDoc ? 'the document' : 'the group'}.</small></span></label>
        </div>
        <div class="modal-actions"><button class="btn" data-close>Cancel</button><button class="btn primary" id="iv-go">Invite</button></div>
      </div>
      <div id="iv-done" hidden></div>`
      : `<div class="warn-box"><b>${isDoc ? 'Sharing needs GitHub.' : 'This group isn\'t online yet.'}</b> To invite people, connect GitHub once: ⚙︎ Settings → <b>👥 Groups</b> (3 minutes).
          <div style="margin-top:8px"><button class="btn small primary" id="iv-settings">Open Groups settings</button></div></div>
        <p class="muted small">Or <button class="btn small" id="iv-file">📄 Save the group as a file</button> and send it by e-mail: they open it with <i>Groups ＋ → Open a group file</i>.</p>
        <div class="modal-actions"><button class="btn" data-close>Close</button></div>`}`, {wide: true});
    $('#iv-settings', m.el)?.addEventListener('click', () => { m.close(); openSettings('sharing'); });
    $('#iv-file', m.el)?.addEventListener('click', () => { location.href = `/api/shares/${id}/export`; });
    if (!ready) return;
    const ghBox = $('#iv-gh', m.el);
    ghBox.addEventListener('keydown', e => { if (e.key === 'Enter') $('#iv-go', m.el).click(); });
    $('#iv-go', m.el).onclick = async () => {
      const role = $('input[name=iv-role]:checked', m.el).value, go = $('#iv-go', m.el);
      const typed = ghBox.value.trim().replace(/^https?:\/\/github\.com\//, '').replace(/^@/, '').replace(/\/$/, '');
      if (!typed && role === 'editor') { ghBox.focus(); toast('Type their GitHub username – or choose “Only read”.', 'info'); return; }
      let r = {sent: false, why: 'reader', name: ''};
      if (typed) {
        setBusy(go, true, 'Inviting…');
        try { r = await api(`/api/shares/${id}/invite`, {method: 'POST', body: {name: typed, role}}); await refresh(); x = byId(id) || x; }
        catch (err) { setBusy(go, false); toast(err.message, 'error', 9000); ghBox.focus(); return; }
      }
      if (m.el.isConnected) inviteDone(m, x, role, r);
    };
  }
  /* sent to their PaperShelf, or (when they can't receive it) the message with the code */
  function inviteDone(m, x, role, r) {
    const id = x.id, gh = r.name, isDoc = x.kind === 'doc', inv = invitation(x, {role, gh});
    const mailto = `mailto:?subject=${encodeURIComponent(inv.subject)}&body=${encodeURIComponent(inv.body)}`;
    const why = r.why === 'no_mailbox' ? `<b>@${esc(gh)}</b> can't receive invitations in the app yet: they don't use PaperShelf, haven't connected it to GitHub, or need to update it. Send them this message with the code instead:`
      : r.why === 'no_library' ? 'A library that PaperShelf needs to send invitations is missing on this computer: close PaperShelf and open it again with its start file. Meanwhile, send them this message with the code:'
      : r.why === 'reader' ? 'Send them this message with the code:' : `The invitation could not be sent (${esc(r.why)}). You can send them this message with the code:`;
    const message = `<div class="iv-send"><a class="btn ${r.sent ? '' : 'primary'}" href="${esc(mailto)}">✉ Write the e-mail</a><button class="btn" id="iv-copy">📋 Copy the message</button><button class="btn" id="iv-code">📋 Copy only the code</button></div>
        <pre class="iv-preview">${esc(inv.body)}</pre>
        <p class="muted small">PaperShelf doesn't send e-mails: the message opens in your own e-mail app, ready to send.</p>`;
    $('#iv-form', m.el).hidden = true;
    const done = $('#iv-done', m.el); done.hidden = false;
    done.innerHTML = (r.sent ? `<p class="up-ok">✓ Invitation sent to <b>@${esc(gh)}</b>. They can ${role === 'editor' ? 'edit' : 'read'} “${esc(x.name)}” as soon as they accept it.</p>
        ${r.update ? `<p class="warn-box small">It is encrypted, and @${esc(gh)} seems to have an older PaperShelf: ask them to update it (Settings → General) before they accept.</p>` : ''}
        <p class="muted small">It appears in their PaperShelf within a few minutes if it is open, otherwise the next time they open it. Wrong person? <button class="linklike" id="iv-back">Take it back</button></p>
        <details class="help"><summary>They don't see it? Send the code instead</summary>${message}</details>`
      : `${gh && role === 'editor' ? `<p class="up-ok">✓ <b>@${esc(gh)}</b> can edit “${esc(x.name)}”.</p>` : ''}<p>${why}</p>${message}`)
      + '<div class="modal-actions"><button class="btn" id="iv-more">Invite someone else</button><span class="grow"></span><button class="btn primary" data-close>Done</button></div>';
    $('#iv-copy', m.el).onclick = () => copy(`${inv.subject}\n\n${inv.body}`, 'Invitation');
    $('#iv-code', m.el).onclick = () => copy(x.code, 'Code');
    $('#iv-more', m.el).onclick = () => { m.close(); inviteDialog(id); };
    $('#iv-back', m.el)?.addEventListener('click', async () => {
      try {
        const d = await api(`/api/shares/${id}/invite`, {method: 'DELETE', body: {name: gh}});
        if (role === 'editor') await api(`/api/shares/${id}/members`, {method: 'POST', body: {name: gh, remove: true}});
        await refresh(); m.close();
        toast(d.taken ? `Invitation to @${gh} taken back.` : `@${gh} had already answered the invitation${role === 'editor' ? '. They can no longer edit, but may have a copy.' : `, and may have a copy of the ${isDoc ? 'document' : 'group'}.`}`, d.taken ? 'ok' : 'info', 9000);
      } catch (err) { toast(err.message, 'error', 9000); }
    });
  }

  function peopleDialog(id) {
    const x = byId(id); if (!x) return;
    const m = modal(`<h3>👥 People in “${esc(x.name)}”</h3>${peopleList(x)}${Vault.line(x)}
      <div class="modal-actions">${x.role === 'member' ? '<button class="btn" id="pp-invite">＋ Invite someone…</button>' : ''}<span class="grow"></span><button class="btn" data-close>Close</button></div>`);
    $('#pp-invite', m.el)?.addEventListener('click', () => { m.close(); inviteDialog(id); });
  }

  function manageDialog(id) {
    const x = byId(id); if (!x) return;
    const member = x.role === 'member';
    const m = modal(`<h3>👥 ${esc(x.name)} ${roleTag(x)}<span class="grow"></span><button class="btn small" data-help="sharing">📘 Guide</button></h3>
      ${member ? `<label class="fld"><span>Name</span><input class="input wide" id="sm-name" value="${esc(x.name)}"></label>
        <label class="fld"><span>Description</span><input class="input wide" id="sm-desc" value="${esc(x.description || '')}" placeholder="optional"></label>`
        : `<p class="muted">${x.description ? esc(x.description) + '<br>' : ''}You are a <b>reader</b>: you receive the papers and the public notes, but can't change the group. To edit, ask an editor to add your GitHub username${me() ? ` (<b>${esc(me())}</b>)` : ' – and connect GitHub in ⚙︎ Settings → 👥 Groups'}.</p>`}
      ${x.creator && x.creator.by ? `<p class="muted small">Created by <b>${esc(x.creator.name || x.creator.by)}</b>${x.creator.at ? ` on ${esc(new Date(x.creator.at).toLocaleDateString())}` : ''}${x.notes ? ` · ${x.notes} public note${x.notes === 1 ? '' : 's'}` : ''}</p>` : ''}
      <div class="section-label">Editors</div>
      ${peopleList(x, {remove: member})}
      ${member ? `<div style="display:flex;gap:8px;flex-wrap:wrap"><button class="btn small primary" id="sm-invite">＋ Invite someone…</button>${x.code ? `<button class="btn small" id="sm-code" title="${esc(x.code)}">📋 Copy the code</button>` : ''}</div>` : ''}
      <div class="section-label">Encryption</div>
      ${Vault.line(x)}
      <div class="section-label">In my library</div>
      ${state.groups.length ? `<label class="opt"><input type="checkbox" id="sm-g-on" ${x.group_id ? 'checked' : ''}><span>Also give papers that arrive here my label <select id="sm-g">${groupOptions()}</select></span></label>` : ''}
      <div class="section-label">PDF files <button class="help-q" data-help="sharing" title="Explain this">?</button></div>
      <div class="pdf-share-box" id="sm-pdfbox"><span class="muted small">Loading…</span></div>
      <p class="muted small">${x.papers} paper${x.papers === 1 ? '' : 's'} · updated ${ago(x.last_pull)}${x.last_push ? ` · published ${ago(x.last_push)}` : ''}${x.last_error ? `<br><span class="warn-txt">⚠ ${esc(x.last_error)}</span>` : ''}
        · <button class="linklike" id="sm-file">Save as a file</button></p>
      <div class="modal-actions"><button class="btn danger" id="sm-leave">Leave the group</button><span class="grow"></span>
        <button class="btn" id="sm-sync">⟳ Update now</button><button class="btn" data-close>Close</button>${member ? '<button class="btn primary" id="sm-save">Save</button>' : ''}</div>`, {wide: true});
    if (x.group_id && $('#sm-g', m.el)) $('#sm-g', m.el).value = x.group_id;
    const saveGroup = () => $('#sm-g-on', m.el) ? api(`/api/shares/${id}`, {method: 'PUT', body: {group_id: $('#sm-g-on', m.el).checked ? +$('#sm-g', m.el).value : null}}) : null;
    $('#sm-g-on', m.el)?.addEventListener('change', () => { if (!member) saveGroup()?.then(refresh).catch(e => toast(e.message, 'error')); });
    $('#sm-save', m.el)?.addEventListener('click', async () => {
      try { await api(`/api/shares/${id}`, {method: 'PUT', body: {name: $('#sm-name', m.el).value, description: $('#sm-desc', m.el).value}}); await saveGroup(); m.close(); await refresh(); toast('Saved.', 'ok'); }
      catch (err) { toast(err.message, 'error'); }
    });
    m.el.addEventListener('click', async e => {
      const rm = e.target.closest('[data-mrm]'); if (!rm) return;
      const ok = await confirmBox(`Remove ${rm.dataset.mrm} from the editors?`, 'They keep the papers they already have; their changes are no longer read and they stop receiving updates.', {ok: 'Remove'});
      if (!ok) return;
      try { await api(`/api/shares/${id}/members`, {method: 'POST', body: {name: rm.dataset.mrm, remove: true}}); m.close(); await refresh(); manageDialog(id); }
      catch (err) { toast(err.message, 'error'); }
    });
    pdfBox(m.el, id);
    $('#sm-invite', m.el)?.addEventListener('click', () => { m.close(); inviteDialog(id); });
    $('#sm-code', m.el)?.addEventListener('click', () => copy(x.code, 'Code'));
    $('#sm-file', m.el).onclick = () => { location.href = `/api/shares/${id}/export`; };
    $('#sm-sync', m.el).onclick = async () => { setBusy($('#sm-sync', m.el), true, 'Updating…'); await syncNow(id); m.close(); manageDialog(id); };
    $('#sm-leave', m.el).onclick = async () => {
      const ok = await confirmBox(`Leave “${x.name}”?`, 'The papers stay in your library – only the group goes away from this computer.' + (member ? ' The others keep it.' : ''), {ok: 'Leave', danger: true});
      if (!ok) return;
      try { await api(`/api/shares/${id}`, {method: 'DELETE'}); m.close(); if (state.view.type === 'share' && state.view.id === id) state.view = homeView(); await refresh(); toast('Done – the papers are still in your library.', 'ok'); }
      catch (err) { toast(err.message, 'error'); }
    };
  }

  async function pdfBox(root, id, keep = null) {
    const box = $('#sm-pdfbox', root); if (!box) return;
    let st; try { st = await api(`/api/shares/${id}/pdfs`); } catch (err) { box.innerHTML = `<span class="warn-txt">${esc(err.message)}</span>`; return; }
    const line = keep ? `<span class="warn-txt">⚠ ${esc(keep.error)}</span>` : !st.folder ? 'No folder chosen: PDFs are <b>not</b> shared in this group.'
      : st.error ? `<span class="warn-txt">⚠ ${esc(st.error)}</span>`
      : `${st.in_folder} PDF${st.in_folder === 1 ? '' : 's'} of this group in the folder · you share ${st.shared.length} · you miss ${st.available} that you can get now`;
    box.innerHTML = `<div class="muted small">Optional. PDFs never travel through the group itself and nothing goes online from PaperShelf. Choose a folder that you and the others already share (Dropbox, OneDrive, Google Drive, iCloud, a network drive, a USB stick) – each of you picks its own path on his computer.</div>
      <div class="row2"><input class="input" id="sp-folder" value="${esc(keep ? keep.folder : st.folder)}" placeholder="Full path of the shared folder, e.g. /Users/you/Dropbox/lab-pdfs"><button class="btn small" id="sp-save">Use this folder</button></div>
      <label class="opt" style="margin-top:8px"><input type="checkbox" id="sp-auto" ${st.auto ? 'checked' : ''}><span>Share all my PDFs of this group automatically when I update<small>Otherwise you choose paper by paper (in the paper's Groups line) or with the button below.</small></span></label>
      <div class="row2"><button class="btn small" id="sp-share" ${st.ok ? '' : 'disabled'}>Share my PDFs of this group now</button><button class="btn small" id="sp-get" ${st.ok ? '' : 'disabled'}>Get the PDFs I miss</button></div>
      <p class="muted small" style="margin-top:8px">${line}</p>
      <p class="muted small">Share only what you may share: for most papers the publisher's licence does not allow passing the PDF around, even inside a lab. Files are named with a code, never with the title.</p>`;
    const run = async (btn, fn) => { setBusy(btn, true, '…'); let keep = null; try { await fn(); } catch (err) { keep = {error: err.message, folder: $('#sp-folder', box).value}; } await refresh(); pdfBox(root, id, keep); };
    $('#sp-save', box).onclick = e => run(e.currentTarget, async () => { await api(`/api/shares/${id}/pdfs`, {method: 'PUT', body: {folder: $('#sp-folder', box).value, auto: $('#sp-auto', box).checked}}); toast('Saved.', 'ok'); });
    $('#sp-auto', box).onchange = () => $('#sp-save', box).click();
    $('#sp-share', box).onclick = e => run(e.currentTarget, async () => { const r = await api(`/api/shares/${id}/pdfs/share`, {method: 'POST', body: {all: true}}); toast(`${r.shared} PDF${r.shared === 1 ? '' : 's'} copied into the folder${r.skipped ? ` · ${r.skipped} without a PDF here` : ''}.`, 'ok'); });
    $('#sp-get', box).onclick = e => run(e.currentTarget, async () => { const r = await api(`/api/shares/${id}/pdfs/fetch`, {method: 'POST'}); toast(r.received ? `${r.received} PDF${r.received === 1 ? '' : 's'} received.` : 'Nothing new in the folder.', r.received ? 'ok' : 'info'); });
  }

  /* ------------------------------------------------------------ settings tab */
  function statusHtml(s) {
    return s.share_gist
      ? `<div class="set-status ok">✓ Connected as <b>${esc(s.share_user)}</b> – you can create groups, invite people and edit. <button class="linklike" id="share-off">Sign out</button></div>${meRow()}${accountsHtml(s)}`
      : `<div class="set-status">Not connected. <b>Joining as a reader needs nothing</b> (sidebar → Groups ＋ → Join). To <b>create</b> groups or <b>edit and write notes</b> in them, connect GitHub once:</div>`;
  }
  function accountsHtml(s) {      // accounts saved on this computer only: switch with one click
    const a = s.accounts || [];
    if (!a.length) return '';
    return `<div class="section-label">Accounts on this computer</div><div class="share-accts">${a.map(x => `<div class="opt" style="display:flex;gap:8px;align-items:center;margin:4px 0">
      <b>${esc(x.user)}</b>${x.active ? '<span class="muted small">signed in</span>' : `<button class="btn small" data-acct-use="${esc(x.user)}">Sign in</button>`}
      <button class="linklike small" data-acct-del="${esc(x.user)}" title="Delete this account's saved token from this computer">Remove</button></div>`).join('')}</div>
      <p class="muted small">Tokens are stored only on this computer. To add another account, sign out and connect it with its token.</p>`;
  }
  function loginHtml(s) {      // the easy way lives in the account button (person icon in the header)
    return `<div class="gh-login"><button class="btn primary" id="gh-signin">Sign in with GitHub</button>
      <span class="muted small">About 3 minutes, once on each computer. <button class="linklike" data-help="github">What it is, step by step</button></span></div>`;
  }
  function connHtml(s) {
    const tokenSaved = s.has_share_token || s.has_sync_token;
    return statusHtml(s) + (s.share_gist ? '' : accountsHtml(s) + loginHtml(s) + `<details class="more"><summary>Use a token instead</summary><ol class="gh-steps">
        <li><b>A GitHub account</b> – free; skip if you have one. <a class="btn small" href="https://github.com/signup" target="_blank" rel="noopener">Create an account</a></li>
        <li><b>A token</b> with the <i>Gists</i> permission. ${s.has_sync_token ? 'If you sync your computers with a token created from PaperShelf 2.7 or later, it already has it: skip to step 3.' : ''}
          <a class="btn small" href="${TOKEN_URL}" target="_blank" rel="noopener">Create it on GitHub</a> <button class="linklike small" data-help="gh-token">Show me how</button>
          <small>The page opens filled in: click <i>Generate token</i> and copy it.</small></li>
        <li><b>Paste it and connect</b>:
          <input class="input wide" id="set-share-token" type="password" autocomplete="off" placeholder="${tokenSaved ? 'Empty = use the token already saved for “My computers”' : 'Token (github_pat_…)'}">
          <div class="sync-actions"><button class="btn small primary" id="share-on">Connect</button><span class="muted small" id="share-on-res"></span></div></li>
      </ol></details>`);
  }
  function settingsHtml(s) {
    return `<div class="set-intro share"><b>Groups</b> share papers, notes and documents with other people. Never your private notes or the rest of your library; PDFs only if you choose. <button class="help-q" data-help="sharing" title="Explain this">?</button></div>
      <div id="share-conn">${connHtml(s)}</div>
      <div class="section-label">Your name in groups</div>
      <input class="input wide" id="set-dispname" maxlength="60" value="${esc(s.display_name || '')}" placeholder="e.g. Mirko Z., MZ or a nickname">
      <p class="muted small">Shown to group members. Empty = your GitHub username.</p>
      <label class="opt"><input type="checkbox" id="set-share-auto" ${s.share_auto !== '' ? 'checked' : ''}><span>Update groups automatically<small>At start-up and every 15 minutes; while you work with others, within seconds.</small></span></label>
      <label class="opt"><input type="checkbox" id="set-share-pres" ${s.share_presence !== '' ? 'checked' : ''}><span>Show the people of my groups when I am online<small>They see a green dot on your picture while PaperShelf is on your screen, and which shared document you have open. If you turn it off you don't see them either, and what you write together no longer appears letter by letter, because the direct connection between your computers is off too.</small></span></label>
      <label class="opt"><input type="checkbox" id="set-share-inbox" ${s.share_inbox !== '' ? 'checked' : ''}><span>Let people invite me with my GitHub username<small>Their invitations appear here, and nothing is added until you accept. For this your GitHub has a small public page, “PaperShelf mailbox”: everybody can see that you use PaperShelf and who invited you, never to what. If you turn it off the page is deleted, and people send you a code.</small></span></label>
      ${Vault.settingsHtml()}`;
  }
  function settingsBind(m) {
    const panel = $('[data-panel=sharing]', m.el);
    Vault.settingsFill();
    panel?.addEventListener('click', async e => {
      if (e.target.id === 'gh-signin') { m.close?.(true); Account.open(); }
      if (e.target.id === 'share-on') {
        const res = $('#share-on-res', m.el); res.textContent = 'Connecting to GitHub…';
        try {
          const d = await api('/api/shares/setup', {method: 'POST', body: {token: $('#set-share-token', m.el)?.value || ''}});
          state.settings = {...state.settings, ...d.settings};
          $('#share-conn', m.el).innerHTML = connHtml(state.settings);
          toast(`Connected to GitHub as ${d.user}.`, 'ok'); syncNow(null, true);
        } catch (err) { res.innerHTML = `<span style="color:var(--danger)">✗ ${esc(err.message)}</span>`; }
      }
      const use = e.target.closest('[data-acct-use]')?.dataset.acctUse, del = e.target.closest('[data-acct-del]')?.dataset.acctDel;
      if (use) {
        try { const d = await api('/api/shares/setup', {method: 'POST', body: {switch: use}}); state.settings = {...state.settings, ...d.settings};
          $('#share-conn', m.el).innerHTML = connHtml(state.settings); toast(`Signed in as ${d.user}.`, 'ok'); await refresh(); syncNow(null, true); }
        catch (err) { toast(err.message, 'error'); }
      }
      if (del) {
        if (!await confirmBox(`Remove ${del} from this computer?`, 'Its saved token is deleted here. Your groups stay online; you can add the account again with a token.', {ok: 'Remove'})) return;
        const d = await api('/api/shares/setup', {method: 'POST', body: {forget: del}}); state.settings = {...state.settings, ...d.settings};
        $('#share-conn', m.el).innerHTML = connHtml(state.settings);
      }
      if (e.target.id === 'share-off') {
        const ok = await confirmBox('Sign out of GitHub on this computer?', 'Your groups stay online and with the other people; this computer just stops publishing your changes. The account stays in the list here, so you can sign in again with one click.', {ok: 'Sign out'});
        if (!ok) return;
        const d = await api('/api/shares/setup', {method: 'POST', body: {off: true}}); state.settings = {...state.settings, ...d.settings};
        $('#share-conn', m.el).innerHTML = connHtml(state.settings);
      }
    });
  }
  function settingsValues(m) {
    return {share_auto: $('#set-share-auto', m.el)?.checked, share_presence: $('#set-share-pres', m.el)?.checked, share_inbox: $('#set-share-inbox', m.el)?.checked, share_token: $('#set-share-token', m.el)?.value || '',
      display_name: $('#set-dispname', m.el)?.value};
  }

  /* ------------------------------------------------------------ wiring */
  function init() {
    $('#new-share')?.addEventListener('click', e => { e.stopPropagation(); startMenu(); });
    document.addEventListener('click', e => {
      const a = e.target.closest('[data-sact]'); if (!a) return;
      e.stopPropagation();
      if (a.dataset.sact === 'manage') manageDialog(a.dataset.id);
      if (a.dataset.sact === 'invite') inviteDialog(a.dataset.id);
      if (a.dataset.sact === 'people') peopleDialog(a.dataset.id);
      if (a.dataset.sact === 'color') pickColor(a, byId(a.dataset.id)?.color || '', async c => {
        try { await api(`/api/shares/${a.dataset.id}`, {method: 'PUT', body: {color: c}}); await refresh(); } catch (err) { toast(err.message, 'error'); }
      });
      if (a.dataset.sact === 'sync') syncNow(a.dataset.id);
    }, true);
    const body = $('#detail-body');
    body?.addEventListener('click', e => {
      const rm = e.target.closest('[data-share-rm]'); if (rm && state.openId) removePapers(rm.dataset.shareRm, [state.openId]);
      const on = e.target.closest('[data-pdf-on]'), off = e.target.closest('[data-pdf-off]');
      if ((on || off) && state.openId) pdfToggle((on || off).dataset.pdfOn || (on || off).dataset.pdfOff, state.openId, !!on);
    });
    body?.addEventListener('change', e => {
      if (e.target.matches('[data-share-add]') && e.target.value && state.openId) { const v = e.target.value; e.target.value = ''; addPapers(v, [state.openId]); }
    });
    // pick up changes made by the background updates
    setInterval(() => { if (!document.hidden && (state.shares || []).length + (state.docShares || []).length) check(); }, 60000);
    document.addEventListener('click', e => {
      if (e.target.closest('[data-copy-me]')) { copy(me(), 'Your GitHub username'); return; }
      const b = e.target.closest('[data-inv]'); if (!b) return;
      const [what, cid] = b.dataset.inv.split('|'); answerInvite(what, +cid);
    });
    if (typeof PANEL === 'undefined' || !PANEL) {
      setTimeout(loadInvites, 2500);
      setInterval(() => { if (!document.hidden) loadInvites(); }, 45000);
    }
  }
  function check() {
    api('/api/shares').then(d => {
      const key = L => JSON.stringify(L.map(x => [x.id, x.name, x.papers, x.notes, x.last_error, (x.people || []).map(p => [p.id, p.name, p.joined])])), L = byRank(d.shares.filter(x => x.kind !== 'doc')), S = d.shares.filter(x => x.kind === 'doc');
      if (key(L) !== key(state.shares || []) || key(S) !== key(state.docShares || [])) loadLibrary().catch(() => {});
      else for (const x of state.shares) x.last_pull = L.find(y => y.id === x.id)?.last_pull || x.last_pull;      // nothing new: only when it was last looked at
    }).catch(() => {});
  }
  init();

  return {meRow, page, check, invitesHtml, invites: () => INV.list, loadInvites, renderSidebar, viewSub, bulkOptions, bulk, detailField, addPapers, removePapers, syncNow, newDialog, joinDialog,
    manageDialog, inviteDialog, peopleDialog, startMenu, settingsHtml, settingsBind, settingsValues, invitation};
})();
