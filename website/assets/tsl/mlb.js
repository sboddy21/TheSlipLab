// MLB page. Data: /data/mlb_page.json (games and boards), /data/mlb_cards.json
// (player cards, loaded on first open), /data/quality_report.json. Both data
// files are built by scripts/mlb/build_mlb_page.mjs. Pure helpers are exported
// for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { $, el, timeET, getJson, setNotice, paintHeader, loadProblem, easternDate } from './board.js';

export const BOARD_MAX_AGE_MS = 90 * 60_000; // the MLB refresh runs about hourly
export const PAGE_SIZE = 30;
export const reviewState = (report, now) => shared.reviewState(report, now, 'MLB');

export function boardIsCurrent(page, now) {
  const age = now - Date.parse(page?.generatedAt);
  return page?.sport === 'MLB' && page.date === easternDate(now) && age >= -60_000 && age <= BOARD_MAX_AGE_MS;
}

export function gameState(game, now) {
  if (game.state === 'post' || game.state === 'in') return game.state;
  return Date.parse(game.start) > now ? 'pre' : 'in';
}

const avg3 = v => (v == null ? '—' : Number(v).toFixed(3).replace(/^0/, ''));
const pct1 = v => (v == null ? '—' : `${(v * 100).toFixed(1)}%`);
const fixed = (v, d = 1) => (v == null ? '—' : Number(v).toFixed(d));

export const MARKETS = {
  hr: { label: 'Home runs', sort: (a, b) => b.hrChance - a.hrChance || (b.hrRank ?? 0) - (a.hrRank ?? 0),
    columns: [['HR chance', p => `${fixed(p.hrChance)}%`], ['Season HR', p => p.hr], ['OPS', p => avg3(p.ops)]] },
  hits: { label: 'Hits', sort: (a, b) => (b.expHits ?? -1) - (a.expHits ?? -1),
    columns: [['Exp. hits', p => fixed(p.expHits, 2)], ['AVG', p => avg3(p.avg)], ['Exp. PA', p => fixed(p.expectedPa)]] },
  tb: { label: 'Total bases', sort: (a, b) => (b.expTb ?? -1) - (a.expTb ?? -1),
    columns: [['Exp. TB', p => fixed(p.expTb, 2)], ['Season HR', p => p.hr], ['OPS', p => avg3(p.ops)]] }
};

// Hitters in games that haven't started, from the chosen games, best first.
export function boardRows(page, { market = 'hr', games = [], now }) {
  const byId = new Map((page?.games || []).map(game => [game.id, game]));
  return (page?.players || []).filter(p => {
    const game = byId.get(p.gameId);
    return game && gameState(game, now) === 'pre' && (!games.length || games.includes(p.gameId)) && (market === 'hr' || p[market === 'hits' ? 'expHits' : 'expTb'] != null);
  }).sort(MARKETS[market].sort);
}

// Zone cell: slugging shaded in five steps; under 5 at-bats is too thin to judge.
export function zoneCell(slg, ab) {
  if (!(ab >= 5)) return { text: '–', level: 'thin' };
  const level = slg >= 0.8 ? 4 : slg >= 0.6 ? 3 : slg >= 0.45 ? 2 : slg >= 0.3 ? 1 : 0;
  return { text: avg3(slg), level };
}

// Statcast hit coordinates to feet from home plate (x toward right field,
// y toward center): home near (125.42, 203), 2.39 ft per unit, fitted to
// Statcast's own measured distances. The same space the park outlines use.
export const HOME = [125.42, 203];
export const FEET_PER_UNIT = 2.39;
export const toFeet = ([x, y]) => [(x - HOME[0]) * FEET_PER_UNIT, (HOME[1] - y) * FEET_PER_UNIT];
export const DEFAULT_ANGLES = Array.from({ length: 61 }, (_, i) => -45 + 1.5 * i);

// Points of a park's wall in feet; a plain 330/400/330 field when unknown.
export function wallPoints(park, angles = DEFAULT_ANGLES) {
  const wall = park?.wall?.length === angles.length ? park.wall : angles.map(a => 330 + 70 * Math.cos(a * Math.PI / 90));
  return angles.map((a, i) => [wall[i] * Math.sin(a * Math.PI / 180), wall[i] * Math.cos(a * Math.PI / 180)]);
}

