// College football page. Data: /data/cfb_page.json (built by
// scripts/cfb/build_cfb_page.mjs after each refresh), /data/quality_report.json.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { $, el, getJson, setNotice, paintHeader, loadProblem, easternDate, pct } from './board.js';
import { modelLineGap } from '../../lib/model-line.mjs';
import { americanFromProbability } from '../cfb-edge.mjs';

export const BOARD_MAX_AGE_MS = 60 * 60_000;      // refresh runs every 15 minutes in season
export const LINE_MAX_AGE_MS = 6 * 3600_000;      // older lines aren't shown
export const MARGIN_SD = 16;                       // see scripts/cfb/build_cfb_page.mjs
export const reviewState = (report, now) => shared.reviewState(report, now, 'NCAAF');
let paintRings = () => {};

export function boardIsCurrent(page, now) {
  const age = now - Date.parse(page?.generatedAt);
  return page?.sport === 'NCAAF' && age >= -60_000 && age <= BOARD_MAX_AGE_MS;
}

const dayTime = iso => new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) + ' ET';
const signed = n => (n > 0 ? `+${n}` : String(n)).replace('-', '−');
const label = team => `${team.rank ? `(${team.rank}) ` : ''}${team.name}`;

export function gameState(game, now) {
  if (game.completed || game.state === 'post') return 'post';
  if (game.state === 'in') return 'in';
  return Date.parse(game.kickoff) > now ? 'pre' : 'in';
}

// The CFP availability report on the card: who's out for each team, QBs first.
const POSTED = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export function availabilityView(game) {
  const a = game.availability;
  if (!a) return null;
  const side = s => {
    const players = (a[s] || []).slice().sort((x, y) => (y.pos === 'QB') - (x.pos === 'QB'));
    if (!players.length) return `${game[s].short}: nobody listed`;
    const shown = players.slice(0, 5).map(p => `${p.pos ? `${p.pos} ` : ''}${p.name}${/^out$/i.test(p.status) ? '' : ` (${p.status.toLowerCase()})`}`);
    return `${game[s].short}: ${shown.join(', ')}${players.length > 5 ? ` and ${players.length - 5} more` : ''}`;
  };
  const qbs = ['away', 'home'].flatMap(s => (a[s] || []).filter(p => p.pos === 'QB' && /^(out|doubtful)/i.test(p.status)).map(p => `${game[s].short} QB ${p.name}`));
  return { title: `Official availability report${a.report ? ` (${a.report})` : ''}${a.postedAt ? `, posted ${POSTED(a.postedAt)} ET` : ''}`, lines: [side('away'), side('home')], qbOut: qbs };
}

export function gameView(game, now) {
  const state = gameState(game, now);
  const p = game.projection;
  const homeChance = p?.homeWinChance ?? null;
  const favorite = homeChance == null ? null : homeChance >= 0.5 ? 'home' : 'away';
  const chance = favorite == null ? null : favorite === 'home' ? homeChance : 1 - homeChance;
  const lineFresh = game.line && now - Date.parse(game.line.lineSeenAt) <= LINE_MAX_AGE_MS;
  const line = state === 'pre' && lineFresh ? game.line : null;
  let spreadText = null;
  if (line?.homeSpread != null) spreadText = line.homeSpread === 0 ? 'Pick ’em' : `${(line.homeSpread < 0 ? game.home : game.away).short} ${signed(-Math.abs(line.homeSpread))}`;
  const gap = line?.homeSpread != null && homeChance != null
    ? modelLineGap({ homeProbability: homeChance, side: favorite, score: { margin: { sd: MARGIN_SD } } }, line.homeSpread) : null;
  const projected = p ? `Projected ${game.away.short} ${Math.round(p.awayScore)}, ${game.home.short} ${Math.round(p.homeScore)}` : null;
  let status;
  if (state === 'pre') status = dayTime(game.kickoff);
  else if (state === 'post') status = `Final · ${game.away.short} ${game.away.score ?? '–'}, ${game.home.short} ${game.home.score ?? '–'}`;
  else status = `Live · ${game.away.short} ${game.away.score ?? 0}, ${game.home.short} ${game.home.score ?? 0}${game.status ? ` · ${game.status}` : ''}`;
  let result = null;
  if (state === 'post' && favorite && Number.isFinite(game.home.score) && Number.isFinite(game.away.score) && game.home.score !== game.away.score) {
    const won = (game.home.score > game.away.score) === (favorite === 'home');
    result = `The model favored ${game[favorite].short} (${pct(chance)}): ${won ? 'right' : 'wrong'}`;
  }
  return {
    id: game.id, kickoff: game.kickoff, state, matchup: `${label(game.away)} ${game.neutral ? 'vs' : 'at'} ${label(game.home)}`,
    favorite: favorite ? game[favorite].name : null, chance, projected, status, result,
    lines: [spreadText, line?.total != null ? `O/U ${line.total}` : null].filter(Boolean),
    disagreement: gap?.disagrees ? gap : null, limited: Boolean(p?.limited), hasLine: Boolean(line),
    context: [game.neutral ? 'Neutral site' : null, game.venue, game.broadcast].filter(Boolean).join(' · '),
    availability: state === 'post' ? null : availabilityView(game)
  };
}

