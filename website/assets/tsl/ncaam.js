// College basketball page. Data comes from the member data service
// (/data/... through assets/member-data.js, which adds the sign-in token).
// Pure helpers are exported for tests; the page wiring runs only in a browser.
import { currentNcaamQuotes, ncaamMarketReads, ncaamReferenceLine } from '../ncaam-markets.mjs';
import { modelLineGap } from '../../lib/model-line.mjs';
// shell.js defines custom elements, so it is loaded only in the browser.
let paintRings = () => {};

export const BOARD_MAX_AGE_MS = 20 * 60_000;
export const REPORT_MAX_AGE_MS = 3 * 60 * 60_000;
const $ = id => document.getElementById(id);
const easternDate = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
const timeET = iso => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET';
const pct = p => (p == null ? '—' : p > 0.995 ? '>99%' : `${Math.round(p * 100)}%`);
const signed = n => (n > 0 ? `+${n}` : String(n)).replace('-', '−');
const teamLabel = team => `${team.rank && team.rank <= 25 ? `(${team.rank}) ` : ''}${team.shortName || team.name}`;
const abbr = team => team.abbreviation || team.shortName || team.name;

// ------------------------------------------------------------ pure helpers

export function boardIsCurrent(board, now) {
  const age = now - Date.parse(board?.generatedAt);
  return board?.sport === 'NCAAM' && board.date === easternDate(now) && age >= -60_000 && age <= BOARD_MAX_AGE_MS;
}

export function referenceLines(game, now) {
  const quotes = currentNcaamQuotes(game, now);
  const spread = ncaamReferenceLine(quotes, 'spread');
  const total = ncaamReferenceLine(quotes, 'total');
  let spreadText = null;
  if (spread) {
    if (spread.line === 0) spreadText = 'Pick ’em';
    else {
      const favorite = spread.line < 0 ? game.home : game.away;
      spreadText = `${abbr(favorite)} ${signed(-Math.abs(spread.line))}`;
    }
  }
  return { homeLine: spread ? spread.line : null, spreadText, totalText: total ? `O/U ${total.line}` : null };
}

// One row per game, ready to render. A pick is shown only for a current,
// validated board and an upcoming game.
export function gameView(game, board, now) {
  const upcoming = game.state === 'pre' && Date.parse(game.kickoff) > now;
  const current = boardIsCurrent(board, now) && board.model?.status === 'validated_winner_forecasts';
  const reads = upcoming ? ncaamMarketReads(current ? game : { ...game, prediction: null }, now) : [];
  const moneyline = reads.find(read => read.market === 'moneyline');
  const lines = upcoming ? referenceLines(game, now) : { homeLine: null, spreadText: null, totalText: null };
  const gap = upcoming && current && moneyline?.probability != null ? modelLineGap(game.prediction, lines.homeLine) : null;
  let status;
  if (game.state === 'in') status = `Live · ${game.status || ''}`.trim();
  else if (game.completed || game.state === 'post') status = 'Final';
  else if (!upcoming) status = 'Waiting for tip-off update';
  else status = timeET(game.kickoff);
  return {
    id: String(game.id), state: upcoming ? 'pre' : game.completed || game.state === 'post' ? 'post' : 'in',
    matchup: `${teamLabel(game.away)} at ${teamLabel(game.home)}`,
    status,
    score: game.state === 'in' || game.completed || game.state === 'post' ? `${abbr(game.away)} ${game.away.score ?? '–'}, ${abbr(game.home)} ${game.home.score ?? '–'}` : null,
    pick: moneyline?.probability != null ? { team: moneyline.selection, probability: moneyline.probability, eligible: Boolean(game.prediction?.eligible), why: moneyline.why } : null,
    reads: reads.filter(read => read.market !== 'moneyline'),
    lines, disagreement: gap?.disagrees ? gap : null,
    context: [game.neutral ? 'Neutral court' : game.conferenceGame ? 'Conference game' : 'Non-conference', game.venue, game.broadcast].filter(Boolean).join(' · '),
    teams: [game.away, game.home].map(team => ({ name: team.shortName || team.name, record: team.record || '', ppg: team.stats?.avgPoints ?? null }))
  };
}

export function filterGames(views, filter) {
  if (filter === 'picks') return views.filter(view => view.state === 'pre' && view.pick?.eligible);
  if (filter === 'upcoming') return views.filter(view => view.state === 'pre');
  if (filter === 'live') return views.filter(view => view.state === 'in');
  if (filter === 'final') return views.filter(view => view.state === 'post');
  return views;
}

// Accuracy checker findings for this sport, from the encrypted report.
export function reviewState(report, now) {
  if (!report || !(now - Date.parse(report.generatedAt) <= REPORT_MAX_AGE_MS)) return { known: false, failing: [] };
  const failing = (report.findings || []).filter(f => f.sport === 'NCAAM' && f.status === 'fail');
  return { known: true, failing: failing.map(f => f.summary) };
}

