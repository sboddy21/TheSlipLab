// NFL Live TDs. Data: /api/nfl-live-tds (website/api/nfl-live-tds.mjs), every
// touchdown this week from ESPN, newest first, each as a card sized for an X
// screenshot. Refreshes every 45 seconds while a game is on.
import { $, el, setNotice, timeET } from './board.js';

const POLL_MS = 45_000;
const state = { feed: null, game: '', filter: 'all', seen: null, timer: null, focusId: null };

export function xPostText(td) {
  const s = td.score, lead = `${s.away} ${s.awayScore}, ${s.home} ${s.homeScore}`;
  const lines = [`🏈 TOUCHDOWN ${td.team}`, '', `${td.scorer.name}: ${td.play}${td.tdInGame > 1 ? ` (TD #${td.tdInGame} today)` : ''}`, `${td.when} · ${lead}`];
  if (td.board?.chance != null) lines.push('', `We had him at ${td.board.chance}% to score before kickoff 🧪`);
  lines.push('', 'Every TD chance, every game: thesliplab.com/nfl.html', '', `#NFL #${td.team}`);
  return lines.join('\n');
}

function fact(label, value, extra = '') {
  return value ? el('div', { class: `tsl-ltd-card__fact${extra}` }, [el('dt', { text: label }), el('dd', { text: value })]) : null;
}

export function boardText(td) {
  if (!td.board) return null;
  if (td.board.chance == null) return 'Not on our board';
  return `${td.board.chance}%${td.board.rank ? ` · No. ${td.board.rank} in game` : ''}`;
}

function card(td, isNew) {
  const s = td.score, scoredHome = td.team === s.home;
  const node = el('article', { class: `tsl-ltd-card${isNew ? ' tsl-ltd-card--new' : ''}`, 'aria-label': `${td.scorer.name} touchdown` }, [
    el('div', { class: 'tsl-ltd-card__top' }, [
      el('span', { class: 'tsl-ltd-card__tag' }, [el('span', { class: 'tsl-ltd-card__team', text: td.team }), td.tdInGame > 1 ? `TOUCHDOWN #${td.tdInGame}` : 'TOUCHDOWN']),
      el('span', { class: 'tsl-ltd-card__when', text: td.when })
    ]),
    el('div', {}, [el('h2', { class: 'tsl-ltd-card__name', text: td.scorer.name }), el('p', { class: 'tsl-ltd-card__play', text: `${td.play[0].toUpperCase()}${td.play.slice(1)} · ${td.label}` })]),
    el('div', { class: 'tsl-ltd-card__score' }, [
      el('span', { class: `tsl-ltd-card__side${scoredHome ? '' : ' tsl-ltd-card__side--scored'}` }, [s.away, el('strong', { text: String(s.awayScore) })]),
      el('span', { class: 'tsl-ltd-card__dash', text: '–' }),
      el('span', { class: `tsl-ltd-card__side${scoredHome ? ' tsl-ltd-card__side--scored' : ''}` }, [el('strong', { text: String(s.homeScore) }), s.home])
    ]),
    el('dl', { class: 'tsl-ltd-card__facts' }, [
      fact('His game', td.gameLine),
      fact('Season', td.seasonText),
      fact('Before kickoff', boardText(td), ' tsl-ltd-card__fact--board')
    ]),
    el('div', { class: 'tsl-ltd-card__foot' }, [el('span', { class: 'tsl-ltd-card__brand', text: '🧪 THE SLIP LAB' }), el('span', { text: 'THESLIPLAB.COM' })])
  ]);
  node.style.setProperty('--team', td.color?.fill || '#151A26');
  node.style.setProperty('--team-ink', td.color?.ink || '#FFFFFF');
  return node;
}

function visible() {
  return state.feed.touchdowns.filter(t => (!state.game || t.gameId === state.game) && (state.filter === 'all' || t.board?.chance != null));
}

function renderGames() {
  const games = [...state.feed.games].sort((a, b) => (a.state === 'in' ? -1 : 0) - (b.state === 'in' ? -1 : 0) || Date.parse(a.kickoff) - Date.parse(b.kickoff));
  $('gameStrip').replaceChildren(
    el('button', { class: 'tsl-ltd-game', type: 'button', 'data-game': '', 'aria-pressed': String(!state.game) }, [el('strong', { text: 'All games' }), el('span', { class: 'tsl-ltd-game__status', text: `${state.feed.touchdowns.length} TDs` })]),
    ...games.map(g => el('button', { class: `tsl-ltd-game${g.state === 'in' ? ' tsl-ltd-game--live' : ''}`, type: 'button', 'data-game': g.gameId, 'aria-pressed': String(state.game === g.gameId) }, [
      el('strong', { text: g.state === 'pre' ? `${g.away} @ ${g.home}` : `${g.away} ${g.awayScore ?? 0} – ${g.homeScore ?? 0} ${g.home}` }),
      el('span', { class: 'tsl-ltd-game__status', text: g.state === 'pre' ? timeET(g.kickoff) : `${g.status}${g.tds ? ` · ${g.tds} TD` : ''}` })
    ])));
}

function render() {
  const feed = state.feed;
  $('liveDot').hidden = !feed.live;
  $('updatedBadge').textContent = `Updated ${new Date(feed.generatedAt).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' })} ET`;
  $('boardFilter').hidden = !feed.members;
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter));
  renderGames();
  const list = visible();
  const firstLoad = state.seen === null;
  state.seen ??= new Set();
  $('feedMeta').textContent = list.length ? `${list.length} touchdown${list.length === 1 ? '' : 's'}, newest first` : '';
  $('feed').replaceChildren(...(list.length ? list.map(td => el('li', { class: 'tsl-ltd-item' }, [
    card(td, !firstLoad && !state.seen.has(td.id)),
    el('div', { class: 'tsl-ltd-actions' }, [
      el('button', { class: 'tsl-btn tsl-btn--primary', type: 'button', 'data-focus': td.id, text: 'Screenshot' }),
      el('button', { class: 'tsl-btn', type: 'button', 'data-copy': td.id, text: 'Copy post text' })
    ])
  ])) : [el('li', { class: 'tsl-card' }, el('p', { class: 'tsl-text', text: feed.games.some(g => g.state !== 'pre') ? 'No touchdowns yet.' : 'No games have kicked off yet this week. Touchdowns show up here the moment they’re scored.' }))]));
  for (const td of feed.touchdowns) state.seen.add(td.id);
  setNotice(null);
}

