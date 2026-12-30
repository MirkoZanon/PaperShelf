'use strict';
/* The details of a paper that can be written by hand: which ones each type has (a book has an ISBN, an article an issue…),
   and the names already in the library, suggested while an author is typed. Used by app.js. */
const Entry = (() => {
  // [detail, name, how many of the 3 columns, example]
  const ID = [['doi', 'DOI', 3, '10.xxxx/…'], ['url', 'URL', 3]];
  const ISBN = ['isbn', 'ISBN', 2, '978-…'], EDS = ['editors', 'Editors', 3, 'Rossi, Marco; Smith, J.'];
  const FIELDS = {
    article: [['journal', 'Journal', 2], ['journal_abbr', 'Abbreviation', 1, 'e.g. J. Neurosci.'], ['volume', 'Volume', 1], ['issue', 'Issue', 1], ['pages', 'Pages', 1], ['publisher', 'Publisher', 3], ...ID],
    preprint: [['journal', 'Server', 2, 'e.g. bioRxiv, arXiv'], ['arxiv_id', 'arXiv ID', 1], ...ID],
    conference: [['journal', 'Conference / proceedings', 2], ['journal_abbr', 'Abbreviation', 1, 'e.g. NeurIPS'], EDS, ['publisher', 'Publisher', 2], ['pages', 'Pages', 1], ISBN, ['volume', 'Volume', 1], ...ID],
    chapter: [['journal', 'Book title', 3], EDS, ['publisher', 'Publisher', 2], ['edition', 'Edition', 1, 'e.g. 2'], ISBN, ['pages', 'Pages', 1], ['volume', 'Volume', 1], ...ID],
    book: [['publisher', 'Publisher', 2], ['edition', 'Edition', 1, 'e.g. 2'], ISBN, ['pages', 'Number of pages', 1], ['journal', 'Series', 2], ['volume', 'Volume', 1], ...ID],
    thesis: [['publisher', 'University', 2], ['pages', 'Number of pages', 1], ...ID],
    report: [['publisher', 'Institution', 2], ['issue', 'Report number', 1], ['pages', 'Pages', 1], ...ID],
    dataset: [['publisher', 'Repository', 2, 'e.g. Zenodo, OSF'], ['edition', 'Version', 1], ...ID],
    webpage: [['journal', 'Website', 3], ['url', 'URL', 3], ['doi', 'DOI', 3, '10.xxxx/…']],
    other: [['journal', 'Source', 2], ['volume', 'Volume', 1], ['publisher', 'Publisher', 2], ['pages', 'Pages', 1], ISBN, ['issue', 'Number', 1], ...ID],
  };
  const NAMES = {journal: 'Journal / book / source', journal_abbr: 'Abbreviation', volume: 'Volume', issue: 'Issue', pages: 'Pages', publisher: 'Publisher', isbn: 'ISBN', edition: 'Edition', editors: 'Editors'};
  const input = p => ([f, name, span = 1, eg = '']) => `<label class="fld ${span > 1 ? 'span' + span : ''}"><span>${name}</span><input data-f="${f}" value="${esc(p[f] ?? '')}"${eg ? ` placeholder="${esc(eg)}"` : ''} autocomplete="off">${f === 'isbn' ? isbnNote(p.isbn) : ''}</label>`;
  // the details this type has; what is written in others is still shown, below, so nothing is hidden or lost when the type changes
  function fields(p) {
    const F = FIELDS[p.type] || FIELDS.other, has = new Set(F.map(x => x[0]));
    const more = Object.keys(NAMES).filter(f => !has.has(f) && String(p[f] || '').trim()).map(f => [f, NAMES[f], f === 'editors' ? 3 : 1]);
    return `<div class="grid3">${F.map(input(p)).join('')}</div>${more.length ? `<div class="fld en-more"><span>Other details <em>– saved, but not usual for this type</em></span></div><div class="grid3">${more.map(input(p)).join('')}</div>` : ''}`;
  }
  function isbnOk(v) {
    const d = String(v || '').replace(/[\s-]/g, '').toUpperCase();
    if (/^\d{9}[\dX]$/.test(d)) return [...d].reduce((s, c, i) => s + (10 - i) * (c === 'X' ? 10 : +c), 0) % 11 === 0;
    return /^97[89]\d{10}$/.test(d) && [...d].reduce((s, c, i) => s + c * (i % 2 ? 3 : 1), 0) % 10 === 0;
  }
  const isbnNote = v => `<small class="en-isbn"${!String(v || '').trim() || isbnOk(v) ? ' hidden' : ''}>Check the digits: this is not a valid ISBN</small>`;
  // the type was changed: its fields, with what is written now in the ones on the screen
  function retype(p, type) {
    const box = $('#en-fields'); if (!box) return;
    const now = {...p, type}; $$('[data-f]', box).forEach(x => { now[x.dataset.f] = x.value; });
    box.innerHTML = fields(now);
  }

  /* ---- names */
  const fold = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[.\s-]+/g, ' ').trim();
  let from = null, names = [];
  function known() {      // every name of the library, as written there, with how many papers
    const key = state.papers.map(p => p.authors); if (from && from.length === key.length && from.every((a, i) => a === key[i])) return names;
    const M = new Map(); from = key;
    for (const p of state.papers) for (const a of p.authors) {
      if (!a.family) continue; const given = a.given || '', k = given + '|' + a.family, x = M.get(k);
      if (x) x.n++; else M.set(k, {given, family: a.family, n: 1, g: fold(given), f: fold(a.family)});
    }
    return names = [...M.values()];
  }
  function matches(row, field) {
    const g = fold(row.querySelector('[data-au=given]').value), f = fold(row.querySelector('[data-au=family]').value), q = field === 'given' ? g : f, other = field === 'given' ? f : g;
    if (!q) return [];
    const others = new Set($$('#au-rows .au-row').filter(r => r !== row).map(r => fold(r.querySelector('[data-au=given]').value) + '|' + fold(r.querySelector('[data-au=family]').value)));
    const words = (t, s) => t.startsWith(s) || t.includes(' ' + s);
    const score = x => {
      const mine = field === 'given' ? x.g : x.f, its = field === 'given' ? x.f : x.g;
      if (other && !(words(its, other) || (field === 'family' && its && its[0] === other[0] && (its.length === 1 || other.length === 1)))) return 0;      // "M" and "Marco" may be the same person
      if (mine.startsWith(q)) return 3; if (words(mine, q)) return 2;
      return !other && (words(its, q) || `${x.g} ${x.f}`.startsWith(q) || `${x.f} ${x.g}`.startsWith(q)) ? 1 : 0;      // a surname typed in the box of the first name, or the whole name in one box
    };
    return known().map(x => [score(x), x]).filter(([s, x]) => s && !others.has(x.g + '|' + x.f) && !(x.g === g && x.f === f))
      .sort((a, b) => b[0] - a[0] || b[1].n - a[1].n || a[1].f.localeCompare(b[1].f) || b[1].g.length - a[1].g.length).slice(0, 7).map(x => x[1]);
  }
  let menu = null, list = [], at = -1, row = null;
  const close = () => { menu?.remove(); menu = null; list = []; at = -1; row?.querySelectorAll('[data-au]').forEach(x => x.removeAttribute('aria-expanded')); };
  function show(inp) {
    const r = inp.closest('.au-row'), L = matches(r, inp.dataset.au); close(); if (!L.length) return;
    row = r; list = L; menu = document.createElement('div'); menu.className = 'au-menu'; menu.setAttribute('role', 'listbox');
    menu.innerHTML = L.map((x, i) => `<div role="option" data-auk="${i}"><span>${esc(x.given)} <b>${esc(x.family)}</b></span><small>${x.n} paper${x.n === 1 ? '' : 's'}</small></div>`).join('');
    r.appendChild(menu); inp.setAttribute('aria-expanded', 'true');
  }
  function pick(i) {
    const x = list[i], r = row; if (!x) return; close();
    const g = r.querySelector('[data-au=given]'), f = r.querySelector('[data-au=family]'); g.value = x.given; f.value = x.family;
    f.dispatchEvent(new Event('change', {bubbles: true}));      // saved like a name that was typed
  }
  function bind(body) {
    body.addEventListener('input', e => {
      if (e.target.dataset.au) show(e.target);
      if (e.target.dataset.f === 'isbn') { const n = e.target.parentElement.querySelector('.en-isbn'); if (n && isbnOk(e.target.value)) n.hidden = true; }
    });
    body.addEventListener('focusout', e => { if (e.target.dataset.au) close(); if (e.target.dataset.f === 'isbn') { const n = e.target.parentElement.querySelector('.en-isbn'); if (n) n.hidden = !e.target.value.trim() || isbnOk(e.target.value); } });
    body.addEventListener('mousedown', e => { const o = e.target.closest('.au-menu'); if (!o) return; e.preventDefault(); const k = e.target.closest('[data-auk]'); if (k) pick(+k.dataset.auk); });
    body.addEventListener('keydown', e => {
      if (!menu || !e.target.dataset.au) return;
      if (e.key === 'ArrowDown' || e.key === 'ArrowUp') {
        e.preventDefault(); at = (at + (e.key === 'ArrowDown' ? 1 : at < 0 ? 0 : -1) + list.length) % list.length;
        [...menu.children].forEach((x, i) => { x.classList.toggle('on', i === at); x.setAttribute('aria-selected', i === at); }); menu.children[at].scrollIntoView({block: 'nearest'});
      } else if (e.key === 'Enter' && at >= 0) { e.preventDefault(); pick(at); }
      else if (e.key === 'Escape') { e.preventDefault(); e.stopPropagation(); close(); }
    });
  }

  /* ---- the library by author */
  // "M. Rossi" and "Marco Rossi" go together; two different full first names do not
  function people(papers, which) {      // which: 'first' or 'all' -> [{key, name, papers}]
    const fam = new Map();
    for (const p of papers) {
      const au = p.authors.filter(a => a.family), seen = new Set();
      for (const a of which === 'first' ? au.slice(0, 1) : au) {
        const f = fold(a.family), g = fold(a.given), k = f + '|' + g; if (seen.has(k)) continue; seen.add(k);
        const F = fam.get(f) || fam.set(f, new Map()).get(f), x = F.get(g) || F.set(g, {g, name: a, papers: new Set()}).get(g); x.papers.add(p);
      }
    }
    const out = [];
    for (const [f, F] of fam) {
      const full = [], ini = [];
      for (const x of [...F.values()].sort((a, b) => b.g.length - a.g.length)) {
        const first = x.g.split(' ')[0], short = first.length < 2 || (first.length === 2 && x.name.given.trim().split(/\s+/)[0].replace(/\W/g, '') === first.toUpperCase());      // "", "M", "JK"
        if (short) { ini.push(x); continue; }
        const same = full.find(y => y.first === first && (y.g.startsWith(x.g) || y.g.split(' ').slice(1).map(w => w[0]).join('').startsWith(x.g.split(' ').slice(1).map(w => w[0]).join(''))));
        if (same) x.papers.forEach(p => same.papers.add(p)); else full.push({...x, first, papers: new Set(x.papers)});
      }
      for (const x of ini) {      // initials join the full name they fit, if there is only one
        const c = x.g.replace(/ /g, ''), fit = full.filter(y => { const i = y.g.split(' ').map(w => w[0]).join(''); return c ? (y.first.length < 3 ? y.g.replace(/ /g, '') : i).startsWith(c) || c.startsWith(i) : false; });
        if (fit.length === 1) x.papers.forEach(p => fit[0].papers.add(p)); else full.push({...x, first: x.g, papers: new Set(x.papers)});
      }
      for (const x of full) out.push({key: `${f}|${x.g}`, name: x.name.given ? `${x.name.family}, ${x.name.given}` : x.name.family, papers: papers.filter(p => x.papers.has(p))});
    }
    return out.sort((a, b) => a.name.localeCompare(b.name, undefined, {sensitivity: 'base'}));
  }
  // editors are kept as "Surname, Name; Surname, Name"; other ways of writing a list are understood as for the authors
  const editors = v => (/;/.test(v) ? v.split(';').flatMap(x => x.includes(',') ? [{family: x.slice(0, x.indexOf(',')).trim(), given: x.slice(x.indexOf(',') + 1).trim()}] : parseAuthors(x)) : parseAuthors(v)).filter(a => a.family).map(a => a.given ? `${a.family}, ${a.given}` : a.family).join('; ');
  return {fields, retype, editors, bind, people, close};
})();
