// NBA Live First Baskets. Data: /api/nba-first-baskets (website/api/nba-first-baskets.mjs): the
// first made field goal of each of tonight's games from ESPN, with the chance
// our first-basket sheet gave the scorer. Same layout and image as Live TDs.
import { $, el, setNotice, timeET } from './board.js';
import { xPostText, onBoard } from '../../lib/nba-first-basket-live.mjs';

const POLL_MS = 45_000;
const state = { feed: null, game: '', filter: 'all', seen: null, timer: null, focusId: null };

export function chanceText(b) {
  if (!b.board) return null;
  if (b.board.chance == null) return 'Not on our sheet';
  return `${b.board.chance}% · No. ${b.board.rank} of ${b.board.of}`;
}
export const priceText = b => (b.price ? `${b.price.price > 0 ? '+' : ''}${b.price.price} ${b.price.book} · needs ${b.price.breakEven}%` : null);
export function recordText(r) {
  const b = r?.before;
  const before = b?.games ? ` Before the Jan 1 lineup fix (counted apart): ${b.games} game${b.games === 1 ? '' : 's'}, top pick scored first in ${b.topPickHits}, ${b.units >= 0 ? '+' : ''}${b.units} units.` : '';
  if (!r?.games) return `First-basket record since the Jan 1 lineup fix: nothing graded yet. Every chance and best price is saved before tip-off and graded after.${before}`;
  const u = r.units >= 0 ? `+${r.units}` : String(r.units);
  return `First-basket record since the Jan 1 lineup fix: ${r.games} game${r.games === 1 ? '' : 's'} graded · our top pick scored first in ${r.topPickHits} · ${r.cleared} priced chance${r.cleared === 1 ? '' : 's'} cleared break-even, ${r.clearedHits} hit, ${u} units at the best price.${before}`;
}
export const topText = b => (b.board?.top ? `${b.board.top.name} ${b.board.top.chance}%` : null);
export const tagText = b => (b.board?.rank === 1 ? 'FIRST BASKET · OUR TOP PICK' : 'FIRST BASKET');

function fact(label, value, extra = '') {
  return value ? el('div', { class: `tsl-ltd-card__fact${extra}` }, [el('dt', { text: label }), el('dd', { text: value })]) : null;
}

function card(b, isNew) {
  const s = b.score, scoredHome = b.team === s.home;
  const node = el('article', { class: `tsl-ltd-card${isNew ? ' tsl-ltd-card--new' : ''}`, 'aria-label': `${b.scorer.name} first basket` }, [
    el('div', { class: 'tsl-ltd-card__top' }, [
      el('span', { class: 'tsl-ltd-card__tag' }, [el('span', { class: 'tsl-ltd-card__team', text: b.team }), tagText(b)]),
      el('span', { class: 'tsl-ltd-card__when', text: b.when })
    ]),
    el('div', {}, [el('h2', { class: 'tsl-ltd-card__name', text: b.scorer.name }), el('p', { class: 'tsl-ltd-card__play', text: `${b.shot[0].toUpperCase()}${b.shot.slice(1)} · ${b.value} pts` })]),
    el('div', { class: 'tsl-ltd-card__score' }, [
      el('span', { class: `tsl-ltd-card__side${scoredHome ? '' : ' tsl-ltd-card__side--scored'}` }, [s.away, el('strong', { text: String(s.awayScore) })]),
      el('span', { class: 'tsl-ltd-card__dash', text: '–' }),
      el('span', { class: `tsl-ltd-card__side${scoredHome ? ' tsl-ltd-card__side--scored' : ''}` }, [el('strong', { text: String(s.homeScore) }), s.home])
    ]),
    el('dl', { class: 'tsl-ltd-card__facts' }, [
      fact('Tip won by', b.tipWonBy),
      fact('Before tip-off', chanceText(b), ' tsl-ltd-card__fact--board'),
      fact('Best price', priceText(b)),
      b.board?.rank === 1 ? null : fact('Our top pick', topText(b))
    ]),
    el('div', { class: 'tsl-ltd-card__foot' }, [el('span', { class: 'tsl-ltd-card__brand', text: '🧪 THE SLIP LAB' }), el('span', { text: 'THESLIPLAB.COM' })])
  ]);
  node.style.setProperty('--team', b.color?.fill || '#151A26');
  node.style.setProperty('--team-ink', b.color?.ink || '#FFFFFF');
  node.style.setProperty('--team-glow', GLOW[b.team] || b.color?.fill || '#151A26');
  return node;
}

