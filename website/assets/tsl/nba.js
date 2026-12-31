// NBA page. Data: /data/nba_page.json (built by scripts/nba/build_nba_page.mjs
// from the NBA refresh and the PropLine lines), /data/quality_report.json.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { half } from '../../lib/player-number.mjs';
import { renderVulnerable } from './vulnerable.js';
import { $, el, timeET, getJson, setNotice, paintHeader, loadProblem, easternDate } from './board.js';
import { ordinal, svg, tile, section, barsView, lastTenChart, caseBox, zoneLegend, cardFrame } from './scout.js';
import { decodeHeat, heatPixels, courtOverlay, courtHeight, tileColor, TILES, ordinal as pctOrdinal } from '../../lib/nba-heat.mjs';
export { barsView, ordinal };

export const PROJECTIONS_MAX_AGE_MS = 75 * 60_000; // NBA refresh runs every 30 minutes
export const LINES_MAX_AGE_MS = 30 * 60_000;        // odds refresh runs every 15 minutes
export const GAP_SHARE = 0.25;                       // projection this far from the line gets flagged
export const PAGE_SIZE = 25;
export const STATS = { points: 'Points', rebounds: 'Rebounds', assists: 'Assists', threes: 'Threes' };

// The page is current when today's projections were refreshed recently.
export function boardIsCurrent(page, now) {
  const age = now - Date.parse(page?.projectionsAt);
  return page?.sport === 'NBA' && page.date === easternDate(now) && age >= -60_000 && age <= PROJECTIONS_MAX_AGE_MS;
}
export const linesAreCurrent = (page, now) => now - Date.parse(page?.linesAt) <= LINES_MAX_AGE_MS;
export const reviewState = (report, now) => shared.reviewState(report, now, 'NBA');

// The NBA feed marks games 1 = scheduled, 2 = live, 3 = final.
export function gameState(game, now) {
  if (game.status === 3) return 'post';
  if (game.status === 2) return 'in';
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
  return (page?.accuracy || []).map(row => ({ label: row.stat, value: `misses by ${row.typicalMiss}`, row }));
}

// Plain account of where the accuracy numbers come from.
export function accuracyNote(page) {
  const rows = page?.accuracy || [];
  if (!rows.length) return '';
  const points = rows.find(row => row.stat === 'Points') || rows[0];
  if (points.source === 'graded') return `Typical miss on ${points.samples.toLocaleString()} graded player-games, using projections saved before tip-off.`;
  const day = iso => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return `The projection method changed in December. Tested on ${points.samples.toLocaleString()} player-games from ${day(points.testedFrom)} to ${day(points.testedThrough)} that its tuning never saw, it missed points by ${points.typicalMiss}, versus ${points.previousModelMiss} for the previous method and ${points.seasonAverageMiss} for each player's season average. Its own graded record replaces this once 150 games are graded.`;
}

// --------------------------------------------------------------- rendering

const fixed = value => half(value);
const state = { page: null, report: null, stat: 'points', gameId: 'all', query: '', showAll: false, loading: false, cards: null, cardStat: 'points', cardId: null };

