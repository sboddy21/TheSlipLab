// Share buttons: turn a pick (or a sport's track record) into a 1200×675 image
// with The Slip Lab's name on it, then hand it to the phone's share sheet. Where
// sharing files isn't supported (most desktops), the image downloads and X
// opens with the post text ready. Every number on the image is the number on
// the page; nothing is added.
import { el } from './board.js';
import { calibrationPoints } from './calibration.js';

export const HANDLE = '@TheSlip_Lab';
const W = 1200, H = 675, PAD = 64;
const C = { bg: '#151A26', panel: '#1E2534', line: '#2C3447', ink: '#FFFFFF', ink2: '#C9D0DF', ink3: '#A9B3C9', accent: '#2348C7', link: '#AFC1FF', lime: '#C8F135' };
const DISPLAY = "'Space Grotesk', 'Inter', system-ui, sans-serif", BODY = "'Inter', system-ui, sans-serif";

// What the post says next to the image.
export function shareText(card) {
  if (card.kind === 'slip') return `My ${card.legs.length}-leg slip: ${card.stat} chance all hit, per the model. Build yours at thesliplab.com via ${HANDLE}`;
  const what = card.kind === 'record' ? card.title : `${card.sport}: ${card.title}${card.subtitle ? ` (${card.subtitle})` : ''}`;
  return `${what}, ${card.stat} ${card.statLabel}. Via ${HANDLE}, every pick graded at thesliplab.com`;
}
export const xIntentUrl = text => `https://x.com/intent/post?text=${encodeURIComponent(text)}`;
export const fileName = card => `the-slip-lab-${String(card.title).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-|-$/g, '').slice(0, 40) || 'pick'}.png`;

// Splits text into lines that fit `max` pixels (last line ends in … if cut).
export function wrapLines(ctx, text, max, limit) {
  const words = String(text || '').split(/\s+/).filter(Boolean), lines = [];
  let line = '';
  for (const word of words) {
    const next = line ? `${line} ${word}` : word;
    if (ctx.measureText(next).width <= max) { line = next; continue; }
    if (line) lines.push(line);
    line = word;
    if (lines.length === limit) break;
  }
  if (line && lines.length < limit) lines.push(line);
  if (lines.length === limit && words.join(' ') !== lines.join(' ')) {
    let last = lines[limit - 1];
    while (last && ctx.measureText(`${last}…`).width > max) last = last.slice(0, -1);
    lines[limit - 1] = `${last.trimEnd()}…`;
  }
  return lines;
}

function brand(ctx) {
  ctx.fillStyle = C.bg; ctx.fillRect(0, 0, W, H);
  ctx.fillStyle = C.accent; ctx.beginPath(); ctx.roundRect(PAD, PAD - 8, 48, 48, 14); ctx.fill();
  ctx.fillStyle = C.ink; ctx.font = `700 20px ${DISPLAY}`; ctx.textAlign = 'center'; ctx.fillText('SL', PAD + 24, PAD + 23);
  ctx.textAlign = 'left'; ctx.font = `700 26px ${DISPLAY}`; ctx.fillText('The Slip Lab', PAD + 64, PAD + 25);
  ctx.textAlign = 'right'; ctx.fillStyle = C.link; ctx.font = `700 26px ${DISPLAY}`; ctx.fillText('thesliplab.com', W - PAD, H - PAD + 8);
  ctx.textAlign = 'left';
}

