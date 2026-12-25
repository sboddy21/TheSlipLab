// NHL page. Data: /data/nhl_board.json (today's games and skater projections),
// /data/nhl_record.json (graded track record), /data/quality_report.json.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { $, el, timeET, getJson, setNotice, paintHeader, loadProblem } from './board.js';

export const BOARD_MAX_AGE_MS = 75 * 60_000; // hourly refresh, plus scheduling delay
export const MIN_GAMES = 5;                   // too little to go on below this
export const PAGE_SIZE = 25;

export const boardIsCurrent = (data, now) => shared.boardIsCurrent(data, now, { sport: 'NHL', maxAgeMs: BOARD_MAX_AGE_MS });
export const reviewState = (report, now) => shared.reviewState(report, now, 'NHL');

const LIVE = new Set(['LIVE', 'CRIT']), FINAL = new Set(['FINAL', 'OFF']);
export function gameState(game, now) {
  if (LIVE.has(game.state)) return 'in';
  if (FINAL.has(game.state)) return 'post';
  return Date.parse(game.startTimeUTC) > now ? 'pre' : 'in';
}

const ordinal = n => ['1st', '2nd', '3rd'][n - 1] || (n === 4 ? 'OT' : n > 4 ? `${n - 3}OT` : '');
export function gameStatus(game, now) {
  const state = gameState(game, now);
  if (state === 'pre') return timeET(game.startTimeUTC);
  if (state === 'post') return `Final · ${game.away.abbreviation} ${game.away.score ?? '–'}, ${game.home.abbreviation} ${game.home.score ?? '–'}`;
  if (!LIVE.has(game.state)) return 'Starting';
  const clock = [ordinal(game.period), game.clock].filter(Boolean).join(' ');
  return `Live · ${game.away.abbreviation} ${game.away.score ?? 0}, ${game.home.abbreviation} ${game.home.score ?? 0}${clock ? ` · ${clock}` : ''}`;
}

const VIEWS = {
  goals: { key: 'goalProbability', label: 'Goal chance' },
  shots: { key: 'shotsProjection', label: 'Shots' },
  points: { key: 'pointsProjection', label: 'Points' }
};

// Skaters in games that haven't started, with enough games played to rank,
// sorted for the chosen view.
export function rankPlayers(board, { view = 'goals', gameId = 'all', query = '', now }) {
  const games = new Map((board?.games || []).map(game => [String(game.gameId), game]));
  const sortKey = VIEWS[view]?.key || VIEWS.goals.key;
  const needle = query.trim().toLowerCase();
  const teams = new Set((board?.games || []).flatMap(game => [game.away.abbreviation, game.home.abbreviation]).map(team => team.toLowerCase()));
  const matches = player => (teams.has(needle) ? player.team.toLowerCase() === needle : player.playerName.toLowerCase().includes(needle));
  return (board?.players || []).filter(player => {
    const game = games.get(String(player.gameId));
    return game && gameState(game, now) === 'pre'
      && (gameId === 'all' || String(player.gameId) === String(gameId))
      && Number(player.season?.games) >= MIN_GAMES
      && (!needle || matches(player));
  }).map(player => {
    const game = games.get(String(player.gameId));
    return { ...player, home: game.home.abbreviation === player.team, start: game.startTimeUTC };
  }).sort((a, b) => b[sortKey] - a[sortKey] || a.playerName.localeCompare(b.playerName));
}

