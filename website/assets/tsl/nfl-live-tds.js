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
  lines.push('', 'Every TD chance, every game: https://www.thesliplab.com/nfl.html?utm_source=x&utm_campaign=live-td', '', `#NFL #${td.team}`);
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
  // Same glow color as the saved image, so the card and the image match.
  node.style.setProperty('--team-glow', GLOW[td.team] || td.color?.fill || '#151A26');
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
      el('button', { class: 'tsl-btn tsl-btn--primary', type: 'button', 'data-focus': td.id, text: 'Image' }),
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


// ------------------------------------------------------------ savable image
// The Screenshot button draws the card as a 1200×675 PNG (X's 16:9 size), so it
// can be right-clicked and saved, or downloaded, instead of screenshotted.
const W = 1200, H = 675;
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function fitText(ctx, text, maxWidth, size, weight, family, min = 28) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${family}`; s -= 1; } while (ctx.measureText(text).width > maxWidth && s > min);
}
// Teams whose main color is near-black glow in their second color instead.
const GLOW = { LV: '#A5ACAF', PIT: '#FFB612', CHI: '#C83803', HOU: '#A71930', CLE: '#FF3C00', TEN: '#4B92DB' };
export async function cardImage(td, doc = document) {
  await doc.fonts?.ready;
  const canvas = doc.createElement('canvas');
  canvas.width = W * 2; canvas.height = H * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const team = td.color?.fill || '#151A26', teamInk = td.color?.ink || '#FFFFFF', accent = GLOW[td.team] || team;
  const DISPLAY = "'Space Grotesk', Inter, system-ui, sans-serif", BODY = "Inter, system-ui, sans-serif";
  // background
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H); bg.addColorStop(0, '#10141F'); bg.addColorStop(1, '#070A12');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W, 0, 0, W, 0, W * 0.75); glow.addColorStop(0, accent); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 0.75; ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
  ctx.save(); ctx.globalAlpha = 0.035; ctx.fillStyle = '#FFFFFF';
  for (let x = -H; x < W + H; x += 72) { ctx.beginPath(); ctx.moveTo(x, H); ctx.lineTo(x + 36, H); ctx.lineTo(x + 36 + H * 0.7, 0); ctx.lineTo(x + H * 0.7, 0); ctx.fill(); }
  ctx.restore();
  ctx.fillStyle = accent; ctx.fillRect(0, 0, 18, H);
  const L = 70, R = W - 60;
  // top row: team chip, TOUCHDOWN, quarter and clock
  ctx.font = `700 30px ${DISPLAY}`; ctx.letterSpacing = '2px';
  const chipW = ctx.measureText(td.team).width + 32;
  roundRect(ctx, L, 46, chipW, 50, 10); ctx.fillStyle = team; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = teamInk; ctx.textBaseline = 'middle'; ctx.fillText(td.team, L + 16, 72);
  ctx.letterSpacing = '6px'; ctx.fillStyle = '#FFE29A'; ctx.font = `700 30px ${DISPLAY}`;
  ctx.fillText(td.tdInGame > 1 ? `TOUCHDOWN #${td.tdInGame}` : 'TOUCHDOWN', L + chipW + 22, 72);
  ctx.letterSpacing = '2px'; ctx.fillStyle = '#C9D0DF'; ctx.textAlign = 'right'; ctx.font = `700 28px ${DISPLAY}`;
  ctx.fillText(td.when, R, 72); ctx.textAlign = 'left';
  // name and play
  ctx.letterSpacing = '0px'; ctx.fillStyle = '#FFFFFF';
  const name = td.scorer.name.toUpperCase();
  fitText(ctx, name, R - L, 96, 700, DISPLAY); ctx.textBaseline = 'alphabetic'; ctx.fillText(name, L, 205);
  ctx.font = `600 34px ${BODY}`; ctx.fillStyle = '#E6EAF3';
  ctx.fillText(`${td.play[0].toUpperCase()}${td.play.slice(1)} · ${td.label}`, L, 258);
  // score
  const s = td.score, homeScored = td.team === s.home;
  roundRect(ctx, L, 292, R - L, 116, 18); ctx.fillStyle = 'rgba(255,255,255,.07)'; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.14)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.textBaseline = 'middle';
  ctx.font = `700 34px ${DISPLAY}`; ctx.fillStyle = '#C9D0DF'; ctx.fillText(s.away, L + 30, 352);
  const awayW = ctx.measureText(s.away).width;
  ctx.font = `700 72px ${DISPLAY}`; ctx.fillStyle = homeScored ? '#FFFFFF' : '#FFE29A'; ctx.fillText(String(s.awayScore), L + 50 + awayW, 352);
  ctx.textAlign = 'right';
  ctx.font = `700 34px ${DISPLAY}`; ctx.fillStyle = '#C9D0DF'; ctx.fillText(s.home, R - 30, 352);
  const homeW = ctx.measureText(s.home).width;
  ctx.font = `700 72px ${DISPLAY}`; ctx.fillStyle = homeScored ? '#FFE29A' : '#FFFFFF'; ctx.fillText(String(s.homeScore), R - 50 - homeW, 352);
  ctx.textAlign = 'center'; ctx.font = `700 40px ${DISPLAY}`; ctx.fillStyle = '#A9B3C9'; ctx.fillText('–', W / 2, 352); ctx.textAlign = 'left';
  // facts
  // On the image, a long line keeps the part for how he scored (the page shows it all).
  const shortLine = (td.gameLine || '').split(' · ').slice(0, 2).join(' · ');
  const facts = [['HIS GAME', shortLine], ['SEASON', td.seasonText], ['BEFORE KICKOFF', boardText(td)]].filter(([, v]) => v);
  const gap = 16, fw = (R - L - gap * (facts.length - 1)) / Math.max(facts.length, 1);
  facts.forEach(([label, value], i) => {
    const x = L + i * (fw + gap);
    roundRect(ctx, x, 432, fw, 112, 14); ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fill();
    ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '3px'; ctx.font = `600 18px ${BODY}`; ctx.fillStyle = '#A9B3C9'; ctx.fillText(label, x + 20, 470);
    ctx.letterSpacing = '0px'; ctx.fillStyle = label === 'BEFORE KICKOFF' ? '#FFE29A' : '#FFFFFF';
    fitText(ctx, value, fw - 40, 32, 700, DISPLAY, 18); ctx.fillText(value, x + 20, 516);
  });
  // footer
  ctx.letterSpacing = '5px'; ctx.font = `700 24px ${DISPLAY}`; ctx.fillStyle = '#FFFFFF'; ctx.textBaseline = 'middle';
  ctx.fillText('🧪 THE SLIP LAB', L, 610);
  ctx.textAlign = 'right'; ctx.fillStyle = '#A9B3C9'; ctx.fillText('THESLIPLAB.COM', R, 610); ctx.textAlign = 'left';
  ctx.letterSpacing = '0px';
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
export const imageName = td => `${td.scorer.name.replace(/[^A-Za-z0-9]+/g, '-')}-TD-${td.team}.png`;

