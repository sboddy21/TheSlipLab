// NBA track record. Data: /data/nba_results_page.json, built by
// scripts/nba/build_nba_results_page.mjs from the graded results.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import { $, el, getJson, setNotice, loadProblem } from './board.js';

export const STAT_NAMES = { points: 'Points', rebounds: 'Rebounds', assists: 'Assists', threes: 'Threes' };
export const PAGE_SIZE = 40;
export const LINE_MINIMUM = 30;   // graded games with a saved line before comparing
const fixed = (v, d = 1) => (v == null ? '—' : Number(v).toFixed(d));
const pctText = v => (v == null ? '—' : `${Math.round(v * 100)}%`);
const dayLabel = iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });

export function leanText(bias) {
  if (bias == null) return '—';
  if (Math.abs(bias) < 0.05) return 'on target';
  return `${Math.abs(bias).toFixed(1)} ${bias > 0 ? 'high' : 'low'}`;
}

// Recent graded rows for one stat, filtered by day and search, biggest stat lines first.
export function recentRows(page, { stat = 'points', day = 'all', query = '' } = {}) {
  const q = query.trim().toLowerCase();
  return (page?.recent || [])
    .filter(row => (day === 'all' || row.date === day) && (!q || row.player.toLowerCase().includes(q) || String(row.team).toLowerCase() === q || String(row.opponent).toLowerCase() === q))
    .map(row => { const [projection, line, actual] = row.stats[stat]; return { ...row, projection, line, actual, miss: Math.abs(projection - actual) }; });
}

// "Current method vs previous": the current method's graded record when it has
// one, otherwise its test on held-out games.
export function methodView(page, stat = 'points') {
  const current = page?.currentModel?.version;
  const live = current ? page.byModel?.[current]?.[stat] : null;
  const previous = page?.byModel?.previous?.[stat];
  const test = page?.currentModel?.heldOut?.[stat];
  return {
    liveSamples: live?.samples || 0,
    rows: [
      live?.samples ? ['Current method, graded', live.samples, live.typicalMiss] : null,
      test ? ['Current method, test on unseen games', page.currentModel.testedOn.playerGames, Math.round(test.newModelMae * 100) / 100] : null,
      previous?.samples ? ['Previous method, graded', previous.samples, previous.typicalMiss] : null,
      test ? ["Each player's season average (same test)", page.currentModel.testedOn.playerGames, Math.round(test.seasonAverageMae * 100) / 100] : null
    ].filter(Boolean)
  };
}

// --------------------------------------------------------------- rendering

const state = { page: null, stat: 'points', day: 'all', query: '', showAll: false, loading: false };
const smallTable = (head, rows) => el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
  el('thead', {}, el('tr', {}, head.map((h, i) => el('th', { scope: 'col', class: i ? 'tsl-cell-num' : null, text: h })))),
  el('tbody', {}, rows.map(r => el('tr', {}, r.map((c, i) => (i ? el('td', { class: 'tsl-cell-num', text: String(c) }) : el('th', { scope: 'row', text: c }))))))
]));

