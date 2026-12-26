// Draws a post's image: a 1600×900 card in the site's Clubhouse colours,
// written as SVG and turned into PNG by sharp. Fonts come from the runner
// (DejaVu Sans ships with ubuntu-latest).
import sharp from 'sharp';
import { half } from '../../website/lib/player-number.mjs';

const W = 1600, H = 900, PAD = 80;
const C = { bg: '#151A26', panel: '#1E2534', line: '#2C3447', ink: '#FFFFFF', ink2: '#C9D0DF', ink3: '#A9B3C9', accent: '#2348C7', link: '#AFC1FF', good: '#6FD39B', bad: '#FF8A7A' };
const FONT = "'DejaVu Sans', 'Liberation Sans', Arial, sans-serif";
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Rough width of DejaVu Sans text, used only to shorten text that would overflow.
const width = (s, size) => [...String(s)].reduce((w, ch) => w + (/[A-Z0-9%]/.test(ch) ? 0.68 : /[ il.,'|]/.test(ch) ? 0.32 : 0.58), 0) * size;
const fit = (s, size, max) => { let t = String(s ?? ''); if (width(t, size) <= max) return t; while (t.length > 1 && width(`${t}…`, size) > max) t = t.slice(0, -1); return `${t.trimEnd()}…`; };
const text = (x, y, s, { size = 28, weight = 400, fill = C.ink, anchor = 'start' } = {}) =>
  `<text x="${x}" y="${y}" font-family="${FONT}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}">${esc(s)}</text>`;

// Splits text into at most `lines` lines that fit `max` pixels; the last one ends in … if cut.
function wrap(s, size, max, lines) {
  const out = []; let cur = '';
  for (const word of String(s).split(/\s+/)) {
    const next = cur ? `${cur} ${word}` : word;
    if (width(next, size) <= max) { cur = next; continue; }
    out.push(cur); cur = word;
    if (out.length === lines) break;
  }
  if (out.length < lines && cur) out.push(cur);
  else if (out.length === lines) out[lines - 1] = fit(`${out[lines - 1]} ${cur}`, size, max);
  return out.filter(Boolean);
}

// "He's out" card: one arrow per row from his average with the teammate to
// his average without him, all rows on one scale.
export function arrowsSvg(image) {
  const rows = image.rows.slice(0, 5);
  const top = 280, rowH = 104, x0 = 640, x1 = W - PAD - 220;
  const max = Math.max(1, ...rows.map(r => r.to)) * 1.1, sx = v => x0 + (v / max) * (x1 - x0);
  const parts = [
    `<rect width="${W}" height="${H}" fill="${C.bg}"/>`,
    `<rect x="${PAD}" y="${PAD - 10}" width="56" height="56" rx="16" fill="${C.accent}"/>`,
    text(PAD + 28, PAD + 28, 'SL', { size: 24, weight: 700, anchor: 'middle' }),
    text(PAD + 76, PAD + 28, 'The Slip Lab', { size: 30, weight: 700 }),
    text(W - PAD, PAD + 28, image.subtitle, { size: 26, fill: C.ink3, anchor: 'end' }),
    text(PAD, 210, fit(image.title, 64, W - 2 * PAD), { size: 64, weight: 700 }),
    `<rect x="${PAD}" y="${top - 30}" width="${W - 2 * PAD}" height="${rows.length * rowH + 30}" rx="24" fill="${C.panel}"/>`
  ];
  rows.forEach((r, i) => {
    const y = top + i * rowH, a = sx(r.from), b = sx(r.to), mid = y + 52;
    if (i) parts.push(`<rect x="${PAD + 30}" y="${y - 4}" width="${W - 2 * PAD - 60}" height="1" fill="${C.line}"/>`);
    parts.push(text(PAD + 40, y + 42, fit(r.name, 34, x0 - PAD - 100), { size: 34, weight: 700 }));
    parts.push(text(PAD + 40, y + 76, fit(r.meta, 22, x0 - PAD - 100), { size: 22, fill: C.ink3 }));
    parts.push(`<rect x="${x0}" y="${mid - 1}" width="${x1 - x0}" height="2" fill="${C.line}"/>`);
    // Up (blue, pointing right) or down (red, pointing left): "if he sits" rows can drop.
    const up = b >= a, col = up ? C.link : C.bad, dir = up ? 1 : -1;
    parts.push(`<rect x="${Math.min(a, b + 18 * (up ? 0 : 1))}" y="${mid - 4}" width="${Math.max(0, Math.abs(b - a) - 18)}" height="8" rx="4" fill="${col}"/>`);
    parts.push(`<path d="M${b} ${mid} L${b - 22 * dir} ${mid - 13} L${b - 22 * dir} ${mid + 13} Z" fill="${col}"/>`);
    parts.push(`<circle cx="${a}" cy="${mid}" r="10" fill="${C.bg}" stroke="${col}" stroke-width="4"/>`);
    parts.push(text(a, mid - 22, half(r.from), { size: 22, fill: C.ink3, anchor: 'middle' }));
    parts.push(text(up ? Math.max(b - 10, a + 70) : Math.min(b + 10, a - 70), mid - 22, half(r.to), { size: 32, weight: 700, anchor: 'middle' }));
    parts.push(text(W - PAD - 40, mid - 2, r.values?.[0] || '', { size: 26, weight: 700, fill: C.ink2, anchor: 'end' }));
    if (r.values?.[1]) parts.push(text(W - PAD - 40, mid + 28, r.values[1], { size: 20, fill: C.ink3, anchor: 'end' }));
  });
  parts.push(text(PAD, H - PAD + 20, fit(image.footer, 24, W - 2 * PAD - 360), { size: 24, fill: C.ink3 }));
  parts.push(text(W - PAD, H - PAD + 20, 'thesliplab.com', { size: 28, weight: 700, fill: C.link, anchor: 'end' }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}

// Tall cheat-sheet card (1200 wide, as tall as the rows need): a title, then
// sections, each with a heading, an optional small label and lines of text
// with an optional number on the right.
export function sheetSvg(image) {
  const SW = 1200, P = 64, inner = SW - 2 * P - 64, parts = [];
  let y = P + 28;
  parts.push(`<rect x="${P}" y="${P - 10}" width="52" height="52" rx="14" fill="${C.accent}"/>`,
    text(P + 26, P + 25, 'SL', { size: 22, weight: 700, anchor: 'middle' }), text(P + 70, P + 26, 'The Slip Lab', { size: 28, weight: 700 }),
    text(SW - P, P + 26, fit(image.subtitle, 22, 560), { size: 22, fill: C.ink3, anchor: 'end' }));
  y += 76;
  for (const line of wrap(image.title, 50, SW - 2 * P, 2)) { parts.push(text(P, y, line, { size: 50, weight: 700 })); y += 60; }
  const panelTop = y; y += 50;
  const body = [];
  (image.sections || []).forEach((sec, i) => {
    if (sec.heading) {
      if (i) { body.push(`<rect x="${P + 32}" y="${y - 22}" width="${SW - 2 * P - 64}" height="1" fill="${C.line}"/>`); y += 16; }
      body.push(text(P + 32, y + 10, fit(sec.heading, 32, inner), { size: 32, weight: 700, fill: C.link })); y += 52;
    }
    if (sec.sub) { body.push(text(P + 32, y, fit(sec.sub, 22, inner), { size: 22, weight: 700, fill: C.ink3 })); y += 38; }
    for (const l of sec.lines || []) {
      const size = l.big ? 32 : 26, max = inner - (l.right ? 150 : 0);
      const rows = wrap(l.text, size, max, 3);
      rows.forEach((row, k) => body.push(text(P + 32 + (k ? 24 : 0), y + k * (size + 10), row, { size, fill: l.dim ? C.ink3 : C.ink })));
      if (l.right) body.push(text(SW - P - 32, y, l.right, { size: size + 2, weight: 700, fill: l.tone === 'bad' ? C.bad : l.tone === 'dim' ? C.ink3 : C.good, anchor: 'end' }));
      y += rows.length * (size + 10) + (l.big ? 18 : 12);
    }
    y += 22;
  });
  const panelH = y - panelTop;
  parts.push(`<rect x="${P}" y="${panelTop}" width="${SW - 2 * P}" height="${panelH}" rx="24" fill="${C.panel}"/>`, ...body);
  y += 40;
  wrap(image.footer, 22, SW - 2 * P - 260, 2).forEach((line, k) => parts.push(text(P, y + k * 30, line, { size: 22, fill: C.ink3 })));
  parts.push(text(SW - P, y, 'thesliplab.com', { size: 26, weight: 700, fill: C.link, anchor: 'end' }));
  const SH = Math.max(675, y + 60 + P / 2);
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${SW}" height="${SH}" viewBox="0 0 ${SW} ${SH}"><rect width="${SW}" height="${SH}" fill="${C.bg}"/>${parts.join('')}</svg>`;
}

// Lotto ticket (1080 wide): the legs, the book, the combined odds.
export function ticketSvg(image) {
  const TW = 1080, P = 48, legs = image.legs.slice(0, 6), rowH = 120, gold = '#F2C14E', top = 330;
  const TH = top + legs.length * (rowH + 12) + 340;
  const parts = [
    `<defs><linearGradient id="bg" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#20294A"/><stop offset="0.55" stop-color="${C.bg}"/><stop offset="1" stop-color="#2A2112"/></linearGradient></defs>`,
    `<rect width="${TW}" height="${TH}" fill="url(#bg)"/>`,
    `<rect x="${TW / 2 - 26}" y="${P}" width="52" height="52" rx="14" fill="${C.accent}"/>`, text(TW / 2, P + 35, 'SL', { size: 22, weight: 700, anchor: 'middle' }),
    text(TW / 2, P + 100, 'THE SLIP LAB', { size: 28, weight: 700, fill: C.ink2, anchor: 'middle' }),
    text(TW / 2, P + 172, fit(String(image.title).toUpperCase(), 60, TW - 2 * P), { size: 60, weight: 700, anchor: 'middle' }),
    `<rect x="${TW / 2 - 230}" y="${P + 200}" width="460" height="52" rx="10" fill="none" stroke="${gold}" stroke-width="3"/>`,
    text(TW / 2, P + 236, `LOTTO TICKET #${image.number} · ${String(image.subtitle).toUpperCase()}`, { size: 24, weight: 700, fill: gold, anchor: 'middle' })
  ];
  legs.forEach((l, i) => {
    const y = top + i * (rowH + 12);
    parts.push(`<rect x="${P}" y="${y}" width="${TW - 2 * P}" height="${rowH}" rx="16" fill="${C.panel}" stroke="${C.line}" stroke-width="2"/>`);
    let nx = P + 28;
    if (l.result === true || l.result === false || l.result === null) {
      const fill = l.result === true ? C.good : l.result === false ? C.bad : C.ink3;
      parts.push(`<circle cx="${P + 48}" cy="${y + rowH / 2}" r="20" fill="${fill}"/>`);
      if (l.result === true) parts.push(`<path d="M${P + 38} ${y + rowH / 2} l7 7 l13 -14" stroke="${C.bg}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
      if (l.result === false) parts.push(`<path d="M${P + 40} ${y + rowH / 2 - 8} l16 16 m0 -16 l-16 16" stroke="${C.bg}" stroke-width="5" stroke-linecap="round"/>`);
      nx = P + 88;
    }
    parts.push(text(nx, y + 52, fit(String(l.name).toUpperCase(), 36, 590 - nx), { size: 36, weight: 700 }));
    parts.push(text(nx, y + 90, fit(l.meta, 22, 590 - nx), { size: 22, fill: C.ink3 }));
    parts.push(text(620, y + 54, fit(l.pick, 28, 230), { size: 28, weight: 700, fill: gold }));
    if (l.pct) parts.push(text(620, y + 90, `our chance ${l.pct}%`, { size: 22, fill: C.ink3 }));
    parts.push(text(TW - P - 28, y + 72, l.price, { size: 40, weight: 700, anchor: 'end' }));
  });
  const by = top + legs.length * (rowH + 12) + 20;
  parts.push(`<rect x="${P}" y="${by}" width="${TW - 2 * P}" height="150" rx="16" fill="#1A1A14" stroke="${gold}" stroke-width="3"/>`,
    text(P + 32, by + 42, `BEST BOOK · ${legs.length} LEGS`, { size: 22, weight: 700, fill: C.ink3 }),
    text(P + 32, by + 92, fit(String(image.book).toUpperCase(), 44, 480), { size: 44, weight: 700 }),
    text(P + 32, by + 130, image.payout, { size: 28, weight: 700, fill: C.ink2 }),
    text(TW - P - 32, by + 42, 'COMBINED ODDS', { size: 22, weight: 700, fill: C.ink3, anchor: 'end' }),
    text(TW - P - 32, by + 118, image.odds, { size: 72, weight: 700, fill: gold, anchor: 'end' }));
  if (image.legs.some(l => l.pct)) parts.push(text(TW / 2, by + 200, 'Long shot, small stake.', { size: 24, fill: C.ink2, anchor: 'middle' }));
  parts.push(text(TW / 2, TH - 60, fit(image.footer, 20, TW - 2 * P), { size: 20, fill: C.ink3, anchor: 'middle' }),
    text(TW / 2, TH - 26, 'thesliplab.com', { size: 24, weight: 700, fill: C.link, anchor: 'middle' }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${TW}" height="${TH}" viewBox="0 0 ${TW} ${TH}">${parts.join('')}</svg>`;
}

// Words for the image's alt text (screen readers).
export function altText(image) {
  if (image.kind === 'sheet') return `${image.title}. ${(image.sections || []).map(s => [s.heading, s.sub, ...(s.lines || []).map(l => `${l.text}${l.right ? ` ${l.right}` : ''}`)].filter(Boolean).join('. ')).join('. ')}`;
  if (image.kind === 'ticket') return `${image.title}. ${image.legs.map(l => `${l.name} ${l.pick} ${l.price}`).join('. ')}. ${image.book} ${image.odds}.`;
  return `${image.title}. ${(image.rows || []).map(r => `${r.name}: ${(r.values || []).join(', ')}`).join('. ')}`;
}

export function cardSvg(image) {
  if (image.kind === 'arrows') return arrowsSvg(image);
  if (image.kind === 'sheet') return sheetSvg(image);
  if (image.kind === 'ticket') return ticketSvg(image);
  const rows = image.rows.slice(0, 5), cols = image.columns || [];
  const colW = cols.length > 2 ? 230 : 260, colsX = cols.map((_, i) => W - PAD - 30 - colW / 2 - (cols.length - 1 - i) * colW);
  const nameMax = colsX[0] - colW / 2 - PAD - 60;
  const hasNote = rows.some(r => r.note);
  const top = 300, rowH = hasNote ? 150 : 92, tableH = 70 + rows.length * rowH;
  const parts = [
    `<rect width="${W}" height="${H}" fill="${C.bg}"/>`,
    `<rect x="${PAD}" y="${PAD - 10}" width="56" height="56" rx="16" fill="${C.accent}"/>`,
    text(PAD + 28, PAD + 28, 'SL', { size: 24, weight: 700, anchor: 'middle' }),
    text(PAD + 76, PAD + 28, 'The Slip Lab', { size: 30, weight: 700 }),
    text(W - PAD, PAD + 28, image.subtitle, { size: 26, fill: C.ink3, anchor: 'end' }),
    text(PAD, 220, fit(image.title, 64, W - 2 * PAD), { size: 64, weight: 700 }),
    `<rect x="${PAD}" y="${top - 40}" width="${W - 2 * PAD}" height="${tableH}" rx="24" fill="${C.panel}"/>`,
    ...cols.map((c, i) => text(colsX[i], top + 8, c.toUpperCase(), { size: 20, weight: 700, fill: C.ink3, anchor: 'middle' }))
  ];
  rows.forEach((r, i) => {
    const y = top + 40 + i * rowH;
    if (i) parts.push(`<rect x="${PAD + 30}" y="${y - 2}" width="${W - 2 * PAD - 60}" height="1" fill="${C.line}"/>`);
    const markX = PAD + 40, nameX = r.mark === undefined ? PAD + 40 : PAD + 90;
    if (r.mark === true) parts.push(`<circle cx="${markX + 16}" cy="${y + 38}" r="16" fill="${C.good}"/>`, `<path d="M${markX + 8} ${y + 38} l6 6 l11 -12" stroke="${C.bg}" stroke-width="4" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`);
    if (r.mark === false) parts.push(`<circle cx="${markX + 16}" cy="${y + 38}" r="16" fill="${C.bad}"/>`, `<path d="M${markX + 9} ${y + 31} l14 14 m0 -14 l-14 14" stroke="${C.bg}" stroke-width="4" stroke-linecap="round"/>`);
    if (r.mark === null) parts.push(`<rect x="${markX + 4}" y="${y + 36}" width="24" height="4" rx="2" fill="${C.ink3}"/>`);
    const max = nameMax - (nameX - PAD - 40);
    parts.push(text(nameX, y + 36, fit(r.name, 34, max), { size: 34, weight: 700 }));
    parts.push(text(nameX, y + 68, fit(r.meta, 22, max), { size: 22, fill: C.ink3 }));
    if (r.note) wrap(r.note, 22, W - 2 * PAD - 90, 2).forEach((line, k) => parts.push(text(nameX, y + 100 + k * 30, line, { size: 22, fill: C.ink2 })));
    r.values.forEach((v, j) => parts.push(text(colsX[j], y + 46, fit(v, 34, colW - 20), { size: 34, weight: 700, fill: j === 0 ? C.link : C.ink, anchor: 'middle' })));
  });
  parts.push(text(PAD, H - PAD + 20, fit(image.footer, 24, W - 2 * PAD - 360), { size: 24, fill: C.ink3 }));
  parts.push(text(W - PAD, H - PAD + 20, 'thesliplab.com', { size: 28, weight: 700, fill: C.link, anchor: 'end' }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}

export const renderCard = image => sharp(Buffer.from(cardSvg(image))).png().toBuffer();
// A post can carry up to 4 images (defense sheet, first basket): renders each.
export const renderImages = async image => Promise.all((Array.isArray(image) ? image : [image]).slice(0, 4).map(renderCard));