const odds = p => { const v = americanFromProbability(p); return v == null ? null : (v > 0 ? `+${v}` : String(v).replace('-', '−')); };
const spreadNum = n => (Math.abs(n) < 0.05 ? 'PK' : signed(Math.round(n * 10) / 10));
const one = n => (Math.round(n * 10) / 10).toFixed(1);
const rate = n => (n > 0 ? `+${one(n)}` : `−${one(Math.abs(n))}`);

// What the Details section shows for an upcoming game: the model's own
// moneyline, spread and total next to the line, and why it projects the score.
export function gameDetails(game, view) {
  const p = game.projection;
  if (!p || view.state !== 'pre') return null;
  const home = game.home, away = game.away;
  const fav = p.margin >= 0 ? home : away, dog = fav === home ? away : home;
  const favChance = p.homeWinChance == null ? null : fav === home ? p.homeWinChance : 1 - p.homeWinChance;
  const line = view.hasLine ? game.line : null;
  const moneyline = favChance == null ? null : { text: `${fav.short} ${pct(favChance)} to win`, odds: `Model odds: ${fav.short} ${odds(favChance)} · ${dog.short} ${odds(1 - favChance)}` };
  const modelSpread = Math.abs(p.margin) < 0.5 ? 'Pick ’em' : `${fav.short} ${spreadNum(-Math.abs(p.margin))}`;
  let spread = { model: modelSpread, line: null, side: null };
  if (line?.homeSpread != null) {
    const gap = p.margin + line.homeSpread;
    spread = { model: modelSpread, line: view.lines[0] || null,
      side: Math.abs(gap) < 0.5 ? 'Model matches the line' : gap > 0 ? `Model side: ${home.short} ${spreadNum(line.homeSpread)} (by ${one(Math.abs(gap))})` : `Model side: ${away.short} ${spreadNum(-line.homeSpread)} (by ${one(Math.abs(gap))})` };
  }
  let total = { model: one(p.total), line: null, side: null };
  if (line?.total != null) {
    const gap = p.total - line.total;
    total = { model: one(p.total), line: `O/U ${line.total}`, side: Math.abs(gap) < 0.5 ? 'Model matches the line' : `Model side: ${gap > 0 ? 'Over' : 'Under'} ${line.total} (by ${one(Math.abs(gap))})` };
  }
  const r = p.ratings;
  const why = [`Projected ${away.short} ${Math.round(p.awayScore)}, ${home.short} ${Math.round(p.homeScore)}${game.neutral ? ' on a neutral field' : `, with ${home.short} at home`}.`];
  if (r) {
    why.push(`${home.name}: offense ${rate(r.home.offense)}, defense ${rate(r.home.defense)} points per game against an average team.`);
    why.push(`${away.name}: offense ${rate(r.away.offense)}, defense ${rate(r.away.defense)}.`);
  }
  if (p.limited) why.push('One team has few games against opponents the ratings can compare, so this is less reliable.');
  if (line?.homeSpread != null && Math.sign(p.margin) !== Math.sign(-line.homeSpread) && line.homeSpread !== 0) why.push('The model and the line disagree on who should win.');
  return { moneyline, spread, total, why };
}

export function recordMeta(r) {
  const f = r.flagged;
  return `Winner picks saved before kickoff this postseason${r.pending ? `; ${r.pending} still to play` : ''}.`
    + (f && f.wins + f.losses ? ` Not counted: ${f.wins + f.losses} game${f.wins + f.losses > 1 ? 's' : ''} flagged far from the line before kickoff (${f.wins}–${f.losses}).` : '');
}

