/* PaperShelf – encryption of what is kept on GitHub (the server side is vault.py): the recovery code, turning it on in the documents and
   groups that already exist, and what Settings → Groups says about it. */
'use strict';

const Vault = (() => {
  const S = {st: null};
  const LATER = 'papershelf-vault-later';
  const load = async () => (S.st = await api('/api/vault'));
  const kind = x => x.kind === 'doc' ? 'document' : 'group';
  const needed = st => st.available && !st.saved && st.manual && (st.connected || st.sync);
  const lock = x => x && x.sealed ? '<span class="v-lock" title="Encrypted: on GitHub nobody can read it without its key" aria-label="Encrypted">🔒</span>' : '';

  function saveFile(code) {
    const t = `PaperShelf – recovery code\n\n${code}\n\n` +
      `It opens your encrypted documents, groups and CVs on a new computer, if you no longer have any computer with PaperShelf.\n` +
      `In PaperShelf: Settings → Groups → Encryption → Type the recovery code.\n\n` +
      `Keep it private, and not only on this computer: a password manager or a printed page are good places.\n`;
    const a = document.createElement('a'); a.href = URL.createObjectURL(new Blob([t], {type: 'text/plain'})); a.download = 'PaperShelf recovery code.txt';
    document.body.appendChild(a); a.click(); a.remove(); setTimeout(() => URL.revokeObjectURL(a.href), 4000);
  }

  /* the recovery code: shown, saved, then encryption is on. Resolves true when it is. */
  function setup({later = 'Not now', reason = ''} = {}) {
    return new Promise(resolve => {
      let done = false;
      const m = modal('<h3>🔒 Encryption</h3><div data-v><p class="muted">One moment…</p></div>', {wide: true, nofocus: true});
      const box = $('[data-v]', m.el);
      m.onclose = () => resolve(done);
      const fail = err => { box.innerHTML = `<p class="up-err">✗ ${esc(err.message)}</p><div class="modal-actions"><button class="btn" data-close>Close</button></div>`; };
      const auto = d => {       // kept in the private repository: nothing to save
        if (!d.saved || d.home !== 'github' || (S.st && S.st.saved)) return false;
        done = true; m.close(); toast('🔒 Encryption is on.', 'ok'); return true;
      };
      const showCode = (code, saved) => {
        box.innerHTML = `${reason ? `<p>${esc(reason)}</p>` : ''}
          <p>${saved ? 'This is your recovery code.' : 'Your CVs, your profile, and the new documents and groups will be encrypted on GitHub: only you and the people you invite can read them.'}</p>
          <p><b>${saved ? 'Keep it' : 'First, keep this recovery code'} in a safe place</b>, not only on this computer. You need it only if you lose all your computers${saved && S.st && S.st.home === 'github' ? ' and can no longer open your GitHub account. PaperShelf already keeps it in your private GitHub, so saving it is optional' : '. Without it, nobody can open them again, not even PaperShelf'}.</p>
          <div class="acc-code v-code" id="v-code">${esc(code)}</div>
          <div class="v-row"><button class="btn" id="v-file">Save as a file</button><button class="btn" id="v-copy">Copy</button></div>
          ${saved ? '<div class="modal-actions"><button class="btn primary" data-close>Close</button></div>'
            : `<label class="opt"><input type="checkbox" id="v-ok"><span>I have put it in a safe place</span></label>
          <div class="modal-actions"><button class="btn" data-close>${esc(later)}</button><button class="btn primary" id="v-on" disabled>Turn on encryption</button></div>`}`;
        $('#v-file', box).onclick = () => saveFile(code);
        $('#v-copy', box).onclick = () => navigator.clipboard.writeText(code).then(() => toast('Recovery code copied.', 'ok')).catch(() => toast('Select the code and copy it.', 'info'));
        if (saved) { done = true; return; }
        $('#v-ok', box).onchange = e => { $('#v-on', box).disabled = !e.target.checked; };
        $('#v-on', box).onclick = async () => {
          const b = $('#v-on', box); setBusy(b, true, 'Turning on…');
          try { S.st = await api('/api/vault/saved', {method: 'POST', body: {}}); done = true; m.close(); }
          catch (err) { setBusy(b, false); toast(err.message, 'error', 9000); }
        };
      };
      const askCode = () => {
        box.innerHTML = `<p>Encryption is already on in your GitHub account. This computer needs your <b>recovery code</b>, or you can open PaperShelf on your other computer: then it arrives here by itself within some minutes.</p>
          <input class="input wide" id="v-in" placeholder="XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX-XXXX" autocomplete="off" spellcheck="false" aria-label="Recovery code">
          <p class="muted small">No longer have the code, nor a computer that works? <button class="linklike" id="v-new">Start again with a new code</button></p>
          <div class="modal-actions"><button class="btn" data-close>${esc(later)}</button><button class="btn primary" id="v-enter">Open</button></div>`;
        $('#v-in', box).focus();
        $('#v-enter', box).onclick = async () => {
          const b = $('#v-enter', box); setBusy(b, true, 'Opening…');
          try { S.st = await api('/api/vault/enter', {method: 'POST', body: {code: $('#v-in', box).value}}); done = true; m.close(); toast('Done: your encrypted documents and groups are arriving.', 'ok', 8000); syncAll(); }
          catch (err) { setBusy(b, false); toast(err.message, 'error', 9000); }
        };
        $('#v-in', box).onkeydown = e => { if (e.key === 'Enter') $('#v-enter', box).click(); };
        $('#v-new', box).onclick = async () => {
          if (!await confirmBox('Start again with a new code?', 'What was encrypted with the old code and is not on this computer can no longer be opened with it. People you share documents with can invite you again.', {ok: 'Start again', danger: true})) return;
          try { const d = await api('/api/vault/replace', {method: 'POST', body: {}}); if (!auto(d)) showCode(d.code, d.saved); } catch (err) { toast(err.message, 'error', 9000); }
        };
      };
      api('/api/vault/start', {method: 'POST', body: {}}).then(d => d.other ? askCode() : auto(d) ? 0 : showCode(d.code, d.saved)).catch(fail);
    });
  }

  const syncAll = async () => {
    try { if (S.st && S.st.sync) await api('/api/sync', {method: 'POST'}); await api('/api/shares/sync', {method: 'POST', body: {}}); await loadLibrary(); } catch (e) { /* the next update does it */ }
  };

  /* before something new is created or shared (it goes on also when the answer is "not now") */
  async function before(what) {
    let st; try { st = await load(); } catch (e) { return; }
    if (!st.available || st.saved || !st.connected) return;
    try { if ((await api('/api/vault/start', {method: 'POST', body: {}})).saved) return; } catch (e) { return; }
    if (await setup({reason: `${what} can be encrypted from the start.`, later: 'Go on without encryption'})) { toast('🔒 Encryption is on. For what was there before: Settings → Groups.', 'ok', 9000); syncAll(); }
  }

  /* the documents and groups that were there before */
  async function existing(quiet = false) {
    const st = await load();
    if (!st.saved || (quiet && !st.plain.length && !st.sync)) return;
    const m = modal(`<h3>🔒 Encryption is on</h3>
      <p>New documents and groups are encrypted.${st.sync ? ' Your CVs and profile are encrypted at the next sync.' : ''}</p>
      ${st.plain.length ? `<div class="section-label">Not encrypted yet</div>
        <div class="v-list">${st.plain.map(x => `<label class="opt"><input type="checkbox" value="${esc(x.id)}" ${x.others ? '' : 'checked'}><span>${esc(x.name)}<small data-res="${esc(x.id)}">${x.others ? `${kind(x)} with ${x.others} other${x.others === 1 ? '' : 's'}: everybody must have updated PaperShelf on all their computers` : `${kind(x)} with only you as editor`}</small></span></label>`).join('')}</div>
        <p class="muted small">People who only read with a code need the new code. What GitHub already has stays in its history: for something very confidential, make a new document and copy the text there.</p>` : ''}
      ${st.sync ? `<p class="muted small">Earlier copies of your CVs are still readable in the history of your private library on GitHub. <button class="linklike" id="v-hist">Remove them</button></p>` : ''}
      <div class="modal-actions"><button class="btn" data-close>Close</button>${st.plain.length ? '<button class="btn primary" id="v-go">Encrypt the selected ones</button>' : ''}</div>`, {wide: true, nofocus: true});
    $('#v-hist', m.el)?.addEventListener('click', e => cleanHistory(e.currentTarget));
    $('#v-go', m.el)?.addEventListener('click', async () => {
      const b = $('#v-go', m.el); setBusy(b, true, 'Encrypting…');
      for (const c of $$('.v-list input:checked:not(:disabled)', m.el)) {
        const res = $(`[data-res="${c.value}"]`, m.el);
        try { await api(`/api/shares/${c.value}/seal`, {method: 'POST', body: {}}); c.disabled = true; res.innerHTML = '<span class="up-ok">✓ encrypted</span>'; }
        catch (err) { c.checked = false; res.innerHTML = `<span class="warn-txt">${esc(err.message)}</span>`; }
      }
      setBusy(b, false); await loadLibrary().catch(() => {});
    });
  }

  async function cleanHistory(b) {
    if (!await confirmBox('Remove the old readable copies?', 'The history of your private library on GitHub is replaced by one copy of what is in it now. Your library, PDFs and CVs stay as they are. This cannot be undone. Do it when all your computers have the new version.', {ok: 'Remove', danger: true})) return;
    setBusy(b, true, 'Removing…');
    try { await api('/api/sync', {method: 'POST'}); await api('/api/vault/clean-history', {method: 'POST', body: {}}); toast('Old copies removed. GitHub may keep them for some time before deleting them for good.', 'ok', 9000); }
    catch (err) { toast(err.message, 'error', 12000); }
    setBusy(b, false);
  }

  /* one document or group, from its window */
  function line(x) {
    return x.sealed ? '<p class="muted small">🔒 <b>Encrypted</b>: only the people in it, and anyone with the complete code, can open it.</p>'
      : x.role === 'member' ? `<p class="muted small">Not encrypted: anyone with the code can read it, and so could GitHub. <button class="linklike" data-v-seal="${esc(x.id)}">Turn on encryption</button></p>`
      : '<p class="muted small">Not encrypted: anyone with the code can read it. An editor can turn encryption on.</p>';
  }
  async function sealOne(id) {
    try {
      const st = await load();
      if (!st.saved && !await setup({later: 'Cancel'})) return false;
      const r = await api(`/api/shares/${id}/seal`);
      if (r.already) return true;
      const L = a => a.join(', ');
      if (r.old.length) { await confirmBox('Not yet', `${L(r.old)} must first open the new version of PaperShelf, connected to GitHub. Then try again.`, {ok: 'OK'}); return false; }
      if (!await confirmBox('Turn on encryption?', `It can't be turned off. ${r.ready.length ? `${L(r.ready)} will go on as before, if PaperShelf is updated on all their computers. ` : ''}${r.waiting.length ? `Invited by code and not joined yet (send the new code): ${L(r.waiting)}. ` : ''}Whoever only reads with a code needs the new one. Earlier versions stay in the history of GitHub.`, {ok: 'Turn on'})) return false;
      await api(`/api/shares/${id}/seal`, {method: 'POST', body: {}});
      await loadLibrary(); toast('🔒 Encrypted.', 'ok'); return true;
    } catch (err) { toast(err.message, 'error', 9000); return false; }
  }

  function settingsHtml() { return '<div class="section-label">Encryption</div><div data-v-settings><p class="muted small">…</p></div>'; }
  async function settingsFill() {
    const el = $('[data-v-settings]'); if (!el) return;
    let st; try { st = await load(); } catch (e) { return; }
    el.innerHTML = !st.available ? '<div class="set-status bad">A library for encryption is missing: close PaperShelf and open it again with its start file.</div>'
      : st.other ? '<div class="set-status bad">⚠ This computer needs your recovery code to open what is encrypted. <button class="linklike" data-v-act="setup">Type the recovery code</button></div>'
      : !st.saved && !st.manual ? '<div class="set-status">It turns on by itself at the next update of the groups. <button class="linklike" data-v-act="setup">Turn it on now</button></div>'
      : !st.saved ? `<div class="set-status">Off${st.sync ? ': your CVs and profile are readable in your private library on GitHub' : ''}. <button class="btn small primary" data-v-act="setup">Turn on encryption</button></div>`
      : `<div class="set-status ok">🔒 On: ${st.sync ? 'your CVs and profile, and ' : ''}new documents and groups are encrypted.${st.plain.length ? ` ${st.plain.length} from before ${st.plain.length === 1 ? 'is' : 'are'} not.` : ''}${st.locked ? ` ${st.locked} file${st.locked === 1 ? '' : 's'} in your library can't be opened with this code.` : ''}
          ${st.home === 'github' ? 'The key is in your private GitHub (repository “papershelf-keys”: don’t delete it): on a new computer, sign in and everything opens.' : 'You keep the recovery code. <button class="linklike" data-v-act="github">Keep it in my private GitHub too</button> ·'}
          <button class="linklike" data-v-act="setup">Show the recovery code</button>${st.plain.length || st.sync ? ' · <button class="linklike" data-v-act="existing">What was there before…</button>' : ''}</div>`;
  }

  document.addEventListener('click', async e => {
    const a = e.target.closest('[data-v-act]')?.dataset.vAct, s = e.target.closest('[data-v-seal]');
    if (a === 'setup') { const was = S.st && S.st.saved; if (await setup() && !was) { syncAll(); existing(true); } settingsFill(); }
    if (a === 'github' && await confirmBox('Keep the key in your private GitHub?', 'It goes in a private repository of yours, “papershelf-keys”. On a new computer signing in with GitHub is then enough. People with an old link still can’t read your files, but GitHub technically could.', {ok: 'Keep it there'})) {
      try { S.st = await api('/api/vault/github', {method: 'POST', body: {}}); toast('Done: signing in with GitHub is now enough.', 'ok'); } catch (err) { toast(err.message, 'error', 12000); }
      settingsFill();
    }
    if (a === 'existing') { await existing(); settingsFill(); }
    if (s && await sealOne(s.dataset.vSeal)) { const p = s.closest('p'); if (p) p.outerHTML = line({sealed: true}); }
  });

  /* where it can't turn on by itself (a sign-in without access to repositories): offered once a week until it is on */
  async function offer() {
    if (typeof PANEL !== 'undefined' && PANEL || document.hidden || $('.modal-wrap')) return;
    let last = 0; try { last = +localStorage.getItem(LATER) || 0; } catch (e) { return; }
    if (Date.now() - last < 7 * 864e5) return;
    let st; try { st = await load(); } catch (e) { return; }
    if (!needed(st) || $('.modal-wrap')) return;
    localStorage.setItem(LATER, String(Date.now()));
    if (await setup()) { syncAll(); existing(true); }
  }
  if (!/[?&](doc|read|embed)\b/.test(location.search)) setTimeout(offer, 9000);

  return {before, setup, existing, line, lock, settingsHtml, settingsFill};
})();
