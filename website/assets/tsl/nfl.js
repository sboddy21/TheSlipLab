// NFL page. Data: /data/nfl_page.json (built by scripts/nfl/build_nfl_page.mjs),
// /data/nfl_workspace.json (live scoreboard, read from ESPN by the server) and
// /data/quality_report.json. Pure helpers are exported for tests.
import * as shared from './board.js';
import { half } from '../../lib/player-number.mjs';
import { renderVulnerable } from './vulnerable.js';
import { $, el, getJson, setNotice, paintHeader, loadProblem, easternDate } from './board.js';
import { svg, tile, section, lastTenChart, caseBox, zoneLegend, cardFrame, ordinal } from './scout.js';
import { americanFromProbability } from '../cfb-edge.mjs';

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

const fixed = (value, digits = 1) => (value == null ? '—' : digits === 1 ? half(value) : Number(value).toFixed(digits));
const dec = v => (v == null ? '—' : Number(v).toFixed(1));
// "62% over" or "58% under": the model's side and how sure it is.
export const chanceText = r => (r.overChance == null ? '—' : r.overChance >= 0.5 ? `${Math.round(r.overChance * 100)}% over` : `${Math.round((1 - r.overChance) * 100)}% under`);
function propColumns(digits) {
  return [['Proj', r => fixed(r.projection, digits)], ['Line', r => fixed(r.line)], ['Chance', r => chanceText(r)], ['Last 3', r => fixed(r.last3Avg, digits)]];
}
const COLUMNS = {
  touchdowns: [['TD chance', r => `${Math.round(r.chance)}%`], ['TDs/game', r => dec(r.tdPerGame)], ['Games', r => r.games ?? '—']],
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
const state = { page: null, live: null, report: null, view: 'touchdowns', gameId: 'all', query: '', showAll: false, loading: false, cards: null, cardId: null, cardMarket: null, ai: new Map(), open: new Set() };

function table(rows) {
  const columns = COLUMNS[state.view];
  const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
  return el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
    el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Player' }), ...columns.map(([label]) => el('th', { scope: 'col', class: 'tsl-cell-num', text: label }))])),
    el('tbody', {}, shown.map(r => el('tr', {}, [
      el('th', { scope: 'row' }, [el('button', { class: 'tsl-linkbtn', type: 'button', 'data-player': r.id, text: r.name }), el('br'),
        el('span', { class: 'tsl-meta', text: `${r.team} ${r.home ? 'vs' : 'at'} ${r.opponent} · ${r.position} · ${dayTime(r.kickoff)}` }),
        r.limited ? [el('br'), el('span', { class: 'tsl-badge tsl-badge--warn', text: 'Limited in practice' })] : null].flat()),
      ...columns.map(([, value]) => el('td', { class: 'tsl-cell-num', text: value(r) }))
    ])))
  ]));
}

// ------------------------------------------------------- game details
// Model winner, spread and total next to ESPN's line, why the model projects
// that score, and the AI read (Dec 27 2026). Built by scripts/nfl/game_model.mjs.

const signed = n => (n > 0 ? `+${n}` : n < 0 ? `−${Math.abs(n)}` : '0');
const spreadNum = n => (Math.abs(n) < 0.05 ? 'PK' : signed(Math.round(n * 2) / 2));
const whole = n => String(Math.round(n));
const rate = n => (n >= 0 ? `+${dec(n)}` : `−${dec(Math.abs(n))}`);
const pctText = p => `${Math.round(p * 100)}%`;
const oddsText = p => { const v = americanFromProbability(p); return v == null ? null : (v > 0 ? `+${v}` : String(v).replace('-', '−')); };
const mlText = v => (v == null ? null : v > 0 ? `+${v}` : String(v).replace('-', '−'));

// The line as ESPN shows it, e.g. ["KC −3.5", "O/U 47.5"].
export function lineText(game) {
  const l = game.line;
  if (!l) return [];
  const spread = l.homeSpread == null ? null : l.homeSpread === 0 ? 'Pick ’em' : l.homeSpread < 0 ? `${game.home.abbreviation} ${spreadNum(l.homeSpread)}` : `${game.away.abbreviation} ${spreadNum(-l.homeSpread)}`;
  return [spread, l.total != null ? `O/U ${l.total}` : null].filter(Boolean);
}