export function testText(t) {
  const parts = [`In a ${t.season} test on ${t.games.toLocaleString()} games, each predicted using only earlier results, the model picked the winner ${t.modelWinnerRate}% of the time. The betting line picked ${t.lineWinnerRate}%: a bit better.`];
  const rec = (r, what) => `${what}, the model's side went ${r.wins.toLocaleString()}–${r.losses.toLocaleString()} (${r.rate}%)`;
  const sides = [t.spread && rec(t.spread, 'Against the spread'), t.total && rec(t.total, 'On totals')].filter(Boolean);
  if (sides.length) parts.push(`${sides.join('. ')}. Close to a coin flip: the line is hard to beat, so treat the spread and total as research.`);
  return parts.join(' ');
}

const byKickoff = (a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff);
export function filterGames(views, filter) {
  if (filter === 'upcoming') return views.filter(view => view.state === 'pre').sort(byKickoff);
  if (filter === 'live') return views.filter(view => view.state === 'in').sort(byKickoff);
  if (filter === 'final') return views.filter(view => view.state === 'post').sort((a, b) => byKickoff(b, a));
  return views;
}

// --------------------------------------------------------------- rendering

const state = { page: null, report: null, filter: 'upcoming', chosen: false, loading: false, ai: new Map() };

const mini = (label, lines) => el('div', { class: 'tsl-card tsl-card--muted' }, [el('p', { class: 'tsl-label', text: label }), ...lines.filter(Boolean).map((t, i) => el('p', { class: i ? 'tsl-meta tsl-mt-1' : 'tsl-h3 tsl-mt-1', text: t }))]);

function aiBlock(id) {
  const read = state.ai.get(id);
  if (!read) return [el('button', { class: 'tsl-btn', type: 'button', 'data-ai-game': id, text: 'Get the AI matchup read' })];
  if (read.loading) return [el('p', { class: 'tsl-meta', text: 'Writing the matchup read…' })];
  if (read.error) return [el('p', { class: 'tsl-msg tsl-msg--error', text: read.error }), el('button', { class: 'tsl-btn', type: 'button', 'data-ai-game': id, text: 'Try again' })];
  const a = read.data;
  return [
    el('p', { class: 'tsl-h3', text: a.headline }),
    el('p', { class: 'tsl-text', text: a.overview }),
    el('div', { class: 'tsl-grid' }, [mini('Moneyline', [a.moneyline]), mini('Spread', [a.spread]), mini('Total', [a.total])].map(card => { card.lastChild.className = 'tsl-text tsl-mt-1'; return card; })),
    a.risks?.length ? el('div', {}, [el('p', { class: 'tsl-label', text: 'What could go wrong' }), el('ul', { class: 'tsl-stack tsl-text' }, a.risks.map(t => el('li', { text: t })))]) : null,
    el('p', { class: 'tsl-fine', text: 'Written by AI from the model\'s numbers and the line. Research, not betting advice.' })
  ];
}

function details(view, d) {
  return el('details', { class: 'tsl-details' }, [
    el('summary', { text: 'Details' }),
    el('div', { class: 'tsl-details__body' }, [
      el('div', { class: 'tsl-grid' }, [
        mini('Moneyline', [d.moneyline?.text, d.moneyline?.odds]),
        mini('Spread', [`Model: ${d.spread.model}`, d.spread.line ? `Line: ${d.spread.line}` : 'No line posted', d.spread.side]),
        mini('Total', [`Model: ${d.total.model} points`, d.total.line ? `Line: ${d.total.line}` : 'No line posted', d.total.side])
      ]),
      el('div', {}, [el('p', { class: 'tsl-label', text: 'Why' }), el('ul', { class: 'tsl-stack tsl-text' }, d.why.map(t => el('li', { text: t })))]),
      el('div', { class: 'tsl-stack', 'aria-live': 'polite' }, aiBlock(view.id))
    ])
  ]);
}

// Dec 30 2026: in bowl season a big gap is usually players out, not a
// chance the line missed. Said plainly so nobody reads it as a tip.
export const farText = view => `Far from the betting line: the line gives ${view.favorite} ${pct(view.disagreement.market)}. Usually opt-outs or injuries our ratings can't see. Not counted in our record.`;

