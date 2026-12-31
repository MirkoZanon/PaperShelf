"use strict";
/* PaperShelf – diagrams for the documents: flowcharts and schemes, drawn here with shapes and arrows.
   A diagram is saved as a PNG picture of the document, so captions, links, width, Preview, PDF, Word and the sync are the ones of any picture (also in an older version of
   PaperShelf). What it is made of travels inside the PNG itself (a "tEXt" block that the other programs ignore): that is how it can be opened and changed again.
   Diagram.open({data, isNew, save}) · read(bytes) → data or null · png(data) → {blob, w, h} · svg(data) */
const Diagram = (() => {
  const KEY = 'papershelf-diagram', MAX_BYTES = 235000, TEXT_W = 620;      // TEXT_W: the width of the text of an A4 page, in px at 96 dpi
  const FONT = 'Arial, Helvetica, sans-serif', LH = 1.25, INK = '#1d2026';
  // name: [fill, line, text]
  const PAL = {white: ['#ffffff', '#3b4048', INK], grey: ['#eef0f3', '#6b7280', INK], blue: ['#e3eefb', '#2f6fb7', INK], teal: ['#dcf2f1', '#1f7f7a', INK], green: ['#e4f4e2', '#3c8a3a', INK], yellow: ['#fdf3cf', '#b58a10', INK],
    orange: ['#fde8d3', '#c66a1b', INK], red: ['#fbe1df', '#c0423a', INK], purple: ['#ece4f8', '#7450b0', INK], darkblue: ['#2f6fb7', '#24568f', '#ffffff'], darkgreen: ['#2e7d55', '#225f40', '#ffffff'], darkred: ['#b83c35', '#8f2d27', '#ffffff'], black: ['#3b4048', '#1d2026', '#ffffff'], none: ['none', '#3b4048', INK]};
  const PAL_NAME = {darkblue: 'dark blue', darkgreen: 'dark green', darkred: 'dark red', black: 'dark grey', none: 'no color'};
  const LINES = {black: '#3b4048', grey: '#8a9099', blue: '#2f6fb7', green: '#3c8a3a', orange: '#c66a1b', red: '#c0423a', purple: '#7450b0'};
  const TYPES = {rect: ['Rectangle', 130, 54], round: ['Rounded rectangle', 130, 54], oval: ['Oval', 130, 60], diamond: ['Decision (diamond)', 140, 90], data: ['Data (parallelogram)', 140, 54], cyl: ['Database (cylinder)', 110, 74], text: ['Text only', 120, 28], group: ['Area around other shapes', 260, 180]};
  const SIDES = {n: [0, -1], e: [1, 0], s: [0, 1], w: [-1, 0]}, OPP = {n: 's', s: 'n', e: 'w', w: 'e'};
  const es = s => String(s).replace(/[&<>"']/g, c => ({'&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;'}[c])).replace(/[\u0000-\u0008\u000b\u000c\u000e-\u001f\ufffe\uffff]/g, '');
  const r1 = n => Math.round(n * 10) / 10, clamp = (n, a, b) => Math.min(b, Math.max(a, n));

  /* ---- the data. It can come from a picture made by somebody else: only what is known is kept */
  function clean(raw) {
    if (!raw || typeof raw !== 'object' || !Array.isArray(raw.s)) return null;
    const num = (v, a, b, d) => Number.isFinite(+v) && v !== null && v !== '' ? clamp(+v, a, b) : d, has = (o, k) => typeof k === 'string' && Object.prototype.hasOwnProperty.call(o, k), str = (v, n) => String(v ?? '').slice(0, n), ids = new Set(), s = [], e = [];
    for (const x of raw.s.slice(0, 300)) {
      if (!x || typeof x !== 'object') continue; const i = str(x.i, 12); if (!/^\w+$/.test(i) || ids.has(i)) continue; ids.add(i); const t = has(TYPES, x.t) ? x.t : 'rect';
      s.push({i, t, x: num(x.x, -20000, 20000, 0), y: num(x.y, -20000, 20000, 0), w: num(x.w, 20, 5000, 130), h: num(x.h, 16, 5000, 54), l: str(x.l, 2000), f: has(PAL, x.f) ? x.f : 'white', o: /^[kn]$/.test(x.o) ? x.o : '', z: num(x.z, 6, 60, 14), b: x.b ? 1 : 0, al: /^[lr]$/.test(x.al) ? x.al : '', d: x.d ? 1 : 0, wd: num(x.wd, 1, 4, 1.5)});
    }
    const end = (id, p, side) => typeof id === 'string' && ids.has(id) ? {i: id, s: has(SIDES, side) ? side : ''} : p && typeof p === 'object' && Number.isFinite(+p.x) && Number.isFinite(+p.y) ? {x: num(p.x, -20000, 20000, 0), y: num(p.y, -20000, 20000, 0)} : null;
    for (const x of (Array.isArray(raw.e) ? raw.e : []).slice(0, 500)) {
      if (!x || typeof x !== 'object') continue; const i = str(x.i, 12); if (!/^\w+$/.test(i) || ids.has(i)) continue; const a = end(x.a?.i, x.a, x.a?.s), b = end(x.b?.i, x.b, x.b?.s); if (!a || !b || (a.i && a.i === b.i)) continue; ids.add(i);
      e.push({i, a, b, r: /^(line|curve)$/.test(x.r) ? x.r : 'elbow', h: /^(both|none|bar)$/.test(x.h) ? x.h : 'end', d: x.d ? 1 : 0, c: has(LINES, x.c) ? x.c : 'black', wd: num(x.wd, 1, 4, 1.5), l: str(x.l, 500), z: num(x.z, 6, 60, 12)});
    }
    return {v: 1, s, e};
  }

  /* ---- text: broken in lines as wide as the inside of the shape */
  let ctx; const width = (t, z, b) => { ctx = ctx || document.createElement('canvas').getContext('2d'); ctx.font = `${b ? 'bold ' : ''}${z}px ${FONT}`; return ctx.measureText(t).width; };
  function wrap(text, max, z, b) {
    const out = [];
    for (const par of String(text).split('\n')) {
      let line = '';
      for (let w of par.split(/(?<=[ \-/–—])/)) {
        if (!line || width((line + w).trimEnd(), z, b) <= max) line += w; else { out.push(line.trimEnd()); line = w; }
        while (line.length > 1 && width(line.trimEnd(), z, b) > max) { let n = line.length - 1; while (n > 1 && width(line.slice(0, n), z, b) > max) n--; out.push(line.slice(0, n)); line = line.slice(n); }
      }
      out.push(line.trimEnd());
    }
    return out;
  }
  const skew = s => Math.min(24, s.w * .18), lid = s => Math.min(12, s.h * .16);
  const innerW = s => Math.max(12, s.t === 'oval' ? s.w * .76 : s.t === 'diamond' ? s.w * .62 : s.t === 'data' ? s.w - 2 * skew(s) - 4 : s.t === 'text' ? s.w - 4 : s.w - 16);
  const linesOf = s => s.l.trim() ? wrap(s.l.replace(/\s+$/, ''), innerW(s), s.z, s.b) : [];
  function needH(s) {      // the least height for its text
    const h = linesOf(s).length * s.z * LH; if (!h) return 0;
    return Math.ceil(s.t === 'oval' ? h / .7 + 4 : s.t === 'diamond' ? h / .5 + 6 : s.t === 'cyl' ? h + 3 * lid(s) + 8 : s.t === 'text' ? h + 4 : h + 14);
  }

  /* ---- arrows */
  const mid = s => ({x: s.x + s.w / 2, y: s.y + s.h / 2});
  function sideAt(s, k) { const m = mid(s), i = s.t === 'data' && (k === 'e' || k === 'w') ? skew(s) / 2 : 0; return k === 'n' ? {x: m.x, y: s.y} : k === 's' ? {x: m.x, y: s.y + s.h} : k === 'e' ? {x: s.x + s.w - i, y: m.y} : {x: s.x + i, y: m.y}; }
  function rim(s, to) {      // where the line from the middle of the shape to a point leaves the shape
    const m = mid(s), dx = to.x - m.x, dy = to.y - m.y; if (!dx && !dy) return m; const a = s.w / 2, b = s.h / 2;
    const k = s.t === 'oval' ? 1 / Math.hypot(dx / a, dy / b) : s.t === 'diamond' ? 1 / (Math.abs(dx) / a + Math.abs(dy) / b) : Math.min(dx ? a / Math.abs(dx) : Infinity, dy ? b / Math.abs(dy) : Infinity); return {x: m.x + dx * k, y: m.y + dy * k};
  }
  const boxOf = (end, by) => end.i ? by.get(end.i) : {x: end.x, y: end.y, w: 0, h: 0, t: 'point'};
  function autoSides(A, B) {
    const gx = Math.max(B.x - A.x - A.w, A.x - B.x - B.w), gy = Math.max(B.y - A.y - A.h, A.y - B.y - B.h), a = mid(A), b = mid(B), ver = gx < 0 && gy < 0 ? Math.abs(b.y - a.y) > Math.abs(b.x - a.x) : gy >= gx;
    return ver ? (b.y >= a.y ? ['s', 'n'] : ['n', 's']) : b.x >= a.x ? ['e', 'w'] : ['w', 'e'];
  }
  const cross = (p, q, b, m) => Math.max(p.x, q.x) > b.x - m && Math.min(p.x, q.x) < b.x + b.w + m && Math.max(p.y, q.y) > b.y - m && Math.min(p.y, q.y) < b.y + b.h + m;
  function tidy(P) { const o = []; for (const p of P) { const a = o[o.length - 1], b = o[o.length - 2]; if (a && Math.abs(a.x - p.x) < .5 && Math.abs(a.y - p.y) < .5) continue; if (b && ((Math.abs(a.x - b.x) < .5 && Math.abs(a.x - p.x) < .5) || (Math.abs(a.y - b.y) < .5 && Math.abs(a.y - p.y) < .5))) o[o.length - 1] = p; else o.push(p); } return o; }
  /* a path of horizontal and vertical lines: the shortest with few corners, on the lines around the two shapes and half way between them; hard: what it can't cross, soft: what it rather avoids */
  function walk(p1, d1, p2, d2, hard, soft, m) {
    const q1 = {x: p1.x + d1[0] * m, y: p1.y + d1[1] * m}, q2 = {x: p2.x + d2[0] * m, y: p2.y + d2[1] * m}, mx = (q1.x + q2.x) / 2, my = (q1.y + q2.y) / 2, all = [...hard, ...soft];
    const uniq = L => [...new Set(L.map(v => r1(v)))].sort((a, b) => a - b), X = uniq([q1.x, q2.x, mx, ...all.flatMap(b => [b.x - m, b.x + b.w + m])]), Y = uniq([q1.y, q2.y, my, ...all.flatMap(b => [b.y - m, b.y + b.h + m])]);
    const at = (L, v) => L.indexOf(r1(v)), D = [[1, 0], [0, 1], [-1, 0], [0, -1]], n = X.length, id = (i, j, d) => (j * n + i) * 4 + d, best = new Map(), from = new Map(), heap = [];
    const push = (c, k) => { let i = heap.push([c, k]) - 1; while (i) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
    const pop = () => { const t = heap[0], l = heap.pop(); if (heap.length) { heap[0] = l; let i = 0; for (;;) { let c = 2 * i + 1; if (c >= heap.length) break; if (c + 1 < heap.length && heap[c + 1][0] < heap[c][0]) c++; if (heap[i][0] <= heap[c][0]) break; [heap[c], heap[i]] = [heap[i], heap[c]]; i = c; } } return t; };
    const dir = d => D.findIndex(x => x[0] === d[0] && x[1] === d[1]), s = id(at(X, q1.x), at(Y, q1.y), dir(d1)), ti = at(X, q2.x), tj = at(Y, q2.y), td = dir([-d2[0], -d2[1]]); best.set(s, 0); push(0, s); let hit = null;
    while (heap.length) {
      const [c, k] = pop(); if (c > best.get(k)) continue; const d = k % 4, c0 = (k - d) / 4, i = c0 % n, j = (c0 - i) / n; if (i === ti && j === tj && d === td) { hit = k; break; }
      for (let e = 0; e < 4; e++) {
        if ((e + 2) % 4 === d) continue; if (i === ti && j === tj) { const k2 = id(i, j, e), v = c + 60; if (e !== d && v < (best.get(k2) ?? Infinity)) { best.set(k2, v); from.set(k2, k); push(v, k2); } }
        const a = i + D[e][0], b = j + D[e][1]; if (a < 0 || b < 0 || a >= n || b >= Y.length) continue; const p = {x: X[i], y: Y[j]}, q = {x: X[a], y: Y[b]}; if (hard.some(h => cross(p, q, h, m - 1))) continue;
        const v = c + Math.abs(p.x - q.x) + Math.abs(p.y - q.y) + (e !== d ? 60 : 0) + (D[e][0] ? Math.abs(p.y - my) : Math.abs(p.x - mx)) * .01 + (soft.some(h => cross(p, q, h, 2)) ? 400 : 0), k2 = id(a, b, e); if (v < (best.get(k2) ?? Infinity)) { best.set(k2, v); from.set(k2, k); push(v, k2); }
      }
    }
    if (hit == null) return [p1, q1, d1[0] ? {x: q2.x, y: q1.y} : {x: q1.x, y: q2.y}, q2, p2];
    const P = []; for (let k = hit; k != null; k = from.get(k)) { const c0 = (k - k % 4) / 4; P.unshift({x: X[c0 % n], y: Y[(c0 - c0 % n) / n]}); } return [p1, ...P, p2];
  }
  const bez = (a, b, c, d, t) => { const u = 1 - t; return {x: u * u * u * a.x + 3 * u * u * t * b.x + 3 * u * t * t * c.x + t * t * t * d.x, y: u * u * u * a.y + 3 * u * u * t * b.y + 3 * u * t * t * c.y + t * t * t * d.y}; };
  // the way of an arrow: {P: its points, d: the path, a and b: its ends, u and v: the directions in which it enters them}
  function route(e, by, shapes) {
    const A = boxOf(e.a, by), B = boxOf(e.b, by), auto = autoSides(A, B); let sa = e.a.s || auto[0], sb = e.b.s || auto[1], p, q;
    if (e.r === 'line') {
      const ca = e.a.s ? sideAt(A, e.a.s) : mid(A), cb = e.b.s ? sideAt(B, e.b.s) : mid(B); p = e.a.i && !e.a.s ? rim(A, cb) : ca; q = e.b.i && !e.b.s ? rim(B, ca) : cb; return done([p, q]);
    }
    p = e.a.i ? sideAt(A, sa) : mid(A); q = e.b.i ? sideAt(B, sb) : mid(B); const da = SIDES[sa], db = SIDES[sb];
    if (e.r === 'curve') {
      const k = Math.max(24, Math.hypot(q.x - p.x, q.y - p.y) * .4), c1 = {x: p.x + da[0] * k, y: p.y + da[1] * k}, c2 = {x: q.x + db[0] * k, y: q.y + db[1] * k}, P = []; for (let t = 0; t <= 24; t++) P.push(bez(p, c1, c2, q, t / 24)); return done(P);
    }
    if (da[0] === -db[0] && da[1] === -db[1] && (da[0] ? Math.abs(p.y - q.y) < 1 && (q.x - p.x) * da[0] > 0 : Math.abs(p.x - q.x) < 1 && (q.y - p.y) * da[1] > 0)) return done([p, q]);
    const gap = Math.max(B.x - A.x - A.w, A.x - B.x - B.w, B.y - A.y - A.h, A.y - B.y - B.h), m = clamp(gap / 2, 5, 18), hard = [A, B].filter(x => x.t !== 'point' && x.t !== 'group'), others = shapes.filter(x => x !== A && x !== B && x.t !== 'group' && x.t !== 'text');
    let P = tidy(walk(p, da, q, db, hard, [], m)); if (others.length && others.length <= 40 && P.some((x, i) => i && others.some(o => cross(P[i - 1], x, o, 2)))) P = tidy(walk(p, da, q, db, hard, others, m)); return done(P, true);
    function done(P, corners) {
      const n = P.length, dir = (a, b) => { const l = Math.hypot(b.x - a.x, b.y - a.y) || 1; return [(b.x - a.x) / l, (b.y - a.y) / l]; }, back = (a, k) => { for (let i = 1; i < n; i++) { const x = k ? P[n - 1 - i] : P[i]; if (Math.hypot(x.x - a.x, x.y - a.y) > 4 || i === n - 1) return dir(x, a); } return [0, 1]; };
      return {P, corners: !!corners, a: P[0], b: P[n - 1], u: back(P[0], false), v: back(P[n - 1], true)};
    }
  }
  function halfWay(P) { let L = 0; for (let i = 1; i < P.length; i++) L += Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y); let h = L / 2; for (let i = 1; i < P.length; i++) { const l = Math.hypot(P[i].x - P[i - 1].x, P[i].y - P[i - 1].y); if (l >= h && l) return {x: P[i - 1].x + (P[i].x - P[i - 1].x) * h / l, y: P[i - 1].y + (P[i].y - P[i - 1].y) * h / l}; h -= l; } return P[0]; }
  function pathOf(P, corners) {
    if (!corners) return 'M' + P.map(p => `${r1(p.x)} ${r1(p.y)}`).join('L'); let d = `M${r1(P[0].x)} ${r1(P[0].y)}`;
    for (let i = 1; i < P.length - 1; i++) { const a = P[i - 1], p = P[i], b = P[i + 1], la = Math.hypot(p.x - a.x, p.y - a.y), lb = Math.hypot(b.x - p.x, b.y - p.y), r = Math.min(7, la / 2, lb / 2) || 0; d += `L${r1(p.x + (a.x - p.x) * r / (la || 1))} ${r1(p.y + (a.y - p.y) * r / (la || 1))}Q${r1(p.x)} ${r1(p.y)} ${r1(p.x + (b.x - p.x) * r / (lb || 1))} ${r1(p.y + (b.y - p.y) * r / (lb || 1))}`; }
    const z = P[P.length - 1]; return d + `L${r1(z.x)} ${r1(z.y)}`;
  }
  const labelOf = (e, R) => { const L = e.l.trim() ? wrap(e.l.trim(), 150, e.z, 0) : []; if (!L.length) return null; const w = Math.max(...L.map(t => width(t, e.z, 0))) + 8, h = L.length * e.z * LH + 2, m = halfWay(R.P); return {L, x: m.x - w / 2, y: m.y - h / 2, w, h, m}; };

  /* ---- the drawing */
  const textSvg = (L, x, y, z, b, col, anchor) => `<text font-family="${FONT}" font-size="${z}"${b ? ' font-weight="bold"' : ''} fill="${col}" text-anchor="${anchor}" xml:space="preserve">${L.map((t, i) => `<tspan x="${r1(x)}" y="${r1(y + i * z * LH + z * .98)}">${es(t) || ' '}</tspan>`).join('')}</text>`;
  function shapeSvg(s, noText) {
    const [f, c, k] = PAL[s.f], g = s.t === 'group', line = s.t === 'text' || s.o === 'n' ? 'none' : s.o === 'k' ? '#1d2026' : c, st = `fill="${s.t === 'text' ? 'none' : f}" stroke="${line}" stroke-width="${s.wd}"${s.d ? ` stroke-dasharray="${s.wd * 4} ${s.wd * 3}"` : ''} stroke-linejoin="round"`, {x, y, w, h} = s, R = (a, r) => `<rect x="${r1(x)}" y="${r1(y)}" width="${r1(w)}" height="${r1(h)}" rx="${r}" ${a}/>`; let o;
    if (s.t === 'oval') o = `<ellipse cx="${r1(x + w / 2)}" cy="${r1(y + h / 2)}" rx="${r1(w / 2)}" ry="${r1(h / 2)}" ${st}/>`;
    else if (s.t === 'diamond') o = `<path d="M${r1(x + w / 2)} ${r1(y)}L${r1(x + w)} ${r1(y + h / 2)}L${r1(x + w / 2)} ${r1(y + h)}L${r1(x)} ${r1(y + h / 2)}Z" ${st}/>`;
    else if (s.t === 'data') { const q = skew(s); o = `<path d="M${r1(x + q)} ${r1(y)}H${r1(x + w)}L${r1(x + w - q)} ${r1(y + h)}H${r1(x)}Z" ${st}/>`; }
    else if (s.t === 'cyl') { const q = lid(s), a = `A${r1(w / 2)} ${r1(q)} 0 0`; o = `<path d="M${r1(x)} ${r1(y + q)}${a} 1 ${r1(x + w)} ${r1(y + q)}V${r1(y + h - q)}${a} 1 ${r1(x)} ${r1(y + h - q)}Z" ${st}/><path d="M${r1(x)} ${r1(y + q)}${a} 0 ${r1(x + w)} ${r1(y + q)}" fill="none" stroke="${line}" stroke-width="${s.wd}"/>`; }
    else o = R(s.t === 'text' ? 'fill="none"' : st, s.t === 'round' ? Math.min(12, h / 3) : g ? 8 : s.t === 'rect' ? 2 : 0);
    const L = noText ? [] : linesOf(s); if (!L.length) return o;
    const H = L.length * s.z * LH, iw = innerW(s), cx = x + w / 2, tx = s.al === 'l' ? cx - iw / 2 : s.al === 'r' ? cx + iw / 2 : cx, ty = g ? y + 7 : y + (h - H) / 2 + (s.t === 'cyl' ? lid(s) / 2 + 1 : 0);
    return o + textSvg(L, tx, ty, s.z, s.b, s.t === 'text' && s.f !== 'none' && s.f !== 'white' ? c : k, s.al === 'l' ? 'start' : s.al === 'r' ? 'end' : 'middle');
  }
  function edgeSvg(e, R, noText) {
    const c = LINES[e.c], w = e.wd, z = 6 + w * 2.4, head = (p, [x, y]) => `<path d="M${r1(p.x)} ${r1(p.y)}L${r1(p.x - x * z - y * z * .42)} ${r1(p.y - y * z + x * z * .42)}L${r1(p.x - x * z + y * z * .42)} ${r1(p.y - y * z - x * z * .42)}Z" fill="${c}"/>`;
    const P = R.P.map(p => ({...p})), n = P.length, cut = (i, j, [x, y], k) => { const l = Math.hypot(P[i].x - P[j].x, P[i].y - P[j].y), t = Math.min(k, R.corners || n === 2 ? l * .9 : k); P[i].x -= x * t; P[i].y -= y * t; };      // the line ends inside the point of the arrow
    if (!R.corners && n > 2) { const keep = (p, end) => Math.hypot(p.x - end.x, p.y - end.y) > z * .8; const mids = P.slice(1, -1).filter(p => (e.h === 'none' || e.h === 'bar' || keep(p, R.b)) && (e.h !== 'both' || keep(p, R.a))); P.splice(1, n - 2, ...mids); }
    if (e.h === 'end' || e.h === 'both') cut(P.length - 1, P.length - 2, R.v, z * .7); if (e.h === 'both') cut(0, 1, R.u, z * .7); if (e.h === 'bar') cut(P.length - 1, P.length - 2, R.v, 3 + w / 2);
    let o = `<path d="${pathOf(P, R.corners)}" fill="none" stroke="${c}" stroke-width="${w}"${e.d ? ` stroke-dasharray="${w * 4} ${w * 3}"` : ''} stroke-linejoin="round"/>`;
    if (e.h === 'end' || e.h === 'both') o += head(R.b, R.v); if (e.h === 'both') o += head(R.a, R.u);
    if (e.h === 'bar') { const [x, y] = R.v, p = P[P.length - 1], k = 6 + w; o += `<path d="M${r1(p.x - y * k)} ${r1(p.y + x * k)}L${r1(p.x + y * k)} ${r1(p.y - x * k)}" stroke="${c}" stroke-width="${w + .8}" fill="none"/>`; }
    const T = noText ? null : labelOf(e, R); if (T) o += `<rect x="${r1(T.x)}" y="${r1(T.y)}" width="${r1(T.w)}" height="${r1(T.h)}" rx="3" fill="#ffffff"/>` + textSvg(T.L, T.m.x, T.y + 1, e.z, 0, INK, 'middle');
    return o;
  }
  const routes = S => { const by = new Map(S.s.map(s => [s.i, s])); return new Map(S.e.map(e => [e.i, route(e, by, S.s)])); };
  function bounds(S, RR = routes(S)) {
    let a = Infinity, b = Infinity, c = -Infinity, d = -Infinity; const add = (x, y, m = 0) => { a = Math.min(a, x - m); b = Math.min(b, y - m); c = Math.max(c, x + m); d = Math.max(d, y + m); };
    for (const s of S.s) { add(s.x, s.y, s.wd / 2); add(s.x + s.w, s.y + s.h, s.wd / 2); const H = linesOf(s).length * s.z * LH, m = mid(s); if (H > s.h && s.t !== 'group') { add(m.x, m.y - H / 2); add(m.x, m.y + H / 2); } }
    for (const e of S.e) { const R = RR.get(e.i); R.P.forEach(p => add(p.x, p.y, e.wd)); if (e.h !== 'none') { add(R.b.x, R.b.y, 6); if (e.h === 'both') add(R.a.x, R.a.y, 6); } const T = labelOf(e, R); if (T) { add(T.x, T.y); add(T.x + T.w, T.y + T.h); } }
    return a === Infinity ? {x: 0, y: 0, w: 0, h: 0} : {x: a, y: b, w: c - a, h: d - b};
  }
  function svg(S, scale = 1) {
    const RR = routes(S), B = bounds(S, RR), p = 4, w = Math.ceil(B.w + 2 * p), h = Math.ceil(B.h + 2 * p);
    return {w, h, svg: `<svg xmlns="http://www.w3.org/2000/svg" width="${Math.round(w * scale)}" height="${Math.round(h * scale)}" viewBox="${r1(B.x - p)} ${r1(B.y - p)} ${w} ${h}">${S.s.map(s => shapeSvg(s)).join('')}${S.e.map(e => edgeSvg(e, RR.get(e.i))).join('')}</svg>`};
  }

  /* ---- the PNG, with the data inside */
  let table; function crc(u) { if (!table) { table = new Uint32Array(256); for (let n = 0; n < 256; n++) { let c = n; for (let k = 0; k < 8; k++) c = c & 1 ? 0xEDB88320 ^ (c >>> 1) : c >>> 1; table[n] = c >>> 0; } } let c = 0xFFFFFFFF; for (const b of u) c = table[(c ^ b) & 255] ^ (c >>> 8); return (c ^ 0xFFFFFFFF) >>> 0; }
  function chunk(type, body) { const u = new Uint8Array(12 + body.length), v = new DataView(u.buffer); v.setUint32(0, body.length); for (let i = 0; i < 4; i++) u[4 + i] = type.charCodeAt(i); u.set(body, 8); v.setUint32(8 + body.length, crc(u.subarray(4, 8 + body.length))); return u; }
  const ascii = s => Uint8Array.from(s, c => c.charCodeAt(0));
  /* the same picture with at most 256 colors, as a diagram has few: five or six times smaller. null: this browser can't */
  async function fewColors(c) {
    if (typeof CompressionStream === 'undefined') return null; const w = c.width, h = c.height, px = new Uint32Array(c.getContext('2d').getImageData(0, 0, w, h).data.buffer), n = new Map(); let last = -1, k = 0;
    for (const v of px) { if (v === last) k++; else { if (k) n.set(last, (n.get(last) || 0) + k); last = v; k = 1; } } n.set(last, (n.get(last) || 0) + k);
    const top = [...n].sort((a, b) => b[1] - a[1]).slice(0, 256).map(x => x[0]), rgb = v => [v & 255, v >> 8 & 255, v >> 16 & 255], P = top.map(rgb), to = new Map(top.map((v, i) => [v, i]));
    const near = v => { const [r, g, b] = rgb(v); let m = Infinity, j = 0; P.forEach((q, i) => { const d = (q[0] - r) ** 2 + (q[1] - g) ** 2 + (q[2] - b) ** 2; if (d < m) { m = d; j = i; } }); to.set(v, j); return j; };
    const rows = new Uint8Array((w + 1) * h); for (let y = 0, i = 0; y < h; y++) for (let x = 1; x <= w; x++, i++) rows[y * (w + 1) + x] = to.get(px[i]) ?? near(px[i]);
    const z = new Uint8Array(await new Response(new Blob([rows]).stream().pipeThrough(new CompressionStream('deflate'))).arrayBuffer()), H = new Uint8Array(13), v = new DataView(H.buffer); v.setUint32(0, w); v.setUint32(4, h); H[8] = 8; H[9] = 3;
    return [new Uint8Array([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', H), chunk('PLTE', new Uint8Array(P.flat())), chunk('IDAT', z), chunk('IEND', new Uint8Array(0))];
  }
  async function png(S) {
    const json = JSON.stringify(S).replace(/[\u007f-\uffff]/g, c => '\\u' + c.charCodeAt(0).toString(16).padStart(4, '0')), note = chunk('tEXt', ascii(KEY + '\0' + json)), one = svg(S);
    const img = await new Promise((ok, no) => { const i = new Image(); i.onload = () => ok(i); i.onerror = () => no(new Error('This diagram could not be drawn.')); i.src = 'data:image/svg+xml;charset=utf-8,' + encodeURIComponent(svg(S, 3).svg); });
    for (const k of [3, 2.5, 2, 1.5, 1]) {
      if (k > 1 && Math.max(one.w, one.h) * k > 3000) continue; const c = document.createElement('canvas'); c.width = Math.round(one.w * k); c.height = Math.round(one.h * k); const g = c.getContext('2d'); if (!g) continue; g.fillStyle = '#fff'; g.fillRect(0, 0, c.width, c.height); g.imageSmoothingQuality = 'high'; g.drawImage(img, 0, 0, c.width, c.height);
      const few = await fewColors(c).catch(() => null), blob = few ? new Blob(few) : await new Promise(r => c.toBlob(r, 'image/png')); if (!blob) continue; const raw = new Uint8Array(await blob.arrayBuffer()), dpi = new Uint8Array(9), v = new DataView(dpi.buffer); v.setUint32(0, Math.round(96 * k / .0254)); v.setUint32(4, Math.round(96 * k / .0254)); dpi[8] = 1;
      const out = new Blob([raw.subarray(0, 33), note, chunk('pHYs', dpi), raw.subarray(33)], {type: 'image/png'}); if (out.size <= MAX_BYTES) return {blob: out, w: one.w, h: one.h};
    }
    throw new Error('This diagram is too large to fit in the document. Make it smaller, or divide it in two.');
  }
  function read(buf) {
    try {
      const u = new Uint8Array(buf), v = new DataView(u.buffer, u.byteOffset, u.byteLength); if (v.getUint32(0) !== 0x89504E47) return null; const txt = (a, b) => { let s = ''; for (let i = a; i < b; i += 8192) s += String.fromCharCode(...u.subarray(i, Math.min(b, i + 8192))); return s; };
      for (let p = 8; p + 12 <= u.length;) { const n = v.getUint32(p), t = txt(p + 4, p + 8); if (t === 'IDAT' || t === 'IEND' || p + 12 + n > u.length) return null; if (t === 'tEXt' && txt(p + 8, p + 9 + KEY.length) === KEY + '\0') return clean(JSON.parse(txt(p + 9 + KEY.length, p + 8 + n))); p += 12 + n; }
    } catch { /* not one of ours */ }
    return null;
  }

  /* ---- where to start from */
  const T = (() => {
    const s = (i, t, x, y, w, h, l, f = 'white', more) => ({i, t, x, y, w, h, l, f, ...more}), e = (i, a, b, more = {}) => ({i, a: {i: a, s: more.sa}, b: {i: b, s: more.sb}, ...more}), al = {al: 'l', z: 12};
    return [
      ['Steps', {s: [s('a', 'round', 0, 0, 125, 60, 'First step', 'blue'), s('b', 'round', 165, 0, 125, 60, 'Second step', 'blue'), s('c', 'round', 330, 0, 125, 60, 'Third step', 'blue'), s('d', 'round', 495, 0, 125, 60, 'Result', 'green')], e: [e('x', 'a', 'b'), e('y', 'b', 'c'), e('z', 'c', 'd')]}],
      ['Flowchart', {s: [s('a', 'oval', 5, 0, 130, 50, 'Start', 'grey'), s('b', 'rect', 5, 90, 130, 54, 'Do something'), s('c', 'diamond', 0, 184, 140, 90, 'Is it OK?', 'yellow'), s('d', 'rect', 220, 202, 130, 54, 'Correct it', 'red'), s('f', 'oval', 5, 324, 130, 50, 'End', 'green')], e: [e('x', 'a', 'b'), e('y', 'b', 'c'), e('z', 'c', 'f', {l: 'Yes', sa: 's', sb: 'n'}), e('u', 'c', 'd', {l: 'No', sa: 'e', sb: 'w'}), e('w', 'd', 'b', {sa: 'n', sb: 'e'})]}],
      ['Participants (CONSORT)', {s: [s('a', 'rect', 170, 0, 200, 46, 'Assessed for eligibility\n(n = …)', 'white', {z: 12}), s('b', 'rect', 340, 66, 220, 78, 'Excluded (n = …)\n• Not meeting criteria (n = …)\n• Declined (n = …)\n• Other reasons (n = …)', 'white', al), s('c', 'rect', 170, 164, 200, 36, 'Randomized (n = …)', 'grey', {z: 12}),
        s('d', 'rect', 0, 240, 250, 60, 'Allocated to intervention (n = …)\n• Received it (n = …)\n• Did not receive it (n = …)', 'blue', al), s('f', 'rect', 290, 240, 250, 60, 'Allocated to control (n = …)\n• Received it (n = …)\n• Did not receive it (n = …)', 'orange', al), s('g', 'rect', 0, 336, 250, 46, 'Lost to follow-up (n = …)\nDiscontinued (n = …)', 'white', al), s('h', 'rect', 290, 336, 250, 46, 'Lost to follow-up (n = …)\nDiscontinued (n = …)', 'white', al),
        s('k', 'rect', 0, 418, 250, 46, 'Analysed (n = …)\nExcluded from analysis (n = …)', 'white', al), s('m', 'rect', 290, 418, 250, 46, 'Analysed (n = …)\nExcluded from analysis (n = …)', 'white', al)],
        e: [e('q', 'a', 'c', {sa: 's', sb: 'n'}), e('r', 'a', 'b', {sa: 's', sb: 'w'}), e('t', 'c', 'd', {sa: 's', sb: 'n'}), e('u', 'c', 'f', {sa: 's', sb: 'n'}), e('v', 'd', 'g'), e('w', 'f', 'h'), e('x', 'g', 'k'), e('y', 'h', 'm')]}],
      ['Literature search (PRISMA)', {s: [s('a', 'rect', 0, 0, 250, 56, 'Records identified from databases (n = …) and registers (n = …)', 'blue', {z: 12}), s('b', 'rect', 310, 0, 230, 56, 'Removed before screening: duplicates (n = …), other reasons (n = …)', 'white', {z: 12}), s('c', 'rect', 0, 96, 250, 40, 'Records screened (n = …)', 'white', {z: 12}), s('d', 'rect', 310, 96, 230, 40, 'Records excluded (n = …)', 'white', {z: 12}),
        s('f', 'rect', 0, 176, 250, 40, 'Reports assessed for eligibility (n = …)', 'white', {z: 12}), s('g', 'rect', 310, 164, 230, 64, 'Reports excluded:\n• Reason 1 (n = …)\n• Reason 2 (n = …)', 'white', al), s('h', 'rect', 0, 256, 250, 40, 'Studies included in review (n = …)', 'green', {z: 12})], e: [e('q', 'a', 'b'), e('r', 'a', 'c'), e('t', 'c', 'd'), e('u', 'c', 'f'), e('v', 'f', 'g'), e('w', 'f', 'h')]}],
      ['Hierarchy', {s: [s('a', 'rect', 205, 0, 150, 50, 'Main idea', 'darkblue', {b: 1}), s('b', 'rect', 0, 100, 160, 50, 'Part 1', 'blue'), s('c', 'rect', 200, 100, 160, 50, 'Part 2', 'blue'), s('d', 'rect', 400, 100, 160, 50, 'Part 3', 'blue')], e: [e('x', 'a', 'b', {sa: 's', sb: 'n', h: 'none'}), e('y', 'a', 'c', {sa: 's', sb: 'n', h: 'none'}), e('z', 'a', 'd', {sa: 's', sb: 'n', h: 'none'})]}],
      ['Cycle', {s: [s('a', 'oval', 150, 0, 140, 64, 'Question', 'blue'), s('b', 'oval', 300, 110, 140, 64, 'Experiment', 'orange'), s('c', 'oval', 150, 220, 140, 64, 'Data', 'green'), s('d', 'oval', 0, 110, 140, 64, 'Theory', 'purple')], e: [e('x', 'a', 'b', {r: 'curve', sa: 'e', sb: 'n'}), e('y', 'b', 'c', {r: 'curve', sa: 's', sb: 'e'}), e('z', 'c', 'd', {r: 'curve', sa: 'w', sb: 's'}), e('w', 'd', 'a', {r: 'curve', sa: 'n', sb: 'w'})]}],
    ];
  })();

  /* ------------------------------------------------------------- the editor */
  const icon = (d, fill) => `<svg viewBox="0 0 24 24" aria-hidden="true" fill="${fill || 'none'}" stroke="currentColor" stroke-width="1.6" stroke-linejoin="round" stroke-linecap="round">${d}</svg>`;
  const SHAPE_ICON = {rect: '<path d="M3 7h18v10H3z"/>', round: '<rect x="3" y="7" width="18" height="10" rx="3.5"/>', oval: '<ellipse cx="12" cy="12" rx="9" ry="5.6"/>', diamond: '<path d="M12 4.5 21 12l-9 7.500L3 12z"/>', data: '<path d="M7 7h14l-4 10H3z"/>', cyl: '<path d="M5 7v10c0 1.500 3 2.600 7 2.600s7-1.100 7-2.600V7"/><ellipse cx="12" cy="7" rx="7" ry="2.600"/>', text: '<path d="M6 7V5h12v2M12 5v14M9.500 19h5"/>', group: '<rect x="3" y="5" width="18" height="14" rx="2" stroke-dasharray="3 2.500"/>'};
  const EDGE_ICON = {elbow: '<path d="M4 6h8v12h7M16 15l3 3-3 3"/>', line: '<path d="M4 19 19 5M13 5h6v6"/>', curve: '<path d="M4 6c9 0 5 12 15 12M16 15l3 3-3 3"/>'}, HEAD_ICON = {end: '<path d="M3 12h16M14 7l5 5-5 5"/>', both: '<path d="M4 12h16M15 7l5 5-5 5M9 7l-5 5 5 5"/>', none: '<path d="M3 12h18"/>', bar: '<path d="M3 12h16M19 6v12"/>'};
  const AL_ICON = {l: '<path d="M4 6h16M4 12h10M4 18h13"/>', '': '<path d="M4 6h16M7 12h10M5.500 18h13"/>', r: '<path d="M4 6h16M10 12h10M7 18h13"/>'};
  let ED = null, clip = null;
  function open({data = null, isNew = true, save, back}) {
    if (ED) return; const M = /Mac|iPhone|iPad/.test(navigator.platform || '') ? '⌘' : 'Ctrl', W = document.createElement('div'); W.className = 'dgm-wrap'; W.setAttribute('role', 'dialog'); W.setAttribute('aria-modal', 'true'); W.setAttribute('aria-label', 'Diagram');
    let S = clean(data) || {v: 1, s: [], e: []}, sel = new Set(), hist = [], redo = [], tool = '', hover = null, edit = null, drag = null, guides = [], view = {x: 0, y: 0, k: 1}, busy = false, tpl = false, RR = new Map(); const start = JSON.stringify(S);
    const btn = (a, h, t, c = '') => `<button type="button" ${a} class="${c}" title="${t}" aria-label="${t}">${h}</button>`, sep = '<span class="dgm-sep"></span>';
    W.innerHTML = `<div class="dgm"><div class="dgm-bar">${Object.entries(TYPES).map(([k, v]) => btn(`data-add="${k}"`, icon(SHAPE_ICON[k]), v[0])).join('')}${btn('data-g="link"', icon(EDGE_ICON.line) + '<span>Arrow</span>', 'Draw an arrow: drag from a shape to another one', 'w')}${sep}
      ${btn('data-g="undo"', '↶', `Undo (${M}+Z)`)}${btn('data-g="redo"', '↷', `Redo (${M}+Shift+Z)`)}${sep}${btn('data-g="tpl"', 'Templates', 'Start from a ready-made diagram', 'w')}<span class="grow"></span>
      ${btn('data-g="out"', '−', 'Smaller view')}${btn('data-g="fit"', '100%', 'See the whole diagram', 'w dgm-zoom')}${btn('data-g="in"', '+', 'Larger view')}${sep}<button type="button" class="btn small" data-g="no">Cancel</button><button type="button" class="btn small primary" data-g="ok">${isNew ? 'Add to the document' : 'Save'}</button></div>
      <div class="dgm-ctx" role="toolbar" aria-label="Options"></div><div class="dgm-stage" tabindex="0" aria-label="Drawing"><svg class="dgm-svg"><g class="dgm-v"><g class="dgm-d"></g><g class="dgm-o"></g></g></svg><div class="dgm-tpl" hidden></div></div><div class="dgm-foot"><span class="dgm-info"></span><span class="dgm-size"></span></div></div>`;
    document.body.appendChild(W); ED = W; const $1 = q => W.querySelector(q), stage = $1('.dgm-stage'), gv = $1('.dgm-v'), gd = $1('.dgm-d'), go = $1('.dgm-o'), ctxBar = $1('.dgm-ctx'), tplBox = $1('.dgm-tpl');
    const by = i => S.s.find(s => s.i === i), eby = i => S.e.find(e => e.i === i), selS = () => S.s.filter(s => sel.has(s.i)), selE = () => S.e.filter(e => sel.has(e.i)), nid = () => { let i; do i = Math.random().toString(36).slice(2, 7); while (by(i) || eby(i)); return i; };
    const snap = () => JSON.stringify(S), mark = (b = snap()) => { if (hist[hist.length - 1] !== b) hist.push(b); if (hist.length > 200) hist.shift(); redo = []; }, change = f => { const b = snap(); f(); if (snap() !== b) mark(b); paint(); };
    const go2 = (from, to) => { if (edit) commit(); if (!from.length) return; to.push(snap()); S = JSON.parse(from.pop()); sel = new Set([...sel].filter(i => by(i) || eby(i))); paint(); };
    const grow = s => { const h = needH(s); if (s.t !== 'group' && h > s.h) { const m = s.y + s.h / 2; s.h = h; s.y = r1(m - h / 2); } };
    // a mouse position in the drawing
    const pos = e => { const r = stage.getBoundingClientRect(); return {x: (e.clientX - r.left - view.x) / view.k, y: (e.clientY - r.top - view.y) / view.k}; };
    function shapeAt(p, not) { const L = S.s.filter(s => s.i !== not && p.x >= s.x && p.x <= s.x + s.w && p.y >= s.y && p.y <= s.y + s.h); return L.filter(s => s.t !== 'group').pop() || L.pop() || null; }
    const nearSide = (s, p) => Object.keys(SIDES).find(k => { const q = sideAt(s, k); return Math.hypot(q.x - p.x, q.y - p.y) < 13 / view.k; }) || '';
    function zoom(k, cx = stage.clientWidth / 2, cy = stage.clientHeight / 2) { k = clamp(k, .2, 4); view.x = cx - (cx - view.x) * k / view.k; view.y = cy - (cy - view.y) * k / view.k; view.k = k; place(); overlay(); }
    function fit() { const B = bounds(S), w = stage.clientWidth, h = stage.clientHeight; if (!S.s.length && !S.e.length) view = {x: w / 2, y: h / 2, k: 1}; else { const k = clamp(Math.min((w - 90) / (B.w || 1), (h - 90) / (B.h || 1)), .2, 1.4); view = {k, x: w / 2 - (B.x + B.w / 2) * k, y: h / 2 - (B.y + B.h / 2) * k}; } place(); overlay(); }
    function place() { gv.setAttribute('transform', `translate(${r1(view.x)} ${r1(view.y)}) scale(${view.k})`); stage.style.backgroundPosition = `${view.x}px ${view.y}px`; const g = 20 * view.k; stage.style.backgroundSize = `${g < 9 ? g * 5 : g}px ${g < 9 ? g * 5 : g}px`; $1('.dgm-zoom').textContent = Math.round(view.k * 100) + '%'; if (edit) placeEdit(); }
    function paint() {
      RR = routes(S); const ei = edit?.i; gd.innerHTML = S.s.map(s => `<g data-s="${s.i}">${shapeSvg(s, s.i === ei)}${s.f === 'none' || s.t === 'text' ? `<rect x="${s.x}" y="${s.y}" width="${s.w}" height="${s.h}" fill="transparent"/>` : ''}</g>`).join('') + S.e.map(e => `<g data-e="${e.i}">${edgeSvg(e, RR.get(e.i), e.i === ei)}<path d="${pathOf(RR.get(e.i).P, RR.get(e.i).corners)}" fill="none" stroke="transparent" stroke-width="${Math.max(12, 12 / view.k)}"/></g>`).join('');
      overlay(); context(); foot(); const bt = (g, off) => { $1(`[data-g="${g}"]`).disabled = off; }; bt('undo', !hist.length); bt('redo', !redo.length); const empty = !S.s.length && !S.e.length; bt('ok', empty || busy); tplBox.hidden = !(empty || tpl); if (!tplBox.hidden) templates();
    }
    const dotAt = (s, k) => { const p = sideAt(s, k), d = SIDES[k], g = 17 / view.k; return {x: p.x + d[0] * g, y: p.y + d[1] * g}; };
    function overlay() {
      const k = 1 / view.k, one = sel.size === 1, L = selS(), acc = 'var(--accent)'; let o = guides.map(g => `<path d="M${g[0]} ${g[1]}L${g[2]} ${g[3]}" stroke="#e0457b" stroke-width="${k}" stroke-dasharray="${4 * k} ${3 * k}"/>`).join('');
      for (const s of L) o += `<rect x="${s.x - 3 * k}" y="${s.y - 3 * k}" width="${s.w + 6 * k}" height="${s.h + 6 * k}" fill="none" stroke="${acc}" stroke-width="${1.3 * k}" stroke-dasharray="${one ? 0 : 4 * k}"/>`;
      for (const e of selE()) { const R = RR.get(e.i); if (!R) continue; o += `<path d="${pathOf(R.P, R.corners)}" fill="none" stroke="${acc}" stroke-opacity=".35" stroke-width="${e.wd + 6 * k}"/>`; if (one) for (const w of ['a', 'b']) o += `<circle data-end="${w}" cx="${R[w].x}" cy="${R[w].y}" r="${6 * k}" fill="#fff" stroke="${acc}" stroke-width="${2 * k}"/>`; }
      if (one && L.length && !drag) for (const [n, x, y] of [['nw', 0, 0], ['ne', 1, 0], ['sw', 0, 1], ['se', 1, 1]]) o += `<rect data-size="${n}" class="${n}" x="${L[0].x + x * L[0].w + (x ? 3 : -3) * k - 5 * k}" y="${L[0].y + y * L[0].h + (y ? 3 : -3) * k - 5 * k}" width="${10 * k}" height="${10 * k}" rx="${2 * k}" fill="#fff" stroke="${acc}" stroke-width="${1.5 * k}"/>`;
      const H = !drag && !edit && !tool ? one && L.length ? L[0] : by(hover) : null; if (H) for (const n of Object.keys(SIDES)) { const p = dotAt(H, n), a = SIDES[n], r = 8 * k, q = 3.6 * k; o += `<g data-dot="${n}" data-of="${H.i}"><circle cx="${p.x}" cy="${p.y}" r="${r * 1.5}" fill="transparent"/><circle class="c" cx="${p.x}" cy="${p.y}" r="${r}"/><path d="M${p.x - a[0] * q - a[1] * q} ${p.y - a[1] * q - a[0] * q}L${p.x + a[0] * q * .7} ${p.y + a[1] * q * .7}L${p.x - a[0] * q + a[1] * q} ${p.y - a[1] * q + a[0] * q}" fill="none" stroke="#fff" stroke-width="${1.8 * k}" stroke-linecap="round" stroke-linejoin="round"/></g>`; }
      if (drag?.k === 'box') o += `<rect x="${Math.min(drag.p.x, drag.q.x)}" y="${Math.min(drag.p.y, drag.q.y)}" width="${Math.abs(drag.p.x - drag.q.x)}" height="${Math.abs(drag.p.y - drag.q.y)}" fill="${acc}" fill-opacity=".08" stroke="${acc}" stroke-width="${k}"/>`;
      if (drag?.over) { const s = by(drag.over); if (s) { o += `<rect x="${s.x - 4 * k}" y="${s.y - 4 * k}" width="${s.w + 8 * k}" height="${s.h + 8 * k}" rx="${4 * k}" fill="none" stroke="${acc}" stroke-width="${2 * k}"/>`; for (const n of Object.keys(SIDES)) { const p = sideAt(s, n); o += `<circle cx="${p.x}" cy="${p.y}" r="${(n === drag.side ? 6 : 3.5) * k}" fill="${n === drag.side ? acc : '#fff'}" stroke="${acc}" stroke-width="${1.5 * k}"/>`; } } }
      go.innerHTML = o; stage.classList.toggle('linking', !!tool);
    }
    function foot() {
      const n = sel.size, one = n === 1 && selS()[0]; $1('.dgm-info').textContent = tool ? 'Drag from a shape to another one. Anywhere else it draws a loose arrow. Esc: back to the selection.' : edit ? 'Esc or a click outside: done. Enter: new line.' : !S.s.length ? '' : one ? 'Type to write in it. Click a round arrow to add the next shape, or drag it to connect to another one.' : n ? 'Arrow keys move, Delete takes away.' : 'Click a shape to change it, double-click to write in it or on an empty place to add one.';
      const B = S.s.length || S.e.length ? svg(S) : null, k = B ? Math.min(1, TEXT_W / B.w) : 1; $1('.dgm-size').textContent = !B ? '' : k > .97 ? '' : `Wider than the page: in the document it will be ${Math.round(k * 100)}% of this size${k < .75 ? ', the text may be small' : ''}`;
    }
    function templates() { if (tplBox.dataset.on) return; tplBox.dataset.on = '1'; tplBox.innerHTML = `<h3>Start from…</h3><div class="dgm-cards"><button type="button" data-tpl="-1"><span class="pv">${icon(SHAPE_ICON.round)}</span><b>One shape</b></button>${T.map(([n, d], i) => `<button type="button" data-tpl="${i}"><span class="pv">${svg(clean(d)).svg.replace(/ width="\d+" height="\d+"/, '')}</span><b>${es(n)}</b></button>`).join('')}</div><p class="muted small">or choose a shape at the top</p>`; }
    // what can be changed in what is selected
    let ctxKey = '';
    function context() {
      const L = selS(), E = selE(), s = L[L.length - 1], e = E[E.length - 1], key = JSON.stringify([tpl, L.length, E.length, s && [s.i, s.t, s.f, s.o, s.z, s.b, s.al, s.d, s.wd], e && [e.i, e.r, e.h, e.d, e.c, e.wd, e.z]]); if (key === ctxKey) return; ctxKey = key;
      const on = v => v ? 'on' : '', grp = (n, h) => `<span class="dgm-g"><i>${n}</i>${h}</span>`, dot = (a, f, c, t, o) => `<button type="button" ${a} class="dot ${on(o)} ${f === 'none' ? 'nil' : ''}" style="--f:${f === 'none' ? '#fff' : f};--c:${c}" title="${t}" aria-label="${t}"></button>`;
      let h = '';
      if (s) {
        h += grp('Color', Object.entries(PAL).map(([k, v]) => dot(`data-set="f:${k}"`, v[0], v[1], (PAL_NAME[k] || k).replace(/^./, c => c.toUpperCase()), s.f === k)).join('')) + (s.t === 'text' ? '' : grp('Outline', btn('data-set="o:"', 'Color', 'Outline in the same color', 'w ' + on(!s.o)) + btn('data-set="o:k"', 'Black', 'Black outline', 'w ' + on(s.o === 'k')) + btn('data-set="o:n"', 'None', 'No outline', 'w ' + on(s.o === 'n')) + btn('data-tog="d"', icon('<path d="M3 12h4M10 12h4M17 12h4"/>'), 'Dashed', on(s.d)) + btn('data-tog="wd"', '<b class="thick"></b>', 'Thick', on(s.wd > 2))))
          + grp('Text', btn('data-z="-1"', 'A−', 'Smaller text', 'w') + `<span class="n" title="Points, in the document">${r1(s.z * .75)}</span>` + btn('data-z="1"', 'A+', 'Larger text', 'w') + btn('data-tog="b"', '<b>B</b>', 'Bold', on(s.b)) + ['l', '', 'r'].map(k => btn(`data-set="al:${k}"`, icon(AL_ICON[k]), {l: 'Text on the left', '': 'Text in the middle', r: 'Text on the right'}[k], on(s.al === k))).join(''));
        if (L.length > 1) h += grp('Line up', [['x0', 'Left', 'Left sides'], ['xc', 'Centre', 'Centres, one above the other'], ['y0', 'Top', 'Top sides'], ['yc', 'Middle', 'Middles, side by side']].map(([k, t, l]) => btn(`data-line="${k}"`, t, l, 'w')).join('') + (L.length > 2 ? btn('data-line="dx"', 'Space ↔', 'The same space between them, from left to right', 'w') + btn('data-line="dy"', 'Space ↕', 'The same space between them, from top to bottom', 'w') : ''));
      } else if (e) {
        h += grp('Line', ['elbow', 'line', 'curve'].map(k => btn(`data-set="r:${k}"`, icon(EDGE_ICON[k]), {elbow: 'With corners', line: 'Straight', curve: 'Curved'}[k], on(e.r === k))).join('') + btn('data-tog="d"', icon('<path d="M3 12h4M10 12h4M17 12h4"/>'), 'Dashed', on(e.d)) + btn('data-tog="wd"', '<b class="thick"></b>', 'Thick', on(e.wd > 2)))
          + grp('Ends', ['end', 'both', 'none', 'bar'].map(k => btn(`data-set="h:${k}"`, icon(HEAD_ICON[k]), {end: 'Arrow', both: 'Arrows on both sides', none: 'No arrow', bar: 'Inhibits (a bar at the end)'}[k], on(e.h === k))).join('') + btn('data-g="flip"', '⇄', 'Turn it the other way')) + grp('Color', Object.entries(LINES).map(([k, v]) => dot(`data-set="c:${k}"`, v, v, k.replace(/^./, c => c.toUpperCase()), e.c === k)).join(''))
          + grp('Text', btn('data-g="label"', e.l ? 'Edit label' : 'Add label', 'Some words on the arrow', 'w') + (e.l ? btn('data-z="-1"', 'A−', 'Smaller text', 'w') + btn('data-z="1"', 'A+', 'Larger text', 'w') : ''));
      }
      if (s || e) h += `<span class="dgm-g">${s ? btn('data-g="dup"', 'Duplicate', `Duplicate (${M}+D)`, 'w') + btn('data-g="front"', 'To front', 'Over the other shapes', 'w') + btn('data-g="back"', 'To back', 'Under the other shapes', 'w') : ''}${btn('data-g="del"', typeof ic === 'function' ? ic('trash') : 'Delete', 'Delete')}</span>`;
      else h = `<span class="muted small">${tpl ? 'A template takes the place of what is drawn.' : S.s.length ? 'Select a shape or an arrow to change its color, text and lines.' : 'The diagram goes in the document as a picture, and can be opened again and changed at any time.'}</span>`;
      ctxBar.innerHTML = h;
    }
    /* -- what the buttons do */
    function each(k, v) { change(() => { for (const s of selS()) if (k in s) s[k] = v; if (!selS().length) for (const e of selE()) if (k in e) e[k] = v; if (k === 'z' || k === 'b') selS().forEach(grow); }); }
    function add(t, at, from) {      // a new shape: where it is asked, or near the selected one, or in the middle of what is seen
      const [, w, h] = TYPES[t], last = from || selS()[0], c = at || (last && last.t !== 'group' ? {x: last.x + last.w / 2, y: last.y + last.h + 40 + h / 2} : {x: (stage.clientWidth / 2 - view.x) / view.k, y: (stage.clientHeight / 2 - view.y) / view.k}), s = {i: nid(), t, x: Math.round((c.x - w / 2) / 5) * 5, y: Math.round((c.y - h / 2) / 5) * 5, w, h, l: '', f: t === 'group' ? 'grey' : 'white', o: '', z: 14, b: 0, al: '', d: t === 'group' ? 1 : 0, wd: 1.5};
      if (!at) free(s); change(() => { if (t === 'group') S.s.unshift(s); else S.s.push(s); sel = new Set([s.i]); tpl = false; }); see(s); return s;
    }
    const hits = s => S.s.some(o => o !== s && o.t !== 'group' && o.x < s.x + s.w + 8 && o.x + o.w + 8 > s.x && o.y < s.y + s.h + 8 && o.y + o.h + 8 > s.y);
    function free(s) { if (s.t === 'group') return; const {x, y} = s; for (let r = 0; r < 12; r++) for (const c of [0, 1, -1, 2, -2]) { s.x = x + c * (s.w + 20); s.y = y + r * (s.h + 20); if (!hits(s)) return; } }
    function see(s) { const a = s.x * view.k + view.x, b = s.y * view.k + view.y, c = a + s.w * view.k, d = b + s.h * view.k, m = 40, w = stage.clientWidth, h = stage.clientHeight; if (a < m) view.x += m - a; else if (c > w - m) view.x -= c - w + m; if (b < m) view.y += m - b; else if (d > h - m) view.y -= d - h + m; place(); overlay(); }
    function next(from, side, at) {      // the next shape, connected to this one
      const t = from.t === 'group' || from.t === 'diamond' || from.t === 'text' ? 'rect' : from.t, w = from.t === t ? from.w : TYPES[t][1], h = from.t === t ? Math.min(from.h, 90) : TYPES[t][2], d = SIDES[side], m = mid(from), g = 46, c = at || {x: m.x + d[0] * (from.w / 2 + g + w / 2), y: m.y + d[1] * (from.h / 2 + g + h / 2)}, s = {i: nid(), t, x: r1(c.x - w / 2), y: r1(c.y - h / 2), w, h, l: '', f: from.t === t ? from.f : 'white', o: from.o, z: from.z, b: 0, al: from.al, d: 0, wd: from.wd};
      if (!at && hits(s)) { const x = s.x, y = s.y; for (let n = 1; n < 40 && hits(s); n++) { const k = Math.ceil(n / 2) * (n % 2 ? 1 : -1); if (d[0]) s.y = y + k * (h + 20); else s.x = x + k * (w + 20); } }
      const last = S.e[S.e.length - 1]; change(() => { S.s.push(s); S.e.push({i: nid(), a: {i: from.i, s: side}, b: {i: s.i, s: at ? '' : OPP[side]}, r: last?.r || 'elbow', h: last?.h || 'end', d: 0, c: last?.c || 'black', wd: last?.wd || 1.5, l: '', z: 12}); sel = new Set([s.i]); }); see(s); write(s.i);
    }
    const cut = () => change(() => { S.s = S.s.filter(s => !sel.has(s.i)); const ids = new Set(S.s.map(s => s.i)); S.e = S.e.filter(e => !sel.has(e.i) && (!e.a.i || ids.has(e.a.i)) && (!e.b.i || ids.has(e.b.i))); sel = new Set(); });
    const take = () => { const L = selS(), ids = new Set(L.map(s => s.i)); return JSON.stringify({s: L, e: S.e.filter(e => (sel.has(e.i) || (e.a.i && e.b.i)) && (!e.a.i || ids.has(e.a.i)) && (!e.b.i || ids.has(e.b.i)))}); };
    function drop(json, d = 20) { const C = JSON.parse(json), m = new Map(); if (!C.s.length && !C.e.length) return; change(() => { sel = new Set(); for (const s of C.s) { const i = nid(); m.set(s.i, i); S.s.push({...s, i, x: s.x + d, y: s.y + d}); sel.add(i); } for (const e of C.e) { const i = nid(), f = q => q.i ? {i: m.get(q.i), s: q.s} : {x: q.x + d, y: q.y + d}; S.e.push({...e, i, a: f(e.a), b: f(e.b)}); sel.add(i); } }); }
    function lineUp(k) {
      const L = selS(), B = bounds({s: L, e: []}); change(() => {
        if (k === 'x0') L.forEach(s => { s.x = Math.min(...L.map(o => o.x)); }); else if (k === 'y0') { const y = Math.min(...L.map(o => o.y)); L.forEach(s => { s.y = y; }); } else if (k === 'xc') L.forEach(s => { s.x = r1(B.x + B.w / 2 - s.w / 2); }); else if (k === 'yc') L.forEach(s => { s.y = r1(B.y + B.h / 2 - s.h / 2); });
        else { const [p, w] = k === 'dx' ? ['x', 'w'] : ['y', 'h'], O = [...L].sort((a, b) => a[p] - b[p]), z = O[O.length - 1], room = z[p] + z[w] - O[0][p] - O.reduce((n, s) => n + s[w], 0), g = Math.max(room / (O.length - 1), 10); let at = O[0][p]; for (const s of O) { s[p] = r1(at); at += s[w] + g; } }
      });
    }
    /* -- writing in a shape or on an arrow */
    function write(i, first) {
      if (edit) commit(); const s = by(i), e = eby(i); if (!s && !e) return; const ta = document.createElement('textarea'); ta.className = 'dgm-ta'; ta.value = first != null ? first : (s || e).l; ta.maxLength = s ? 2000 : 500; ta.spellcheck = true; ta.setAttribute('aria-label', s ? 'Text of the shape' : 'Label of the arrow'); edit = {i, ta, b: snap(), was: (s || e).l}; sel = new Set([i]); stage.appendChild(ta);
      ta.addEventListener('input', placeEdit); ta.addEventListener('blur', () => { if (edit?.ta === ta && document.hasFocus()) commit(); }); paint(); placeEdit(); ta.focus({preventScroll: true}); if (first != null) ta.setSelectionRange(first.length, first.length); else ta.select();
    }
    function placeEdit() {
      const {i, ta} = edit, s = by(i), e = eby(i), k = view.k; if (!s && !e) return; const z = (s || e).z * k; ta.style.fontSize = z + 'px'; ta.style.fontWeight = s?.b ? 'bold' : ''; ta.style.textAlign = s ? {l: 'left', r: 'right'}[s.al] || 'center' : 'center'; ta.style.color = s ? s.t === 'text' ? INK : PAL[s.f][2] : INK; ta.classList.toggle('lb', !s);
      const m = s ? mid(s) : halfWay(RR.get(i).P), w = s ? innerW(s) : 150; ta.style.width = w * k + 2 + 'px'; ta.style.height = '0'; const h = Math.max(z * LH, ta.scrollHeight); ta.style.height = h + 'px'; ta.style.left = m.x * k + view.x - w * k / 2 - 1 + 'px'; ta.style.top = (s?.t === 'group' ? (s.y + 7) * k + view.y : m.y * k + view.y - h / 2 + (s?.t === 'cyl' ? (lid(s) / 2 + 1) * k : 0)) + 'px';
      if (s && s.t !== 'group') { s.l = ta.value; const h0 = s.h; grow(s); if (s.h !== h0) { paint(); placeEdit(); } }
    }
    function commit() { const {i, ta, b} = edit, o = by(i) || eby(i); edit = null; if (o) { o.l = ta.value.replace(/\s+$/, ''); if (by(i)) grow(o); if (snap() !== b) mark(b); } ta.remove(); paint(); }
    /* -- the mouse */
    function snapTo(M, dx, dy) {      // M: the box that moves; the lines it can fall on are the ones of the other shapes, or a fine grid
      guides = []; const oth = S.s.filter(s => !drag.ids.has(s.i)), t = 6 / view.k, one = (p, w, d, c, cw) => { let best = null; for (const o of oth) for (const a of [0, .5, 1]) for (const b of a === .5 ? [.5] : [0, 1]) { const v = o[p] + o[w] * b - (M[p] + M[w] * a), g = Math.abs(v - d); if (g <= t && (!best || g < best.g)) best = {g, v, o, at: o[p] + o[w] * b}; } if (!best) return Math.round((M[p] + d) / 5) * 5 - M[p]; const o = best.o, lo = Math.min(o[c], M[c] + (p === 'x' ? dy : dx)), hi = Math.max(o[c] + o[cw], M[c] + M[cw] + (p === 'x' ? dy : dx)); guides.push(p === 'x' ? [best.at, lo - 8, best.at, hi + 8] : [lo - 8, best.at, hi + 8, best.at]); return best.v; };
      return [one('x', 'w', dx, 'y', 'h'), one('y', 'h', dy, 'x', 'w')];
    }
    stage.addEventListener('pointerdown', e => {
      if (e.target.closest('.dgm-ta, .dgm-tpl')) return; if (edit) commit(); if (e.button > 1) return; e.preventDefault(); stage.focus({preventScroll: true}); try { stage.setPointerCapture(e.pointerId); } catch { /* it is gone already */ } const p = pos(e), t = e.target, b = snap(), D = o => { drag = {p, q: p, b, x: e.clientX, y: e.clientY, ...o}; };
      if (e.button === 1) return D({k: 'pan', vx: view.x, vy: view.y});
      const link = (a, more) => { const n = nid(), last = S.e[S.e.length - 1]; S.e.push({i: n, a, b: {x: p.x, y: p.y}, r: tool && !a.i ? 'line' : last?.r || 'elbow', h: last?.h || 'end', d: 0, c: last?.c || 'black', wd: last?.wd || 1.5, l: '', z: 12}); D({k: 'end', i: n, end: 'b', fresh: true, ...more}); };
      const dot = t.closest('[data-dot]'); if (dot) return link({i: dot.dataset.of, s: dot.dataset.dot}, {from: dot.dataset.of, side0: dot.dataset.dot});
      if (tool) { const s = shapeAt(p); return link(s && s.t !== 'group' ? {i: s.i, s: nearSide(s, p)} : {x: r1(p.x), y: r1(p.y)}, {from: s && s.t !== 'group' ? s.i : null}); }
      const en = t.closest('[data-end]')?.dataset.end; if (en) return D({k: 'end', i: [...sel][0], end: en}); const sz = t.closest('[data-size]')?.dataset.size; if (sz) return D({k: 'size', c: sz, s0: {...selS()[0]}});
      const id = t.closest('[data-s]')?.dataset.s || t.closest('[data-e]')?.dataset.e; if (!id) { const s0 = new Set(e.shiftKey ? sel : []); sel = s0; D({k: 'box', s0: new Set(s0)}); return paint(); }
      if (e.shiftKey || e.metaKey || e.ctrlKey) { if (sel.has(id)) sel.delete(id); else sel.add(id); return paint(); } const had = sel.has(id); if (!had) sel = new Set([id]); paint();
      const ids = new Set(selS().map(s => s.i)); for (const g of selS()) if (g.t === 'group') for (const s of S.s) if (s !== g && s.x >= g.x && s.y >= g.y && s.x + s.w <= g.x + g.w && s.y + s.h <= g.y + g.h) ids.add(s.i);
      const L = S.s.filter(s => ids.has(s.i)), E = S.e.filter(x => sel.has(x.i)).flatMap(x => [x.a, x.b]).filter(x => !x.i), x0 = Math.min(...L.map(s => s.x)), y0 = Math.min(...L.map(s => s.y)); D({k: 'move', id, had, ids, at: [...L, ...E].map(s => [s, s.x, s.y]), M: L.length ? {x: x0, y: y0, w: Math.max(...L.map(s => s.x + s.w)) - x0, h: Math.max(...L.map(s => s.y + s.h)) - y0} : null});
    });
    stage.addEventListener('pointermove', e => {
      const p = pos(e); if (!drag) { if (edit || !tplBox.hidden) return; const d = e.target.closest?.('[data-of]')?.dataset.of, s = d ? by(d) : shapeAt(p), g = 26 / view.k, h = s?.i || (by(hover) && p.x > by(hover).x - g && p.x < by(hover).x + by(hover).w + g && p.y > by(hover).y - g && p.y < by(hover).y + by(hover).h + g ? hover : null); if (h !== hover) { hover = h; overlay(); } return; }
      const far = Math.hypot(e.clientX - drag.x, e.clientY - drag.y) > 3; if (!drag.on && !far) return; drag.on = true; drag.q = p; let dx = p.x - drag.p.x, dy = p.y - drag.p.y;
      if (drag.k === 'pan') { view.x = drag.vx + e.clientX - drag.x; view.y = drag.vy + e.clientY - drag.y; return place(); }
      if (drag.k === 'box') { const a = Math.min(p.x, drag.p.x), b = Math.min(p.y, drag.p.y), c = Math.max(p.x, drag.p.x), d = Math.max(p.y, drag.p.y); sel = new Set(drag.s0); for (const s of S.s) if (s.x >= a && s.y >= b && s.x + s.w <= c && s.y + s.h <= d) sel.add(s.i); for (const x of S.e) if (RR.get(x.i)?.P.every(q => q.x >= a && q.x <= c && q.y >= b && q.y <= d)) sel.add(x.i); return overlay(); }
      if (drag.k === 'move') { if (e.shiftKey) { if (Math.abs(dx) > Math.abs(dy)) dy = 0; else dx = 0; } if (drag.M) { if (e.altKey) guides = []; else [dx, dy] = snapTo(drag.M, dx, dy); } for (const [s, x, y] of drag.at) { s.x = r1(x + dx); s.y = r1(y + dy); } return paint(); }
      if (drag.k === 'size') {
        const s = selS()[0], o = drag.s0, g = v => Math.round(v / 5) * 5, L = drag.c.includes('w'), U = drag.c.includes('n'), r = o.x + o.w, b = o.y + o.h; if (!s) return;
        if (L) { s.x = Math.min(g(o.x + dx), r - 30); s.w = r1(r - s.x); } else s.w = Math.max(30, r1(g(r + dx) - o.x)); s.h = 16; const least = s.t === 'group' ? 40 : Math.max(20, needH(s)); if (U) { s.y = Math.min(g(o.y + dy), b - least); s.h = r1(b - s.y); } else s.h = Math.max(least, r1(g(b + dy) - o.y)); return paint();
      }
      if (drag.k === 'end') { const x = eby(drag.i), oth = x[drag.end === 'a' ? 'b' : 'a'], s = shapeAt(p, oth.i), ok = s && s.t !== 'group'; drag.over = ok ? s.i : null; drag.side = ok ? nearSide(s, p) : ''; x[drag.end] = ok ? {i: s.i, s: drag.side} : {x: r1(p.x), y: r1(p.y)}; if (ok && drag.fresh && x.a.i && !drag.side0) x.a.s = drag.a0 ?? (drag.a0 = x.a.s); return paint(); }
    });
    const up = e => {
      if (!drag) return; const d = drag; drag = null; guides = []; if (d.k === 'end' && d.fresh) {
        const x = eby(d.i); if (!d.on) { S = JSON.parse(d.b); if (d.side0) return next(by(d.from), d.side0); if (d.from) sel = new Set([d.from]); return paint(); }
        if (d.side0 && !x.b.i) { const s = shapeAt(d.q); if (s?.i === d.from) { S = JSON.parse(d.b); return paint(); } S = JSON.parse(d.b); return next(by(d.from), d.side0, d.q); }
        if (Math.hypot(RR.get(x.i).b.x - RR.get(x.i).a.x, RR.get(x.i).b.y - RR.get(x.i).a.y) < 8 || (d.from && shapeAt(d.q)?.i === d.from)) { S = JSON.parse(d.b); return paint(); } sel = new Set([x.i]); setTool('');
      }
      if (d.k === 'move' && !d.on && d.had && sel.size > 1) sel = new Set([d.id]); if (snap() !== d.b) mark(d.b); paint();
    };
    stage.addEventListener('pointerup', up); stage.addEventListener('pointercancel', up);
    stage.addEventListener('dblclick', e => { if (e.target.closest('.dgm-ta, .dgm-tpl, [data-dot], [data-size]') || tool) return; const p = pos(e), id = e.target.closest('[data-s]')?.dataset.s || e.target.closest('[data-e]')?.dataset.e; if (id && by(id)?.t !== 'group') return write(id); if (id && p.y < by(id).y + 30) return write(id); write(add('rect', p).i); });
    stage.addEventListener('wheel', e => { if (e.target.closest('.dgm-tpl')) return; e.preventDefault(); const r = stage.getBoundingClientRect(), u = e.deltaMode === 1 ? 16 : 1; if (e.ctrlKey || e.metaKey) return zoom(view.k * Math.exp(-clamp(e.deltaY * u, -60, 60) * .006), e.clientX - r.left, e.clientY - r.top); view.x -= (e.shiftKey && !e.deltaX ? e.deltaY : e.deltaX) * u; view.y -= (e.shiftKey && !e.deltaX ? 0 : e.deltaY) * u; place(); }, {passive: false});
    const setTool = t => { tool = t; $1('[data-g="link"]').classList.toggle('on', !!t); foot(); overlay(); };
    W.addEventListener('mousedown', e => { if (e.target.closest('.dgm-ctx button, .dgm-bar button')) e.preventDefault(); });      // the text that is being written stays open
    W.addEventListener('click', e => {
      const t = e.target.closest('button'); if (!t) return; const d = t.dataset, again = edit?.i; if (edit) commit();
      if (d.add) { setTool(''); return void add(d.add); } if (d.tpl != null) { const n = +d.tpl; change(() => { S = n < 0 ? {v: 1, s: [], e: []} : clean(T[n][1]); sel = new Set(); tpl = false; }); fit(); if (n < 0) write(add('round').i); else stage.focus({preventScroll: true}); return; }
      if (d.set != null) { const [k, v] = d.set.split(':'); each(k, v); } else if (d.tog) { const o = selS()[0] || selE()[0]; if (o) each(d.tog, d.tog === 'wd' ? (o.wd > 2 ? 1.5 : 3) : o[d.tog] ? 0 : 1); } else if (d.z) { const o = selS().pop() || selE().pop(), Z = [8, 9, 10, 11, 12, 14, 16, 18, 20, 24, 28, 36, 48], n = Z.findIndex(v => v >= o.z); each('z', Z[clamp((n < 0 ? Z.length - 1 : n) + +d.z, 0, Z.length - 1)]); } else if (d.line) lineUp(d.line);
      else if (d.g === 'link') { tpl = false; paint(); setTool(tool ? '' : 'link'); } else if (d.g === 'undo') go2(hist, redo); else if (d.g === 'redo') go2(redo, hist); else if (d.g === 'tpl') { tpl = !tpl; ctxKey = ''; paint(); } else if (d.g === 'in') zoom(view.k * 1.25); else if (d.g === 'out') zoom(view.k / 1.25); else if (d.g === 'fit') fit();
      else if (d.g === 'flip') change(() => selE().forEach(x => { [x.a, x.b] = [x.b, x.a]; })); else if (d.g === 'label') write([...sel].find(i => eby(i))); else if (d.g === 'dup') drop(take()); else if (d.g === 'del') cut(); else if (d.g === 'front') change(() => { const L = selS(); S.s = [...S.s.filter(s => !sel.has(s.i)), ...L]; }); else if (d.g === 'back') change(() => { const L = selS(); S.s = [...L, ...S.s.filter(s => !sel.has(s.i))]; });
      else if (d.g === 'ok') finish(); else if (d.g === 'no') leave(); if (again && (d.set || d.tog || d.z) && (by(again) || eby(again))) write(again);
    });
    /* -- the keyboard: while it is open, the shortcuts of the document behind it are off */
    function key(e) {
      if (document.querySelector('.modal-wrap')) return; e.stopImmediatePropagation(); const k = e.key, mod = e.metaKey || e.ctrlKey, t = e.target, low = k.toLowerCase(), stop = () => e.preventDefault(); if (e.type !== 'keydown' || e.isComposing) return;
      if (mod && low === 's') { stop(); if (edit) commit(); return finish(); }
      if (edit) { if (k === 'Escape' || (k === 'Enter' && mod)) { stop(); commit(); stage.focus({preventScroll: true}); } else if (k === 'Tab') { stop(); const s = by(edit.i); commit(); stage.focus({preventScroll: true}); if (s && s.t !== 'group' && s.t !== 'text' && s.l) { const was = S.e.find(x => x.b.i === s.i && x.b.s); next(s, was ? OPP[was.b.s] : s.w > s.h * 3 ? 's' : 'e'); } } return; }
      if (k === 'Tab') { const L = [...W.querySelectorAll('button:not(:disabled), .dgm-stage')].filter(x => x.offsetParent), i = L.indexOf(document.activeElement); stop(); L[(i + (e.shiftKey ? -1 : 1) + L.length) % L.length]?.focus(); return; }
      if (t.closest?.('button') && (k === 'Enter' || k === ' ')) return;
      if (k === 'Escape') { stop(); if (tool) return setTool(''); if (tpl) { tpl = false; ctxKey = ''; return paint(); } if (sel.size) { sel = new Set(); return paint(); } return leave(); }
      if (mod && low === 'z') { stop(); return e.shiftKey ? go2(redo, hist) : go2(hist, redo); } if (mod && low === 'y') { stop(); return go2(redo, hist); } if (mod && low === 'a') { stop(); sel = new Set([...S.s, ...S.e].map(s => s.i)); return paint(); } if (mod && low === 'd') { stop(); return sel.size ? drop(take()) : undefined; }
      if (mod && (low === 'c' || low === 'x')) { if (sel.size) { stop(); clip = take(); if (low === 'x') cut(); } return; } if (mod && low === 'v') { stop(); if (clip) { drop(clip); clip = take(); } return; } if (mod && (k === '+' || k === '=')) { stop(); return zoom(view.k * 1.25); } if (mod && k === '-') { stop(); return zoom(view.k / 1.25); } if (mod && k === '0') { stop(); return fit(); } if (mod) return;
      if (k === 'Delete' || k === 'Backspace') { stop(); if (sel.size) cut(); return; }
      if (/^Arrow/.test(k)) { stop(); const n = e.shiftKey ? 20 : 5, d = {ArrowLeft: [-n, 0], ArrowRight: [n, 0], ArrowUp: [0, -n], ArrowDown: [0, n]}[k]; if (sel.size) change(() => { selS().forEach(s => { s.x += d[0]; s.y += d[1]; }); selE().forEach(x => [x.a, x.b].forEach(q => { if (!q.i) { q.x += d[0]; q.y += d[1]; } })); }); return; }
      if (sel.size === 1 && (k === 'Enter' || k === 'F2')) { stop(); return write([...sel][0]); } if (sel.size === 1 && k.length === 1 && k !== ' ' && !e.altKey) { stop(); write([...sel][0], k); }
    }
    ['keydown', 'keyup', 'keypress'].forEach(n => window.addEventListener(n, key, true)); const size = new ResizeObserver(() => { if (edit) placeEdit(); }); size.observe(stage);
    function close(saved) { ['keydown', 'keyup', 'keypress'].forEach(n => window.removeEventListener(n, key, true)); size.disconnect(); W.remove(); ED = null; if (!saved) back?.(); }
    async function leave() { if (edit) commit(); if (busy) return; if (JSON.stringify(S) !== start && (S.s.length || S.e.length || !isNew) && !await confirmBox(isNew ? 'Close without adding the diagram?' : 'Close without saving?', isNew ? 'What you drew is lost.' : 'The diagram in the document stays as it was.', {ok: isNew ? 'Close' : 'Don\'t save', danger: true})) return stage.focus({preventScroll: true}); if (ED === W) close(); }
    async function finish() {
      if (busy || (!S.s.length && !S.e.length)) return; if (!isNew && JSON.stringify(S) === start) return close(); busy = true; const b = $1('[data-g="ok"]'); b.disabled = true;
      try { const out = clean(S), pic = await png(out); await save({...pic, data: out, was: isNew ? null : svg(JSON.parse(start))}); close(true); } catch (err) { toast(err.message, 'error', 7000); } finally { busy = false; b.disabled = false; }
    }
    paint(); fit(); stage.focus({preventScroll: true});
  }
  // a name for the picture: its first words
  const nameOf = S => ('Diagram: ' + [...S.s].filter(s => s.l.trim()).sort((a, b) => a.y - b.y || a.x - b.x).slice(0, 3).map(s => s.l.trim().split('\n')[0].replace(/ *\([^)]*\)/g, '')).join(', ')).replace(/[[\]()\n]/g, ' ').replace(/\s+/g, ' ').replace(/: $/, '').trim().replace(/^(.{40,60})(?:\s.*)$/, '$1').slice(0, 60);
  // how wide it is in the document, in % of the text: its own size, if there is room
  const percent = w => clamp(Math.round(w / TEXT_W * 100), 5, 100);
  return {open, read, png, svg, clean, nameOf, percent, isOpen: () => !!ED};
})();
