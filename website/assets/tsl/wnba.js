// WNBA page. Data: /data/wnba_page.json (built by scripts/wnba/build_wnba_page.mjs
// from the WNBA refresh and the PropLine lines), /data/quality_report.json.
// Same layout as the NBA page.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { half } from '../../lib/player-number.mjs';
import { $, el, timeET, getJson, setNotice, paintHeader, loadProblem, easternDate } from './board.js';

// The WNBA refresh is scheduled every 15 minutes in season, but GitHub often
// runs it about every two hours; projections only move with injury news.
export const PROJECTIONS_MAX_AGE_MS = 3 * 60 * 60_000;
export const LINES_MAX_AGE_MS = 30 * 60_000;
export const GAP_SHARE = 0.25;                       // projection this far from the line gets flagged
export const PAGE_SIZE = 25;
export const STATS = { points: 'Points', rebounds: 'Rebounds', assists: 'Assists', threes: 'Threes' };

// The page is current when today's projections were refreshed recently.
export function boardIsCurrent(page, now) {
  const age = now - Date.parse(page?.projectionsAt);
  return page?.sport === 'WNBA' && page.date === easternDate(now) && age >= -60_000 && age <= PROJECTIONS_MAX_AGE_MS;
}
export const linesAreCurrent = (page, now) => now - Date.parse(page?.linesAt) <= LINES_MAX_AGE_MS;
export const reviewState = (report, now) => shared.reviewState(report, now, 'WNBA');

// ESPN marks games pre / in / post.
export function gameState(game, now) {
  if (game.state === 'post' || game.state === 'in') return game.state;
  return Date.parse(game.start) > now ? 'pre' : 'in';
}

// A projection far from the betting line usually means news the model hasn't
// caught (injury, rest, role change). Flag it rather than present it as value.
export function lineGap(stat) {
  if (stat?.line == null || stat.projection == null) return null;
  const gap = stat.projection - stat.line;
  return Math.abs(gap) >= Math.max(1, GAP_SHARE * stat.line) ? gap : null;
}

export function rankPlayers(page, { stat = 'points', gameId = 'all', query = '', now, showLines = true }) {
  const games = new Map((page?.games || []).map(game => [game.id, game]));
  const teams = new Set((page?.games || []).flatMap(game => [game.away.abbreviation, game.home.abbreviation]).map(team => String(team).toLowerCase()));
  const needle = query.trim().toLowerCase();
  const matches = player => (teams.has(needle) ? player.team.toLowerCase() === needle : player.name.toLowerCase().includes(needle));
  return (page?.players || []).filter(player => {
    const game = games.get(player.gameId);
    return game && gameState(game, now) === 'pre' && player.stats[stat]
      && (gameId === 'all' || player.gameId === gameId) && (!needle || matches(player));
  }).map(player => {
    const value = player.stats[stat];
    const line = showLines ? value.line : null;
    return { ...player, value: { ...value, line }, gap: lineGap({ ...value, line }) };
  }).sort((a, b) => b.value.projection - a.value.projection || a.name.localeCompare(b.name));
}

export function accuracyView(page) {
  return (page?.accuracy || []).map(row => ({ label: row.stat, value: `misses by ${row.typicalMiss}`, compared: row.compared }));
}

// Plain comparison with the simplest alternative, the season average.
export function accuracyNote(page) {
  const rows = page?.accuracy || [];
  if (!rows.length) return '';
  const points = rows.find(row => row.stat === 'Points')?.compared;
  const voided = page.voided ? ` ${page.voided.toLocaleString()} projections for players who didn't play were voided, not graded.` : '';
  const vs = points ? ` On the same ${points.games.toLocaleString()} games, simply using each player's season average missed points by ${points.seasonAverage.toFixed(2)} (projections: ${points.model.toFixed(2)}), so the projections are only slightly closer than that.` : '';
  return `Typical miss on ${rows[0].samples.toLocaleString()} graded player-games, using projections saved before tip-off.${voided}${vs}`;
}

// --------------------------------------------------------------- rendering

const fixed = value => half(value);
const state = { page: null, report: null, stat: 'points', gameId: 'all', query: '', showAll: false, loading: false };

