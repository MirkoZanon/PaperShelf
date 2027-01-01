/* PaperShelf – formulas in the documents and in the notes, written in LaTeX between dollars: $E = mc^2$ in a line of text, $$…$$ on a line of its own (with \tag{1}
   for its number). They are drawn by KaTeX (static/vendor/katex), also without internet. In this file: what is a formula and what is only a price, the formula as HTML
   (Edit, Preview, PDF) and as MathML (Word: mathml.py makes Word's own equations from it), and the window where a formula is written. The same rules are in docexport.py (MATH_RE). */
'use strict';

const Maths = (() => {
  // a dollar followed by a space, or closing before a number, is money; so are plain words between two dollars ("$5 million and A$")
  const SRC = String.raw`\$\$(?!\s*\$)((?:\\[^\n\u0000-\u0003]|[^$\\\n\u0000-\u0003])+?)\$\$|(?<![\w\\$])\$(?![\s$])(?![^$\\\n]*?\p{L}{3,}\s+\p{L}{2,}[^$\\\n]*\$)((?:\\[^\n\u0000-\u0003]|[^$\\\n\u0000-\u0003])+?)(?<!\s)\$(?![\d$])`;
  const re = () => new RegExp(SRC, 'gu'), TAG = /\\tag\*?\s*\{([^{}]*)\}/, J = '\u2060', BOX = '▢';
  const make = m => ({f: m.index, t: m.index + m[0].length, raw: m[0], dsp: m[1] != null, tex: (m[1] ?? m[2]).trim()});
  // the formulas of a text, not the ones in code
  function find(text) {
    const out = []; let at = 0, code = false;
    for (const l of String(text || '').split('\n')) {
      if (/^\s*```/.test(l)) code = !code;
      else if (!code && l.includes('$')) for (const m of l.replace(/`[^`\n]+`/g, x => '\u0001'.repeat(x.length)).matchAll(re())) { const k = make(m); if (/^\s*\|/.test(l)) k.tex = k.tex.replace(/\\\|/g, '|'); out.push({...k, f: k.f + at, t: k.t + at}); }
      at += l.length + 1;
    }
    return out;
  }
  const tagOf = tex => (TAG.exec(tex)?.[1] || '').trim(), noTag = tex => tex.replace(TAG, '').trim();
  const idOf = tag => { const s = tag.toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, ''); return s ? 'eq-' + s : ''; };      // the place where "Eq. 1" goes (links.js)
  const ok = () => typeof katex !== 'undefined', OPT = {strict: 'ignore', trust: false, maxExpand: 300, maxSize: 60, errorColor: '#c0392b'}, memo = new Map();
  const keep = (key, f) => { let h = memo.get(key); if (h == null) { if (memo.size > 3000) memo.clear(); memo.set(key, h = f()); } return h; };
  const h = s => s.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
  function draw(tex, dsp) { return ok() ? katex.renderToString((dsp ? tex : noTag(tex)).replaceAll(BOX, '\\square '), {...OPT, displayMode: dsp, output: 'html', throwOnError: false}) : `<code>${h(tex)}</code>`; }
  // as HTML; box: with what the links and the search need around it
  const html = (tex, dsp) => keep((dsp ? 'D' : 'I') + tex, () => { const tag = dsp ? tagOf(tex) : ''; return `<span class="dx-math${dsp ? ' dsp' : ''}" role="math" aria-label="${h(tex)}"${tag ? ` data-tag="${h(tag)}"` : ''}>${draw(tex, dsp)}</span>`; });
  // as MathML, without the number ('': it can't be read)
  const mathml = (tex, dsp) => keep((dsp ? 'MD' : 'MI') + tex, () => {
    if (!ok()) return ''; try { return (/<math[\s\S]*<\/math>/.exec(katex.renderToString(noTag(tex), {...OPT, displayMode: dsp, output: 'mathml', throwOnError: true}))?.[0] || '').replace(/<annotation[\s\S]*?<\/annotation>/g, ''); } catch (e) { return ''; }
  });
  // in simple letters, for the outline and the contents: E=mc2
  const text = tex => keep('T' + tex, () => {
    const m = mathml(tex, false); if (!m) return tex; const t = document.createElement('template'); t.innerHTML = m;
    t.content.querySelectorAll('mfrac').forEach(f => f.firstElementChild?.after('/')); return t.content.textContent.replace(/[\u2061\u200b]/g, '').replace(/\s+/g, ' ').trim();
  });
  const plain = (s, to = k => text(k.tex)) => { if (!String(s).includes('$')) return s; let o = '', p = 0; for (const k of find(s)) { o += s.slice(p, k.f) + to(k); p = k.t; } return o + s.slice(p); };
  // what the Word export needs: {"$$" or "$" + the formula: its MathML}
  const all = s => Object.fromEntries(find(s).map(k => [(k.dsp ? '$$' : '$') + noTag(k.tex), mathml(k.tex, k.dsp)]).filter(x => x[1]));
  let cssT = null;      // the style with its fonts, for the page of the PDF
  const css = () => cssT || (cssT = fetch(document.querySelector('link[href*="katex.css"]')?.href || '/static/vendor/katex/katex.css').then(r => { if (!r.ok) throw new Error(); return r.text(); }).catch(() => { cssT = null; return ''; }));
  // formulas as other programs write them (LaTeX, ChatGPT, Jupyter): \(…\), \[…\], $$ on more lines, \begin{equation}
  const one = s => s.replace(/(?<!\\)%[^\n]*/g, '').replace(/\s*\n\s*/g, ' ').trim(), line = s => `\n$$${one(s)}$$\n`;
  function norm(s) {
    if (!/\\[([]|\$\$|\\begin\{/.test(s)) return s;
    return s.replace(/\$\$([^$]*?\n[^$]*?)\$\$/g, (_, x) => line(x)).replace(/\\\[([\s\S]+?)\\\]/g, (_, x) => line(x)).replace(/\\\(([^\n]+?)\\\)/g, (_, x) => `$${one(x)}$`)
      .replace(/(\$\$?[^$]*?)?\\begin\{(equation|align|gather|multline)\*?\}([\s\S]+?)\\end\{\2\*?\}/g, (m, pre, k, x) => { if (pre) return m; x = x.replace(/\\label\{[^}]*\}|\\nonumber|\\notag/g, ''); return line(k === 'equation' ? x : `\\begin{${k === 'align' ? 'aligned' : 'gathered'}}${x}\\end{${k === 'align' ? 'aligned' : 'gathered'}}`); })
      .replace(/\n{3,}/g, '\n\n').replace(/^\n+(?=\$\$)|(?<=\$\$)\n+$/g, '');
  }
  // the formula with its dollars, always read back as one
  function write(tex, dsp, tag = '') {
    tex = noTag(one(String(tex).replaceAll(J, ''))).replace(/(\\[\s\S])|\$/g, (_, e) => e || '').trim(); const end = /\\+$/.exec(tex)?.[0].length || 0; if (end % 2) tex = tex.slice(0, -1).trim(); if (!tex) return '';
    if (dsp) return `$$${tex}${tag ? ` \\tag{${tag}}` : ''}$$`; const s = `$${tex}$`, k = find(s); return k.length === 1 && k[0].raw === s ? s : `$\\relax ${tex}$`;
  }

  /* ------------------------------------------------------------- the window. In a button: what it shows (if not the same), and what it writes: ▢ is a place to fill */
  const B = BOX, G = [
    ['Basics', [`\\frac{${B}}{${B}}`, `${B}^{${B}}`, `${B}_{${B}}`, `${B}_{${B}}^{${B}}`, `\\sqrt{${B}}`, `\\sqrt[${B}]{${B}}`, `\\left(${B}\\right)`, `\\left[${B}\\right]`, `\\left\\{${B}\\right\\}`, `\\left|${B}\\right|`, `\\sum_{${B}}^{${B}} ${B}`, `\\prod_{${B}}^{${B}} ${B}`, `\\int_{${B}}^{${B}} ${B}\\,d${B}`, `\\int ${B}\\,d${B}`, `\\lim_{${B} \\to ${B}} ${B}`, `\\frac{d${B}}{d${B}}`, `\\frac{\\partial ${B}}{\\partial ${B}}`, `\\binom{${B}}{${B}}`]],
    ['Greek', 'alpha beta gamma delta epsilon varepsilon zeta eta theta vartheta iota kappa lambda mu nu xi pi rho sigma tau upsilon phi varphi chi psi omega Gamma Delta Theta Lambda Xi Pi Sigma Upsilon Phi Psi Omega'.split(' ').map(x => `\\${x} `)],
    ['Symbols', ['\\pm ', '\\times ', '\\cdot ', '\\div ', '\\neq ', '\\approx ', '\\sim ', '\\propto ', '\\equiv ', '\\leq ', '\\geq ', '\\ll ', '\\gg ', '\\infty ', '\\partial ', '\\nabla ', '\\to ', '\\leftarrow ', '\\Rightarrow ', '\\leftrightarrow ', '\\rightleftharpoons ', '\\in ', '\\notin ', '\\subset ', '\\cup ', '\\cap ', '\\emptyset ', '\\forall ', '\\exists ', '\\mid ', '\\parallel ', '\\perp ', '\\langle ', '\\rangle ', '^\\circ ', '\\ldots ', '\\hbar ', '\\ell ', '\\mathbb{R}', '\\mathbb{E}', '\\mathcal{N}', '\\mathcal{L}']],
    ['Letters and functions', [`\\hat{${B}}`, `\\bar{${B}}`, `\\tilde{${B}}`, `\\vec{${B}}`, `\\dot{${B}}`, `\\ddot{${B}}`, `\\overline{${B}}`, `\\mathbf{${B}}`, `\\mathrm{${B}}`, [`\\text{text}`, `\\text{${B}}`], '\\sin ', '\\cos ', '\\tan ', '\\log ', '\\ln ', '\\exp ', '\\min ', '\\max ', [`\\operatorname{Var}`, `\\operatorname{${B}}`]]],
    ['Matrices and systems', [`\\begin{pmatrix} ${B} & ${B} \\\\ ${B} & ${B} \\end{pmatrix}`, `\\begin{bmatrix} ${B} & ${B} & ${B} \\\\ ${B} & ${B} & ${B} \\\\ ${B} & ${B} & ${B} \\end{bmatrix}`, `\\begin{pmatrix} ${B} \\\\ ${B} \\end{pmatrix}`, `\\begin{cases} ${B} & \\text{if } ${B} \\\\ ${B} & \\text{otherwise} \\end{cases}`, `\\begin{aligned} ${B} &= ${B} \\\\ ${B} &= ${B} \\end{aligned}`]],
    ['Examples', ['\\bar{x} \\pm \\frac{s}{\\sqrt{n}}', 'y_i = \\beta_0 + \\beta_1 x_i + \\varepsilon_i', 't = \\frac{\\bar{x}_1 - \\bar{x}_2}{\\sqrt{\\frac{s_1^2}{n_1} + \\frac{s_2^2}{n_2}}}', 'P(A \\mid B) = \\frac{P(B \\mid A)\\,P(A)}{P(B)}', 'f(x) = \\frac{1}{\\sigma\\sqrt{2\\pi}}\\, e^{-\\frac{(x-\\mu)^2}{2\\sigma^2}}', 'r = \\frac{\\sum_i (x_i-\\bar{x})(y_i-\\bar{y})}{\\sqrt{\\sum_i (x_i-\\bar{x})^2 \\sum_i (y_i-\\bar{y})^2}}', 'd\' = z(H) - z(FA)', 'v = \\frac{V_{\\max}\\,[S]}{K_m + [S]}']]];
  const WHY = [[/Expected '\}'|Unexpected end of input|Expected group|Expected 'EOF', got '\}'/, 'A brace { or } has no other half, or something is missing after the last command.'], [/Undefined control sequence: ?(\S+)/, m => `${m[1]} is not a command that PaperShelf knows.`], [/Double (super|sub)script/, 'Two exponents or two indices one after the other: put the first part between braces {…}.'], [/\\left|\\right/, 'Each \\left needs its \\right.'], [/environment/i, 'Check \\begin{…} and \\end{…}: they need the same name.']];
  const why = e => { const s = String(e.message || e).replace(/^KaTeX parse error: /, ''); for (const [r, t] of WHY) { const m = r.exec(s); if (m) return typeof t === 'function' ? t(m) : t; } return 'This formula can’t be read yet.'; };
  /* o: {tex, dsp, was: it is a change, line: it can be on a line of its own, next: the next free number, used: the numbers of the others, save(source), del()} */
  function edit(o) {
    const tag0 = tagOf(o.tex || ''), src0 = noTag(o.tex || ''); let dsp = !!o.dsp && o.line, tab = 0;
    const m = modal(`<h3>${o.was ? 'Change the formula' : 'Formula'}</h3><div class="mx-view" id="mx-v" aria-live="polite"></div><p class="small dx-rwarn" id="mx-e" hidden></p>
      <textarea class="input mx-t" id="mx-t" rows="3" maxlength="4000" spellcheck="false" autocapitalize="off" autocomplete="off" autocorrect="off" aria-label="Formula in LaTeX" placeholder="Use the buttons, or write in LaTeX:  \\frac{a}{b},  x^2,  \\alpha">${esc(src0)}</textarea>
      <div class="mx-tabs" role="tablist">${G.map(([n], i) => `<button role="tab" data-g="${i}">${n}</button>`).join('')}</div><div class="mx-g" id="mx-g"></div>
      <div class="mx-o">${o.line ? '<label><input type="radio" name="mx-d" value="0"> In the text</label><label><input type="radio" name="mx-d" value="1"> On its own line</label><label class="n" title="The number at its right. “Eq. 1” or “Equation (1)” in the text become links to it"><input type="checkbox" id="mx-n"> Number</label><input class="input" id="mx-nv" maxlength="12" aria-label="Number of the formula">' : ''}</div>
      <div class="modal-actions">${o.was ? '<button class="btn danger" id="mx-x">Delete</button><span class="grow"></span>' : ''}<button class="btn" id="mx-c">Cancel</button><button class="btn primary" id="mx-ok">${o.was ? 'Change' : 'Insert'}</button></div>`, {nofocus: true});
    m.el.firstElementChild.classList.add('mx'); const e = id => $('#mx-' + id, m.el), T = e('t'), first = T.value; m.guard = () => T.value === first;      // a click outside never loses what was written
    const num = () => o.line && dsp && e('n').checked ? e('nv').value.replace(/[(){}\\$\s]/g, '') : '';
    const paint = () => {
      const s = one(T.value); let bad = ''; if (s) try { katex.renderToString(noTag(s).replaceAll(B, '\\square '), {...OPT, displayMode: dsp, output: 'html', throwOnError: true}); } catch (x) { bad = why(x); }
      if (!bad || !s) e('v').innerHTML = s ? draw(noTag(s) + (num() ? ` \\tag{${num()}}` : ''), dsp) : '<span class="muted small">The formula appears here while you write it</span>'; e('v').classList.toggle('old', !!bad);
      const twice = num() && (o.used || []).includes(num()) ? `(${num()}) is already the number of another formula.` : ''; e('e').textContent = bad || twice; e('e').hidden = !(bad || twice); return bad;
    };
    const mode = () => { if (!o.line) return; $$('input[name=mx-d]', m.el).forEach(x => { x.checked = x.value === (dsp ? '1' : '0'); }); e('n').disabled = !dsp; e('nv').hidden = !(dsp && e('n').checked); };
    const group = i => { tab = i; $$('[data-g]', m.el).forEach((b, k) => { b.classList.toggle('on', k === i); b.setAttribute('aria-selected', k === i); }); e('g').className = 'mx-g g' + i; e('g').innerHTML = G[i][1].map((x, k) => { const [show, put] = Array.isArray(x) ? x : [x, x]; return `<button data-k="${k}" title="${h(put.trim())}" aria-label="${h(put.trim())}">${draw(show, false)}</button>`; }).join(''); };
    const next = from => { const p = T.value.indexOf(B, from); if (p < 0) return false; T.setSelectionRange(p, p + 1); return true; };
    const put = s => { const a = T.selectionStart, z = T.selectionEnd, sel = T.value.slice(a, z); if (sel && sel !== B) s = s.replace(B, () => sel); if (/\\[a-z]+$/i.test(T.value.slice(0, a)) && /^[a-z]/i.test(s)) s = ' ' + s; T.focus(); T.setRangeText(s, a, z, 'end'); next(a); paint(); };
    const save = () => {
      const bad = paint(); if (!one(T.value)) { T.focus(); return; } if (bad) { T.focus(); return; }
      if (T.value.includes(B)) { e('e').textContent = 'Fill the empty boxes ▢, or delete them.'; e('e').hidden = false; T.focus(); next(0); return; }
      if (num() && (o.used || []).includes(num())) { e('nv').focus(); return; } const s = write(T.value, dsp, num()); m.close(true); if (s) o.save(s, dsp);
    };
    if (o.line) { e('n').checked = !!tag0; e('nv').value = tag0 || o.next || '1'; }
    group(0); mode(); paint();
    m.el.addEventListener('mousedown', ev => { if (ev.target.closest('.mx-g button, .mx-tabs button')) ev.preventDefault(); });
    m.el.addEventListener('click', ev => { const b = ev.target.closest('button'); if (!b) return; if (b.dataset.g) group(+b.dataset.g); else if (b.dataset.k) { const x = G[tab][1][+b.dataset.k]; put(Array.isArray(x) ? x[1] : x); } else if (b.id === 'mx-c') m.close(true); else if (b.id === 'mx-ok') save(); else if (b.id === 'mx-x') { m.close(true); o.del(); } });
    m.el.addEventListener('change', ev => { if (ev.target.name === 'mx-d') dsp = ev.target.value === '1'; mode(); paint(); });
    m.el.addEventListener('input', () => {      // pasted with its dollars or its \[ \]
      const s = T.value.trim(), x = /^\$\$([\s\S]+)\$\$$|^\\\[([\s\S]+)\\\]$|^\$([^$]+)\$$|^\\\(([\s\S]+)\\\)$/.exec(s); if (x) { T.value = (x[1] ?? x[2] ?? x[3] ?? x[4]).trim(); if ((x[1] || x[2]) && o.line) { dsp = true; mode(); } } paint();
    });
    m.el.addEventListener('keydown', ev => {
      if (ev.isComposing) return; if (ev.key === 'Escape') { ev.preventDefault(); ev.stopPropagation(); m.close(true); }
      else if (ev.key === 'Enter' && !ev.shiftKey && ev.target.matches('textarea, input')) { ev.preventDefault(); save(); }
      else if (ev.key === 'Tab' && ev.target === T && !ev.shiftKey && T.value.includes(B)) { ev.preventDefault(); next(T.selectionEnd) || next(0); }
    });
    m.onclose = () => o.done?.(); T.focus(); if (!next(0)) T.setSelectionRange(T.value.length, T.value.length);
  }
  // the look around the formulas, also on the pages of the PDF
  const CSS = `.dx-math{text-indent:0;font-style:normal;font-weight:normal} .dx-math .katex{font-size:1.1em} .dx-math.dsp{display:block;margin:.75em 0;break-inside:avoid;white-space:normal} p>.dx-math.dsp:only-child{margin:.2em 0} .dx-math.dsp .katex-display{margin:0} .dx-math.dsp .katex-display>.katex{white-space:normal} .dx-math.dsp[data-tag] .katex-html{padding:0 3em;box-sizing:border-box}`;
  if (typeof document !== 'undefined') { const st = document.createElement('style'); st.textContent = CSS; document.head.appendChild(st); }
  return {SRC, J, make, find, html, mathml, text, plain, all, css, norm, write, tagOf, noTag, idOf, edit, CSS};
})();
