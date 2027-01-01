// NHL page. Data: /data/nhl_board.json (today's games and skater projections),
// /data/nhl_record.json (graded track record), /data/quality_report.json.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { half } from '../../lib/player-number.mjs';
import { renderVulnerable } from './vulnerable.js';
import { $, el, timeET, getJson, setNotice, paintHeader, loadProblem } from './board.js';
import { svg, tile, section, lastTenChart, caseBox, zoneLegend, cardFrame, ordinal as nth } from './scout.js';
import { decodeHeat, heatPixels, rinkOverlay, rinkHeight, tileColor, TILES, ordinal as pctOrdinal } from '../../lib/nhl-heat.mjs';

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

// "NYR: Jonathan Quick (confirmed) · backup, about +0.3 goals against"
export function goalieLine(team, g) {
  const status = g.status === 'confirmed' ? 'confirmed' : g.status === 'likely' ? 'likely' : 'projected';
  const note = g.usual ? '' : ` · in for ${g.usualName || 'the usual starter'}${Math.abs(g.effect) >= 0.1 ? `, about ${g.effect > 0 ? '+' : ''}${g.effect.toFixed(1)} goals against` : ''}`;
  return { team, text: `${g.name} (${status})${note}`, alert: Boolean(g.alert) };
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
        ? `${game.away.abbreviation} ${half(game.awayProjectedShots)} · ${game.home.abbreviation} ${half(game.homeProjectedShots)}` : null,
      likeliest: [game.away.abbreviation, game.home.abbreviation].flatMap(likeliest),
      goalies: state === 'pre' && game.goalies ? [[game.away.abbreviation, game.goalies.away], [game.home.abbreviation, game.goalies.home]].filter(([, g]) => g).map(([team, g]) => goalieLine(team, g)) : [],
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
  goals: [['Goal %', p => percent(p.goalProbability)], ['Shots', p => half(p.shotsProjection)], ['Season', p => `${p.season.goals} G in ${p.season.games}`]],
  shots: [['Shots', p => half(p.shotsProjection)], ['Avg', p => half(p.season.shotsPerGame)], ['Ice time', p => `${fixed(p.season.toi, 1)}m`]],
  points: [['Points', p => fixed(p.pointsProjection, 2)], ['Assists', p => fixed(p.assistsProjection, 2)], ['Season', p => `${p.season.points} P in ${p.season.games}`]]
};
const POS = { C: 'C', L: 'LW', R: 'RW', D: 'D' };

const state = { board: null, report: null, record: null, view: 'goals', gameId: 'all', query: '', showAll: false, loading: false, cards: null, heat: null, cardStat: 'goals', cardId: null };