function drawPick(ctx, card) {
  brand(ctx);
  ctx.fillStyle = C.ink3; ctx.font = `600 24px ${BODY}`; ctx.textAlign = 'right'; ctx.fillText(card.kicker, W - PAD, PAD + 25); ctx.textAlign = 'left';
  ctx.fillStyle = C.ink; ctx.font = `700 68px ${DISPLAY}`;
  ctx.fillText(wrapLines(ctx, card.title, W - 2 * PAD, 1)[0] || '', PAD, 230);
  ctx.fillStyle = C.ink3; ctx.font = `500 30px ${BODY}`; ctx.fillText(card.subtitle || '', PAD, 280);
  ctx.fillStyle = C.link; ctx.font = `700 150px ${DISPLAY}`; ctx.fillText(card.stat, PAD - 6, 445);
  const statWidth = ctx.measureText(card.stat).width;
  ctx.fillStyle = C.ink2; ctx.font = `600 32px ${BODY}`; ctx.fillText(card.statLabel, PAD + statWidth + 24, 440);
  if (card.note) {
    ctx.fillStyle = C.ink2; ctx.font = `400 28px ${BODY}`;
    wrapLines(ctx, card.note, W - 2 * PAD, 2).forEach((line, i) => ctx.fillText(line, PAD, 505 + i * 38));
  }
  ctx.fillStyle = C.ink3; ctx.font = `500 22px ${BODY}`; ctx.fillText(card.footer || 'Saved before the game. Graded after, misses included.', PAD, H - PAD + 8);
}

// Track record card: the headline number plus the calibration chart when the sport has one.
function drawRecord(ctx, card) {
  brand(ctx);
  ctx.fillStyle = C.ink3; ctx.font = `600 24px ${BODY}`; ctx.textAlign = 'right'; ctx.fillText(card.kicker, W - PAD, PAD + 25); ctx.textAlign = 'left';
  const points = card.table ? calibrationPoints(card.table) : [];
  const textW = points.length ? 470 : W - 2 * PAD;
  ctx.fillStyle = C.ink; ctx.font = `700 42px ${DISPLAY}`;
  wrapLines(ctx, card.title, textW, 2).forEach((line, i) => ctx.fillText(line, PAD, 175 + i * 48));
  ctx.fillStyle = C.link; ctx.font = `700 120px ${DISPLAY}`; ctx.fillText(card.stat, PAD - 4, 350);
  ctx.fillStyle = C.ink2; ctx.font = `600 28px ${BODY}`;
  wrapLines(ctx, card.statLabel, textW, 2).forEach((line, i) => ctx.fillText(line, PAD, 400 + i * 36));
  if (card.note) { ctx.fillStyle = C.ink3; ctx.font = `400 22px ${BODY}`; wrapLines(ctx, card.note, textW, 2).forEach((line, i) => ctx.fillText(line, PAD, 492 + i * 30)); }
  if (points.length) {
    const x0 = 600, y0 = 140, w = 530, h = 380;
    const top = Math.min(100, Math.max(50, Math.ceil(Math.max(...points.flatMap(p => [p.shown, p.actual])) / 10) * 10 + 10));
    const x = v => x0 + 60 + (v / top) * (w - 70), y = v => y0 + h - 40 - (v / top) * (h - 60);
    ctx.fillStyle = C.panel; ctx.beginPath(); ctx.roundRect(x0, y0 - 20, w, h + 20, 20); ctx.fill();
    ctx.font = `500 18px ${BODY}`;
    for (let v = 0; v <= top; v += top > 60 ? 20 : 10) {
      ctx.strokeStyle = C.line; ctx.lineWidth = 1; ctx.beginPath(); ctx.moveTo(x(0), y(v)); ctx.lineTo(x(top), y(v)); ctx.stroke();
      ctx.fillStyle = C.ink3; ctx.textAlign = 'right'; ctx.fillText(`${v}%`, x(0) - 10, y(v) + 6);
      ctx.textAlign = 'center'; ctx.fillText(`${v}%`, x(v), y(0) + 28);
    }
    ctx.setLineDash([8, 8]); ctx.strokeStyle = C.ink3; ctx.lineWidth = 2; ctx.beginPath(); ctx.moveTo(x(0), y(0)); ctx.lineTo(x(top), y(top)); ctx.stroke(); ctx.setLineDash([]);
    ctx.textAlign = 'left'; ctx.fillStyle = C.ink3; ctx.fillText('Dashed line: exactly right', x(0) + 10, y0 + 12);
    const most = Math.max(...points.map(p => p.count), 1);
    for (const p of points) {
      ctx.fillStyle = C.link; ctx.beginPath(); ctx.arc(x(p.shown), y(p.actual), 7 + 10 * Math.sqrt(p.count / most), 0, Math.PI * 2); ctx.fill();
      ctx.fillStyle = C.ink; ctx.font = `700 20px ${BODY}`; ctx.textAlign = 'center'; ctx.fillText(`${p.actual}%`, x(p.shown), y(p.actual) - 22);
      ctx.font = `500 18px ${BODY}`;
    }
    ctx.textAlign = 'left';
  }
  ctx.fillStyle = C.ink3; ctx.font = `500 22px ${BODY}`; ctx.fillText(card.footer || 'Every pick saved before the game and graded after.', PAD, H - PAD + 8);
}

