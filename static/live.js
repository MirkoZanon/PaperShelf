/* PaperShelf – who is online in your groups, and what is new in them (the server side is live.py).
   Every window tells this computer's PaperShelf what it shows and learns who else is there. Pages only write placeholders
   (Live.stack, Live.mark, Live.count); this file keeps them up to date without redrawing the page. */
'use strict';

const Live = (() => {
  const win = Math.random().toString(36).slice(2, 12);
  const S = {v: {}, g: {}, online: {}, timer: null, busy: false, late: new Set()};
  const hue = n => { let h = 0; for (const ch of String(n)) h = (h * 31 + ch.codePointAt(0)) % 360; return h; };
  const initials = n => (String(n || '?').match(/[\p{L}\p{N}]+/gu) || ['?']).slice(0, 2).map(w => w[0].toUpperCase()).join('');
  const doc = () => (typeof Docs !== 'undefined' && Docs.here && Docs.here()) || null;
  const any = () => !!((state.shares || []).length || (state.docShares || []).length);

  const online = (sid, did = '') => (S.online[sid] || []).filter(p => !did || p.did === did);
  const isOn = (sid, id) => online(sid).some(p => p.id === id);
  const names = P => P.map(p => p.name + (p.reader ? ' (reader)' : '')).join(', ');

  /* ---- placeholders */
  // the pictures of who is in a document (did), or of the readers who are online in a group
  function stackIn(sid, did, size) {
    const P = did === '@readers' ? online(sid).filter(p => p.reader) : online(sid, did);
    return P.slice(0, 4).map(p => `<span class="lv-p on"><span class="lab-av" style="width:${size}px;height:${size}px;font-size:${Math.round(size / 2.5)}px;background:hsl(${hue(p.id)} 42% 44%)" title="${esc(p.name)}${did === '@readers' ? ', reader, is online' : ' is in this document now'}">${esc(initials(p.name))}</span></span>`).join('')
      + (P.length > 4 ? `<span class="muted small">+${P.length - 4}</span>` : '');
  }
  const stack = (sid, did, size = 22) => `<span class="lv-stack" data-lv-stack="${esc(sid)}|${esc(did)}|${size}">${stackIn(sid, did, size)}</span>`;
  // a person's picture (html), with the green dot when they are online
  const mark = (sid, id, html) => `<span class="lv-p ${isOn(sid, id) ? 'on' : ''}" data-lv-id="${esc(sid)}|${esc(id)}">${html}</span>`;
  const countText = sid => { const n = online(sid).length; return n ? `${n} online` : ''; };
  const count = sid => `<span class="lv-n" data-lv-n="${esc(sid)}" title="${esc(names(online(sid)))}">${countText(sid)}</span>`;
  function paint() {
    $$('[data-lv-stack]').forEach(e => { const [sid, did, size] = e.dataset.lvStack.split('|'), h = stackIn(sid, did, +size); if (e._h !== h) { e._h = h; e.innerHTML = h; } });
    $$('[data-lv-id]').forEach(e => { const [sid, id] = e.dataset.lvId.split('|'); e.classList.toggle('on', isOn(sid, id)); });
    $$('[data-lv-n]').forEach(e => { const t = countText(e.dataset.lvN); if (e.textContent !== t) e.textContent = t; e.title = names(online(e.dataset.lvN)); });
  }

  /* ---- asking */
  async function ask() {
    clearTimeout(S.timer);
    if (S.busy) return;
    const vis = document.visibilityState === 'visible', d = vis ? doc() : null;
    if (vis || !doc()) Direct.scope(d ? d.sid + '/' + d.did : '');      // (a window that is only behind another keeps its lines)
    if (d || any()) {
      S.busy = true;
      try {
        const r = await api('/api/live', {method: 'POST', body: d ? {win, vis, ...d, one: true, rtc: Direct.mine(), direct: Direct.links()} : {win, vis}});
        const first = d ? null : S.g;
        Object.assign(S.v, r.v); Object.assign(S.online, r.online);
        for (const [sid, n] of Object.entries(r.g)) { if (first && sid in first && first[sid] !== n) S.late.add(sid); if (!d || !(sid in S.g)) S.g[sid] = n; }
        paint();
        if (d && doc()?.did === d.did) { Direct.peers(r.me, r.peers || [], !!r.me); Docs.late(r.late); Docs.news(S.v[d.sid]); }
      } catch (e) { /* PaperShelf stopped, or is busy: ask again later */ }
      S.busy = false;
      if (S.late.size) spread();
    }
    plan();
  }
  function plan() { clearTimeout(S.timer); S.timer = setTimeout(ask, document.visibilityState !== 'visible' ? 60000 : doc() ? 700 : 4000); }
  // something new in a group (a task, a post, a paper): shown at once, but never under the fingers of who is writing
  function spread() {
    const f = document.activeElement, typing = !!f && (/^(INPUT|TEXTAREA|SELECT)$/.test(f.tagName) || f.isContentEditable);
    if (typing || $('.modal-wrap') || $('.dragging') || document.visibilityState !== 'visible') return;      // at the next round
    const L = [...S.late]; S.late.clear();
    if (typeof Lab !== 'undefined') Lab.news(L);
    if (typeof Shares !== 'undefined') Shares.check();
  }

  Direct.onTell(() => { clearTimeout(S.timer); S.timer = setTimeout(ask, 60); });      // something to say to open a direct line: now
  document.addEventListener('visibilitychange', () => { S.busy = false; ask(); });
  window.addEventListener('pagehide', () => { try { navigator.sendBeacon?.('/api/live', new Blob([JSON.stringify({win, vis: false})], {type: 'application/json'})); } catch (e) { /* ignore */ } });
  document.addEventListener('DOMContentLoaded', () => { S.timer = setTimeout(ask, 1500); });
  return {online, isOn, stack, mark, count, paint, ask, names};
})();