// MLB's fence distances, left to right, for the labels.
export function dimensionLabels(park) {
  const d = park?.dimensions || {};
  return [['LF', d.leftLine, -45], ['LC', d.leftCenter, -22.5], ['CF', d.center, 0], ['RC', d.rightCenter, 22.5], ['RF', d.rightLine, 45]]
    .filter(([, feet]) => Number.isFinite(feet)).map(([label, feet, angle]) => ({ label, feet, angle }));
}

export function weatherLine(game, park) {
  const w = game.weather;
  if (park?.roof === 'Dome') return 'Indoors (dome)';
  if (!w) return 'No forecast yet';
  const wind = w.wind ? (w.wind.text === 'Calm' ? `calm (${Math.round(w.windMph)} mph)` : `${Math.round(w.windMph)} mph, ${w.wind.text.toLowerCase()}`) : `${Math.round(w.windMph ?? 0)} mph`;
  return `${Math.round(w.tempF)}°F, wind ${wind}${w.precipChance != null ? `, ${Math.round(w.precipChance)}% chance of rain` : ''}${park?.roof === 'Retractable' ? ' (retractable roof: may be closed)' : ''}`;
}
export const SPRAY_KINDS = ['Out', 'Single', 'Double or triple', 'Home run'];
export function sprayView(spray) {
  if (!spray?.points?.length) return null;
  // Outs first so hits and home runs draw on top.
  const points = [...spray.points].sort((a, b) => a[2] - b[2]);
  const pct = v => `${Math.round(v * 100)}%`;
  return { points, shown: spray.points.length, total: spray.battedBalls, thin: spray.battedBalls < 30,
    split: [['Pull', pct(spray.pull)], ['Center', pct(spray.center)], ['Opposite', pct(spray.oppo)]] };
}

// Plain facts behind the pick, all from the data on the card.
export function whyFacts(player, card, pitcher, game, rank, total, park = null) {
  const facts = [];
  if (player.hrChance != null) facts.push(`${fixed(player.hrChance)}% chance to homer${rank ? `, #${rank} of ${total} hitters in games that haven't started` : ''}.`);
  const s = card?.season;
  if (s?.pa) facts.push(`${s.hr} home runs in ${s.pa} plate appearances this season (one every ${s.hr ? Math.round(s.pa / s.hr) : '—'} PA).`);
  const hand = pitcher?.hand?.[0];
  const sp = hand === 'L' ? card?.splits?.vsL : hand === 'R' ? card?.splits?.vsR : null;
  if (sp) facts.push(`Against ${hand === 'L' ? 'left' : 'right'}-handed pitching: ${avg3(sp.ops)} OPS and ${sp.hr} HR in ${sp.pa} PA.`);
  if (pitcher?.stats) facts.push(`${pitcher.name} allows ${fixed(pitcher.stats.hrPer9, 2)} home runs per 9 innings (${pitcher.stats.homeRuns} in ${pitcher.stats.innings} IP).`);
  if (card?.statcast) facts.push(`Barrels on ${pct1(card.statcast.barrel)} of batted balls, ${fixed(card.statcast.exitVelo)} mph average exit velocity (Statcast, last ${card.statcast.windowDays} days).`);
  if (game?.weather || park?.roof === 'Dome') facts.push(`${game.venue}: ${weatherLine(game, park)}.`);
  return facts;
}
export const weather = w => [w.tempF != null ? `${Math.round(w.tempF)}°F` : null, w.windMph != null ? `wind ${Math.round(w.windMph)} mph${w.windFrom ? ` from ${w.windFrom}` : ''}` : null, w.humidity != null ? `${Math.round(w.humidity)}% humidity` : null].filter(Boolean).join(', ');

// --------------------------------------------------------------- rendering

const state = { page: null, cards: null, spray: null, report: null, market: 'hr', games: [], showAll: false, loading: false };
const tile = (label, value) => el('div', { class: 'tsl-tile' }, [el('p', { class: 'tsl-tile__label', text: label }), el('p', { class: 'tsl-tile__value', text: value })]);
const section = (id, title, ...children) => el('section', { class: 'tsl-card tsl-stack', id }, [el('h3', { class: 'tsl-h3', text: title }), ...children.flat()]);
const table = (head, rows) => el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
  el('thead', {}, el('tr', {}, head.map((h, i) => el('th', { scope: 'col', class: i ? 'tsl-cell-num' : null, text: h })))),
  el('tbody', {}, rows.map(row => el('tr', {}, row.map((c, i) => (i ? el('td', { class: 'tsl-cell-num', text: c }) : el('th', { scope: 'row', text: c }))))))
]));
const kv = pairs => el('dl', { class: 'tsl-kv' }, pairs.filter(([, v]) => v != null && v !== '').map(([k, v]) => el('div', {}, [el('dt', { text: k }), el('dd', { text: String(v) })])));