function visible() {
  return state.feed.baskets.filter(b => (!state.game || b.gameId === state.game) && (state.filter === 'all' || onBoard(b)));
}

function renderGames() {
  const order = g => (g.state === 'in' ? 0 : g.state === 'pre' ? 1 : 2);
  const games = [...state.feed.games].sort((a, b) => order(a) - order(b) || Date.parse(a.start) - Date.parse(b.start));
  $('gameStrip').replaceChildren(
    el('button', { class: 'tsl-ltd-game', type: 'button', 'data-game': '', 'aria-pressed': String(!state.game) }, [el('strong', { text: 'All games' }), el('span', { class: 'tsl-ltd-game__status', text: `${state.feed.baskets.length} of ${state.feed.games.length} in` })]),
    ...games.map(g => el('button', { class: `tsl-ltd-game${g.state === 'in' ? ' tsl-ltd-game--live' : ''}`, type: 'button', 'data-game': g.gameId, 'aria-pressed': String(state.game === g.gameId) }, [
      el('strong', { text: g.state === 'pre' ? `${g.away} @ ${g.home}` : `${g.away} ${g.awayScore} – ${g.homeScore} ${g.home}` }),
      el('span', { class: 'tsl-ltd-game__status', text: g.state === 'pre' ? timeET(g.start) : `${g.status}${g.firstBasket ? ' · 🏀' : ''}` })
    ])));
}

function render() {
  const feed = state.feed;
  $('liveDot').hidden = !feed.live;
  $('updatedBadge').textContent = `Updated ${new Date(feed.generatedAt).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit', second: '2-digit' })} ET`;
  $('boardFilter').hidden = !feed.sheetDate;
  $('recordMeta').textContent = recordText(feed.recordSummary);
  for (const b of document.querySelectorAll('[data-filter]')) b.setAttribute('aria-pressed', String(b.dataset.filter === state.filter));
  renderGames();
  const list = visible();
  const firstLoad = state.seen === null;
  state.seen ??= new Set();
  $('feedMeta').textContent = list.length ? `${list.length} first basket${list.length === 1 ? '' : 's'}, latest game first${feed.sheetDate ? '' : ' · today’s sheet isn’t in yet, so no chances'}` : '';
  const empty = feed.games.some(g => g.state !== 'pre') ? 'No first baskets yet.' : 'No games have tipped off yet. First baskets show up here the moment they’re scored.';
  $('feed').replaceChildren(...(list.length ? list.map(b => el('li', { class: 'tsl-ltd-item' }, [
    card(b, !firstLoad && !state.seen.has(b.id)),
    el('div', { class: 'tsl-ltd-actions' }, [
      el('button', { class: 'tsl-btn tsl-btn--primary', type: 'button', 'data-focus': b.id, text: 'Image' }),
      el('button', { class: 'tsl-btn', type: 'button', 'data-copy': b.id, text: 'Copy post text' })
    ])
  ])) : [el('li', { class: 'tsl-card' }, el('p', { class: 'tsl-text', text: empty }))]));
  for (const b of feed.baskets) state.seen.add(b.id);
  setNotice(null);
}

async function load() {
  try {
    const token = await window.TSLAccount?.accessToken?.().catch(() => '') || '';
    const response = await fetch(`/api/nba-first-baskets?t=${Date.now()}`, { cache: 'no-store', headers: token ? { Authorization: `Bearer ${token}` } : {} });
    const body = await response.json().catch(() => ({}));
    if (!response.ok) throw Object.assign(new Error(body.error || `HTTP ${response.status}`), { status: response.status });
    state.feed = body;
    $('skeleton').hidden = true; $('content').hidden = false;
    render();
  } catch (error) {
    $('skeleton').hidden = true;
    if (!state.feed) setNotice({ kind: 'bad', title: error.status === 401 || error.status === 403 ? 'Owner only.' : 'Live first baskets are unavailable right now.', text: ` ${error.message}` });
  } finally {
    clearTimeout(state.timer);
    const waiting = state.feed?.games?.some(g => g.state === 'pre');
    if ((!state.feed && !$('pageNotice').textContent.includes('Owner only')) || state.feed?.live || waiting) state.timer = setTimeout(load, POLL_MS);
  }
}