async function load() {
  try {
    const token = await window.TSLAccount?.accessToken?.().catch(() => '') || '';
    const response = await fetch(`/api/nfl-live-tds?t=${Date.now()}`, { cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || `HTTP ${response.status}`), { status: response.status });
    state.feed = body;
    $('skeleton').hidden = true; $('content').hidden = false;
    render();
  } catch (error) {
    $('skeleton').hidden = true;
    if (!state.feed) setNotice({ kind: 'bad', title: error.status === 401 || error.status === 403 ? 'Owner only.' : 'Live touchdowns are unavailable right now.', text: ` ${error.message}` });
  } finally {
    clearTimeout(state.timer);
    if ((!state.feed && !$('pageNotice').textContent.includes('Owner only')) || state.feed?.live) state.timer = setTimeout(load, POLL_MS);
  }
}

const findTd = id => state.feed?.touchdowns.find(t => t.id === id);
async function copy(td, button) {
  try { await navigator.clipboard.writeText(xPostText(td)); if (button) { const t = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = t; }, 1500); } }
  catch { prompt('Copy the post text:', xPostText(td)); }
}
function openFocus(id) {
  const td = findTd(id); if (!td) return;
  state.focusId = id;
  $('focusStage').replaceChildren(card(td, false));
  $('focus').hidden = false;
  $('focusClose').focus();
}
function closeFocus() { $('focus').hidden = true; state.focusId = null; }

function start() {
  $('gameStrip').addEventListener('click', e => { const b = e.target.closest('[data-game]'); if (b) { state.game = b.dataset.game; render(); } });
  for (const b of document.querySelectorAll('[data-filter]')) b.addEventListener('click', () => { state.filter = b.dataset.filter; render(); });
  $('feed').addEventListener('click', e => {
    const f = e.target.closest('[data-focus]'); if (f) return openFocus(f.dataset.focus);
    const c = e.target.closest('[data-copy]'); if (c) copy(findTd(c.dataset.copy), c);
  });
  $('focusClose').addEventListener('click', closeFocus);
  $('focusCopy').addEventListener('click', e => copy(findTd(state.focusId), e.currentTarget));
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('focus').hidden) closeFocus(); });
  $('refresh').addEventListener('click', load);
  load();
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nfl-live-tds') start();
