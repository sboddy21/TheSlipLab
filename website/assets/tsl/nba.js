// NBA page. Data: /data/nba_page.json (built by scripts/nba/build_nba_page.mjs
// from the NBA refresh and the PropLine lines), /data/quality_report.json.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { $, el, timeET, getJson, setNotice, paintHeader, loadProblem, easternDate } from './board.js';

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

const fixed = value => (value == null ? '—' : Number(value).toFixed(1));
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
        p.gap != null ? [el('br'), el('span', { class: 'tsl-badge', text: `${Math.abs(p.gap).toFixed(1)} ${p.gap > 0 ? 'over' : 'under'} line · check news` })] : null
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
export const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, children = []) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, String(value));
  for (const child of [children].flat()) if (child) node.append(child);
  return node;
};
const tile = (label, value) => el('div', { class: 'tsl-tile' }, [el('p', { class: 'tsl-tile__label', text: label }), el('p', { class: 'tsl-tile__value', text: value })]);
const section = (title, ...children) => el('section', { class: 'tsl-card tsl-stack' }, [el('h3', { class: 'tsl-h3', text: title }), ...children.flat()]);

// Bar heights for the last-10 chart: each game against the line.
export function barsView(games, line) {
  const values = games.map(g => g.v);
  const top = Math.max(1, ...values, line ?? 0) * 1.15;
  return games.map((g, i) => ({ ...g, x: 8 + i * 39, h: Math.max(2, (g.v / top) * 120), over: line != null && g.v > line })).concat(line != null ? [{ lineY: 130 - (line / top) * 120 }] : []);
}

function lastTenChart(stat, name) {
  const bars = barsView(stat.last10, stat.line), lineY = bars.find(b => b.lineY != null)?.lineY;
  const games = bars.filter(b => b.lineY == null);
  return svg('svg', { class: 'tsl-bars', viewBox: '0 0 400 172', role: 'img', 'aria-label': `${name}, last ${games.length} games: ${games.map(g => `${g.v} vs ${g.opp}`).join(', ')}` }, [
    ...games.map(g => svg('rect', { class: `tsl-bars__bar--${g.over ? 'over' : 'under'}`, x: g.x, y: 130 - g.h, width: 30, height: g.h, rx: 4 })),
    lineY != null ? svg('line', { class: 'tsl-bars__line', x1: 0, x2: 400, y1: lineY, y2: lineY }) : null,
    ...games.map(g => svg('text', { class: 'tsl-bars__value', x: g.x + 15, y: 148 }, g.v)),
    ...games.map(g => svg('text', { class: 'tsl-bars__label', x: g.x + 15, y: 166 }, g.opp))
  ]);
}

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

const caseBox = (side, facts) => el('div', { class: 'tsl-case' }, [
  el('p', { class: `tsl-case__side tsl-case__side--${side}`, text: `Case for the ${side}` }),
  ...(facts.length ? facts.flatMap(f => [el('p', { class: 'tsl-case__title', text: f.title }), el('p', { class: 'tsl-case__text', text: f.text })])
    : [el('p', { class: 'tsl-case__text', text: 'Nothing strong in the numbers.' })])
]);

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
  const dialog = $('playerCard');
  const tabs = el('div', { class: 'tsl-row', role: 'group', 'aria-label': 'Stat' }, Object.keys(STATS).filter(k => p.stats[k]).map(k =>
    el('button', { class: 'tsl-pill', type: 'button', 'data-card-stat': k, 'aria-pressed': String(k === stat), text: STATS[k] })));
  const body = !state.cards ? [el('p', { class: 'tsl-meta', text: 'Loading the scouting report…' })] : !c ? [el('p', { class: 'tsl-meta', text: 'No scouting report for this player yet.' })] : [
    section('This game', el('div', { class: 'tsl-tiles' }, cardSummary(c).map(([k, v]) => tile(k, v))),
      card.out?.length ? el('p', { class: 'tsl-meta', text: `Out for ${p.team}: ${card.out.join(', ')}.` }) : null),
    c.last10.length ? section(`Last ${c.last10.length} games`,
      el('p', { class: 'tsl-text', text: c.line == null ? `${STATS[stat]} in his last ${c.last10.length} games.` : `Over ${c.line} in ${c.last10Over} of his last ${c.last10.length}.${c.seasonOver ? ` ${c.seasonOver.over} of ${c.seasonOver.games} this season.` : ''}` }),
      lastTenChart(c, name)) : null,
    card.zones && (stat === 'points' || stat === 'threes') ? section('Where he shoots from',
      el('p', { class: 'tsl-text', text: `Share of his shots from each zone this season. Color and rank show how teams shoot against ${p.opponent} from there: 1st is the softest defense.` }),
      courtChart({ ...card, name }),
      el('div', { class: 'tsl-legend' }, ['soft', 'average', 'tough'].map(k => el('span', {}, [el('span', { class: `tsl-dot tsl-dot--${k}` }), k]))),
      el('p', { class: 'tsl-fine', text: `From ${card.zoneShots} shots this season, placed by ESPN's shot locations.` })) : null,
    el('div', { class: 'tsl-case-pair' }, [caseBox('over', c.case.over), caseBox('under', c.case.under)]),
    section(`${STATS[stat]} a game`, el('div', { class: 'tsl-tiles' }, [tile('Season', fixed(c.avg.season)), tile('Last 5', fixed(c.avg.last5)), tile(c.avg.venueLabel, fixed(c.avg.venue))])),
    el('p', { class: 'tsl-fine', text: 'Built from his game logs, ESPN shot locations and our projection. Research, not betting advice. 21+' })
  ];
  dialog.replaceChildren(
    el('div', { class: 'tsl-dialog__head' }, [
      el('div', {}, [
        el('p', { class: 'tsl-label', text: 'Scouting report' }),
        el('h2', { class: 'tsl-h2', id: 'playerCardTitle', text: name }),
        el('p', { class: 'tsl-meta', text: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${timeET(p.start)}${p.position ? ` · ${p.position}` : ''}${p.injury ? ` · ${p.injury}` : ''}` })
      ]),
      el('button', { class: 'tsl-btn', type: 'button', id: 'closeCard', text: 'Close' })
    ]),
    el('div', { class: 'tsl-jump' }, tabs),
    el('div', { class: 'tsl-dialog__body' }, body)
  );
  $('closeCard').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  if (!state.cards) loadCards().then(() => { if (dialog.open && state.cardId === playerId) openCard(playerId, state.cardStat); });
}

async function loadCards() {
  try { state.cards = await getJson('nba_cards.json'); } catch { state.cards = { players: [] }; }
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
    if (state.cards) loadCards();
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
  $('playerCard').addEventListener('click', event => { const k = event.target.closest('[data-card-stat]')?.dataset.cardStat; if (k) openCard(state.cardId, k); });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nba') start();