const findTd = id => state.feed?.touchdowns.find(t => t.id === id);
async function copy(td, button) {
  try { await navigator.clipboard.writeText(xPostText(td)); if (button) { const t = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = t; }, 1500); } }
  catch { prompt('Copy the post text:', xPostText(td)); }
}
async function openFocus(id) {
  const td = findTd(id); if (!td) return;
  state.focusId = id;
  $('focusStage').replaceChildren(el('p', { class: 'tsl-ltd-focus__hint', text: 'Drawing the image…' }));
  $('focus').hidden = false;
  $('focusClose').focus();
  try {
    const blob = await cardImage(td);
    if (state.focusId !== id) return;
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = URL.createObjectURL(blob);
    $('focusStage').replaceChildren(
      el('img', { class: 'tsl-ltd-focus__img', src: state.imageUrl, alt: `${td.scorer.name} touchdown card`, width: '1200', height: '675' }),
      el('p', { class: 'tsl-ltd-focus__hint', text: 'Right-click the image and choose “Save Image As…”, or download it.' }));
    const dl = $('focusDownload'); dl.href = state.imageUrl; dl.download = imageName(td); dl.hidden = false;
  } catch {
    $('focusStage').replaceChildren(card(td, false));
    $('focusDownload').hidden = true;
  }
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