export function gameCards(board, now) {
  const goals = board?.live?.goals || [];
  return (board?.games || []).map(game => {
    const state = gameState(game, now);
    const likeliest = team => (board.players || []).filter(p => String(p.gameId) === String(game.gameId) && p.team === team && Number(p.season?.games) >= MIN_GAMES)
      .sort((a, b) => b.goalProbability - a.goalProbability).slice(0, 2);
    return {
      id: String(game.gameId), state,
      matchup: `${game.away.name} at ${game.home.name}`,
      status: gameStatus(game, now),
      shots: Number.isFinite(game.awayProjectedShots) && Number.isFinite(game.homeProjectedShots)
        ? `${game.away.abbreviation} ${game.awayProjectedShots.toFixed(1)} · ${game.home.abbreviation} ${game.homeProjectedShots.toFixed(1)}` : null,
      likeliest: [game.away.abbreviation, game.home.abbreviation].flatMap(likeliest),
      goals: state === 'pre' ? [] : goals.filter(goal => String(goal.gameId) === String(game.gameId))
        .sort((a, b) => a.eventId - b.eventId)
        .map(goal => `${ordinal(goal.period) || 'P?'} ${goal.timeInPeriod || ''} · ${goal.playerName || 'Goal'} (${goal.team || ''})`.replace(' ()', ''))
    };
  }).sort((a, b) => ({ in: 0, pre: 1, post: 2 }[a.state] - { in: 0, pre: 1, post: 2 }[b.state]));
}

export function recordView(record) {
  const top = record?.topPicks;
  return {
    top: top?.picks >= 10 ? { rate: `${Math.round(top.scoredRate)}%`, text: `${top.scored} of ${top.picks} scored over ${top.nights} night${top.nights === 1 ? '' : 's'}. The model expected ${Math.round(top.expectedRate)}%.` } : null,
    calibration: (record?.calibration || []).map(row => ({ label: row.range, value: `${Math.round(row.scored)}% scored (${row.count.toLocaleString()})` }))
  };
}

// --------------------------------------------------------------- rendering

const fixed = (n, d) => (Number.isFinite(Number(n)) ? Number(n).toFixed(d) : '—');
const percent = n => `${Math.round(Number(n))}%`;
const COLUMNS = {
  goals: [['Goal %', p => percent(p.goalProbability)], ['Shots', p => fixed(p.shotsProjection, 1)], ['Season', p => `${p.season.goals} G in ${p.season.games}`]],
  shots: [['Shots', p => fixed(p.shotsProjection, 1)], ['Avg', p => fixed(p.season.shotsPerGame, 1)], ['Ice time', p => `${fixed(p.season.toi, 1)}m`]],
  points: [['Points', p => fixed(p.pointsProjection, 2)], ['Assists', p => fixed(p.assistsProjection, 2)], ['Season', p => `${p.season.points} P in ${p.season.games}`]]
};
const POS = { C: 'C', L: 'LW', R: 'RW', D: 'D' };

const state = { board: null, report: null, record: null, view: 'goals', gameId: 'all', query: '', showAll: false, loading: false };