// A slip: the legs, then the chance they all hit.
function drawSlip(ctx, card) {
  brand(ctx);
  ctx.fillStyle = C.ink3; ctx.font = `600 24px ${BODY}`; ctx.textAlign = 'right'; ctx.fillText(card.kicker, W - PAD, PAD + 25); ctx.textAlign = 'left';
  const shown = card.legs.slice(0, 6);
  ctx.font = `600 28px ${BODY}`;
  shown.forEach((leg, i) => {
    ctx.fillStyle = C.lime; ctx.fillText('•', PAD, 170 + i * 44);
    ctx.fillStyle = C.ink; ctx.fillText(wrapLines(ctx, leg, W - 2 * PAD - 40, 1)[0] || '', PAD + 32, 170 + i * 44);
  });
  if (card.legs.length > shown.length) { ctx.fillStyle = C.ink3; ctx.fillText(`+ ${card.legs.length - shown.length} more`, PAD + 32, 170 + shown.length * 44); }
  ctx.fillStyle = C.link; ctx.font = `700 110px ${DISPLAY}`; ctx.fillText(card.stat, PAD - 4, 535);
  const statWidth = ctx.measureText(card.stat).width;
  ctx.fillStyle = C.ink2; ctx.font = `600 30px ${BODY}`; ctx.fillText(card.statLabel, PAD + statWidth + 24, 530);
  ctx.fillStyle = C.ink3; ctx.font = `500 22px ${BODY}`; ctx.fillText(card.note || '', PAD, H - PAD + 8);
}

export async function renderShareImage(card) {
  if (document.fonts?.ready) await document.fonts.ready.catch(() => null);
  const canvas = document.createElement('canvas');
  canvas.width = W; canvas.height = H;
  const ctx = canvas.getContext('2d');
  (card.kind === 'record' ? drawRecord : card.kind === 'slip' ? drawSlip : drawPick)(ctx, card);
  return new Promise((resolve, reject) => canvas.toBlob(blob => (blob ? resolve(blob) : reject(new Error('Image could not be made'))), 'image/png'));
}

export async function share(card, { nav = navigator, doc = document, win = window } = {}) {
  const blob = await renderShareImage(card);
  const file = new File([blob], fileName(card), { type: 'image/png' });
  const text = shareText(card);
  if (nav.canShare?.({ files: [file] })) {
    try { await nav.share({ files: [file], text }); return 'shared'; }
    catch (error) { if (error?.name === 'AbortError') return 'cancelled'; }
  }
  const url = URL.createObjectURL(blob);
  const link = doc.createElement('a');
  link.href = url; link.download = file.name; doc.body.append(link); link.click(); link.remove();
  setTimeout(() => URL.revokeObjectURL(url), 10_000);
  win.open(xIntentUrl(text), '_blank', 'noopener');
  return 'downloaded';
}

export function shareButton(card, label = 'Share') {
  const button = el('button', { class: 'tsl-btn tsl-btn--sm', type: 'button', 'aria-label': `${label}: ${card.title}`, text: label });
  button.addEventListener('click', async () => {
    button.disabled = true;
    const before = button.textContent;
    try {
      const result = await share(card);
      button.textContent = result === 'downloaded' ? 'Image saved. Attach it to your post' : result === 'shared' ? 'Shared' : before;
    } catch { button.textContent = 'Couldn’t make the image'; }
    setTimeout(() => { button.textContent = before; button.disabled = false; }, 4000);
  });
  return button;
}