function playerTable(rows) {
  const columns = COLUMNS[state.view];
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  return el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Skater' }), ...columns.map(([label]) => el('th', { scope: 'col', class: 'tsl-cell-num', text: label }))])),
    el('tbody', {}, shown.map(p => el('tr', {}, [
      el('th', { scope: 'row' }, [el('button', { class: 'tsl-linkbtn', type: 'button', 'data-player': String(p.playerId), text: p.playerName }), el('br'), el('span', { class: 'tsl-meta', text: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${POS[p.position] || p.position} · ${timeET(p.start)}` })]),
      ...columns.map(([, value]) => el('td', { class: 'tsl-cell-num', text: value(p) }))
    ])))
  ]));
}

function gameCard(card) {
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${card.id}` }, [
    el('div', {}, [el('h3', { class: 'tsl-h3', text: card.matchup }), el('p', { class: 'tsl-meta', text: card.status })]),
    card.state === 'pre' ? el('dl', { class: 'tsl-kv' }, [
      ...card.goalies.map(g => el('div', {}, [el('dt', { text: `${g.team} goalie` }), el('dd', {}, [g.alert ? el('span', { class: 'tsl-badge tsl-badge--warn', text: 'Backup in net' }) : null, g.alert ? ' ' : null, g.text])])),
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

  renderVulnerable($('vulnerable'), current && !isGames ? state.cards?.vulnerable : null, { now, sport: 'NHL', onPlayer: id => openCard(id) });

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

// ------------------------------------------------------- scouting card

export const CARD_TABS = { goals: 'Goals', shots: 'Shots', points: 'Points' };
export const RINK_ZONES = { crease: 'Net front', slot: 'Slot', wide: 'Sharp angle', point: 'Point' };

// Labels for the case boxes and the summary line on each tab.
export function cardLabels(stat, mark) {
  if (stat === 'goals') return { over: 'Case for a goal', under: 'Case against', hit: 'Scored' };
  if (stat === 'points') return { over: 'Case for a point', under: 'Case against', hit: 'A point' };
  return { over: `Case for ${Math.ceil(mark)}+ shots`, under: `Case for ${Math.floor(mark)} or fewer`, hit: `${Math.ceil(mark)}+ shots` };
}

export function cardTiles(stat, c) {
  const two = v => (v == null ? '—' : Number(v).toFixed(2));
  if (stat === 'goals') return [['Goal chance', c.chance == null ? '—' : `${c.chance}%`], ['Goals a game', two(c.avg.season)], ['Last 5', two(c.avg.last5)], [c.avg.venueLabel, two(c.avg.venue)]];
  if (stat === 'points') return [['Projection', two(c.projection)], ['Points a game', two(c.avg.season)], ['Last 5', two(c.avg.last5)], [c.avg.venueLabel, two(c.avg.venue)]];
  return [['Projection', half(c.projection)], ['Shots a game', half(c.avg.season)], ['Last 5', half(c.avg.last5)], [c.avg.venueLabel, half(c.avg.venue)]];
}

// The offensive zone, net at the top: where he shoots from, colored by how
// tonight's opponent allows goals from there.
function rinkChart(card) {
  const z = card.zones, level = k => (z[k]?.level || 'none');
  const label = (k, x, y, title = RINK_ZONES[k]) => [
    svg('text', { class: 'tsl-court__label', x, y }, title),
    svg('text', { class: 'tsl-court__value', x, y: y + 27 }, `${Math.round(z[k].share)}%`),
    z[k].rank ? svg('text', { class: `tsl-court__rank tsl-court__rank--${level(k)}`, x, y: y + 47 }, nth(z[k].rank)) : null
  ];
  return svg('svg', { class: 'tsl-court', viewBox: '0 0 500 440', role: 'img',
    'aria-label': `Shot zones for ${card.name} against ${card.opponent}: ${Object.keys(RINK_ZONES).map(k => `${RINK_ZONES[k]} ${Math.round(z[k].share)}% of shots${z[k].rank ? `, ${nth(z[k].rank)} softest defense` : ''}`).join('; ')}` }, [
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('point')}`, x: 1, y: 1, width: 498, height: 438, rx: 70 }),
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('wide')}`, x: 1, y: 1, width: 498, height: 264, rx: 70 }),
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('slot')}`, x: 132, y: 66, width: 236, height: 199 }),
    svg('circle', { class: `tsl-court__zone tsl-court__zone--${level('crease')}`, cx: 250, cy: 64, r: 62 }),
    svg('rect', { class: 'tsl-court__zone tsl-court__zone--none', x: 234, y: 18, width: 32, height: 12, rx: 3 }),
    ...label('crease', 250, 58), ...label('slot', 250, 186), ...label('wide', 66, 150), ...label('wide', 434, 150), ...label('point', 250, 340)
  ]);
}

// Infrared shot map (Dec 30 2026): his shot density against the league's, the
// same picture as the X post. nhl_heat.json covers skaters with 40+ shots.
export function heatMap(h, name) {
  const W = 440, H = Math.round(rinkHeight(W)), wrap = el('div', { class: 'tsl-heat', role: 'img', 'aria-label': `Shot map for ${name}: where he shoots compared with the league average, with his ${h.goals.length} goals marked.` });
  wrap.style.aspectRatio = `${W} / ${H}`;
  const canvas = document.createElement('canvas');
  canvas.className = 'tsl-heat__canvas'; canvas.width = W * 2; canvas.height = H * 2;
  const ctx = canvas.getContext('2d'), ov = rinkOverlay(W, H, h.goals || []);
  // Pixels drawn off-screen, then copied in through the rink's outline (it scales with the canvas).
  const off = document.createElement('canvas'); off.width = W * 2; off.height = H * 2;
  off.getContext('2d').putImageData(new ImageData(heatPixels(decodeHeat(h.heat), W * 2, H * 2), W * 2, H * 2), 0, 0);
  ctx.scale(2, 2); ctx.clip(new Path2D(ov.clip)); ctx.drawImage(off, 0, 0, W, H);
  const marks = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  marks.setAttribute('class', 'tsl-heat__marks'); marks.setAttribute('viewBox', `0 0 ${W} ${H}`); marks.innerHTML = ov.svg;
  wrap.append(canvas, marks);
  return wrap;
}
export function pctTiles(h) {
  return el('div', { class: 'tsl-pct' }, TILES.map(([k, label, fmt]) => {
    const node = el('div', { class: 'tsl-pct__tile' }, [el('div', { class: 'tsl-pct__label', text: label }), el('div', { class: 'tsl-pct__rank', text: pctOrdinal(h.pct[k]) }), el('div', { class: 'tsl-pct__value', text: fmt(h.values[k]) })]);
    node.style.setProperty('--tile', tileColor(h.pct[k]));
    return node;
  }));
}

function openCard(playerId, stat = state.cardStat) {
  const board = state.board, p = (board?.players || []).find(x => String(x.playerId) === String(playerId));
  if (!p) return;
  state.cardId = String(playerId); state.cardStat = stat;
  const game = (board.games || []).find(g => String(g.gameId) === String(p.gameId));
  const home = game?.home.abbreviation === p.team;
  const card = state.cards?.players?.find(x => x.id === String(playerId)), c = card?.stats?.[stat];
  const labels = cardLabels(stat, c?.mark ?? 0.5);
  const heat = state.heat?.date === board.date ? state.heat.players?.[String(playerId)] : null;
  const body = !state.cards ? [el('p', { class: 'tsl-meta', text: 'Loading the scouting report…' })] : !c ? [el('p', { class: 'tsl-meta', text: 'No scouting report for this skater yet.' })] : [
    section('This game', el('div', { class: 'tsl-tiles' }, cardTiles(stat, c).map(([k, v]) => tile(k, v))),
      card.toi?.season != null ? el('p', { class: 'tsl-meta', text: `Ice time: ${card.toi.last5?.toFixed(1)} minutes a game over his last 5, ${card.toi.season.toFixed(1)} on the season.` }) : null),
    c.last10.length ? section(`Last ${c.last10.length} games`,
      el('p', { class: 'tsl-text', text: `${labels.hit} in ${c.last10Over} of his last ${c.last10.length}.${c.seasonOver ? ` ${c.seasonOver.over} of ${c.seasonOver.games} this season.` : ''}` }),
      lastTenChart(c.last10, c.mark, p.playerName),
      stat === 'shots' ? el('p', { class: 'tsl-fine', text: `The dashed line is ${c.mark} shots, the half-number closest to our projection. There's no sportsbook line on the board for NHL shots.` }) : null) : null,
    heat && stat !== 'points' ? section('Where he shoots from',
      el('p', { class: 'tsl-text', text: `His ${heat.shots} unblocked shots this season against the average skater's. Red is where he shoots more often, blue less. Gold dots are his ${heat.goals.length} goals.` }),
      heatMap(heat, p.playerName),
      el('div', { class: 'tsl-heat__key' }, [el('span', { text: 'Less often' }), el('span', { class: 'tsl-heat__bar' }), el('span', { text: 'More often' })])) : null,
    heat ? section('Among NHL skaters', pctTiles(heat), el('p', { class: 'tsl-fine', text: `Percentiles among ${state.heat.pool} skaters with 15+ games and 12+ minutes a game.` })) : null,
    card.zones && stat !== 'points' ? section(heat ? `Tonight's matchup by area` : 'Where he shoots from',
      el('p', { class: 'tsl-text', text: `Share of his unblocked shots from each area this season. Color and rank show how often ${p.opponent} gives up a goal on shots from there: 1st allows the most.` }),
      rinkChart({ ...card, name: p.playerName }), zoneLegend(),
      el('p', { class: 'tsl-fine', text: `From ${card.zoneShots} shots this season, placed by the NHL's shot locations.` })) : null,
    el('div', { class: 'tsl-case-pair' }, [caseBox('over', labels.over, c.case.over), caseBox('under', labels.under, c.case.under)]),
    el('p', { class: 'tsl-fine', text: 'Built from his game logs, NHL shot locations and our projection. Research, not betting advice. 21+' })
  ];
  const dialog = $('playerCard');
  dialog.replaceChildren(...cardFrame({ title: p.playerName, meta: `${p.team} ${home ? 'vs' : 'at'} ${p.opponent} · ${POS[p.position] || p.position || ''}${game ? ` · ${timeET(game.startTimeUTC)}` : ''}`,
    tabs: Object.entries(CARD_TABS), active: stat, body }));
  $('closeCard').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  if (!state.cards) loadCards().then(() => { if (dialog.open && state.cardId === String(playerId)) openCard(playerId, state.cardStat); });
}

async function loadCards() {
  const [cards, heat] = await Promise.all([getJson('nhl_cards.json').catch(() => ({ players: [] })), getJson('nhl_heat.json').catch(() => null)]);
  state.cards = cards; state.heat = heat;
}

const empty = (title, text) => el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: title }), el('p', { class: 'tsl-meta', text })]);

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.board = await getJson('nhl_board.json');
    loadCards().then(render);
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
  $('boardList').addEventListener('click', event => {
    if (event.target.id === 'showAll') { state.showAll = true; render(); }
    const id = event.target.closest('[data-player]')?.dataset.player;
    if (id) openCard(id, state.view === 'shots' || state.view === 'points' ? state.view : 'goals');
  });
  $('playerCard').addEventListener('click', event => { const k = event.target.closest('[data-card-stat]')?.dataset.cardStat; if (k) openCard(state.cardId, k); });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nhl') start();
