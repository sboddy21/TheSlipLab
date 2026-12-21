// College football page. Data: /data/cfb_page.json (built by
// scripts/cfb/build_cfb_page.mjs after each refresh), /data/quality_report.json.
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import * as shared from './board.js';
import { $, el, getJson, setNotice, paintHeader, loadProblem, easternDate, pct } from './board.js';
import { modelLineGap } from '../../lib/model-line.mjs';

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
    disagreement: gap?.disagrees ? gap : null, limited: Boolean(p?.limited),
    context: [game.neutral ? 'Neutral site' : null, game.venue, game.broadcast].filter(Boolean).join(' · ')
  };
}

const byKickoff = (a, b) => Date.parse(a.kickoff) - Date.parse(b.kickoff);
export function filterGames(views, filter) {
  if (filter === 'upcoming') return views.filter(view => view.state === 'pre').sort(byKickoff);
  if (filter === 'live') return views.filter(view => view.state === 'in').sort(byKickoff);
  if (filter === 'final') return views.filter(view => view.state === 'post').sort((a, b) => byKickoff(b, a));
  return views;
}

// --------------------------------------------------------------- rendering

const state = { page: null, report: null, filter: 'upcoming', chosen: false, loading: false };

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
    view.disagreement ? el('p', { class: 'tsl-badge tsl-badge--warn', text: `Model and betting line disagree: line implies ${pct(view.disagreement.market)} for ${view.favorite}` }) : null,
    view.context ? el('p', { class: 'tsl-fine', text: view.context }) : null
  ]);
}

function render() {
  const now = Date.now();
  const page = state.page;
  if (!page) return;
  const current = boardIsCurrent(page, now);
  setNotice(paintHeader({ ...page, date: easternDate(now) }, state.report, { now, current, sport: 'NCAAF', hiddenWhenStale: 'Projections and lines' }));
  $('pageDate').textContent = 'Bowl season and playoff';
  const views = (page.games || []).map(game => gameView(game, now));
  const counts = { upcoming: filterGames(views, 'upcoming').length, live: filterGames(views, 'live').length, final: filterGames(views, 'final').length };
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.textContent = `${button.dataset.label} · ${counts[button.dataset.filter]}`;
  }
  // Until a member picks a filter, open on what's happening: live, then upcoming, then finals.
  if (!state.chosen) state.filter = counts.live ? 'live' : counts.upcoming ? 'upcoming' : 'final';
  for (const button of document.querySelectorAll('[data-filter]')) button.setAttribute('aria-pressed', String(button.dataset.filter === state.filter));
  const shown = current ? filterGames(views, state.filter) : [];
  const list = $('gameList');
  list.replaceChildren(...(shown.length ? shown.map(gameCard) : current ? [el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: 'Nothing here right now' }),
    el('p', { class: 'tsl-meta', text: state.filter === 'upcoming' ? 'This week’s games are done. Next week’s games appear Monday.' : 'Try another filter.' })])] : []));
  paintRings(list);

  const r = page.record;
  $('recordCard').hidden = !(r?.graded >= 10);
  if (r?.graded >= 10) { $('recordValue').textContent = `${r.wins}–${r.losses}`; $('recordMeta').textContent = `Winner picks saved before kickoff this postseason${r.pending ? `; ${r.pending} still to play` : ''}.`; }
  const t = page.test;
  $('testCard').hidden = !t;
  if (t) $('testMeta').textContent = `In a ${t.season} test on ${t.games.toLocaleString()} games, each predicted using only earlier results, the model picked the winner ${t.modelWinnerRate}% of the time. The betting line picked ${t.lineWinnerRate}%: a bit better.`;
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
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'cfb') {
  import('./shell.js').then(shell => { paintRings = shell.paintRings; start(); });
}