// "BAL QB Lamar Jackson: Out (ankle). Tyler Huntley likely starts; projection adjusted."
export function qbNotes(game) {
  const q = game.projection?.qbs;
  if (!q) return [];
  return ['away', 'home'].map(side => q[side] && { out: q[side].out, text: `${game[side].abbreviation} QB ${q[side].name}: ${q[side].status}${q[side].detail ? ` (${q[side].detail})` : ''}.${q[side].out ? `${q[side].next ? ` ${q[side].next} likely starts;` : ''} projection lowered ${QB_NOTE}.` : ' Projection assumes he plays.'}` }).filter(Boolean);
}
const QB_NOTE = 'by 3.5 points (what backup QBs cost teams this season)';

export function gameDetails(game) {
  const p = game.projection;
  if (!p) return null;
  const home = game.home, away = game.away, line = game.line;
  const fav = p.margin >= 0 ? home : away, dog = fav === home ? away : home;
  const favChance = fav === home ? p.homeWinChance : 1 - p.homeWinChance;
  const moneyline = { text: `${fav.abbreviation} ${pctText(favChance)} to win`, odds: `Model odds: ${fav.abbreviation} ${oddsText(favChance)} · ${dog.abbreviation} ${oddsText(1 - favChance)}`,
    line: line?.homeMoneyline != null && line?.awayMoneyline != null ? `Line: ${home.abbreviation} ${mlText(line.homeMoneyline)} · ${away.abbreviation} ${mlText(line.awayMoneyline)}` : null };
  const modelSpread = Math.abs(p.margin) < 0.5 ? 'Pick ’em' : `${fav.abbreviation} ${spreadNum(-Math.abs(p.margin))}`;
  const spread = { model: modelSpread, line: lineText(game).find(t => !t.startsWith('O/U')) || null, side: null };
  if (line?.homeSpread != null) {
    const gap = p.margin + line.homeSpread;
    spread.side = Math.abs(gap) < 0.5 ? 'Model matches the line' : gap > 0 ? `Model side: ${home.abbreviation} ${spreadNum(line.homeSpread)} (by ${dec(Math.abs(gap))})` : `Model side: ${away.abbreviation} ${spreadNum(-line.homeSpread)} (by ${dec(Math.abs(gap))})`;
  }
  const total = { model: whole(p.total), line: line?.total != null ? `O/U ${line.total}` : null, side: null };
  if (line?.total != null) {
    const gap = p.total - line.total;
    total.side = Math.abs(gap) < 0.5 ? 'Model matches the line' : `Model side: ${gap > 0 ? 'Over' : 'Under'} ${line.total} (by ${dec(Math.abs(gap))})`;
  }
  const r = p.ratings;
  const why = [`Projected ${away.abbreviation} ${whole(p.awayScore)}, ${home.abbreviation} ${whole(p.homeScore)}, with ${home.abbreviation} at home.`];
  if (r) {
    why.push(`${home.name}: offense ${rate(r.home.offense)}, defense ${rate(r.home.defense)} points a game against an average team.`);
    why.push(`${away.name}: offense ${rate(r.away.offense)}, defense ${rate(r.away.defense)}.`);
  }
  if (game.weather && !game.indoor && (game.weather.windMph >= 15 || game.weather.rainChance >= 60)) why.push(`Weather the model doesn't use: ${weatherText(game.weather)}.`);
  if (p.limited) why.push('One team has played few games, so this is less reliable.');
  if (line?.homeSpread != null && line.homeSpread !== 0 && Math.sign(p.margin) !== Math.sign(-line.homeSpread)) why.push('The model and the line disagree on who should win.');
  return { moneyline, spread, total, why };
}

export function testText(t) {
  if (!t) return '';
  const parts = [`This season, each week projected using only earlier games (${t.games} games), the model picked the winner ${t.modelWinnerRate}% of the time${t.lineWinnerRate != null ? `; the betting favorite won ${t.lineWinnerRate}%` : ''}. Its projected margin missed by ${t.typicalMarginMiss} points on average.`];
  const rec = (r, what) => `${what}, the model's side went ${r.wins}–${r.losses} (${r.rate}%)`;
  const sides = [t.spread && rec(t.spread, 'Against the spread'), t.total && rec(t.total, 'On totals')].filter(Boolean);
  if (sides.length) parts.push(`${sides.join('. ')}. The line is hard to beat, so treat the spread and total as research.`);
  else parts.push('ESPN didn’t keep enough past lines to grade the spread and total yet.');
  return parts.join(' ');
}

