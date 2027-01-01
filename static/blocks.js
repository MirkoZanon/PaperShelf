/* PaperShelf – tables ready to fill in for a proposal: work packages, deliverables, milestones, risks, people, budget, time plan. Each one is an ordinary table of the document
   (merged cells and totals are those of notes.js), so everything in it can be changed afterwards. docs.js: blocksDialog. */
'use strict';

const Blocks = (() => {
  const row = c => '| ' + c.join(' | ') + ' |', L = '{<}';
  // cols: [name, width in hundredths of the text, alignment]
  const table = (cols, rows) => [row(cols.map(c => c[0])), '|' + cols.map(c => Notes.tblDash(c[1], c[2] || 'left')).join('|') + '|', ...rows.map(row)].join('\n');
  const many = (n, f) => Array.from({length: n}, (_, i) => f(i));
  // o: {wp: how many work packages, months, years, people: how many partners, over: indirect costs in %}
  const KINDS = [
    ['gantt', 'Time plan (Gantt)', 'Work packages along the months, with the milestones', 'Time plan'],
    ['wps', 'List of work packages', 'Title, lead, person-months, start and end', 'List of work packages'],
    ['wp', 'Work package description', 'One table for each: objectives, tasks, deliverables', 'Work package description'],
    ['deliv', 'Deliverables', 'Number, title, type, dissemination level, month', 'List of deliverables'],
    ['miles', 'Milestones', 'Number, name, work packages, month, how it is verified', 'List of milestones'],
    ['risks', 'Risks', 'What could go wrong, how likely and how bad, what you would do', 'Critical risks and mitigation measures'],
    ['effort', 'Person-months', 'Partners and work packages, with the totals', 'Summary of staff effort (person-months)'],
    ['budget', 'Budget', 'Costs by category and year, indirect costs and totals', 'Budget (€)']];
  const span = (i, n, months) => { const a = Math.floor(i * months / (n + 1)), b = Math.min(months, a + Math.ceil(2 * months / (n + 1))); return [a + 1, b]; };      // an example of when a work package begins and ends
  function make(kind, o) {
    const W = many(o.wp, i => i + 1), M = o.months;
    if (kind === 'gantt') {
      const step = M <= 12 ? 1 : M <= 36 ? 3 : M <= 72 ? 6 : 12, n = Math.ceil(M / step), w = Math.max(5, Math.min(12, Math.floor(76 / n))), first = Math.min(40, 100 - n * w);
      const head = many(n, k => `${k + 1}`), bar = (a, b) => many(n, k => k * step + 1 <= b && (k + 1) * step >= a ? '{blue}■{/}' : '');
      return table([[step === 1 ? 'Month' : step === 3 ? 'Quarter' : step === 6 ? 'Half-year' : 'Year', first], ...head.map(h => [h, w, 'center'])], [...W.map(i => [`WP${i} Title`, ...bar(...span(i - 1, o.wp, M))]), ['Milestones', ...many(n, k => k === Math.floor(n / 2) - 1 || k === n - 1 ? '◆' : '')]]);
    }
    if (kind === 'wps') return table([['No.', 10], ['Work package', 38], ['Lead', 14], ['Person-months', 14, 'right'], ['Start', 12, 'right'], ['End', 12, 'right']], [...W.map(i => { const [a, b] = span(i - 1, o.wp, M); return [`WP${i}`, '', '', '0', `M${a}`, `M${b}`]; }), ['', '**Total**', '', '{=sum}', '', '']]);
    if (kind === 'wp') return W.map(i => { const [a, b] = span(i - 1, o.wp, M), full = t => [t, L, L, L]; return table([[`WP${i}. Title`, 20], [L, 38], [L, 22], [L, 20]], [['**Lead**', '', '**Months**', `M${a}–M${b}`], ['**Participants**', '', '**Person-months**', '0'], full('**Objectives**<br>'), full(`**Tasks**<br>T${i}.1 <br>T${i}.2 `), full(`**Deliverables**<br>D${i}.1  (M${b})`)]); });
    if (kind === 'deliv') return table([['No.', 10], ['Deliverable', 25], ['WP', 10], ['Lead', 10], ['Type', 11], ['Dissemination', 22], ['Month', 12, 'right']], W.map(i => [`D${i}.1`, '', `WP${i}`, '', 'Report', 'Public', `M${span(i - 1, o.wp, M)[1]}`]));
    if (kind === 'miles') return table([['No.', 10], ['Milestone', 30], ['WPs', 12], ['Month', 12, 'right'], ['Means of verification', 36]], many(Math.max(2, Math.ceil(o.wp / 2)), i => [`M${i + 1}`, '', `WP${Math.min(o.wp, i * 2 + 1)}`, `M${Math.round((i + 1) * M / Math.max(2, Math.ceil(o.wp / 2)))}`, '']));
    if (kind === 'risks') return table([['Risk', 29], ['WPs', 10], ['Likelihood', 18], ['Severity', 14], ['Mitigation', 29]], many(4, () => ['', '', 'Low', 'Medium', '']));
    if (kind === 'effort') { const few = o.wp < 8, w = Math.max(5, Math.min(12, Math.floor((few ? 64 : 72) / o.wp))); return table([[few ? 'Partner' : 'Partner / WP', Math.min(34, 90 - w * o.wp)], ...W.map(i => [few ? `WP${i}` : `${i}`, w, 'right']), ['Total', 10, 'right']], [...many(o.people, k => [`Partner ${k + 1}`, ...W.map(() => '0'), '{=row}']), ['**Total**', ...W.map(() => '{=sum}'), '{=sum}']]); }
    if (kind === 'budget') {
      const w = Math.max(8, Math.min(16, Math.floor(72 / (o.years + 1)))), Y = many(o.years, i => i + 1), line = t => [t, ...Y.map(() => '0'), '{=row}'], one = (t, f) => [t, ...Y.map(() => f), f === '{=sum}' ? f : '{=row}'];
      return table([['Category', Math.min(40, 100 - w * (o.years + 1))], ...Y.map(i => [`${o.years > 5 ? 'Y' : 'Year '}${i}`, w, 'right']), ['Total', w, 'right']], [...['Personnel', 'Equipment', 'Travel', 'Consumables', 'Other direct costs'].map(line), ...(o.over ? [one(`Indirect costs (${o.over}%)`, `{=${o.over}%}`)] : []), one('**Total**', '{=sum}')]);
    }
    return '';
  }
  return {KINDS, make};
})();