const SVG = 'http://www.w3.org/2000/svg';
const svg = (tag, attrs = {}, children = []) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, String(value));
  for (const child of [children].flat()) if (child) node.append(child);
  return node;
};

// A ballpark in feet: fair territory, infield, MLB's fence distances, and
// optional batted balls and wind arrow. SVG y runs down, so y is negated.
function parkSvg(park, angles, { label, dots = [], wind = null, small = false } = {}) {
  const wall = wallPoints(park, angles || undefined);
  const xy = ([x, y]) => `${x.toFixed(1)} ${(-y).toFixed(1)}`;
  const fair = `M 0 0 L ${wall.map(xy).join(' L ')} Z`;
  const base = 90 / Math.SQRT2;
  const children = [
    svg('path', { class: 'tsl-spray__grass', d: fair }),
    svg('path', { class: 'tsl-spray__line', d: `M 0 0 L ${xy([95 * Math.sin(-Math.PI / 4), 95 * Math.cos(Math.PI / 4)])} A 95 95 0 0 1 ${xy([95 * Math.sin(Math.PI / 4), 95 * Math.cos(Math.PI / 4)])} Z` }),
    svg('path', { class: 'tsl-spray__line', d: `M 0 0 L ${base} ${-base} L 0 ${-2 * base} L ${-base} ${-base} Z` }),
    svg('path', { class: 'tsl-park__wall', d: `M ${wall.map(xy).join(' L ')}` })
  ];
  for (const [x, y, t] of dots) {
    const [fx, fy] = toFeet([x, y]);
    children.push(svg('circle', { class: `tsl-spray__dot tsl-spray__dot--${t}`, cx: fx.toFixed(1), cy: (-fy).toFixed(1), r: t === 3 ? 8 : 6 }));
  }
  if (!small || !dots.length) for (const d of dimensionLabels(park)) {
    const pole = Math.abs(d.angle) === 45, r = d.feet + (pole ? 8 : 26), rad = d.angle * Math.PI / 180;
    const x = r * Math.sin(rad) + (pole ? Math.sign(d.angle) * 14 : 0);
    children.push(svg('text', { class: 'tsl-park__label', x: x.toFixed(1), y: (-r * Math.cos(rad)).toFixed(1), 'text-anchor': pole ? (d.angle < 0 ? 'end' : 'start') : 'middle' }, document.createTextNode(String(d.feet))));
  }
  if (wind && wind.text !== 'Calm') {
    // Arrow pointing the way the wind blows, relative to the field (0 = out to center).
    children.push(svg('g', { class: 'tsl-park__wind', transform: `translate(0 -215) rotate(${wind.angle})` }, [
      svg('line', { x1: 0, y1: 55, x2: 0, y2: -45 }),
      svg('path', { d: 'M -18 -30 L 0 -62 L 18 -30 Z' })
    ]));
  }
  return svg('svg', { class: 'tsl-spray', viewBox: '-395 -470 790 500', role: 'img', 'aria-label': label }, children);
}