function table(rows) {
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  const head = ['Proj', 'Line', 'L5', 'Avg'];
  return el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Player' }), ...head.map(label => el('th', { scope: 'col', class: 'tsl-cell-num', text: label }))])),
    el('tbody', {}, shown.map(p => el('tr', {}, [
      el('th', { scope: 'row' }, [
        p.name, el('br'),
        el('span', { class: 'tsl-meta', text: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${timeET(p.start)}` }),
        p.injury ? [el('br'), el('span', { class: 'tsl-badge tsl-badge--warn', text: p.injury })] : null,
        p.gap != null ? [el('br'), el('span', { class: 'tsl-badge', text: `${half(Math.abs(p.gap))} ${p.gap > 0 ? 'over' : 'under'} line · check news` })] : null
      ].flat()),
      el('td', { class: 'tsl-cell-num', text: fixed(p.value.projection) }),
      el('td', { class: 'tsl-cell-num', text: fixed(p.value.line) }),
      el('td', { class: 'tsl-cell-num', text: fixed(p.value.last5) }),
      el('td', { class: 'tsl-cell-num', text: fixed(p.value.season) })
    ])))
  ]));
}

const empty = (title, text) => el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: title }), el('p', { class: 'tsl-meta', text })]);

function render() {
  const now = Date.now();
  const page = state.page;
  if (!page) return;
  const current = boardIsCurrent(page, now);
  setNotice(paintHeader({ ...page, generatedAt: page.projectionsAt }, state.report, { now, current, sport: 'WNBA', hiddenWhenStale: 'Projections' }));
  for (const button of document.querySelectorAll('[data-stat]')) button.setAttribute('aria-pressed', String(button.dataset.stat === state.stat));
  $('playerControls').hidden = !current;

  const upcoming = (page.games || []).filter(game => gameState(game, now) === 'pre');
  if (state.gameId !== 'all' && !upcoming.some(game => game.id === state.gameId)) state.gameId = 'all';
  $('gameFilter').replaceChildren(el('option', { value: 'all', text: `All upcoming games (${upcoming.length})` }),
    ...upcoming.map(game => el('option', { value: game.id, text: `${game.away.abbreviation} at ${game.home.abbreviation} · ${timeET(game.start)}` })));
  $('gameFilter').value = state.gameId;

  const showLines = linesAreCurrent(page, now);
  $('linesNote').textContent = showLines
    ? 'Line: the middle line across sportsbooks (via PropLine), for reference only.'
    : 'Sportsbook lines are hidden because the latest ones are more than 30 minutes old.';
  const list = $('boardList');
  if (!current) list.replaceChildren();
  else {
    const rows = rankPlayers(page, { stat: state.stat, gameId: state.gameId, query: state.query, now, showLines });
    const more = !state.showAll && rows.length > PAGE_SIZE ? el('button', { class: 'tsl-btn', type: 'button', id: 'showAll', text: `Show all ${rows.length} players` }) : null;
    list.replaceChildren(...(rows.length ? [table(rows), more] : [upcoming.length
      ? empty('No players match', 'Try another game or clear the search.')
      : empty('Today’s games have all started', 'Projections are shown for games that haven’t tipped off.')]));
  }

  const accuracy = accuracyView(page);
  $('accuracyCard').hidden = !accuracy.length;
  $('accuracyList').replaceChildren(...accuracy.map(row => el('div', {}, [el('dt', { text: row.label }), el('dd', { text: row.value })])));
  const points = accuracy.find(row => row.label === 'Points');
  $('accuracyMeta').textContent = page.accuracy?.length
    ? accuracyNote(page)
    : '';
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('wnba_page.json');
    $('boardSkeleton').hidden = true;
    render();
    state.report = await getJson('quality_report.json').catch(() => null);
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (!state.page || error.status === 401 || error.status === 403) setNotice(loadProblem(error, { page: '/wnba.html', sportName: 'WNBA' }));
  } finally { state.loading = false; }
}

function start() {
  for (const button of document.querySelectorAll('[data-stat]')) {
    button.addEventListener('click', () => { state.stat = button.dataset.stat; state.showAll = false; render(); });
  }
  $('gameFilter').addEventListener('change', event => { state.gameId = event.target.value; state.showAll = false; render(); });
  $('search').addEventListener('input', event => { state.query = event.target.value; render(); });
  $('boardList').addEventListener('click', event => { if (event.target.id === 'showAll') { state.showAll = true; render(); } });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'wnba') start();
