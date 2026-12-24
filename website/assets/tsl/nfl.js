// NFL page. Data: /data/nfl_page.json (built by scripts/nfl/build_nfl_page.mjs),
// /data/nfl_workspace.json (live scoreboard, read from ESPN by the server) and
// /data/quality_report.json. Pure helpers are exported for tests.
import * as shared from './board.js';
import { $, el, getJson, setNotice, paintHeader, loadProblem, easternDate } from './board.js';

export const BOARD_MAX_AGE_MS = 75 * 60_000; // NFL refresh runs every 30 minutes in season
export const PAGE_SIZE = 25;
export const reviewState = (report, now) => shared.reviewState(report, now, 'NFL');

export function boardIsCurrent(page, now) {
  const age = now - Date.parse(page?.generatedAt);
  return page?.sport === 'NFL' && age >= -60_000 && age <= BOARD_MAX_AGE_MS;
}

const dayTime = iso => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET';

// Live state from the scoreboard when available, else from the page file.
export function mergeLive(games, live) {
  const byId = new Map((live?.games || []).map(game => [String(game.gameId), game]));
  return (games || []).map(game => {
    const now = byId.get(game.id);
    return now ? { ...game, state: now.state, status: now.status, awayScore: now.awayTeam?.score ?? null, homeScore: now.homeTeam?.score ?? null } : game;
  });
}

export function gameState(game, now) {
  if (game.state === 'post') return 'post';
  if (game.state === 'in') return 'in';
  return Date.parse(game.kickoff) > now ? 'pre' : 'in';
}

export function gameStatus(game, now) {
  const state = gameState(game, now);
  const score = game.awayScore != null && game.homeScore != null ? `${game.away.abbreviation} ${game.awayScore}, ${game.home.abbreviation} ${game.homeScore}` : null;
  if (state === 'pre') return dayTime(game.kickoff);
  if (state === 'post') return ['Final', score].filter(Boolean).join(' · ');
  return ['Live', score, game.status && game.status !== 'Scheduled' ? game.status : null].filter(Boolean).join(' · ');
}

export function weatherText(weather) {
  if (!weather) return null;
  return [weather.tempF != null ? `${Math.round(weather.tempF)}°F` : null, weather.windMph != null ? `wind ${Math.round(weather.windMph)} mph` : null,
    weather.rainChance != null && weather.rainChance >= 20 ? `${Math.round(weather.rainChance)}% rain` : null].filter(Boolean).join(' · ') || null;
}

// Players in games that haven't kicked off, best first, with game and search filters.
export function rankRows(rows, games, { gameId = 'all', query = '', now }) {
  const byId = new Map(games.map(game => [game.id, game]));
  const teams = new Set(games.flatMap(game => [game.away.abbreviation, game.home.abbreviation]).map(team => String(team).toLowerCase()));
  const needle = query.trim().toLowerCase();
  const matches = row => (teams.has(needle) ? row.team.toLowerCase() === needle : row.name.toLowerCase().includes(needle));
  return (rows || []).filter(row => {
    const game = byId.get(row.gameId);
    return game && gameState(game, now) === 'pre' && (gameId === 'all' || row.gameId === gameId) && (!needle || matches(row));
  }).map(row => ({ ...row, kickoff: byId.get(row.gameId).kickoff }));
}

// --------------------------------------------------------------- rendering

const fixed = (value, digits = 1) => (value == null ? '—' : Number(value).toFixed(digits));
// "62% over" or "58% under": the model's side and how sure it is.
export const chanceText = r => (r.overChance == null ? '—' : r.overChance >= 0.5 ? `${Math.round(r.overChance * 100)}% over` : `${Math.round((1 - r.overChance) * 100)}% under`);
function propColumns(digits) {
  return [['Proj', r => fixed(r.projection, digits)], ['Line', r => fixed(r.line)], ['Chance', r => chanceText(r)], ['Last 3', r => fixed(r.last3Avg, digits)]];
}
const COLUMNS = {
  touchdowns: [['TD chance', r => `${Math.round(r.chance)}%`], ['TDs/game', r => fixed(r.tdPerGame)], ['Games', r => r.games ?? '—']],
  receiving: [['Proj yds', r => fixed(r.projection)], ['Line', r => fixed(r.line)], ['Over', r => chanceText(r)], ['Range', r => (r.low != null && r.high != null ? `${r.low}–${r.high}` : '—')]],
  passingYards: propColumns(1), rushingYards: propColumns(1), receptions: propColumns(1), passingTds: propColumns(2)
};
export const PROP_VIEWS = ['passingYards', 'rushingYards', 'receptions', 'passingTds'];
const PROP_NAMES = { passingYards: 'Passing yards', rushingYards: 'Rushing yards', receptions: 'Receptions', passingTds: 'Passing TDs', receivingYards: 'Receiving yards' };

// The rows for a view: props come from page.props; receiving yards also get
// the line and over chance from the props file when there is one.
export function viewRows(page, view) {
  if (PROP_VIEWS.includes(view)) return page.props?.[view] || [];
  if (view === 'receiving') {
    const lines = new Map((page.props?.receivingYards || []).map(r => [`${r.gameId}:${r.id}`, r]));
    return (page.receiving || []).map(r => { const l = lines.get(`${r.gameId}:${r.id}`); return l ? { ...r, line: l.line, overChance: l.overChance } : r; });
  }
  return page[view] || [];
}
const state = { page: null, live: null, report: null, view: 'touchdowns', gameId: 'all', query: '', showAll: false, loading: false };