function sprayChart(name, spray, park, angles) {
  const view = sprayView(spray);
  if (!view) return el('p', { class: 'tsl-meta', text: state.spray ? 'No batted-ball locations yet this season.' : 'Loading…' });
  const field = parkSvg(park, angles, { label: `${name} spray chart${park ? ` on ${park.name}` : ''}: ${view.split.map(([k, v]) => `${k.toLowerCase()} ${v}`).join(', ')}`, dots: view.points, small: true });
  return el('div', { class: 'tsl-spray-wrap' }, [field, el('div', { class: 'tsl-stack' }, [
    el('div', { class: 'tsl-tiles' }, view.split.map(([k, v]) => tile(k, v))),
    el('div', { class: 'tsl-legend' }, SPRAY_KINDS.map((k, i) => el('span', {}, [el('span', { class: `tsl-swatch tsl-swatch--${i}` }), k]))),
    el('p', { class: 'tsl-fine', text: `His ${view.shown === view.total ? view.total : `latest ${view.shown} of ${view.total}`} balls in play this season (Statcast), from every park he played in, drawn on ${park ? `tonight's park, ${park.name}` : 'a standard field'}. Pull, center and opposite field use all ${view.total}.${view.thin ? ' Small sample so far.' : ''}` })
  ])]);
}

function parkCard(game, now) {
  const page = state.page, park = page.parks?.[game.park] || null, w = game.weather;
  const dims = dimensionLabels(park);
  const st = gameState(game, now);
  const when = st === 'pre' ? timeET(game.start) : st === 'post' ? 'Final' : 'Live';
  const dome = park?.roof === 'Dome';
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack' }, [
    el('div', {}, [el('h3', { class: 'tsl-h3', text: `${game.away.name} at ${game.home.name}` }),
      el('p', { class: 'tsl-meta', text: `${when} · ${game.venue}${park?.roof ? ` · ${park.roof === 'Open' ? 'open air' : park.roof === 'Dome' ? 'dome' : 'retractable roof'}` : ''}${park?.elevation ? ` · ${Math.round(park.elevation).toLocaleString()} ft elevation` : ''}` })]),
    parkSvg(park, page.parkAngles, { label: `${game.venue}: ${dims.map(d => `${d.label} ${d.feet} feet`).join(', ')}${w?.wind && !dome ? `. Wind ${w.wind.text.toLowerCase()}` : ''}`, wind: dome ? null : w?.wind }),
    el('div', { class: 'tsl-tiles' }, dome ? [tile('Roof', 'Dome'), tile('Weather', 'Indoors')] : w ? [
      tile('Temp', `${Math.round(w.tempF)}°F`), tile('Wind', `${Math.round(w.windMph)} mph`), tile('Rain chance', w.precipChance != null ? `${Math.round(w.precipChance)}%` : '—'), tile('Humidity', `${Math.round(w.humidity)}%`)
    ] : [tile('Weather', 'No forecast yet')]),
    el('p', { class: 'tsl-text', text: dome ? 'Played indoors, so wind and rain don’t apply.' : w ? `${w.wind ? `Wind: ${w.wind.text.toLowerCase()}${w.windFrom ? ` (from the ${w.windFrom})` : ''}.` : ''}${park?.roof === 'Retractable' ? ' Retractable roof: if it’s closed, none of this applies.' : ''}` : '' }),
    el('p', { class: 'tsl-fine', text: `${dims.length ? `Fences (MLB): ${dims.map(d => `${d.label} ${d.feet}`).join(' · ')}. ` : ''}${park?.outline === 'traced' ? 'Outline traced from the real park.' : park?.outline === 'from MLB distances' ? 'Outline drawn from MLB’s fence distances.' : 'Outline not available; standard field shown.'}${w?.forecastFor ? ` Forecast for ${timeET(w.forecastFor)}.` : w ? ' Conditions at the last update.' : ''}` })
  ]);
}