function render() {
  const page = state.page;
  if (!page) return;
  $('content').hidden = false;
  $('updatedBadge').textContent = page.gradedThrough ? `Graded through ${dayLabel(page.gradedThrough)}` : 'No graded games yet';
  const c = page.counts;
  $('overallMeta').textContent = `${c.graded.toLocaleString()} player-games, each projection saved before tip-off and compared with the final box score.`;
  $('overallRows').replaceChildren(...Object.entries(STAT_NAMES).map(([key, name]) => {
    const s = page.overall[key];
    return el('tr', {}, [el('th', { scope: 'row', text: name }), ...[s.samples.toLocaleString(), fixed(s.typicalMiss, 2), pctText(s.close), leanText(s.bias)].map(t => el('td', { class: 'tsl-cell-num', text: t }))]);
  }));

  const method = methodView(page, state.stat);
  $('methodBody').replaceChildren(
    smallTable([`${STAT_NAMES[state.stat]}`, 'Games', 'Typical miss'], method.rows.map(([label, n, miss]) => [label, n.toLocaleString(), fixed(miss, 2)])),
    el('p', { class: 'tsl-fine', text: method.liveSamples >= 150
      ? 'The current method has enough graded games to stand on its own record.'
      : `The current method (a season scoring rate times expected minutes) started on December 21. Until it has 150 graded games, its test on games its tuning never saw is shown${method.liveSamples ? ` alongside its first ${method.liveSamples} graded games` : ''}.` })
  );

  const vs = page.overall[state.stat].vsLine;
  $('lineBody').replaceChildren(...(vs?.samples >= LINE_MINIMUM ? [
    smallTable([STAT_NAMES[state.stat], 'Games', 'Typical miss'], [['Projection', vs.samples.toLocaleString(), fixed(vs.projectionMiss, 2)], ['Sportsbook line', vs.samples.toLocaleString(), fixed(vs.lineMiss, 2)]]),
    el('p', { class: 'tsl-fine', text: `Graded games that had a sportsbook line saved before tip-off (the middle line across books, via PropLine). ${vs.samples < 500 ? 'Still a small sample: lines are saved with every projection starting December 21.' : ''}` })
  ] : [el('p', { class: 'tsl-text', text: `${vs?.samples ? `Only ${vs.samples} graded ${vs.samples === 1 ? 'game has' : 'games have'} a saved line so far.` : 'No graded games with a saved line yet.'} Lines are saved with every projection starting December 21, and the comparison appears once ${LINE_MINIMUM} games are graded.` })]));

  for (const b of document.querySelectorAll('[data-stat]')) b.setAttribute('aria-pressed', String(b.dataset.stat === state.stat));
  const days = [...new Set(page.recent.map(r => r.date))];
  if (state.day !== 'all' && !days.includes(state.day)) state.day = 'all';
  $('dayFilter').replaceChildren(el('option', { value: 'all', text: `Last ${days.length} days` }), ...days.map(d => el('option', { value: d, text: dayLabel(d) })));
  $('dayFilter').value = state.day;
  const rows = recentRows(page, state);
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  $('recentList').replaceChildren(...(rows.length ? [
    el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
      el('thead', {}, el('tr', {}, ['Player', 'Proj', 'Line', 'Actual', 'Miss'].map((h, i) => el('th', { scope: 'col', class: i ? 'tsl-cell-num' : null, text: h })))),
      el('tbody', {}, shown.map(r => el('tr', {}, [
        el('th', { scope: 'row' }, [r.player, el('br'), el('span', { class: 'tsl-meta', text: `${r.team} vs ${r.opponent} · ${dayLabel(r.date)}${r.model === 'previous' ? ' · previous method' : ''}` })]),
        el('td', { class: 'tsl-cell-num', text: fixed(r.projection) }), el('td', { class: 'tsl-cell-num', text: fixed(r.line) }),
        el('td', { class: 'tsl-cell-num', text: String(r.actual) }), el('td', { class: 'tsl-cell-num', text: fixed(r.miss) })
      ])))
    ])),
    !state.showAll && rows.length > PAGE_SIZE ? el('button', { class: 'tsl-btn', type: 'button', id: 'showAll', text: `Show all ${rows.length}` }) : null
  ] : [el('p', { class: 'tsl-meta', text: 'No graded projections match.' })]));

  $('dayRows').replaceChildren(...page.days.slice(0, 30).map(d => el('tr', {}, [
    el('th', { scope: 'row', text: dayLabel(d.date) }), el('td', { class: 'tsl-cell-num', text: String(d.graded) }),
    ...Object.keys(STAT_NAMES).map(k => el('td', { class: 'tsl-cell-num', text: fixed(d.miss[k], 2) }))
  ])));
  $('countsNote').textContent = `Players who didn't play (${c.didNotPlay.toLocaleString()}) are not graded, the same way a sportsbook voids the prop. ${c.pending.toLocaleString()} projections are waiting for a confirmed box score, and ${c.excluded.toLocaleString()} incomplete snapshots are left out.`;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('nba_results_page.json');
    $('skeleton').hidden = true;
    render();
  } catch (error) {
    $('skeleton').hidden = true;
    setNotice(loadProblem(error, { page: '/nba-results.html', sportName: 'NBA' }));
  } finally { state.loading = false; }
}

function start() {
  for (const b of document.querySelectorAll('[data-stat]')) b.addEventListener('click', () => { state.stat = b.dataset.stat; state.showAll = false; render(); });
  $('dayFilter').addEventListener('change', e => { state.day = e.target.value; state.showAll = false; render(); });
  $('search').addEventListener('input', e => { state.query = e.target.value; render(); });
  $('recentList').addEventListener('click', e => { if (e.target.id === 'showAll') { state.showAll = true; render(); } });
  $('refresh').addEventListener('click', load);
  load();
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nba-results') start();