const mini = (label, lines) => el('div', { class: 'tsl-card tsl-card--muted' }, [el('p', { class: 'tsl-label', text: label }), ...lines.filter(Boolean).map((t, i) => el('p', { class: i ? 'tsl-meta tsl-mt-1' : 'tsl-h3 tsl-mt-1', text: t }))]);

function aiBlock(id) {
  const read = state.ai.get(id);
  if (!read) return [el('button', { class: 'tsl-btn', type: 'button', 'data-ai-game': id, text: 'AI says: get the matchup read' })];
  if (read.loading) return [el('p', { class: 'tsl-meta', text: 'Writing the matchup read…' })];
  if (read.error) return [el('p', { class: 'tsl-msg tsl-msg--error', text: read.error }), el('button', { class: 'tsl-btn', type: 'button', 'data-ai-game': id, text: 'Try again' })];
  const a = read.data;
  return [
    el('p', { class: 'tsl-label', text: 'AI says' }),
    el('p', { class: 'tsl-h3', text: a.headline }),
    el('p', { class: 'tsl-text', text: a.overview }),
    el('div', { class: 'tsl-grid' }, [mini('Moneyline', [a.moneyline]), mini('Spread', [a.spread]), mini('Total', [a.total])].map(card => { card.lastChild.className = 'tsl-text tsl-mt-1'; return card; })),
    a.risks?.length ? el('div', {}, [el('p', { class: 'tsl-label', text: 'What could go wrong' }), el('ul', { class: 'tsl-stack tsl-text' }, a.risks.map(t => el('li', { text: t })))]) : null,
    el('p', { class: 'tsl-fine', text: 'Written by AI from the model\'s numbers, the line and the weather. Research, not betting advice.' })
  ];
}

function details(game, d) {
  return el('details', { class: 'tsl-details', open: state.open.has(game.id), 'data-details': game.id }, [
    el('summary', { text: 'Details: winner, spread, total' }),
    el('div', { class: 'tsl-details__body' }, [
      el('div', { class: 'tsl-grid' }, [
        mini('Moneyline', [d.moneyline.text, d.moneyline.odds, d.moneyline.line]),
        mini('Spread', [`Model: ${d.spread.model}`, d.spread.line ? `Line: ${d.spread.line}` : 'No line posted', d.spread.side]),
        mini('Total', [`Model: ${d.total.model} points`, d.total.line ? `Line: ${d.total.line}` : 'No line posted', d.total.side])
      ]),
      el('div', {}, [el('p', { class: 'tsl-label', text: 'Why' }), el('ul', { class: 'tsl-stack tsl-text' }, d.why.map(t => el('li', { text: t })))]),
      el('div', { class: 'tsl-stack', 'aria-live': 'polite' }, aiBlock(game.id))
    ])
  ]);
}

async function aiRead(id) {
  state.open.add(id);
  state.ai.set(id, { loading: true }); render();
  try {
    await window.TSLAccount?.ready;
    const token = await window.TSLAccount?.accessToken();
    if (!token) throw new Error('Sign in to use the AI read.');
    const response = await fetch('/api/nfl-game-ai', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: id }), signal: AbortSignal.timeout(45_000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The AI read is unavailable right now.');
    state.ai.set(id, { data });
  } catch (error) {
    state.ai.set(id, { error: error.name === 'TimeoutError' ? 'The AI read took too long. Try again.' : error.message });
  }
  render();
}