function table(rows) {
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  const head = ['Proj', 'Line', 'L5', 'Avg'];
  return el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Player' }), ...head.map(label => el('th', { scope: 'col', class: 'tsl-cell-num', text: label }))])),
    el('tbody', {}, shown.map(p => el('tr', {}, [
      el('th', { scope: 'row' }, [
        el('button', { class: 'tsl-linkbtn', type: 'button', 'data-player': p.id, text: p.name }), el('br'),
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

// ------------------------------------------------------- scouting card

export const ZONE_LABELS = { rim: 'At the rim', paint: 'Paint', mid: 'Mid-range', corner3: 'Corner 3', above3: 'Above the break 3' };
// A stylized half court: where he shoots from, colored by how this defense
// allows shots there (soft, average, tough).
function courtChart(card) {
  const z = card.zones, level = k => (z[k]?.level || 'none');
  const label = (k, x, y, title = ZONE_LABELS[k]) => [
    svg('text', { class: 'tsl-court__label', x, y }, title),
    svg('text', { class: 'tsl-court__value', x, y: y + 27 }, `${Math.round(z[k].share)}%`),
    z[k].rank ? svg('text', { class: `tsl-court__rank tsl-court__rank--${level(k)}`, x, y: y + 47 }, ordinal(z[k].rank)) : null
  ];
  return svg('svg', { class: 'tsl-court', viewBox: '0 0 500 450', role: 'img',
    'aria-label': `Shot zones for ${card.name} against ${card.opponent}: ${Object.keys(ZONE_LABELS).map(k => `${ZONE_LABELS[k]} ${Math.round(z[k].share)}% of shots, ${z[k].rank ? `${ordinal(z[k].rank)} softest defense` : 'no rank'}`).join('; ')}` }, [
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('above3')}`, x: 1, y: 1, width: 498, height: 448, rx: 10 }),
    svg('path', { class: `tsl-court__zone tsl-court__zone--${level('mid')}`, d: 'M70 1 L70 150 A205 205 0 0 0 430 150 L430 1 Z' }),
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('corner3')}`, x: 1, y: 1, width: 69, height: 150 }),
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('corner3')}`, x: 430, y: 1, width: 69, height: 150 }),
    svg('rect', { class: `tsl-court__zone tsl-court__zone--${level('paint')}`, x: 160, y: 1, width: 180, height: 205 }),
    svg('path', { class: `tsl-court__zone tsl-court__zone--${level('rim')}`, d: 'M175 1 A75 75 0 0 0 325 1 Z' }),
    ...label('rim', 250, 18), ...label('paint', 250, 128), ...label('mid', 115, 96), ...label('above3', 250, 350),
    ...label('corner3', 35, 46, 'Corner'), ...label('corner3', 465, 46, 'Corner')
  ]);
}

// Shot chart (Dec 30 2026): where he shoots against the average player, from
// nba_heat.json. Drawn on a canvas; the court lines sit on top as SVG.
export function shotChart(h, name) {
  const W = 440, H = Math.round(courtHeight(W)), wrap = el('div', { class: 'tsl-heat', role: 'img', 'aria-label': `Shot chart for ${name}: where his ${h.shots} shots come from compared with the average player.` });
  wrap.style.aspectRatio = `${W} / ${H}`;
  const canvas = document.createElement('canvas');
  canvas.className = 'tsl-heat__canvas'; canvas.width = W * 2; canvas.height = H * 2;
  canvas.getContext('2d').putImageData(new ImageData(heatPixels(decodeHeat(h.heat), W * 2, H * 2), W * 2, H * 2), 0, 0);
  const marks = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
  marks.setAttribute('class', 'tsl-heat__marks'); marks.setAttribute('viewBox', `0 0 ${W} ${H}`); marks.innerHTML = courtOverlay(W, H).svg;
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

export function cardSummary(stat) {
  if (!stat) return [];
  const out = [['Projection', fixed(stat.projection)], ['Line', stat.line == null ? 'None yet' : String(stat.line)]];
  if (stat.chance) out.push(['Model chance', `${stat.chance.side === 'over' ? 'Over' : 'Under'} ${stat.chance.pct}%`]);
  else if (stat.line != null && stat.projection != null) out.push(['Lean', stat.projection > stat.line ? 'Over' : stat.projection < stat.line ? 'Under' : 'Even']);
  return out;
}

function openCard(playerId, stat = state.cardStat) {
  const p = state.page?.players.find(x => x.id === playerId);
  if (!p) return;
  state.cardId = playerId;
  const card = state.cards?.players?.find(x => x.id === playerId);
  if (!p.stats[stat]) stat = Object.keys(p.stats)[0];
  state.cardStat = stat;
  const c = card?.stats?.[stat], name = p.name;
  const heat = state.heat?.sport === 'NBA' && state.heat.date === state.cards?.date ? state.heat.players?.[String(playerId)] : null;
  const dialog = $('playerCard');
  const body = !state.cards ? [el('p', { class: 'tsl-meta', text: 'Loading the scouting report…' })] : !c ? [el('p', { class: 'tsl-meta', text: 'No scouting report for this player yet.' })] : [
    section('This game', el('div', { class: 'tsl-tiles' }, cardSummary(c).map(([k, v]) => tile(k, v))),
      card.out?.length ? el('p', { class: 'tsl-meta', text: `Out for ${p.team}: ${card.out.join(', ')}.` }) : null),
    c.last10.length ? section(`Last ${c.last10.length} games`,
      el('p', { class: 'tsl-text', text: c.line == null ? `Over our projection of ${fixed(c.projection)} in ${c.last10.filter(g => g.v > c.projection).length} of his last ${c.last10.length}.` : `Over ${c.line} in ${c.last10Over} of his last ${c.last10.length}.${c.seasonOver ? ` ${c.seasonOver.over} of ${c.seasonOver.games} this season.` : ''}` }),
      lastTenChart(c.last10, c.line ?? c.projection, name),
      c.line == null ? el('p', { class: 'tsl-fine', text: 'No sportsbook line yet, so the dashed line is our projection.' }) : null) : null,
    heat && (stat === 'points' || stat === 'threes') ? section('Where he shoots from',
      el('p', { class: 'tsl-text', text: `His ${heat.shots} shots this season against the average player's. Red is where he shoots more often, blue less. He's made ${heat.made} of them (${heat.values.fgpct.toFixed(1)}%).` }),
      shotChart(heat, name),
      el('div', { class: 'tsl-heat__key' }, [el('span', { text: 'Less often' }), el('span', { class: 'tsl-heat__bar' }), el('span', { text: 'More often' })])) : null,
    heat ? section('Among NBA players', pctTiles(heat), el('p', { class: 'tsl-fine', text: `Percentiles among ${state.heat.pool} players with 15+ games and 20+ minutes a game. Per game, field goal % from his shots (no free throws).` })) : null,
    card.zones && (stat === 'points' || stat === 'threes') ? section(heat ? `Tonight's matchup by zone` : 'Where he shoots from',
      el('p', { class: 'tsl-text', text: `Share of his shots from each zone this season. Color and rank show how teams shoot against ${p.opponent} from there: 1st is the softest defense.` }),
      courtChart({ ...card, name }),
      zoneLegend(),
      el('p', { class: 'tsl-fine', text: `From ${card.zoneShots} shots this season, placed by ESPN's shot locations.` })) : null,
    el('div', { class: 'tsl-case-pair' }, [caseBox('over', 'Case for the over', c.case.over), caseBox('under', 'Case for the under', c.case.under)]),
    section(`${STATS[stat]} a game`, el('div', { class: 'tsl-tiles' }, [tile('Season', fixed(c.avg.season)), tile('Last 5', fixed(c.avg.last5)), tile(c.avg.venueLabel, fixed(c.avg.venue))])),
    el('p', { class: 'tsl-fine', text: 'Built from his game logs, ESPN shot locations and our projection. Research, not betting advice. 21+' })
  ];
  dialog.replaceChildren(...cardFrame({ title: name, meta: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${timeET(p.start)}${p.position ? ` · ${p.position}` : ''}${p.injury ? ` · ${p.injury}` : ''}`,
    tabs: Object.keys(STATS).filter(k => p.stats[k]).map(k => [k, STATS[k]]), active: stat, body }));
  $('closeCard').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  if (!state.cards) loadCards().then(() => { if (dialog.open && state.cardId === playerId) openCard(playerId, state.cardStat); });
}

// ------------------------------------------------- he is out: who gains

export const IMPACT_WORD = { points: 'points', rebounds: 'rebounds', assists: 'assists', threes: 'threes' };
// Arrow positions on one scale shared by every row, so lengths compare.
export function impactScale(rows) {
  const top = Math.max(1, ...rows.map(r => r.without)) * 1.12;
  return r => ({ from: 14 + (r.with / top) * 372, to: 14 + (r.without / top) * 372 });
}

function impactArrow(r, scale) {
  const { from, to } = scale(r);
  return svg('svg', { class: 'tsl-arrow', viewBox: '0 0 400 46', role: 'img', 'aria-label': `${r.player.name}: ${r.with} a game with ${r.out.name}, ${r.without} without him` }, [
    svg('line', { class: 'tsl-arrow__track', x1: 4, x2: 396, y1: 34, y2: 34 }),
    svg('line', { class: 'tsl-arrow__line', x1: from, x2: to - 10, y1: 34, y2: 34 }),
    svg('path', { class: 'tsl-arrow__head', d: `M${to} 34 L${to - 14} 26 L${to - 14} 42 Z` }),
    svg('circle', { class: 'tsl-arrow__dot', cx: from, cy: 34, r: 6 }),
    svg('text', { class: 'tsl-arrow__from', x: from, y: 18 }, half(r.with)),
    svg('text', { class: 'tsl-arrow__to', x: Math.max(to - 7, from + 40), y: 18 }, half(r.without))
  ]);
}

function renderImpact(now) {
  const box = $('outImpact');
  const rows = (state.cards?.outImpact?.[state.stat] || []).filter(r => {
    const game = (state.page?.games || []).find(g => g.id === state.page.players.find(p => p.id === r.player.id)?.gameId);
    return game && gameState(game, now) === 'pre';
  }).slice(0, 5);
  box.hidden = !rows.length || !boardIsCurrent(state.page, now);
  if (box.hidden) return;
  const word = IMPACT_WORD[state.stat], scale = impactScale(rows);
  const at = state.cards.availabilityAt ? timeET(state.cards.availabilityAt) : null;
  box.replaceChildren(
    el('h2', { class: 'tsl-h2', id: 'outImpactTitle', text: `He's out. Who gets the ${word}?` }),
    el('p', { class: 'tsl-meta', text: `${word[0].toUpperCase() + word.slice(1)} a game with him playing, then without him this season. Everyone shown plays tonight.` }),
    el('div', {}, rows.map(r => el('div', { class: 'tsl-impact' }, [
      el('div', {}, [el('p', { class: 'tsl-impact__out', text: r.out.name }), el('p', { class: 'tsl-meta', text: `${r.out.team}, out` })]),
      el('div', {}, [el('button', { class: 'tsl-linkbtn', type: 'button', 'data-player': r.player.id, text: r.player.name }), impactArrow(r, scale)]),
      el('p', { class: 'tsl-impact__games' }, [el('b', { text: `${r.gamesWithout} games` }), 'without'])
    ]))),
    el('p', { class: 'tsl-fine', text: `${at ? `Out as of the ${at} injury report. ` : ''}Small samples, and other players may have missed the same games. In our tests, adding these splits to the projections made them less accurate, so Proj doesn't use them. Context, not a pick.` })
  );
}

async function loadCards() {
  const [cards, heat] = await Promise.allSettled([getJson('nba_cards.json'), getJson('nba_heat.json')]);
  state.cards = cards.status === 'fulfilled' ? cards.value : { players: [] };
  state.heat = heat.status === 'fulfilled' ? heat.value : null;
}

const empty = (title, text) => el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: title }), el('p', { class: 'tsl-meta', text })]);

function render() {
  const now = Date.now();
  const page = state.page;
  if (!page) return;
  const current = boardIsCurrent(page, now);
  setNotice(paintHeader({ ...page, generatedAt: page.projectionsAt }, state.report, { now, current, sport: 'NBA', hiddenWhenStale: 'Projections' }));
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

  renderImpact(now);
  renderVulnerable($('vulnerable'), current ? state.cards?.vulnerable : null, { now, sport: 'NBA', onPlayer: id => openCard(id, state.stat) });

  const accuracy = accuracyView(page);
  $('accuracyCard').hidden = !accuracy.length;
  $('accuracyList').replaceChildren(...accuracy.map(row => el('div', {}, [el('dt', { text: row.label }), el('dd', { text: row.value })])));
  $('accuracyMeta').textContent = accuracyNote(page);
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('nba_page.json');
    loadCards().then(render);
    $('boardSkeleton').hidden = true;
    render();
    state.report = await getJson('quality_report.json').catch(() => null);
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (!state.page || error.status === 401 || error.status === 403) setNotice(loadProblem(error, { page: '/nba.html', sportName: 'NBA' }));
  } finally { state.loading = false; }
}

function start() {
  for (const button of document.querySelectorAll('[data-stat]')) {
    button.addEventListener('click', () => { state.stat = button.dataset.stat; state.showAll = false; render(); });
  }
  $('gameFilter').addEventListener('change', event => { state.gameId = event.target.value; state.showAll = false; render(); });
  $('search').addEventListener('input', event => { state.query = event.target.value; render(); });
  $('boardList').addEventListener('click', event => {
    if (event.target.id === 'showAll') { state.showAll = true; render(); }
    const id = event.target.closest('[data-player]')?.dataset.player;
    if (id) openCard(id, state.stat);
  });
  $('outImpact').addEventListener('click', event => { const id = event.target.closest('[data-player]')?.dataset.player; if (id) openCard(id, state.stat); });
  $('playerCard').addEventListener('click', event => { const k = event.target.closest('[data-card-stat]')?.dataset.cardStat; if (k) openCard(state.cardId, k); });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nba') start();
