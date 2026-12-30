/* PaperShelf – a direct line between the people who have the same document open (WebRTC), so that each letter goes straight from
   one computer to the other without waiting for GitHub. There is no server of ours in the middle: the two computers find each other through
   the small "PaperShelf online" files they already exchange (live.py). What is written there to set up the line (the network
   addresses) is encrypted for that one person, with keys made for this window only. The line itself is encrypted by the browser.
   GitHub says whose file it is, so whoever answers is really that person.
   Where a network doesn't allow direct lines, nothing is lost: everything keeps travelling as before. */
'use strict';

const Direct = (() => {
  const can = typeof RTCPeerConnection !== 'undefined' && !!(window.crypto && crypto.subtle);
  const ICE = [{urls: ['stun:stun.l.google.com:19302', 'stun:stun.cloudflare.com:3478']}];      // they only tell each computer its own public address
  const MAX = 8, WAIT = 45000, BIG = 200000;
  const S = {on: true, scope: '', me: '', keys: null, pk: '', win: Math.random().toString(36).slice(2, 12), P: new Map(), out: {}, h: null, tell: null};
  const enc = new TextEncoder(), dec = new TextDecoder();
  const b64 = u => { let s = ''; for (const x of new Uint8Array(u)) s += String.fromCharCode(x); return btoa(s); };
  const raw = s => Uint8Array.from(atob(s), c => c.charCodeAt(0));

  /* ---- what is written for one person can be read only by them */
  async function myKeys() {
    if (S.keys) return; S.keys = 'wait';
    try {
      const k = await crypto.subtle.generateKey({name: 'ECDH', namedCurve: 'P-256'}, false, ['deriveKey']);
      S.pk = b64(await crypto.subtle.exportKey('raw', k.publicKey)); S.keys = k; S.tell?.();
    } catch (e) { S.keys = null; S.on = false; }
  }
  async function secret(pk) {
    const pub = await crypto.subtle.importKey('raw', raw(pk), {name: 'ECDH', namedCurve: 'P-256'}, false, []);
    return crypto.subtle.deriveKey({name: 'ECDH', public: pub}, S.keys.privateKey, {name: 'AES-GCM', length: 256}, false, ['encrypt', 'decrypt']);
  }
  const label = (scope, from, to) => enc.encode(`papershelf|${scope}|${from}|${to}`);
  async function lock(p, o) {
    const iv = crypto.getRandomValues(new Uint8Array(12)), c = await crypto.subtle.encrypt({name: 'AES-GCM', iv, additionalData: label(S.scope, S.me, p.k)}, await p.key, enc.encode(JSON.stringify(o)));
    const u = new Uint8Array(12 + c.byteLength); u.set(iv); u.set(new Uint8Array(c), 12); return b64(u);
  }
  async function unlock(p, box) {
    const u = raw(box); return JSON.parse(dec.decode(await crypto.subtle.decrypt({name: 'AES-GCM', iv: u.slice(0, 12), additionalData: label(S.scope, p.k, S.me)}, await p.key, u.slice(12))));
  }

  /* ---- one line for each person */
  const gathered = pc => new Promise(ok => {
    if (pc.iceGatheringState === 'complete') return ok();
    const t = setTimeout(ok, 2500); pc.addEventListener('icegatheringstatechange', () => { if (pc.iceGatheringState === 'complete') { clearTimeout(t); ok(); } });
  });
  function hang(p) {
    const was = p.open; p.open = false; clearTimeout(p.timer);
    try { p.dc?.close(); } catch (e) { /* closed already */ } try { p.pc?.close(); } catch (e) { /* closed already */ }
    p.pc = p.dc = null; if (was) S.h?.close(p.k);
  }
  function fail(p, pc) {      // later once more, each time after a longer while
    if (p.pc !== pc) return; const was = p.open; hang(p);
    p.tries = was ? 0 : p.tries + 1; p.at = Date.now() + (was ? 2000 : Math.min(300000, 20000 * 2 ** p.tries));
  }
  function line(p) {
    hang(p); const pc = p.pc = new RTCPeerConnection({iceServers: ICE});
    p.timer = setTimeout(() => { if (!p.open) fail(p, pc); }, WAIT);
    pc.addEventListener('connectionstatechange', () => { if (['failed', 'closed'].includes(pc.connectionState)) fail(p, pc); });
    return pc;
  }
  function channel(p, pc, dc) {
    p.dc = dc;
    const up = () => { if (p.pc !== pc || p.open) return; p.open = true; p.tries = 0; clearTimeout(p.timer); delete S.out[p.k]; S.h?.open(p.k, p); };
    dc.onopen = up; if (dc.readyState === 'open') up();
    dc.onclose = () => fail(p, pc);
    dc.onmessage = e => { if (p.pc !== pc || typeof e.data !== 'string') return; let m; try { m = JSON.parse(e.data); } catch (x) { return; } up(); if (m && typeof m === 'object') S.h?.msg(p.k, m, p); };
  }
  async function call(p) {
    const scope = S.scope, pc = line(p); p.id = Math.random().toString(36).slice(2, 12);
    try {
      channel(p, pc, pc.createDataChannel('doc')); await pc.setLocalDescription(await pc.createOffer()); await gathered(pc);
      const box = await lock(p, {t: 'offer', id: p.id, sdp: pc.localDescription.sdp});
      if (p.pc === pc && S.scope === scope) { S.out[p.k] = box; S.tell?.(); }
    } catch (e) { fail(p, pc); }
  }
  async function hear(p, box) {
    const scope = S.scope; let m, pc = null; try { m = await unlock(p, box); } catch (e) { return; }      // not for this window
    if (S.scope !== scope || !m || typeof m.sdp !== 'string') return;
    try {
      if (m.t === 'offer' && p.k < S.me) {
        pc = line(p); pc.addEventListener('datachannel', e => channel(p, pc, e.channel));
        await pc.setRemoteDescription({type: 'offer', sdp: m.sdp}); await pc.setLocalDescription(await pc.createAnswer()); await gathered(pc);
        const ans = await lock(p, {t: 'answer', id: m.id, sdp: pc.localDescription.sdp});
        if (p.pc === pc && S.scope === scope) { S.out[p.k] = ans; S.tell?.(); }
      } else if (m.t === 'answer' && m.id === p.id && p.pc?.signalingState === 'have-local-offer') { pc = p.pc; await pc.setRemoteDescription({type: 'answer', sdp: m.sdp}); }
    } catch (e) { if (pc) fail(p, pc); }
  }

  /* ---- what the rest of the app uses */
  function scope(s) {      // another document (or none): the lines of the one before are closed
    if (s === S.scope) return; for (const p of S.P.values()) hang(p); S.P.clear(); S.out = {}; S.scope = s;
  }
  // what the others need to reach this window (it goes in my small file)
  const mine = () => { if (!can || !S.on || !S.scope) return null; if (!S.keys) myKeys(); return S.pk ? {win: S.win, pk: S.pk, sig: S.out} : null; };
  // who else is in the document, with what they wrote for me
  function peers(me, list, on) {
    if (!can) return; if (S.on !== on) { S.on = on; if (!on) { const s = S.scope; scope(''); S.scope = s; } } if (!on || !S.pk || !me) return; S.me = me;
    for (const [k, p] of S.P) if (!p.open && !list.some(x => x.k === k)) { if (p.pc) hang(p); delete S.out[k]; }
    for (const x of list.slice(0, MAX)) {
      if (!x.rtc || x.k === me) continue; let p = S.P.get(x.k);
      if (p && p.pk !== x.rtc.pk) { hang(p); delete S.out[x.k]; p = null; }
      if (!p) { p = {k: x.k, pk: x.rtc.pk, key: secret(x.rtc.pk), tries: 0, at: 0, open: false}; p.key.catch(() => {}); S.P.set(x.k, p); }
      p.name = x.name; p.reader = x.reader;
      const box = x.rtc.sig?.[me]; if (box && box !== p.seen) { p.seen = box; hear(p, box); }
      if (me < x.k && !p.pc && Date.now() >= p.at && p.tries < 6) call(p);
    }
  }
  function send(k, o) {      // false: not now
    const p = S.P.get(k); if (!p?.open || p.dc?.readyState !== 'open' || p.dc.bufferedAmount > 1e6) return false;
    const s = JSON.stringify(o); if (s.length > BIG) return false; try { p.dc.send(s); return true; } catch (e) { return false; }
  }
  const linked = k => { const p = S.P.get(k); return !!p?.open && p.pc?.connectionState === 'connected'; };
  const links = () => [...S.P.keys()].filter(linked);
  window.addEventListener('online', () => { for (const p of S.P.values()) { p.tries = 0; p.at = 0; } });
  window.addEventListener('pagehide', e => { if (!e.persisted) for (const p of S.P.values()) hang(p); });
  return {scope, mine, peers, send, links, linked, handle: h => { S.h = h; }, onTell: f => { S.tell = f; }};
})();