function gameCard(game, now) {
  const top = (state.page.touchdowns || []).filter(r => r.gameId === game.id).slice(0, 3);
  const weather = weatherText(game.weather);
  const pre = gameState(game, now) === 'pre';
  const d = pre ? gameDetails(game) : null;
  const lines = lineText(game);
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${game.id}` }, [
    el('div', { class: 'tsl-game' }, [
      el('div', { class: 'tsl-game__body' }, [el('h3', { class: 'tsl-h3', text: `${game.away.name} at ${game.home.name}` }), el('p', { class: 'tsl-meta', text: gameStatus(game, now) })]),
      pre && lines.length ? el('p', { class: 'tsl-game__lines' }, lines.flatMap((line, i) => (i ? [el('br'), line] : [line]))) : null
    ]),
    pre && game.projection ? el('p', { class: 'tsl-text', text: `Projected: ${game.away.abbreviation} ${whole(game.projection.awayScore)}, ${game.home.abbreviation} ${whole(game.projection.homeScore)}` }) : null,
    ...(pre ? qbNotes(game).map(n => el('p', {}, [n.out ? el('span', { class: 'tsl-badge tsl-badge--warn', text: 'QB out' }) : null, n.out ? ' ' : null, el('span', { class: 'tsl-meta', text: n.text })])) : []),
    pre ? el('dl', { class: 'tsl-kv' }, [
      el('div', {}, [el('dt', { text: 'Weather' }), el('dd', { text: game.indoor ? 'Indoors' : weather || '—' })]),
      ...top.map(r => el('div', {}, [el('dt', { text: `${r.name} (${r.team})` }), el('dd', { text: `${Math.round(r.chance)}% to score` })]))
    ]) : null,
    d ? details(game, d) : null
  ]);
}

// ------------------------------------------------------- scouting card

export const CARD_MARKETS = { passingYards: 'Passing yards', passingTds: 'Passing TDs', rushingYards: 'Rushing yards', receptions: 'Receptions', receivingYards: 'Receiving yards' };
const ZONE_LABEL = { shortLeft: 'Short left', shortMiddle: 'Short middle', shortRight: 'Short right', deepLeft: 'Deep left', deepMiddle: 'Deep middle', deepRight: 'Deep right' };
const GAP_LABEL = { leftEnd: 'L end', leftTackle: 'L tackle', leftGuard: 'L guard', middle: 'Middle', rightGuard: 'R guard', rightTackle: 'R tackle', rightEnd: 'R end' };
const one = v => half(v);

// Which field chart a tab shows: rushing -> run gaps, otherwise the pass map.
export const chartFor = (market, card) => (market === 'rushingYards' ? (card.run ? 'run' : null) : card.pass ? 'pass' : null);

export function cardTiles(m, card) {
  const out = [['Projection', one(m.projection)], ['Line', m.line == null ? 'None yet' : String(m.line)]];
  out.push(['Model', m.pick && m.chance ? `${m.pick === 'over' ? 'Over' : 'Under'} ${m.chance}%` : m.line != null && m.projection != null ? (m.projection > m.line ? 'Lean over' : 'Lean under') : '—']);
  if (card.usage) out.push([card.usage.label, `${card.usage.last3}%`]);
  return out;
}

// Pass map: six areas past the line of scrimmage, colored by how tonight's
// defense does against passes there.
function passChart(card) {
  const p = card.pass, cols = [['Left', 10, 155], ['Middle', 172, 156], ['Right', 335, 155]];
  const cell = (z, x, y, w, h) => {
    const d = p.zones[z], lv = d.level || 'none';
    return [svg('rect', { class: `tsl-court__zone tsl-court__zone--${lv}`, x, y, width: w, height: h, rx: 8 }),
      svg('text', { class: 'tsl-court__label', x: x + w / 2, y: y + 30 }, ZONE_LABEL[z]),
      svg('text', { class: 'tsl-court__value', x: x + w / 2, y: y + 60 }, `${Math.round(d.share)}%`),
      d.rank ? svg('text', { class: `tsl-court__rank tsl-court__rank--${lv}`, x: x + w / 2, y: y + 82 }, ordinal(d.rank)) : null,
      d.perTarget != null ? svg('text', { class: 'tsl-court__label', x: x + w / 2, y: y + 104 }, `${dec(d.perTarget)} yds per ${p.kind === 'throws' ? 'throw' : 'target'}`) : null];
  };
  return svg('svg', { class: 'tsl-court', viewBox: '0 0 500 344', role: 'img',
    'aria-label': `${card.name} ${p.kind === 'throws' ? 'passing' : 'target'} map against ${card.opponent}: ${Object.keys(ZONE_LABEL).map(z => `${ZONE_LABEL[z]} ${Math.round(p.zones[z].share)}%${p.zones[z].rank ? `, ${ordinal(p.zones[z].rank)} softest defense` : ''}`).join('; ')}` }, [
    ...cols.flatMap(([, x, w], i) => [...cell(['deepLeft', 'deepMiddle', 'deepRight'][i], x, 6, w, 140), ...cell(['shortLeft', 'shortMiddle', 'shortRight'][i], x, 154, w, 140)]),
    svg('line', { class: 'tsl-bars__line', x1: 0, x2: 500, y1: 312, y2: 312 }),
    svg('text', { class: 'tsl-court__label', x: 250, y: 334 }, 'Line of scrimmage · deep is 15+ yards')
  ]);
}

// Run gaps: the seven lanes across the line, colored by how tonight's defense
// does against runs there.
function runChart(card) {
  const r = card.run, keys = Object.keys(GAP_LABEL), w = 66;
  return svg('svg', { class: 'tsl-court', viewBox: '0 0 500 250', role: 'img',
    'aria-label': `${card.name} run gaps against ${card.opponent}: ${keys.map(g => `${GAP_LABEL[g]} ${Math.round(r.gaps[g].share)}%${r.gaps[g].rank ? `, ${ordinal(r.gaps[g].rank)} softest defense` : ''}`).join('; ')}` }, [
    ...keys.flatMap((g, i) => {
      const d = r.gaps[g], lv = d.level || 'none', x = 6 + i * (w + 4);
      return [svg('rect', { class: `tsl-court__zone tsl-court__zone--${lv}`, x, y: 40, width: w, height: 200, rx: 8 }),
        svg('text', { class: 'tsl-court__label', x: x + w / 2, y: 68 }, GAP_LABEL[g]),
        svg('text', { class: 'tsl-court__value', x: x + w / 2, y: 118 }, `${Math.round(d.share)}%`),
        d.rank ? svg('text', { class: `tsl-court__rank tsl-court__rank--${lv}`, x: x + w / 2, y: 145 }, ordinal(d.rank)) : null,
        d.perCarry != null ? svg('text', { class: 'tsl-court__label', x: x + w / 2, y: 190 }, `${dec(d.perCarry)} ypc`) : null];
    }),
    ...[1, 2, 3, 4, 5, 6].map(i => svg('rect', { class: 'tsl-court__zone tsl-court__zone--none', x: i * (w + 4) - 2 - 9, y: 10, width: 22, height: 22, rx: 4 }))
  ]);
}

function openCard(playerId, market = state.cardMarket) {
  const card = state.cards?.players?.find(x => x.id === String(playerId));
  const row = Object.values(state.page?.props || {}).flat().find(r => r.id === String(playerId))
    || ['touchdowns', 'receiving'].flatMap(v => state.page?.[v] || []).find(r => r.id === String(playerId));
  if (!row && !card) return;
  state.cardId = String(playerId);
  const markets = card ? Object.keys(card.markets) : [];
  if (!markets.includes(market)) market = markets[0];
  state.cardMarket = market;
  const m = card?.markets?.[market], p = card || row;
  const chart = card && m ? chartFor(market, card) : null;
  const body = !state.cards ? [el('p', { class: 'tsl-meta', text: 'Loading the scouting report…' })] : !m ? [el('p', { class: 'tsl-meta', text: 'No prop projections for this player this week.' })] : [
    section('This game', el('div', { class: 'tsl-tiles' }, cardTiles(m, card).map(([k, v]) => tile(k, v))),
      card.usage ? el('p', { class: 'tsl-meta', text: `${card.usage.label}: ${card.usage.last3}% of the team's ${card.usage.label === 'Carry share' ? 'carries' : 'targets'} over his last 3 games, ${card.usage.season}% on the season.` }) : null),
    m.last10.length ? section(`Last ${m.last10.length} games`,
      el('p', { class: 'tsl-text', text: m.line == null ? `Over our projection of ${one(m.projection)} in ${m.last10.filter(g => g.v > m.projection).length} of his last ${m.last10.length}.` : `Over ${m.line} in ${m.last10Over} of his last ${m.last10.length}.${m.seasonOver ? ` ${m.seasonOver.over} of ${m.seasonOver.games} this season.` : ''}` }),
      lastTenChart(m.last10, m.line ?? m.projection, card.name),
      m.line == null ? el('p', { class: 'tsl-fine', text: 'No sportsbook line yet, so the dashed line is our projection.' }) : null) : null,
    chart === 'pass' ? section(card.pass.kind === 'throws' ? 'Where he throws' : 'Where he gets targets',
      el('p', { class: 'tsl-text', text: `Share of his ${card.pass.kind === 'throws' ? 'passes' : 'targets'} in each area this season. Color and rank show the yards per target ${card.opponent} allows there: 1st allows the most.` }),
      passChart(card), zoneLegend(), el('p', { class: 'tsl-fine', text: `From ${card.pass.total} ${card.pass.kind === 'throws' ? 'passes' : 'targets'} this season, placed by ESPN's play-by-play.` })) : null,
    chart === 'run' ? section('Where he runs',
      el('p', { class: 'tsl-text', text: `Share of his carries through each gap this season, with his yards per carry. Color and rank show the yards per carry ${card.opponent} allows there: 1st allows the most.` }),
      runChart(card), zoneLegend(), el('p', { class: 'tsl-fine', text: `From ${card.run.total} carries this season, placed by ESPN's play-by-play.` })) : null,
    el('div', { class: 'tsl-case-pair' }, [caseBox('over', 'Case for the over', m.case.over), caseBox('under', 'Case for the under', m.case.under)]),
    section(`${CARD_MARKETS[market]} a game`, el('div', { class: 'tsl-tiles' }, [tile('Season', one(m.avg.season)), tile('Last 3', one(m.avg.last3)), m.avg.venue != null ? tile(m.avg.venueLabel, one(m.avg.venue)) : null].filter(Boolean))),
    el('p', { class: 'tsl-fine', text: 'Built from his game logs, ESPN play-by-play and our projection. Research, not betting advice. 21+' })
  ];
  const dialog = $('playerCard');
  dialog.replaceChildren(...cardFrame({ title: p.name, meta: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${p.position || ''} · ${dayTime(p.kickoff)}`,
    tabs: markets.map(k => [k, CARD_MARKETS[k]]), active: market, body }));
  $('closeCard').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  if (!state.cards) loadCards().then(() => { if (dialog.open && state.cardId === String(playerId)) openCard(playerId, state.cardMarket); });
}

async function loadCards() {
  try { state.cards = await getJson('nfl_cards.json'); } catch { state.cards = { players: [] }; }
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

  renderVulnerable($('vulnerable'), current && !isGames ? state.cards?.vulnerable : null, { now, sport: 'NFL', onPlayer: id => openCard(id) });

  const list = $('boardList');
  if (!current) list.replaceChildren();
  else if (isGames) {
    const order = { in: 0, pre: 1, post: 2 };
    const sorted = [...games].sort((a, b) => order[gameState(a, now)] - order[gameState(b, now)] || Date.parse(a.kickoff) - Date.parse(b.kickoff));
    const note = page.gameTest ? el('p', { class: 'tsl-fine', text: testText(page.gameTest) }) : null;
    list.replaceChildren(...(sorted.length ? [note, ...sorted.map(game => gameCard(game, now))].filter(Boolean) : [empty('No games this week', 'Check back when the schedule is posted.')]));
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
    loadCards().then(render);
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
  $('boardList').addEventListener('toggle', event => { const id = event.target.dataset?.details; if (id) { if (event.target.open) state.open.add(id); else state.open.delete(id); } }, true);
  $('boardList').addEventListener('click', event => {
    if (event.target.id === 'showAll') { state.showAll = true; render(); }
    const ai = event.target.closest('[data-ai-game]')?.dataset.aiGame;
    if (ai) { aiRead(ai); return; }
    const id = event.target.closest('[data-player]')?.dataset.player;
    if (id) openCard(id, PROP_VIEWS.includes(state.view) ? state.view : state.view === 'receiving' ? 'receivingYards' : null);
  });
  $('playerCard').addEventListener('click', event => { const k = event.target.closest('[data-card-stat]')?.dataset.cardStat; if (k) openCard(state.cardId, k); });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nfl') start();