function zoneMap(title, grid, caption) {
  if (!grid) return el('div', {}, [el('h4', { class: 'tsl-label', text: title }), el('p', { class: 'tsl-meta', text: 'No pitch-location data yet.' })]);
  return el('div', { class: 'tsl-stack' }, [
    el('h4', { class: 'tsl-label', text: title }),
    el('div', { class: 'tsl-zones', role: 'img', 'aria-label': `${title}: slugging by pitch location` }, grid.slg.map((slg, i) => {
      const cell = zoneCell(slg, grid.ab[i]);
      return el('span', { class: `tsl-zone tsl-zone--${cell.level}`, title: `${grid.ab[i]} AB · ${grid.hr[i] || 0} HR`, text: cell.text });
    })),
    el('p', { class: 'tsl-fine', text: caption })
  ]);
}

function openCard(playerId) {
  const page = state.page, p = page.players.find(x => x.id === playerId), card = state.cards?.players?.[playerId];
  const game = page.games.find(g => g.id === p.gameId), pitcher = page.pitchers[p.pitcherId];
  const oppSide = p.home ? game.away : game.home;
  const ranked = boardRows(page, { market: 'hr', now: Date.now() }), hrRank = ranked.findIndex(x => x.id === p.id) + 1;
  const dialog = $('playerCard');
  const s = card?.season, sc = card?.statcast;
  const jumps = [['why', 'Why'], ['season', 'Season'], ['matchup', 'Matchup'], ['pitches', 'Pitches'], ['zones', 'Zones'], ['spray', 'Spray'], ['park', 'Park'], ['bullpen', 'Bullpen'], ['lineup', 'Lineup'], ['recent', 'Recent']];
  dialog.replaceChildren(
    el('div', { class: 'tsl-dialog__head' }, [
      el('div', {}, [
        el('h2', { class: 'tsl-h2', id: 'playerCardTitle', text: p.name }),
        el('p', { class: 'tsl-meta', text: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opp} · ${timeET(game.start)}${pitcher ? ` · vs ${pitcher.name} (${pitcher.hand || '?'})` : ''}${p.spot ? ` · batting ${p.spot}${p.confirmed ? '' : ' (projected)'}` : ''}` })
      ]),
      el('div', { class: 'tsl-row' }, [
        el('div', {}, [el('p', { class: 'tsl-stat__value tsl-stat__value--md', text: `${fixed(p.hrChance)}%` }), el('p', { class: 'tsl-meta', text: 'chance to homer' })]),
        el('button', { class: 'tsl-btn', type: 'button', id: 'closeCard', text: 'Close' })
      ])
    ]),
    el('nav', { class: 'tsl-jump', 'aria-label': 'Card sections' }, jumps.map(([id, label]) => el('a', { href: `#card-${id}`, text: label }))),
    el('div', { class: 'tsl-dialog__body' }, !card ? [el('p', { class: 'tsl-meta', text: 'Loading the card…' })] : [
      section('card-why', `Why ${p.name.split(' ').slice(-1)[0]}`, el('ul', { class: 'tsl-stack tsl-text' }, whyFacts(p, card, pitcher, game, hrRank, ranked.length, page.parks?.[game.park]).map(f => el('li', { text: f })))),
      section('card-season', 'Season', el('div', { class: 'tsl-tiles' }, [
        tile('HR', s?.hr ?? '—'), tile('AVG', avg3(s?.avg)), tile('OBP', avg3(s?.obp)), tile('SLG', avg3(s?.slg)), tile('OPS', avg3(s?.ops)), tile('ISO', avg3(s?.iso)), tile('PA', s?.pa ?? '—'),
        tile('Exp. hits', fixed(p.expHits, 2)), tile('Exp. TB', fixed(p.expTb, 2))
      ]), sc ? el('div', { class: 'tsl-tiles' }, [tile('Barrel %', pct1(sc.barrel)), tile('Hard-hit %', pct1(sc.hardHit)), tile('Exit velo', `${fixed(sc.exitVelo)}`), tile('Launch angle', `${fixed(sc.launchAngle)}°`), tile('Sweet spot %', pct1(sc.sweetSpot)), tile('xwOBA on contact', avg3(sc.xwobacon))]) : null,
      sc ? el('p', { class: 'tsl-fine', text: `Statcast rates from ${sc.battedBalls} batted balls over the last ${sc.windowDays} days.` }) : null),
      section('card-matchup', 'Matchup', table(['Split', 'PA', 'AVG', 'OPS', 'HR'], [['vs LHP', card.splits.vsL], ['vs RHP', card.splits.vsR], ['Day', card.splits.day], ['Night', card.splits.night]].filter(([, v]) => v).map(([k, v]) => [k, v.pa, avg3(v.avg), avg3(v.ops), v.hr])),
        pitcher?.stats ? el('div', { class: 'tsl-stack' }, [el('h4', { class: 'tsl-label', text: `${pitcher.name} (${pitcher.hand || '?'}) this season` }), el('div', { class: 'tsl-tiles' }, [tile('ERA', fixed(pitcher.stats.era, 2)), tile('WHIP', fixed(pitcher.stats.whip, 2)), tile('HR/9', fixed(pitcher.stats.hrPer9, 2)), tile('HR allowed', pitcher.stats.homeRuns), tile('K/9', fixed(pitcher.stats.kPer9, 2)), tile('BB/9', fixed(pitcher.stats.bbPer9, 2)), tile('IP', pitcher.stats.innings)])]) : el('p', { class: 'tsl-meta', text: 'Opposing starter not announced yet.' })),
      section('card-pitches', 'By pitch type', card.pitches.length ? table(['Pitch', 'Seen', 'AVG', 'SLG', 'HR', 'Whiff %'], card.pitches.map(x => [x.pitch, x.seen, avg3(x.avg), avg3(x.slg), x.hr, pct1(x.whiff)])) : el('p', { class: 'tsl-meta', text: 'No pitch-type data yet.' }),
        el('p', { class: 'tsl-fine', text: 'His results against each pitch type (Statcast). Pitch types he has seen fewer than 20 times are left out.' })),
      section('card-zones', 'Zone matchup', el('div', { class: 'tsl-zone-pair' }, [
        zoneMap(`${p.name}: slugging by location`, card.zones, 'Where his damage comes from.'),
        zoneMap(pitcher ? `${pitcher.name}: slugging allowed` : 'Starter not announced', pitcher?.zones, 'Where this pitcher gets hit.')
      ]), el('div', { class: 'tsl-legend' }, ['Under .300', '.300+', '.450+', '.600+', '.800+'].map((t, i) => el('span', { class: `tsl-zone tsl-zone--${i}`, text: t })).concat(el('span', { class: 'tsl-zone tsl-zone--thin', text: 'Under 5 AB' }))),
        el('p', { class: 'tsl-fine', text: 'A 5×5 grid of the strike zone and its edges, from Statcast pitch locations. Hover a cell for at-bats and home runs.' })),
      section('card-spray', 'Spray chart', sprayChart(p.name, state.spray?.players?.[p.id], page.parks?.[game.park], page.parkAngles)),
      section('card-park', 'Park and weather', kv([['Ballpark', game.venue], ['Weather', weatherLine(game, page.parks?.[game.park])], ['First pitch', timeET(game.start)],
        ['Fences (MLB)', dimensionLabels(page.parks?.[game.park]).map(d => `${d.label} ${d.feet}`).join(' · ') || null]])),
      section('card-bullpen', `${oppSide.name} bullpen`, oppSide.bullpen ? [el('div', { class: 'tsl-tiles' }, [tile('Bullpen ERA', fixed(oppSide.bullpen.era, 2)), tile('HR/9', fixed(oppSide.bullpen.hrPer9, 2)), tile('Innings', fixed(oppSide.bullpen.innings, 1))]),
        oppSide.bullpen.mostHomers.length ? table(['Most homer-prone (10+ IP)', 'IP', 'HR', 'HR/9'], oppSide.bullpen.mostHomers.map(x => [`${x.name} (${x.hand})`, x.innings, x.homeRuns, fixed(x.hrPer9, 2)])) : null].filter(Boolean) : el('p', { class: 'tsl-meta', text: 'No bullpen data yet.' })),
      section('card-lineup', 'Lineup', kv([['Batting', card.lineup.spot ? `${card.lineup.spot}${card.lineup.confirmed ? ' (confirmed)' : ' (projected)'}` : 'Not posted'], ['Expected plate appearances', fixed(card.lineup.expectedPa, 2)], ['Bats ahead of him', card.lineup.before], ['Bats behind him', card.lineup.after]])),
      section('card-recent', 'Recent games', card.recent.games.length ? table(['Date', 'Opp', 'AB', 'H', 'HR', 'RBI', 'TB', 'K'], card.recent.games.map(g => [g.date.slice(5), g.opp, g.ab, g.h, g.hr, g.rbi, g.tb, g.k])) : el('p', { class: 'tsl-meta', text: 'No recent games.' }),
        card.recent.last15 ? el('p', { class: 'tsl-fine', text: `Last 15 games: ${avg3(card.recent.last15.avg)} AVG, ${avg3(card.recent.last15.ops)} OPS, ${card.recent.last15.hr} HR.` }) : null)
    ])
  );
  $('closeCard').addEventListener('click', () => dialog.close());
  if (!dialog.open) dialog.showModal();
  if (!state.cards || !state.spray) Promise.all([loadCards(), loadSpray()]).then(() => { if (dialog.open) openCard(playerId); });
}

async function loadSpray() {
  if (state.spray) return;
  try { state.spray = await getJson('mlb_spray.json'); } catch { state.spray = { players: {} }; }
}

async function loadCards() {
  if (state.cards) return;
  try { state.cards = await getJson('mlb_cards.json'); } catch { state.cards = { players: {} }; }
}

function gameCard(game, now) {
  const st = gameState(game, now);
  const status = st === 'pre' ? timeET(game.start) : st === 'post' ? `Final · ${game.away.abbr} ${game.away.score ?? '–'}, ${game.home.abbr} ${game.home.score ?? '–'}` : `Live · ${game.away.abbr} ${game.away.score ?? 0}, ${game.home.abbr} ${game.home.score ?? 0}${game.inning ? ` · ${game.inning}` : ''}`;
  const sp = id => { const p = state.page.pitchers[id]; return p ? `${p.name} (${p.hand || '?'})${p.stats ? ` · ${fixed(p.stats.era, 2)} ERA · ${fixed(p.stats.hrPer9, 2)} HR/9` : ''}` : 'Not announced'; };
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${game.id}` }, [
    el('div', {}, [el('h3', { class: 'tsl-h3', text: `${game.away.name} at ${game.home.name}` }), el('p', { class: 'tsl-meta', text: `${status} · ${game.venue}` })]),
    kv([[`${game.away.abbr} starter`, sp(game.away.pitcherId)], [`${game.home.abbr} starter`, sp(game.home.pitcherId)], ['Weather', weatherLine(game, state.page.parks?.[game.park])],
      ['Bullpens (ERA · HR/9)', [game.away, game.home].map(t => `${t.abbr} ${t.bullpen ? `${fixed(t.bullpen.era, 2)} · ${fixed(t.bullpen.hrPer9, 2)}` : '—'}`).join('   ')]])
  ]);
}

function render() {
  const now = Date.now(), page = state.page;
  if (!page) return;
  // The board is only as fresh as its HR chances, which come from an earlier refresh step.
  const asOf = { ...page, generatedAt: [page.generatedAt, page.probabilitiesAt].filter(Boolean).sort()[0] };
  const current = boardIsCurrent(asOf, now);
  setNotice(paintHeader(asOf, state.report, { now, current, sport: 'MLB', hiddenWhenStale: 'Boards' }));
  for (const b of document.querySelectorAll('[data-market]')) b.setAttribute('aria-pressed', String(b.dataset.market === state.market));
  const upcoming = page.games.filter(g => gameState(g, now) === 'pre');
  state.games = state.games.filter(id => upcoming.some(g => g.id === id));
  $('gamePicker').replaceChildren(
    el('button', { class: 'tsl-pill', type: 'button', 'data-game': 'all', 'aria-pressed': String(!state.games.length), text: `All games · ${upcoming.length}` }),
    ...upcoming.map(g => el('button', { class: 'tsl-pill', type: 'button', 'data-game': g.id, 'aria-pressed': String(state.games.includes(g.id)), text: `${g.away.abbr} @ ${g.home.abbr} · ${timeET(g.start).replace(' ET', '')}` })));
  const parksView = state.market === 'parks';
  $('gamePicker').hidden = !current || !upcoming.length || parksView;

  const list = $('boardList');
  if (!current) list.replaceChildren();
  else if (parksView && page.games.length) {
    // Every game today, upcoming first: the park, its fences and the first-pitch forecast.
    const order = { pre: 0, in: 1, post: 2 };
    list.replaceChildren(el('div', { class: 'tsl-grid tsl-grid--wide' }, [...page.games]
      .sort((a, b) => order[gameState(a, now)] - order[gameState(b, now)] || Date.parse(a.start) - Date.parse(b.start)).map(g => parkCard(g, now))));
  }
  else if (!page.games.length) list.replaceChildren(el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: 'No MLB games today' }), el('p', { class: 'tsl-meta', text: 'Boards return on the next game day.' })]));
  else {
    const rows = boardRows(page, { market: state.market, games: state.games, now });
    const shown = state.showAll ? rows : rows.slice(0, PAGE_SIZE);
    const cols = MARKETS[state.market].columns;
    list.replaceChildren(...(rows.length ? [
      el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
        el('thead', {}, el('tr', {}, [el('th', { scope: 'col', text: 'Hitter' }), ...cols.map(([l]) => el('th', { scope: 'col', class: 'tsl-cell-num', text: l }))])),
        el('tbody', {}, shown.map(p => el('tr', {}, [
          el('th', { scope: 'row' }, [el('button', { class: 'tsl-linkbtn', type: 'button', 'data-player': p.id, text: p.name }), el('br'),
            el('span', { class: 'tsl-meta', text: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opp}${p.spot ? ` · #${p.spot}${p.confirmed ? '' : '?'}` : ''}${page.pitchers[p.pitcherId] ? ` · vs ${page.pitchers[p.pitcherId].name.split(' ').slice(-1)[0]}` : ''}` })]),
          ...cols.map(([, f]) => el('td', { class: 'tsl-cell-num', text: String(f(p)) }))
        ])))
      ])),
      !state.showAll && rows.length > PAGE_SIZE ? el('button', { class: 'tsl-btn', type: 'button', id: 'showAll', text: `Show all ${rows.length} hitters` }) : null
    ] : [el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: 'Today’s games have all started' }), el('p', { class: 'tsl-meta', text: 'See the games below for scores.' })])]));
  }
  const order = { in: 0, pre: 1, post: 2 };
  $('gameList').replaceChildren(...[...page.games].sort((a, b) => order[gameState(a, now)] - order[gameState(b, now)] || Date.parse(a.start) - Date.parse(b.start)).map(g => gameCard(g, now)));
  $('gamesHeading').hidden = !page.games.length || parksView;
  $('gameList').hidden = parksView;
  $('boardNote').hidden = parksView;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('mlb_page.json');
    $('boardSkeleton').hidden = true;
    render();
    state.report = await getJson('quality_report.json').catch(() => null);
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (!state.page || error.status === 401 || error.status === 403) setNotice(error.status === 404 ? { kind: 'warn', title: 'No MLB board yet', text: ' It appears after the next MLB data refresh.' } : loadProblem(error, { page: '/mlb.html', sportName: 'MLB' }));
  } finally { state.loading = false; }
}

function start() {
  for (const b of document.querySelectorAll('[data-market]')) b.addEventListener('click', () => { state.market = b.dataset.market; state.showAll = false; render(); });
  $('gamePicker').addEventListener('click', e => {
    const id = e.target.closest('[data-game]')?.dataset.game; if (!id) return;
    state.games = id === 'all' ? [] : state.games.includes(id) ? state.games.filter(g => g !== id) : [...state.games, id];
    state.showAll = false; render();
  });
  $('boardList').addEventListener('click', e => {
    if (e.target.id === 'showAll') { state.showAll = true; render(); return; }
    const id = e.target.closest('[data-player]')?.dataset.player; if (id) openCard(id);
  });
  $('playerCard').addEventListener('click', e => { if (e.target === $('playerCard')) $('playerCard').close(); });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 120_000);
  setInterval(render, 60_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'mlb') start();