function playerTable(rows) {
  const columns = COLUMNS[state.view];
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  return el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Skater' }), ...columns.map(([label]) => el('th', { scope: 'col', class: 'tsl-cell-num', text: label }))])),
    el('tbody', {}, shown.map(p => el('tr', {}, [
      el('th', { scope: 'row' }, [p.playerName, el('br'), el('span', { class: 'tsl-meta', text: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${POS[p.position] || p.position} · ${timeET(p.start)}` })]),
      ...columns.map(([, value]) => el('td', { class: 'tsl-cell-num', text: value(p) }))
    ])))
  ]));
}

function gameCard(card) {
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${card.id}` }, [
    el('div', {}, [el('h3', { class: 'tsl-h3', text: card.matchup }), el('p', { class: 'tsl-meta', text: card.status })]),
    card.state === 'pre' ? el('dl', { class: 'tsl-kv' }, [
      card.shots ? el('div', {}, [el('dt', { text: 'Projected shots' }), el('dd', { text: card.shots })]) : null,
      ...card.likeliest.map(p => el('div', {}, [el('dt', { text: `${p.playerName} (${p.team})` }), el('dd', { text: `${percent(p.goalProbability)} to score` })]))
    ]) : null,
    card.goals.length ? el('div', {}, [el('p', { class: 'tsl-label', text: 'Goals' }), el('ul', { class: 'tsl-meta tsl-stack' }, card.goals.map(text => el('li', { text })))]) : null
  ]);
}

function render() {
  const now = Date.now();
  const data = state.board;
  if (!data) return;
  const current = boardIsCurrent(data, now);
  setNotice(paintHeader(data, state.report, { now, current, sport: 'NHL', hiddenWhenStale: 'Projections' }));

  for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  const isGames = state.view === 'games';
  $('playerControls').hidden = isGames || !current;

  const upcoming = (data.games || []).filter(game => gameState(game, now) === 'pre');
  const select = $('gameFilter');
  if (state.gameId !== 'all' && !upcoming.some(game => String(game.gameId) === state.gameId)) state.gameId = 'all';
  select.replaceChildren(el('option', { value: 'all', text: `All upcoming games (${upcoming.length})` }),
    ...upcoming.map(game => el('option', { value: String(game.gameId), text: `${game.away.abbreviation} at ${game.home.abbreviation} · ${timeET(game.startTimeUTC)}` })));
  select.value = state.gameId;

  const leftOut = current && !isGames ? (data.leftOut || []).filter(p => state.gameId === 'all' || String(p.gameId) === state.gameId) : [];
  $('leftOutNote').hidden = !leftOut.length;
  $('leftOutNote').textContent = leftOut.length ? `Left off (missed their team's last game): ${leftOut.map(p => `${p.playerName} (${p.team})`).join(', ')}.` : '';

  const list = $('boardList');
  if (!current) { list.replaceChildren(); return; }
  if (isGames) {
    const cards = gameCards(data, now);
    list.replaceChildren(...(cards.length ? cards.map(gameCard) : [empty('No NHL games today', 'Check back tomorrow.')]));
  } else {
    const rows = rankPlayers(data, { view: state.view, gameId: state.gameId, query: state.query, now });
    const more = !state.showAll && rows.length > PAGE_SIZE
      ? el('button', { class: 'tsl-btn', type: 'button', id: 'showAll', text: `Show all ${rows.length} skaters` }) : null;
    list.replaceChildren(...(rows.length ? [playerTable(rows), more] : [upcoming.length
      ? empty('No skaters match', 'Try another game or clear the search.')
      : empty('Tonight’s games have all started', 'See Games for live scores and goals.')]));
  }

  const record = recordView(state.record);
  $('recordCard').hidden = !record.top;
  if (record.top) { $('recordValue').textContent = record.top.rate; $('recordMeta').textContent = record.top.text; }
  $('calibrationCard').hidden = !record.calibration.length;
  $('calibrationList').replaceChildren(...record.calibration.map(row => el('div', {}, [el('dt', { text: row.label }), el('dd', { text: row.value })])));
}

const empty = (title, text) => el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: title }), el('p', { class: 'tsl-meta', text })]);

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.board = await getJson('nhl_board.json');
    $('boardSkeleton').hidden = true;
    render();
    const [report, record] = await Promise.all([getJson('quality_report.json').catch(() => null), getJson('nhl_record.json').catch(() => null)]);
    state.report = report; state.record = record;
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (!state.board || error.status === 401 || error.status === 403) setNotice(loadProblem(error, { page: '/nhl.html', sportName: 'NHL' }));
  } finally { state.loading = false; }
}

function start() {
  for (const button of document.querySelectorAll('[data-view]')) {
    button.addEventListener('click', () => { state.view = button.dataset.view; state.showAll = false; render(); });
  }
  $('gameFilter').addEventListener('change', event => { state.gameId = event.target.value; state.showAll = false; render(); });
  $('search').addEventListener('input', event => { state.query = event.target.value; render(); });
  $('boardList').addEventListener('click', event => { if (event.target.id === 'showAll') { state.showAll = true; render(); } });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nhl') start();