// ------------------------------------------------------------ savable image
// 1200×675 (X's 16:9), drawn like the Live TDs image.
const W = 1200, H = 675;
function roundRect(ctx, x, y, w, h, r) { ctx.beginPath(); ctx.roundRect(x, y, w, h, r); }
function fitText(ctx, text, maxWidth, size, weight, family, min = 28) {
  let s = size;
  do { ctx.font = `${weight} ${s}px ${family}`; s -= 1; } while (ctx.measureText(text).width > maxWidth && s > min);
}
// Teams whose main color is near-black or very dark glow in a second color.
const GLOW = { BKN: '#FFFFFF', SA: '#C4CED4', MIN: '#78BE20', NO: '#C8102E', DEN: '#FEC524', UTA: '#F9A01B', WAS: '#E31837', PHX: '#E56020', CHA: '#00788C', IND: '#FDBB30', MIL: '#EEE1C6' };
export async function cardImage(b, doc = document) {
  await doc.fonts?.ready;
  const canvas = doc.createElement('canvas');
  canvas.width = W * 2; canvas.height = H * 2;
  const ctx = canvas.getContext('2d');
  ctx.scale(2, 2);
  const team = b.color?.fill || '#151A26', teamInk = b.color?.ink || '#FFFFFF', accent = GLOW[b.team] || team;
  const DISPLAY = "'Space Grotesk', Inter, system-ui, sans-serif", BODY = "Inter, system-ui, sans-serif";
  const bg = ctx.createLinearGradient(0, 0, W * 0.4, H); bg.addColorStop(0, '#10141F'); bg.addColorStop(1, '#070A12');
  ctx.fillStyle = bg; ctx.fillRect(0, 0, W, H);
  const glow = ctx.createRadialGradient(W, 0, 0, W, 0, W * 0.75); glow.addColorStop(0, accent); glow.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.globalAlpha = 0.75; ctx.fillStyle = glow; ctx.fillRect(0, 0, W, H); ctx.globalAlpha = 1;
  // court-line arcs instead of the field stripes
  ctx.save(); ctx.globalAlpha = 0.05; ctx.strokeStyle = '#FFFFFF'; ctx.lineWidth = 6;
  for (const r of [180, 330, 480]) { ctx.beginPath(); ctx.arc(W - 40, H + 40, r, Math.PI, Math.PI * 1.5); ctx.stroke(); }
  ctx.restore();
  ctx.fillStyle = accent; ctx.fillRect(0, 0, 18, H);
  const L = 70, R = W - 60;
  ctx.font = `700 30px ${DISPLAY}`; ctx.letterSpacing = '2px';
  const chipW = ctx.measureText(b.team).width + 32;
  roundRect(ctx, L, 46, chipW, 50, 10); ctx.fillStyle = team; ctx.fill();
  ctx.strokeStyle = 'rgba(255,255,255,.35)'; ctx.lineWidth = 2; ctx.stroke();
  ctx.fillStyle = teamInk; ctx.textBaseline = 'middle'; ctx.fillText(b.team, L + 16, 72);
  ctx.letterSpacing = '6px'; ctx.fillStyle = '#FFE29A'; ctx.font = `700 30px ${DISPLAY}`;
  ctx.fillText(tagText(b), L + chipW + 22, 72);
  ctx.letterSpacing = '2px'; ctx.fillStyle = '#C9D0DF'; ctx.textAlign = 'right'; ctx.font = `700 28px ${DISPLAY}`;
  ctx.fillText(b.when, R, 72); ctx.textAlign = 'left';
  ctx.letterSpacing = '0px'; ctx.fillStyle = '#FFFFFF';
  const name = b.scorer.name.toUpperCase();
  fitText(ctx, name, R - L, 96, 700, DISPLAY); ctx.textBaseline = 'alphabetic'; ctx.fillText(name, L, 205);
  ctx.font = `600 34px ${BODY}`; ctx.fillStyle = '#E6EAF3';
  fitText(ctx, `${b.shot[0].toUpperCase()}${b.shot.slice(1)}`, R - L, 34, 600, BODY, 22);
  ctx.fillText(`${b.shot[0].toUpperCase()}${b.shot.slice(1)}`, L, 258);
  const s = b.score, homeScored = b.team === s.home;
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
  const facts = [['TIP WON BY', b.tipWonBy], ['BEFORE TIP-OFF', chanceText(b)], b.board?.rank === 1 ? null : ['OUR TOP PICK', topText(b)]].filter(f => f && f[1]);
  const gap = 16, fw = (R - L - gap * (facts.length - 1)) / Math.max(facts.length, 1);
  facts.forEach(([label, value], i) => {
    const x = L + i * (fw + gap);
    roundRect(ctx, x, 432, fw, 112, 14); ctx.fillStyle = 'rgba(255,255,255,.06)'; ctx.fill();
    ctx.textBaseline = 'alphabetic'; ctx.letterSpacing = '3px'; ctx.font = `600 18px ${BODY}`; ctx.fillStyle = '#A9B3C9'; ctx.fillText(label, x + 20, 470);
    ctx.letterSpacing = '0px'; ctx.fillStyle = label === 'BEFORE TIP-OFF' ? '#FFE29A' : '#FFFFFF';
    fitText(ctx, value, fw - 40, 32, 700, DISPLAY, 18); ctx.fillText(value, x + 20, 516);
  });
  ctx.letterSpacing = '5px'; ctx.font = `700 24px ${DISPLAY}`; ctx.fillStyle = '#FFFFFF'; ctx.textBaseline = 'middle';
  ctx.fillText('🧪 THE SLIP LAB', L, 610);
  ctx.textAlign = 'right'; ctx.fillStyle = '#A9B3C9'; ctx.fillText('THESLIPLAB.COM', R, 610); ctx.textAlign = 'left';
  ctx.letterSpacing = '0px';
  return new Promise(resolve => canvas.toBlob(resolve, 'image/png'));
}
export const imageName = b => `${b.scorer.name.replace(/[^A-Za-z0-9]+/g, '-')}-first-basket-${b.team}.png`;