export function seasonRecord(picks) {
  const graded = (picks?.picks || []).filter(p => p.result === 'win' || p.result === 'loss');
  if (!graded.length) return null;
  const wins = graded.filter(p => p.result === 'win').length;
  return { wins, losses: graded.length - wins, accuracy: wins / graded.length };
}

// --------------------------------------------------------------- rendering

const el = (tag, attrs = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value; else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
};

function gameCard(view) {
  const ring = view.pick
    ? el('span', { class: 'tsl-ring', 'data-p': String(Math.round(view.pick.probability * 100)) }, el('span', { class: 'tsl-ring__value', text: pct(view.pick.probability) }))
    : null;
  const meta = view.pick ? `Pick: ${view.pick.team} · ${view.status}${view.pick.eligible ? '' : ' · lean'}` : view.score ? `${view.score} · ${view.status}` : view.status;
  const lines = [view.lines.spreadText, view.lines.totalText].filter(Boolean);
  const details = el('details', { class: 'tsl-details' }, [
    el('summary', { text: 'Details' }),
    el('div', { class: 'tsl-details__body' }, [
      view.pick ? el('p', { class: 'tsl-text', text: view.pick.why }) : null,
      view.reads.length ? el('div', { class: 'tsl-grid' }, view.reads.map(read => el('div', { class: 'tsl-card tsl-card--muted' }, [
        el('p', { class: 'tsl-label', text: read.label }),
        el('p', { class: 'tsl-h3 tsl-mt-1', text: read.probability == null ? 'No read' : `${read.selection} · ${pct(read.probability)}${read.lean ? ' · lean' : ''}` }),
        el('p', { class: 'tsl-meta tsl-mt-1', text: read.why })
      ]))) : null,
      el('dl', { class: 'tsl-kv' }, view.teams.map(team => el('div', {}, [el('dt', { text: team.name }), el('dd', { text: [team.record, team.ppg != null ? `${team.ppg} PPG` : ''].filter(Boolean).join(' · ') || '—' })]))),
      el('p', { class: 'tsl-meta', text: view.context }),
      view.pick?.eligible && view.state === 'pre' ? el('div', { class: 'tsl-stack' }, [
        el('button', { class: 'tsl-btn', type: 'button', 'data-ai-game': view.id, text: 'Get the AI matchup read' }),
        el('div', { class: 'tsl-stack', 'data-ai-out': view.id, 'aria-live': 'polite' })
      ]) : null
    ])
  ]);
  return el('article', { class: 'tsl-card tsl-card--tight tsl-stack', id: `game-${view.id}` }, [
    el('div', { class: 'tsl-game' }, [
      ring,
      el('div', { class: 'tsl-game__body' }, [el('h3', { class: 'tsl-h3', text: view.matchup }), el('p', { class: 'tsl-meta', text: meta })]),
      lines.length ? el('p', { class: 'tsl-game__lines' }, lines.flatMap((line, i) => (i ? [el('br'), line] : [line]))) : null
    ]),
    view.disagreement ? el('p', { class: 'tsl-badge tsl-badge--warn', text: `Model and betting line disagree: line implies ${pct(view.disagreement.market)} for ${view.pick.team}` }) : null,
    details
  ]);
}

const state = { board: null, report: null, picks: null, filter: 'picks', loading: false };

function setNotice(kind, title, text, link) {
  const box = $('pageNotice');
  if (!kind) { box.hidden = true; box.replaceChildren(); return; }
  box.className = `tsl-notice tsl-notice--${kind}`;
  box.replaceChildren(el('div', {}, [el('strong', { text: title }), text, link ? el('p', { class: 'tsl-mt-1' }, el('a', { href: link.href, text: link.label })) : null]));
  box.hidden = false;
}