function gameCard(view) {
  const ring = view.chance != null && view.state === 'pre'
    ? el('span', { class: 'tsl-ring', 'data-p': String(Math.round(view.chance * 100)) }, el('span', { class: 'tsl-ring__value', text: pct(view.chance) })) : null;
  const meta = [view.state === 'pre' && view.favorite ? `Favored: ${view.favorite}` : null, view.status].filter(Boolean).join(' · ');
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${view.id}` }, [
    el('div', { class: 'tsl-game' }, [
      ring,
      el('div', { class: 'tsl-game__body' }, [el('h3', { class: 'tsl-h3', text: view.matchup }), el('p', { class: 'tsl-meta', text: meta })]),
      view.lines.length ? el('p', { class: 'tsl-game__lines' }, view.lines.flatMap((line, i) => (i ? [el('br'), line] : [line]))) : null
    ]),
    view.state !== 'post' && view.projected ? el('p', { class: 'tsl-text', text: view.projected }) : null,
    view.result ? el('p', { class: 'tsl-text', text: view.result }) : null,
    view.limited && view.state === 'pre' ? el('p', { class: 'tsl-badge tsl-badge--warn', text: 'Limited data for one team: less reliable' }) : null,
    view.disagreement ? el('p', { class: 'tsl-badge tsl-badge--warn', text: farText(view) }) : null,
    view.availability?.qbOut.length ? el('p', { class: 'tsl-badge tsl-badge--warn', text: `QB out: ${view.availability.qbOut.join(', ')}` }) : null,
    view.availability ? el('div', { class: 'tsl-stack' }, [el('p', { class: 'tsl-label', text: view.availability.title }), ...view.availability.lines.map(line => el('p', { class: 'tsl-meta', text: line }))]) : null,
    view.context ? el('p', { class: 'tsl-fine', text: view.context }) : null,
    view.details ? details(view, view.details) : null
  ]);
}

function render() {
  const now = Date.now();
  const page = state.page;
  if (!page) return;
  const current = boardIsCurrent(page, now);
  setNotice(paintHeader({ ...page, date: easternDate(now) }, state.report, { now, current, sport: 'NCAAF', hiddenWhenStale: 'Projections and lines' }));
  $('pageDate').textContent = 'Bowl season and playoff';
  const views = (page.games || []).map(game => { const v = gameView(game, now); return { ...v, details: gameDetails(game, v) }; });
  const counts = { upcoming: filterGames(views, 'upcoming').length, live: filterGames(views, 'live').length, final: filterGames(views, 'final').length };
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.textContent = `${button.dataset.label} · ${counts[button.dataset.filter]}`;
  }
  // Until a member picks a filter, open on what's happening: live, then upcoming, then finals.
  if (!state.chosen) state.filter = counts.live ? 'live' : counts.upcoming ? 'upcoming' : 'final';
  for (const button of document.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === state.filter));
  const shown = current ? filterGames(views, state.filter) : [];
  const list = $('gameList');
  const open = new Set([...list.querySelectorAll('details[open]')].map(d => d.closest('article')?.id));
  list.replaceChildren(...(shown.length ? shown.map(gameCard) : current ? [el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: 'Nothing here right now' }),
    el('p', { class: 'tsl-meta', text: state.filter === 'upcoming' ? 'This week’s games are done. Next week’s games appear Monday.' : 'Try another filter.' })])] : []));
  for (const id of open) list.querySelector(`#${CSS.escape(id)} details`)?.setAttribute('open', '');
  paintRings(list);

  const r = page.record;
  $('recordCard').hidden = !(r?.graded >= 10);
  if (r?.graded >= 10) { $('recordValue').textContent = `${r.wins}–${r.losses}`; $('recordMeta').textContent = recordMeta(r); }
  const t = page.test;
  $('testCard').hidden = !t;
  if (t) $('testMeta').textContent = testText(t);
}

async function aiRead(id) {
  state.ai.set(id, { loading: true }); render();
  try {
    await window.TSLAccount?.ready;
    const token = await window.TSLAccount?.accessToken();
    if (!token) throw new Error('Sign in to use the AI read.');
    const response = await fetch('/api/cfb-ai-analysis', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: id }), signal: AbortSignal.timeout(45_000) });
    const data = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(data.error || 'The AI read is unavailable right now.');
    state.ai.set(id, { data });
  } catch (error) {
    state.ai.set(id, { error: error.name === 'TimeoutError' ? 'The AI read took too long. Try again.' : error.message });
  }
  render();
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('cfb_page.json');
    $('boardSkeleton').hidden = true;
    render();
    state.report = await getJson('quality_report.json').catch(() => null);
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (!state.page || error.status === 401 || error.status === 403) setNotice(loadProblem(error, { page: '/cfb.html', sportName: 'College football' }));
  } finally { state.loading = false; }
}

function start() {
  for (const button of document.querySelectorAll('[data-filter]')) button.addEventListener('click', () => { state.filter = button.dataset.filter; state.chosen = true; render(); });
  $('gameList').addEventListener('click', event => { const b = event.target.closest('[data-ai-game]'); if (b) aiRead(b.dataset.aiGame); });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'cfb') {
  import('./shell.js').then(shell => { paintRings = shell.paintRings; start(); });
}
