// Draws a post's image: a 1600×900 card in the site's Clubhouse colours,
// written as SVG and turned into PNG by sharp. Fonts come from the runner
// (DejaVu Sans ships with ubuntu-latest).
import sharp from 'sharp';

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
    parts.push(`<rect x="${a}" y="${mid - 4}" width="${Math.max(0, b - a - 18)}" height="8" rx="4" fill="${C.link}"/>`);
    parts.push(`<path d="M${b} ${mid} L${b - 22} ${mid - 13} L${b - 22} ${mid + 13} Z" fill="${C.link}"/>`);
    parts.push(`<circle cx="${a}" cy="${mid}" r="10" fill="${C.bg}" stroke="${C.link}" stroke-width="4"/>`);
    parts.push(text(a, mid - 22, Number(r.from).toFixed(1), { size: 22, fill: C.ink3, anchor: 'middle' }));
    parts.push(text(Math.max(b - 10, a + 70), mid - 22, Number(r.to).toFixed(1), { size: 32, weight: 700, anchor: 'middle' }));
    parts.push(text(W - PAD - 40, mid - 2, r.values?.[0] || '', { size: 26, weight: 700, fill: C.ink2, anchor: 'end' }));
    if (r.values?.[1]) parts.push(text(W - PAD - 40, mid + 28, r.values[1], { size: 20, fill: C.ink3, anchor: 'end' }));
  });
  parts.push(text(PAD, H - PAD + 20, fit(image.footer, 24, W - 2 * PAD - 360), { size: 24, fill: C.ink3 }));
  parts.push(text(W - PAD, H - PAD + 20, 'thesliplab.com', { size: 28, weight: 700, fill: C.link, anchor: 'end' }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">${parts.join('')}</svg>`;
}

export function cardSvg(image) {
  if (image.kind === 'arrows') return arrowsSvg(image);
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