function render() {
  const now = Date.now();
  const board = state.board;
  if (!board) return;
  const current = boardIsCurrent(board, now);
  const minutes = Math.max(0, Math.round((now - Date.parse(board.generatedAt)) / 60000));
  $('updatedBadge').textContent = `Updated ${minutes} min ago`;
  $('updatedBadge').className = `tsl-badge tsl-dot ${current ? 'tsl-badge--good' : 'tsl-badge--warn'}`;
  $('pageDate').textContent = new Date(`${board.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });

  const review = reviewState(state.report, now);
  $('checksBadge').hidden = !review.known;
  $('checksBadge').textContent = review.failing.length ? 'Under review' : 'All checks passing';
  $('checksBadge').className = `tsl-badge ${review.failing.length ? 'tsl-badge--warn' : ''}`.trim();
  if (!current) setNotice('warn', 'This board is out of date', ` It was last updated ${minutes} minutes ago. Picks and lines are hidden until it refreshes.`);
  else if (review.failing.length) setNotice('warn', 'Under review', ` Today's board didn't pass every accuracy check (${review.failing.join(' ')}) It's shown so you can see it, but double-check before relying on it.`);
  else setNotice(null);

  const views = board.games.map(game => gameView(game, board, now));
  const counts = { picks: filterGames(views, 'picks').length, upcoming: filterGames(views, 'upcoming').length, live: filterGames(views, 'live').length, final: filterGames(views, 'final').length };
  for (const button of document.querySelectorAll('[data-filter]')) {
    const key = button.dataset.filter;
    button.textContent = `${button.dataset.label} · ${counts[key]}`;
    button.setAttribute('aria-pressed', String(key === state.filter));
  }
  const shown = filterGames(views, state.filter);
  const list = $('gameList');
  const open = new Set([...list.querySelectorAll('details[open]')].map(d => d.closest('article')?.id));
  list.replaceChildren(...(shown.length ? shown.map(gameCard) : [el('div', { class: 'tsl-card tsl-empty' }, [el('h3', { class: 'tsl-h3', text: 'Nothing here right now' }), el('p', { class: 'tsl-meta', text: state.filter === 'picks' ? 'No upcoming games clear the model’s 60% bar yet. Check All upcoming.' : 'Try another filter.' })])]));
  for (const id of open) list.querySelector(`#${CSS.escape(id)} details`)?.setAttribute('open', '');
  paintRings(list);

  const record = seasonRecord(state.picks);
  $('recordCard').hidden = !record;
  if (record) {
    $('recordValue').textContent = `${(record.accuracy * 100).toFixed(1)}%`;
    $('recordMeta').textContent = `${record.wins.toLocaleString()} right, ${record.losses.toLocaleString()} wrong`;
  }
  const held = board.model?.calibration?.heldOutPicks;
  $('calibrationCard').hidden = !held?.length;
  if (held?.length) $('calibrationList').replaceChildren(...held.map(row => el('div', {}, [el('dt', { text: `Shown ${row.range}` }), el('dd', { text: `won ${Math.round(row.won)}%` })])));
}

async function getJson(file) {
  const response = await fetch(`/data/${file}?t=${Date.now()}`, { cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || `HTTP ${response.status}`); error.status = response.status; error.code = body.error; throw error; }
  return body;
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.board = await getJson('ncaam_board.json');
    $('boardSkeleton').hidden = true;
    render();
    const [report, picks] = await Promise.all([getJson('quality_report.json').catch(() => null), getJson('ncaam_picks.json').catch(() => null)]);
    state.report = report; state.picks = picks;
    render();
  } catch (error) {
    $('boardSkeleton').hidden = true;
    if (error.status === 401) setNotice('warn', 'Sign in to see today’s board', ' College basketball picks are for members.', { href: '/account.html?redirect=%2Fncaam.html', label: 'Sign in or create a free account' });
    else if (error.status === 403) setNotice('warn', 'Members only', ' Choose a plan to unlock every sport’s daily board.', { href: '/account.html?redirect=%2Fncaam.html', label: 'See plans' });
    else if (!state.board) setNotice('bad', 'Today’s board couldn’t be loaded', ' It may still be refreshing. Try again in a minute.');
  } finally { state.loading = false; }
}

async function aiRead(button) {
  const id = button.dataset.aiGame;
  const out = document.querySelector(`[data-ai-out="${CSS.escape(id)}"]`);
  button.disabled = true;
  out.replaceChildren(el('p', { class: 'tsl-meta', text: 'Writing the matchup read…' }));
  try {
    await window.TSLAccount?.ready;
    const token = await window.TSLAccount?.accessToken();
    if (!token) throw new Error('Sign in to use the AI read.');
    const response = await fetch('/api/ncaam-ai-analysis', { method: 'POST', headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }, body: JSON.stringify({ gameId: id }), signal: AbortSignal.timeout(45_000) });
    const analysis = await response.json().catch(() => ({}));
    if (!response.ok) throw new Error(analysis.error || 'The AI read is unavailable right now.');
    out.replaceChildren(...[['Why the model favors this team', analysis.rationale], ['What could change the outcome', analysis.uncertainty]]
      .map(([label, text]) => el('div', { class: 'tsl-card tsl-card--muted' }, [el('p', { class: 'tsl-h3', text: label }), el('p', { class: 'tsl-text tsl-mt-1', text })])));
  } catch (error) {
    out.replaceChildren(el('p', { class: 'tsl-msg tsl-msg--error', text: error.message }));
    button.disabled = false;
  }
}

function start() {
  for (const button of document.querySelectorAll('[data-filter]')) {
    button.addEventListener('click', () => { state.filter = button.dataset.filter; render(); });
  }
  $('gameList').addEventListener('click', event => {
    const button = event.target.closest('[data-ai-game]');
    if (button) aiRead(button);
  });
  $('refresh').addEventListener('click', load);
  load();
  setInterval(load, 60_000);
  setInterval(render, 30_000);
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'ncaam') {
  import('./shell.js').then(shell => { paintRings = shell.paintRings; start(); });
}