function table(rows) {
  const columns = COLUMNS[state.view];
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  return el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Player' }), ...columns.map(([label]) => el('th', { scope: 'col', class: 'tsl-cell-num', text: label }))])),
    el('tbody', {}, shown.map(r => el('tr', {}, [
      el('th', { scope: 'row' }, [r.name, el('br'),
        el('span', { class: 'tsl-meta', text: `${r.team} ${r.home ? 'vs' : 'at'} ${r.opponent} · ${r.position} · ${dayTime(r.kickoff)}` }),
        r.limited ? [el('br'), el('span', { class: 'tsl-badge tsl-badge--warn', text: 'Limited in practice' })] : null].flat()),
      ...columns.map(([, value]) => el('td', { class: 'tsl-cell-num', text: value(r) }))
    ])))
  ]));
}

function gameCard(game, now) {
  const top = (state.page.touchdowns || []).filter(r => r.gameId === game.id).slice(0, 3);
  const weather = weatherText(game.weather);
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${game.id}` }, [
    el('div', {}, [el('h3', { class: 'tsl-h3', text: `${game.away.name} at ${game.home.name}` }), el('p', { class: 'tsl-meta', text: gameStatus(game, now) })]),
    gameState(game, now) === 'pre' ? el('dl', { class: 'tsl-kv' }, [
      el('div', {}, [el('dt', { text: 'Weather' }), el('dd', { text: game.indoor ? 'Indoors' : weather || '—' })]),
      ...top.map(r => el('div', {}, [el('dt', { text: `${r.name} (${r.team})` }), el('dd', { text: `${Math.round(r.chance)}% to score` })]))
    ]) : null
  ]);
}

const empty = (title, text) => el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: title }), el('p', { class: 'tsl-meta', text })]);

function render() {
  const now = Date.now();
  const page = state.page;
  if (!page) return;
  const current = boardIsCurrent(page, now);
  setNotice(paintHeader({ ...page, date: easternDate(now) }, state.report, { now, current, sport: 'NFL', hiddenWhenStale: 'Projections' }));
  $('pageDate').textContent = `Week ${page.week}`;
  for (const button of document.querySelectorAll('[data-view]')) button.setAttribute('aria-pressed', String(button.dataset.view === state.view));
  const isGames = state.view === 'games';
  $('playerControls').hidden = isGames || !current;

  const games = mergeLive(page.games, state.live);
  const upcoming = games.filter(game => gameState(game, now) === 'pre');
  if (state.gameId !== 'all' && !upcoming.some(game => game.id === state.gameId)) state.gameId = 'all';
  $('gameFilter').replaceChildren(el('option', { value: 'all', text: `All upcoming games (${upcoming.length})` }),
    ...upcoming.map(game => el('option', { value: game.id, text: `${game.away.abbreviation} at ${game.home.abbreviation} · ${dayTime(game.kickoff)}` })));
  $('gameFilter').value = state.gameId;

  const list = $('boardList');
  if (!current) list.replaceChildren();
  else if (isGames) {
    const order = { in: 0, pre: 1, post: 2 };
    const sorted = [...games].sort((a, b) => order[gameState(a, now)] - order[gameState(b, now)] || Date.parse(a.kickoff) - Date.parse(b.kickoff));
    list.replaceChildren(...(sorted.length ? sorted.map(game => gameCard(game, now)) : [empty('No games this week', 'Check back when the schedule is posted.')]));
  } else {
    const rows = rankRows(viewRows(page, state.view), games, { gameId: state.gameId, query: state.query, now });
    const more = !state.showAll && rows.length > PAGE_SIZE ? el('button', { class: 'tsl-btn', type: 'button', id: 'showAll', text: `Show all ${rows.length} players` }) : null;
    list.replaceChildren(...(rows.length ? [table(rows), more].filter(Boolean) : [upcoming.length
      ? empty('No players match', 'Try another game or clear the search.')
      : empty('This week’s games have all kicked off', 'See Games for scores. Next week’s board appears after the schedule updates.')]));
  }

  const td = page.record?.touchdowns;
  $('calibrationCard').hidden = !td?.calibration?.length;
  if (td?.calibration?.length) {
    $('calibrationMeta').textContent = `${td.graded.toLocaleString()} graded players since week ${td.sinceWeek}: chances averaged ${td.averageShown}%, and ${td.scoredRate}% scored.`;
    $('calibrationNote').textContent = td.note || '';
    $('calibrationNote').hidden = !td.note;
    $('calibrationList').replaceChildren(...td.calibration.map(row => el('div', {}, [el('dt', { text: row.range }), el('dd', { text: `${Math.round(row.scored)}% scored (${row.count})` })])));
  }
  const props = page.record?.props;
  const graded = props ? Object.entries(props).filter(([, r]) => r.graded || r.projections) : [];
  $('propsCard').hidden = !graded.length;
  if (graded.length) $('propsList').replaceChildren(...graded.map(([m, r]) => el('div', {}, [el('dt', { text: PROP_NAMES[m] }),
    el('dd', { text: [r.graded ? `${r.hits} of ${r.graded} over/under calls hit (expected ${r.expected})` : null, r.typicalMiss != null ? `misses by ${r.typicalMiss} on average` : null].filter(Boolean).join(' · ') })])));
  const rec = page.record?.receiving;
  $('receivingCard').hidden = !rec?.graded;
  if (rec?.graded) $('receivingMeta').textContent = `Projections missed by ${rec.typicalMiss} yards on average across ${rec.graded.toLocaleString()} graded receivers.`;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('nfl_page.json');
    $('boardSkeleton').hidden = true;
    render();
    const [live, report] = await Promise.all([getJson('nfl_workspace.json').catch(() => null), getJson('quality_report.json').catch(() => null)]);
    state.live = live; state.report = report;
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (!state.page || error.status === 401 || error.status === 403) setNotice(loadProblem(error, { page: '/nfl.html', sportName: 'NFL' }));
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

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nfl') start();
