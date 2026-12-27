'use strict';
/* Abstracts: PaperShelf looks for them by itself when a paper is added (in the background, see abstracts.py).
   Here: the abstract appears in the open paper as soon as it is found, and "Check for abstracts" looks for the missing ones of the whole library. */
const Abstracts = (() => {
  const waiting = p => (p.abstract_at || '').startsWith('new') && !(p.abstract || '').trim();
  const S = n => n === 1 ? '' : 's';
  let timer = null, wait = 0, known = '';

  // ask for news of the papers whose abstract is being looked for; less and less often if nothing changes
  function watch() {
    const ids = state.papers.filter(waiting).map(p => p.id), key = ids.join();
    if (key !== known) { known = key; wait = 0; clearTimeout(timer); timer = null; }
    if (!ids.length || timer) return;
    wait = Math.min(wait ? wait * 1.4 : 1500, 30000);
    timer = setTimeout(async () => {
      timer = null;
      try {
        const d = document.hidden ? {papers: []} : await api('/api/library/abstracts/news', {method: 'POST', body: {ids}});
        d.papers.forEach(show);
      } catch (err) { /* PaperShelf is restarting: later */ }
      watch();
    }, wait);
  }
  function show(p) {
    if (!paperById(p.id)) return;     // deleted in the meantime
    upsertPaper(p);
    if (state.openId !== p.id) return;
    const old = $('#detail-body .d-abs'); if (!old || old.contains(document.activeElement)) return;
    old.outerHTML = field(p);         // only this part: what is being written in the other fields stays
  }
  function field(p) {
    const busy = waiting(p), none = !(p.abstract || '').trim();
    return `<details class="fld d-sec d-abs" open><summary>Abstract</summary><textarea data-f="abstract" rows="${none ? 3 : 9}" placeholder="${busy ? 'Looking for the abstract…' : 'No abstract'}">${esc(p.abstract)}</textarea>
      ${none && !busy ? `<div class="abs-none"><button class="btn small" data-act="findabs" title="Looks in arXiv, PubMed, Crossref, OpenAlex, Semantic Scholar, the publisher's page and the PDF">Look for the abstract</button>${p.abstract_at ? '<span class="muted small">Not found last time. You can paste it here.</span>' : ''}</div>` : ''}</details>`;
  }
  async function look(id) {
    try {
      await api('/api/library/abstracts/check', {method: 'POST', body: {ids: [id]}});
      const p = paperById(id); if (p) show({...p, abstract_at: 'new'});
      watch();
    } catch (err) { toast(err.message, 'error'); }
  }

  function open() {
    let tick = null, asked = false;
    const m = modal(`<h3>Check for abstracts</h3><p class="muted small">New papers get their abstract by themselves. Here PaperShelf looks for the ones still missing: arXiv, Europe PMC (with PubMed), Crossref, OpenAlex, Semantic Scholar, the publisher's page and the PDF you saved. Abstracts you already have are not touched. Only the DOI is sent, or the title if there is no DOI.</p>
      <div id="ab-body" class="muted">Checking…</div><div class="modal-actions"><button class="btn" data-close>Close</button></div>`, {wide: true});
    const body = $('#ab-body', m.el);
    m.onclose = () => { clearTimeout(tick); if (asked) loadLibrary().catch(() => {}); };
    async function draw() {
      clearTimeout(tick);
      let d; try { d = await api('/api/library/abstracts'); } catch (err) { body.textContent = err.message; return; }
      if (!m.el.isConnected) return;
      const n = d.missing.length, r = d.run, found = r.online + r.pdf;
      const result = `${found} abstract${S(found)} found${r.pdf ? ` (${r.pdf} read from the PDF: worth a look)` : ''}`;
      const list = n ? `<div class="rc-list">${d.missing.map(p => `<div class="rc-item"><b>${esc(p.label)}</b> <span class="muted">${esc(truncate(p.title || 'Untitled', 100))}</span>
        <div class="rc-iss">${p.looked && !d.waiting ? '<span class="rc-tag">Not found</span>' : ''}${p.doi ? '' : '<span class="rc-tag">No DOI</span>'}<button class="btn small ghost" data-open="${p.id}">Open</button></div></div>`).join('')}</div>` : '';
      const top = $('.rc-list', body)?.scrollTop || 0;
      if (d.waiting) {
        const total = Math.max(r.total, d.waiting), done = total - d.waiting;
        body.innerHTML = `<p><b>${r.offline ? 'No connection: PaperShelf tries again by itself.' : `Looking… ${done} of ${total}`}</b>${asked || r.total ? ` · ${result}` : ''}</p>
          <progress class="ab-bar" max="${total}" value="${done}"></progress>
          <div class="rc-actions"><button class="btn" id="ab-stop">Stop</button><span class="muted small">You can close this window: the search goes on.</span></div>${list}`;
        tick = setTimeout(draw, 1500);
      } else {
        const silent = r.silent.length ? `<p class="muted small">${esc(r.silent.join(', '))} did not answer: checking again later may find more.</p>` : '';
        body.innerHTML = `${asked ? `<p role="status"><b>${result}.</b></p>${silent}` : ''}
          ${n ? `<p><b>${n}</b> of ${d.total} papers ${n === 1 ? 'has' : 'have'} no abstract.${asked ? ' Some have none anywhere (letters, editorials, books), or it is only on the publisher’s site: open the paper to paste it.' : ''}</p>
          <div class="rc-actions"><button class="btn ${asked ? '' : 'primary'}" id="ab-go">${asked ? 'Check again' : `Look for ${n} abstract${S(n)}`}</button></div>` : `<p>✓ All ${d.total} papers have an abstract.</p>`}${list}`;
      }
      const l = $('.rc-list', body); if (l) l.scrollTop = top;
      const act = b => async () => { try { await api('/api/library/abstracts/check', {method: 'POST', body: b}); } catch (err) { toast(err.message, 'error'); } asked = true; draw(); };
      $('#ab-go', body)?.addEventListener('click', act({}));
      $('#ab-stop', body)?.addEventListener('click', act({stop: true}));
      body.onclick = e => { const o = e.target.closest('[data-open]'); if (o) { const id = +o.dataset.open; m.close(true); openDetail(id); } };
    }
    draw();
  }
  return {watch, field, look, open};
})();