const findB = id => state.feed?.baskets.find(b => b.id === id);
async function copy(b, button) {
  try { await navigator.clipboard.writeText(xPostText(b)); if (button) { const t = button.textContent; button.textContent = 'Copied'; setTimeout(() => { button.textContent = t; }, 1500); } }
  catch { prompt('Copy the post text:', xPostText(b)); }
}
async function openFocus(id) {
  const b = findB(id); if (!b) return;
  state.focusId = id;
  $('focusStage').replaceChildren(el('p', { class: 'tsl-ltd-focus__hint', text: 'Drawing the image…' }));
  $('focus').hidden = false;
  $('focusClose').focus();
  try {
    const blob = await cardImage(b);
    if (state.focusId !== id) return;
    if (state.imageUrl) URL.revokeObjectURL(state.imageUrl);
    state.imageUrl = URL.createObjectURL(blob);
    $('focusStage').replaceChildren(
      el('img', { class: 'tsl-ltd-focus__img', src: state.imageUrl, alt: `${b.scorer.name} first basket card`, width: '1200', height: '675' }),
      el('p', { class: 'tsl-ltd-focus__hint', text: 'Right-click the image and choose “Save Image As…”, or download it.' }));
    const dl = $('focusDownload'); dl.href = state.imageUrl; dl.download = imageName(b); dl.hidden = false;
  } catch {
    $('focusStage').replaceChildren(card(b, false));
    $('focusDownload').hidden = true;
  }
}
function closeFocus() { $('focus').hidden = true; state.focusId = null; }

function start() {
  $('gameStrip').addEventListener('click', e => { const g = e.target.closest('[data-game]'); if (g) { state.game = g.dataset.game; render(); } });
  for (const f of document.querySelectorAll('[data-filter]')) f.addEventListener('click', () => { state.filter = f.dataset.filter; render(); });
  $('feed').addEventListener('click', e => {
    const f = e.target.closest('[data-focus]'); if (f) return openFocus(f.dataset.focus);
    const c = e.target.closest('[data-copy]'); if (c) copy(findB(c.dataset.copy), c);
  });
  $('focusClose').addEventListener('click', closeFocus);
  $('focusCopy').addEventListener('click', e => copy(findB(state.focusId), e.currentTarget));
  addEventListener('keydown', e => { if (e.key === 'Escape' && !$('focus').hidden) closeFocus(); });
  $('refresh').addEventListener('click', load);
  load();
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nba-live') start();
