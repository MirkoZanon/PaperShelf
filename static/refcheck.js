'use strict';
/* Check references: ALL-CAPS titles/authors/journals and missing details (volume, pages, publisher…), for the whole library.
   Runs on this computer; "fill from DOI" asks the public record of the DOI only (nothing else is sent). */
const RefCheck = (() => {
  const FL = {authors: 'Authors', title: 'Title', journal: 'Journal'};
  async function open() {
    const m = modal(`<h3>Check references</h3><p class="muted small">Looks for titles, authors and journal names in CAPITAL LETTERS and for details a journal would ask for (volume, pages, publisher…). Nothing is changed until you press a button.</p><div id="rc-body" class="muted">Checking…</div><div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
    const body = $('#rc-body', m.el);
    async function scan() {
      let d; try { d = await api('/api/library/refcheck'); } catch (err) { body.textContent = err.message; return; }
      const caps = d.papers.filter(p => p.fixes.length), gaps = d.papers.filter(p => p.issues.length), canFill = gaps.filter(p => p.doi);
      if (!d.papers.length) { body.innerHTML = `<p>✓ All ${d.total} references look complete and tidy.</p>`; return; }
      body.innerHTML = `<p><b>${d.papers.length}</b> of ${d.total} references need a look.</p>
        <div class="rc-actions">${caps.length ? `<button class="btn primary" id="rc-fix">Fix capital letters (${caps.length})</button>` : ''}${canFill.length ? `<button class="btn" id="rc-fill" title="Asks the public record of each DOI for the empty fields only; the DOI is the only thing sent">Fill missing details from DOI (${canFill.length})</button>` : ''}</div>
        <div id="rc-msg" class="muted small" role="status"></div>
        <div class="rc-list">${d.papers.map(p => `<div class="rc-item" data-id="${p.id}"><b>${esc(p.label)}</b> <span class="muted">${esc(p.title.length > 90 ? p.title.slice(0, 90) + '…' : p.title)}</span>
          ${p.fixes.map(f => `<div class="rc-fix"><span class="muted">${FL[f.f] || f.f}:</span> <s>${esc(f.old || '')}</s> → <b>${esc(f.new || '')}</b></div>`).join('')}
          ${p.issues.length ? `<div class="rc-iss">${p.issues.map(i => `<span class="rc-tag">${esc(i.msg)}</span>`).join('')}${p.doi ? '' : ' <span class="muted small">(no DOI to fill from: edit the paper)</span>'}<button class="btn small ghost" data-open="${p.id}">Open</button></div>` : ''}</div>`).join('')}</div>`;
      const msg = t => { $('#rc-msg', m.el).textContent = t; };
      $('#rc-fix')?.addEventListener('click', async () => {
        msg('Fixing…'); try { const r = await api('/api/library/refcheck/apply', {method: 'POST', body: {}}); toast(`${r.fixed} reference${r.fixed === 1 ? '' : 's'} corrected.`, 'ok'); await loadLibrary(); renderAll(); scan(); } catch (err) { msg(err.message); }
      });
      $('#rc-fill')?.addEventListener('click', async () => {
        let ids = canFill.map(p => p.id), done = 0, fields = 0, failed = 0;
        while (ids.length) {
          msg(`Reading the records… ${done} of ${canFill.length}`);
          const chunk = ids.splice(0, 12);
          try { const r = await api('/api/library/refcheck/fill', {method: 'POST', body: {ids: chunk}}); done += chunk.length; fields += r.filled.reduce((n, x) => n + x.fields.length, 0); failed += r.failed; }
          catch (err) { msg(err.message); return; }
        }
        toast(`${fields} missing detail${fields === 1 ? '' : 's'} filled${failed ? `; ${failed} record${failed === 1 ? '' : 's'} could not be read` : ''}.`, 'ok', 6000); await loadLibrary(); renderAll(); scan();
      });
      body.onclick = e => { const o = e.target.closest('[data-open]'); if (o) { m.close(true); (typeof openDetail === 'function') && openDetail(+o.dataset.open); } };
    }
    scan();
  }
  return {open};
})();
