// Draws a post's image as SVG and turns it into PNG with sharp.
//
// Look (owner, Dec 27 2026: model the images on the sports-TV style graphics
// that get interaction on X): portrait 1080 wide, navy stage with light beams,
// a gold glow at the foot, big condensed type (Bebas Neue titles, Barlow
// Condensed rows), every row a bar with a chip in the team's colors and the
// number in gold. No logos or headshots: those aren't ours to use.
// Fonts ship in scripts/x/fonts (OFL) and are loaded through a fontconfig
// file written at start, so the runner needs nothing installed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { half } from '../../website/lib/player-number.mjs';
import { teamColor, teamFromMeta, sportFrom } from './teams.mjs';

const FONT_DIR = fileURLToPath(new URL('./fonts/', import.meta.url));
if (!process.env.FONTCONFIG_FILE) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tsl-fonts-'));
  fs.writeFileSync(path.join(dir, 'fonts.conf'), `<?xml version="1.0"?><!DOCTYPE fontconfig SYSTEM "fonts.dtd"><fontconfig><dir>${FONT_DIR}</dir><dir>/usr/share/fonts</dir><dir>/usr/local/share/fonts</dir><cachedir>${dir}/cache</cachedir></fontconfig>`);
  process.env.FONTCONFIG_FILE = path.join(dir, 'fonts.conf');
}
import { decodeHeat, heatPixels, rinkOverlay, rinkHeight, tileColor, ordinal } from '../../website/lib/nhl-heat.mjs';
import { heatPixels as courtPixels, courtOverlay, courtHeight } from '../../website/lib/nba-heat.mjs';
const sharp = (await import('sharp')).default;

const W = 1080, P = 64;
const C = { navy: '#1B1030', ink: '#FFFFFF', ink2: '#D2C6EE', ink3: '#A493CF', gold: 'url(#holoH)', good: '#4FD18B', bad: '#FF6B5E' };
const TITLE = "'Bebas Neue', 'Anton', 'DejaVu Sans Condensed', sans-serif";
const BODY = "'Barlow Condensed', 'DejaVu Sans Condensed', 'DejaVu Sans', sans-serif";
const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
// Rough widths, only to shorten or wrap text that would overflow.
const wTitle = (s, size) => [...String(s)].reduce((w, ch) => w + (/[ .,'|:]/.test(ch) ? 0.2 : /[MW]/.test(ch) ? 0.52 : 0.4), 0) * size;
const wBody = (s, size) => [...String(s)].reduce((w, ch) => w + (/[A-Z0-9%#@$]/.test(ch) ? 0.52 : /[ il.,'|:;]/.test(ch) ? 0.22 : 0.45), 0) * size;
const fitW = (s, size, max, wf = wBody) => { let x = String(s ?? ''); if (wf(x, size) <= max) return x; while (x.length > 1 && wf(`${x}…`, size) > max) x = x.slice(0, -1); return `${x.trimEnd()}…`; };
function wrapW(s, size, max, lines, wf = wBody) {
  const out = []; let cur = '';
  for (const word of String(s ?? '').split(/\s+/).filter(Boolean)) {
    const next = cur ? `${cur} ${word}` : word;
    if (wf(next, size) <= max) { cur = next; continue; }
    if (cur) out.push(cur);
    cur = word;
    if (out.length === lines) { cur = ''; out[lines - 1] = fitW(`${out[lines - 1]} ${word}`, size, max, wf); break; }
  }
  if (out.length < lines && cur) out.push(cur);
  return out.filter(Boolean);
}
const t = (x, y, s, { size = 28, font = BODY, weight = 600, fill = C.ink, anchor = 'start', spacing = 0 } = {}) =>
  `<text x="${x}" y="${y}" font-family="${font}" font-size="${size}" font-weight="${weight}" fill="${fill}" text-anchor="${anchor}"${spacing ? ` letter-spacing="${spacing}"` : ''}>${esc(s)}</text>`;
const up = s => String(s ?? '').toUpperCase();

// ---------------------------------------------------------------- frame

// Trading-card look (owner's pick, Dec 27 2026): a holographic foil border
// around a dark card with a diagonal sheen, a foil banner with the brand and
// date, a big foil title, rows outlined in foil, numbers in foil.
const HOLO = ['#FF6AD5', '#C774E8', '#8795E8', '#94D0FF', '#FFE29A'];
function frame(H, body) {
  const stops = HOLO.map((c, i) => `<stop offset="${i / (HOLO.length - 1)}" stop-color="${c}"/>`).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}">
<defs>
 <linearGradient id="holo" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient>
 <linearGradient id="holoH" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>
 <linearGradient id="card" x1="0" y1="0" x2="0" y2="1"><stop offset="0" stop-color="#1B1030"/><stop offset="1" stop-color="#0A0614"/></linearGradient>
 <pattern id="shine" width="40" height="40" patternUnits="userSpaceOnUse" patternTransform="rotate(35)"><rect width="16" height="40" fill="#FFFFFF" opacity="0.05"/></pattern>
 <linearGradient id="rowFill" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#FFFFFF" stop-opacity="0.08"/><stop offset="1" stop-color="#FFFFFF" stop-opacity="0.03"/></linearGradient>
</defs>
<rect width="${W}" height="${H}" fill="#0A0614"/>
<rect x="18" y="18" width="${W - 36}" height="${H - 36}" rx="40" fill="url(#holo)"/>
<rect x="34" y="34" width="${W - 68}" height="${H - 68}" rx="28" fill="url(#card)"/>
<rect x="34" y="34" width="${W - 68}" height="${H - 68}" rx="28" fill="url(#shine)"/>
${body}</svg>`;
}

// Foil banner: flask + THE SLIP LAB on the left, the date line on the right.
function banner(y, right) {
  const ink = '#1B1030';
  return `<rect x="${P}" y="${y}" width="${W - 2 * P}" height="92" rx="18" fill="url(#holoH)"/>` +
    `<g transform="translate(${P + 26} ${y + 24})"><path d="M10 0 h16 v12 l12 22 a5 5 0 0 1 -4.5 7.5 h-31 a5 5 0 0 1 -4.5 -7.5 l12 -22 z" fill="none" stroke="${ink}" stroke-width="3.6" stroke-linejoin="round"/><path d="M4 30 h28" stroke="${ink}" stroke-width="3.6"/></g>` +
    t(P + 80, y + 62, 'THE SLIP LAB', { size: 46, font: TITLE, weight: 400, fill: ink, spacing: 5 }) +
    (right ? t(W - P - 26, y + 60, fitW(up(right), 34, W - 2 * P - 400, wTitle), { size: 34, font: TITLE, weight: 400, fill: ink, anchor: 'end', spacing: 2 }) : '');
}

// Header: foil banner (date on it), big foil title (or a huge sport word with
// the title under it as a caption). Returns the SVG and the next y.
function header(image, { big } = {}) {
  const parts = [banner(P, image.subtitle)];
  let y = P + 92 + 20;
  if (big) {
    parts.push(t(W / 2, y + 160, big, { size: 190, font: TITLE, weight: 400, fill: 'url(#holoH)', anchor: 'middle', spacing: 4 }));
    y += 190;
    parts.push(t(W / 2, y + 30, fitW(up(image.title), 34, W - 2 * P), { size: 34, weight: 800, fill: C.ink2, anchor: 'middle', spacing: 8 }));
    y += 50;
  } else {
    for (const line of wrapW(up(image.title), 96, W - 2 * P, 2, wTitle)) { parts.push(t(W / 2, y + 96, line, { size: 96, font: TITLE, weight: 400, fill: 'url(#holoH)', anchor: 'middle', spacing: 3 })); y += 96; }
    if (image.caption) { parts.push(t(W / 2, y + 40, fitW(up(image.caption), 24, W - 2 * P), { size: 24, weight: 700, fill: C.ink2, anchor: 'middle', spacing: 4 })); y += 44; }
    y += 10;
  }
  return { svg: parts.join(''), y: y + 24 };
}

function footer(H, note) {
  const parts = [];
  wrapW(note, 22, W - 2 * P, 2).forEach((line, i, all) => parts.push(t(W / 2, H - 78 - (all.length - i) * 28, line, { size: 22, weight: 500, fill: C.ink2, anchor: 'middle' })));
  parts.push(t(W / 2, H - 50, 'thesliplab.com', { size: 38, font: TITLE, weight: 400, fill: 'url(#holoH)', anchor: 'middle', spacing: 6 }));
  return parts.join('');
}
const footerH = note => 92 + 28 * wrapW(note, 22, W - 2 * P, 2).length + 16;

// A team chip: rounded square in the team's color with its abbreviation.
function chip(x, y, size, sport, team) {
  const c = team && teamColor(sport, team);
  if (!c) return '';
  return `<rect x="${x}" y="${y}" width="${size}" height="${size}" rx="14" fill="${c.fill}" stroke="#FFFFFF" stroke-opacity="0.25" stroke-width="2"/>` +
    t(x + size / 2, y + size / 2 + size * 0.17, team, { size: size * (team.length > 3 ? 0.36 : 0.46), font: TITLE, weight: 400, fill: c.ink, anchor: 'middle', spacing: 1 });
}
// Result mark: check green, cross red, dash for void.
function mark(cx, cy, result) {
  if (result === true) return `<circle cx="${cx}" cy="${cy}" r="20" fill="${C.good}"/><path d="M${cx - 10} ${cy} l7 7 l13 -14" stroke="${C.navy}" stroke-width="5" fill="none" stroke-linecap="round" stroke-linejoin="round"/>`;
  if (result === false) return `<circle cx="${cx}" cy="${cy}" r="20" fill="${C.bad}"/><path d="M${cx - 8} ${cy - 8} l16 16 m0 -16 l-16 16" stroke="${C.navy}" stroke-width="5" stroke-linecap="round"/>`;
  if (result === null) return `<circle cx="${cx}" cy="${cy}" r="20" fill="${C.ink3}"/><rect x="${cx - 9}" y="${cy - 2.5}" width="18" height="5" rx="2" fill="${C.navy}"/>`;
  return '';
}

// One bar: [mark] [chip] NAME / meta ............ VALUE(S) / sub
function bar(y, h, { name, meta, note, value, sub, values, team, sport, result, valueColor = C.gold }) {
  const parts = [`<rect x="${P}" y="${y}" width="${W - 2 * P}" height="${h}" rx="18" fill="url(#rowFill)" stroke="url(#holo)" stroke-width="2.5"/>`];
  const c = team && teamColor(sport, team);
  let x = P + 26;
  if (result !== undefined) { parts.push(mark(x + 20, y + (note ? 48 : h / 2), result)); x += 56; }
  if (c) { parts.push(chip(x, y + (note ? 16 : (h - 72) / 2), 72, sport, team)); x += 92; }
  const cols = (values || (value !== undefined ? [value] : [])).map(v => String(v ?? '—'));
  const right = W - P - 28, colW = cols.length > 1 ? 150 : 0;
  const valuesW = cols.length ? (cols.length - 1) * colW + wTitle(cols[0], 72) + 16 : 0;
  const nameMax = right - x - valuesW - 10;
  const top = note ? y + 46 : y + h / 2 + (meta ? -2 : 13);
  parts.push(t(x, top, fitW(up(name), 38, nameMax), { size: 38, weight: 800 }));
  if (meta) parts.push(t(x, top + 32, fitW(up(meta), 22, nameMax), { size: 22, weight: 600, fill: C.ink3, spacing: 1.5 }));
  if (note) wrapW(note, 24, W - 2 * P - (x - P) - 30, 2).forEach((line, i) => parts.push(t(x, top + 70 + i * 30, line, { size: 24, weight: 500, fill: C.ink2 })));
  cols.forEach((v, i) => {
    const vx = right - (cols.length - 1 - i) * colW, first = i === 0;
    parts.push(t(vx, note ? y + 68 : y + h / 2 + (sub ? 12 : 25), v, { size: first ? 72 : 46, font: TITLE, weight: 400, fill: first ? valueColor : C.ink, anchor: 'end', spacing: 1 }));
  });
  if (sub) parts.push(t(right, y + h / 2 + 40, up(sub), { size: 20, weight: 700, fill: C.ink3, anchor: 'end', spacing: 1.5 }));
  return parts.join('');
}

// ---------------------------------------------------------------- table (default)

// Rows with up to three numbers: the first in gold, column names over them.
function tableSvg(image) {
  const rows = image.rows.slice(0, 5), cols = image.columns || [], sport = image.sport || sportFrom(image.subtitle, image.title);
  const head = header(image);
  const rowH = rows.some(r => r.note) ? 170 : 112;
  let y = head.y;
  const parts = [head.svg];
  if (cols.length) {
    const right = W - P - 28, colW = cols.length > 1 ? 150 : 0;
    cols.forEach((c, i) => parts.push(t(right - (cols.length - 1 - i) * colW, y + 16, up(c), { size: 20, weight: 700, fill: C.ink3, anchor: 'end', spacing: 2 })));
    y += 34;
  }
  for (const r of rows) { parts.push(bar(y, rowH, { name: r.name, meta: r.meta, note: r.note, values: r.values, team: teamFromMeta(r.meta), sport, result: r.mark })); y += rowH + 14; }
  const H = y + 10 + footerH(image.footer);
  return frame(H, parts.join('') + footer(H, image.footer));
}

// ---------------------------------------------------------------- arrows

// "He's out" / "if he sits": per row, his average with the teammate (small)
// to his average without him (big): up green, down red.
export function arrowsSvg(image) {
  const rows = image.rows.slice(0, 5);
  const head = header(image);
  const parts = [head.svg];
  let y = head.y;
  const rowH = 150, max = Math.max(1, ...rows.map(r => Math.max(r.from, r.to))) * 1.08;
  const x0 = P + 30, x1 = W - P - 260, sx = v => x0 + (v / max) * (x1 - x0);
  for (const r of rows) {
    parts.push(`<rect x="${P}" y="${y}" width="${W - 2 * P}" height="${rowH}" rx="18" fill="url(#rowFill)" stroke="#FFFFFF" stroke-opacity="0.10" stroke-width="2"/>`);
    parts.push(t(P + 30, y + 46, fitW(up(r.name), 36, W - 2 * P - 300), { size: 36, weight: 800 }));
    if (r.meta) parts.push(t(P + 30, y + 76, fitW(up(r.meta), 20, W - 2 * P - 300), { size: 20, weight: 600, fill: C.ink3, spacing: 1.5 }));
    const mid = y + 114, a = sx(r.from), b = sx(r.to), rise = r.to >= r.from, col = rise ? C.good : C.bad, dir = rise ? 1 : -1;
    parts.push(`<rect x="${x0}" y="${mid - 2}" width="${x1 - x0}" height="4" rx="2" fill="#FFFFFF" opacity="0.10"/>`);
    const len = Math.max(0, Math.abs(b - a) - 16);
    parts.push(`<rect x="${rise ? a : b + 16}" y="${mid - 5}" width="${len}" height="10" rx="5" fill="${col}"/>`);
    parts.push(`<path d="M${b} ${mid} L${b - 22 * dir} ${mid - 14} L${b - 22 * dir} ${mid + 14} Z" fill="${col}"/>`);
    parts.push(`<circle cx="${a}" cy="${mid}" r="9" fill="${C.navy}" stroke="${col}" stroke-width="4"/>`);
    parts.push(t(W - P - 28, y + 74, `${half(r.from)} → ${half(r.to)}`, { size: 54, font: TITLE, weight: 400, fill: rise ? C.gold : C.bad, anchor: 'end', spacing: 1 }));
    if (r.values?.length) parts.push(t(W - P - 28, y + 120, up(r.values.join(' ')), { size: 20, weight: 700, fill: C.ink3, anchor: 'end', spacing: 1.5 }));
    y += rowH + 14;
  }
  const H = y + 10 + footerH(image.footer);
  return frame(H, parts.join('') + footer(H, image.footer));
}

// ---------------------------------------------------------------- sheet

// Cheat sheets: sections under a gold heading; each line a bar. "Name (meta)"
// and "Name · meta" lines split into a bold name and a small line under it.
const splitLine = s => { const m = String(s).match(/^(.+?) \((.+)\)$/) || String(s).match(/^([^·:]+?) · (.+)$/); return m ? { name: m[1], meta: m[2] } : null; };
export function sheetSvg(image) {
  const sport = image.sport || sportFrom(image.subtitle, image.title);
  const head = header(image);
  const parts = [head.svg];
  let y = head.y;
  for (const sec of image.sections || []) {
    if (sec.heading) {
      const label = up(sec.heading), w = wTitle(label, 46) + 3 * label.length;
      parts.push(t(P, y + 40, label, { size: 46, font: TITLE, weight: 400, fill: C.gold, spacing: 3 }),
        `<rect x="${Math.min(W - P, P + w + 20)}" y="${y + 24}" width="${Math.max(0, W - 2 * P - w - 20)}" height="2" fill="${C.gold}" opacity="0.45"/>`);
      y += 62;
    }
    if (sec.sub) { parts.push(t(P + 6, y + 22, up(sec.sub), { size: 22, weight: 700, fill: C.ink2, spacing: 2 })); y += 38; }
    for (const l of sec.lines || []) {
      const split = !l.dim && splitLine(l.text);
      if (split || l.right) {
        const meta = split ? split.meta : null, h = meta ? 96 : 78;
        const team = l.team || (meta && teamFromMeta(meta)) || null;
        parts.push(bar(y, h, { name: split ? split.name : l.text, meta, value: l.right, team, sport, valueColor: l.tone === 'bad' ? C.bad : l.tone === 'dim' ? C.ink3 : C.gold }));
        y += h + 10;
      } else {
        const size = l.dim ? 24 : 28, lines = wrapW(l.text, size, W - 2 * P - 20, 3);
        lines.forEach((line, i) => parts.push(t(P + 10, y + 30 + i * 36, line, { size, weight: l.dim ? 500 : 600, fill: l.dim ? C.ink3 : C.ink })));
        y += lines.length * 36 + 14;
      }
    }
    y += 16;
  }
  // minHeight: a shorter card for one-row posts (live first baskets, Dec 31 2026).
  const H = Math.max(image.minHeight || 1080, y + 10 + footerH(image.footer));
  return frame(H, parts.join('') + footer(H, image.footer));
}

// ---------------------------------------------------------------- ticket

// Lotto ticket: huge sport word, theme banner, legs, gold total box.
export function ticketSvg(image) {
  const sport = image.sport || 'NBA', legs = image.legs.slice(0, 6);
  const head = header({ title: image.title, subtitle: `Lotto ticket #${image.number} · ${image.subtitle}` }, { big: sport });
  const parts = [head.svg];
  let y = head.y;
  for (const l of legs) {
    parts.push(bar(y, 112, { name: l.name, meta: `${l.pick} · ${l.meta}`, value: l.price, sub: l.pct ? `our chance ${l.pct}%` : undefined, team: teamFromMeta(l.meta), sport, result: 'result' in l ? l.result : undefined }));
    y += 124;
  }
  y += 8;
  parts.push(`<rect x="${P}" y="${y}" width="${W - 2 * P}" height="160" rx="18" fill="#140C24" stroke="url(#holo)" stroke-width="3"/>`,
    t(P + 32, y + 44, `BEST BOOK · ${legs.length} LEGS`, { size: 22, weight: 700, fill: C.ink3, spacing: 3 }),
    t(P + 32, y + 100, fitW(up(image.book), 56, 460, wTitle), { size: 56, font: TITLE, weight: 400, spacing: 2 }),
    t(P + 32, y + 138, image.payout, { size: 30, weight: 700, fill: C.ink2 }),
    t(W - P - 32, y + 44, 'COMBINED ODDS', { size: 22, weight: 700, fill: C.ink3, anchor: 'end', spacing: 3 }),
    t(W - P - 32, y + 132, image.odds, { size: 100, font: TITLE, weight: 400, fill: 'url(#holoH)', anchor: 'end', spacing: 2 }));
  y += 184;
  if (image.legs.some(l => l.pct)) { parts.push(t(W / 2, y + 10, 'LONG SHOT, SMALL STAKE.', { size: 26, weight: 800, fill: C.ink2, anchor: 'middle', spacing: 4 })); y += 30; }
  const H = y + 10 + footerH(image.footer);
  return frame(H, parts.join('') + footer(H, image.footer));
}

// ---------------------------------------------------------------- player card

// Tall player card (owner's pick, Dec 29 2026, "option B"): foil frame and
// banner, the name on a team-color panel, the pick in foil, three numbers,
// the last 10 games as bars against tonight's line, best prices or the
// matchup. Four of these fit side by side in one post.
export const PW = 900, PH = 1600;
const SUFFIX = /^(Jr\.?|Sr\.?|II|III|IV)$/i;
export function splitName(name) {
  const parts = String(name || '').trim().split(/\s+/);
  const n = parts.length > 2 && SUFFIX.test(parts.at(-1)) ? 2 : 1;
  return { first: parts.slice(0, -n).join(' '), last: parts.slice(-n).join(' ') };
}
const fitSize = (s, size, max, min = 60) => { let z = size; while (z > min && wTitle(s, z) > max) z -= 4; return z; };
export function playerSvg(image) {
  const c = teamColor(image.sport, image.team) || { fill: '#2A1F4A', ink: '#FFFFFF' };
  const L = 60, R = PW - 60, w = R - L;
  const { first, last } = splitName(image.name);
  const stops = HOLO.map((h, i) => `<stop offset="${i / (HOLO.length - 1)}" stop-color="${h}"/>`).join('');
  const parts = [];
  // banner
  parts.push(`<rect x="56" y="56" width="${PW - 112}" height="64" rx="14" fill="url(#holoH)"/>`,
    `<g transform="translate(78 70)"><path d="M10 0 h16 v12 l12 22 a5 5 0 0 1 -4.5 7.5 h-31 a5 5 0 0 1 -4.5 -7.5 l12 -22 z" fill="none" stroke="#1B1030" stroke-width="3.6" stroke-linejoin="round"/><path d="M4 30 h28" stroke="#1B1030" stroke-width="3.6"/></g>`,
    t(128, 103, 'THE SLIP LAB', { size: 40, font: TITLE, weight: 400, fill: '#1B1030', spacing: 4 }),
    t(PW - 76, 102, up(image.subtitle || image.sport), { size: 34, font: TITLE, weight: 400, fill: '#1B1030', anchor: 'end', spacing: 3 }));
  // name panel in team color
  const firstSize = fitSize(up(first), 96, w - 190, 50), lastSize = fitSize(up(last), 138, w - 56, 64);
  parts.push(`<rect x="56" y="140" width="${PW - 112}" height="300" rx="20" fill="${c.fill}"/>`, `<rect x="56" y="140" width="${PW - 112}" height="300" rx="20" fill="url(#shine)"/>`,
    `<rect x="56" y="140" width="${PW - 112}" height="300" rx="20" fill="none" stroke="#FFFFFF" stroke-opacity="0.18" stroke-width="2"/>`,
    first ? t(84, 250, up(first), { size: firstSize, font: TITLE, weight: 400, fill: c.ink, spacing: 2 }) : '',
    t(84, 360, up(last), { size: lastSize, font: TITLE, weight: 400, fill: c.ink, spacing: 2 }),
    t(86, 410, fitW(image.game, 30, w - 60), { size: 30, weight: 700, fill: c.ink }),
    `<rect x="${PW - 196}" y="164" width="116" height="58" rx="12" fill="#0B0F19"/>`, t(PW - 138, 206, image.team, { size: 42, font: TITLE, weight: 400, anchor: 'middle', spacing: 2 }));
  // the pick
  const pick = up(image.pick);
  parts.push(t(PW / 2, 540, pick, { size: fitSize(pick, 92, w, 56), font: TITLE, weight: 400, fill: 'url(#holoH)', anchor: 'middle', spacing: 4 }),
    t(PW / 2, 584, fitW(image.say, 28, w), { size: 28, weight: 600, fill: C.ink2, anchor: 'middle' }));
  // three numbers
  (image.numbers || []).slice(0, 3).forEach(([value, label], i) => {
    const x = L + i * 265;
    parts.push(`<rect x="${x}" y="615" width="250" height="130" rx="16" fill="#1C1433" stroke="url(#holo)" stroke-width="3"/>`,
      t(x + 125, 695, value, { size: fitSize(String(value), 72, 220, 40), font: TITLE, weight: 400, fill: i === 1 ? 'url(#holoH)' : C.ink, anchor: 'middle' }),
      t(x + 125, 730, up(label), { size: 22, weight: 700, fill: C.ink3, anchor: 'middle', spacing: 2 }));
  });
  // last 10 against the line
  const games = (image.last10 || []).slice(-10), line = Number(image.line);
  parts.push(t(L, 805, 'LAST 10 GAMES', { size: 34, font: TITLE, weight: 400, fill: 'url(#holoH)', spacing: 3 }),
    t(R, 805, `LINE ${image.line} · BLUE = ${image.side === 'under' ? 'UNDER' : 'OVER'}`, { size: 28, font: TITLE, weight: 400, fill: C.ink3, anchor: 'end', spacing: 2 }));
  if (games.length) {
    const top = 840, h = 300, bw = w / 10, max = Math.max(...games.map(g => g.v), line * 1.6, 1);
    const off = 10 - games.length;
    games.forEach((g, i) => {
      const bh = Math.max(4, (g.v / max) * h), x = L + (i + off) * bw;
      parts.push(`<rect x="${x + 8}" y="${top + h - bh}" width="${bw - 16}" height="${bh}" rx="6" fill="${(image.side === 'under' ? g.v < line : g.v > line) ? '#94D0FF' : '#3A2D5C'}"/>`,
        t(x + bw / 2, top + h + 34, String(g.v), { size: 28, font: TITLE, weight: 400, anchor: 'middle' }),
        t(x + bw / 2, top + h + 62, up(g.opp || ''), { size: 20, weight: 700, fill: C.ink3, anchor: 'middle', spacing: 1 }));
    });
    const ly = top + h - (line / max) * h;
    parts.push(`<line x1="${L}" x2="${R}" y1="${ly}" y2="${ly}" stroke="#FF6AD5" stroke-width="3" stroke-dasharray="10 8"/>`);
  } else parts.push(t(PW / 2, 1000, 'No games yet this season', { size: 30, weight: 600, fill: C.ink3, anchor: 'middle' }));
  // best prices or the matchup
  parts.push(t(L, 1282, up(image.rowsTitle || 'Best prices'), { size: 34, font: TITLE, weight: 400, fill: 'url(#holoH)', spacing: 3 }));
  (image.rows || []).slice(0, 3).forEach((r, i) => {
    const y = 1302 + i * 74;
    parts.push(`<rect x="${L}" y="${y}" width="${w}" height="62" rx="12" fill="#1C1433"/>`);
    if (r.price) parts.push(t(L + 20, y + 42, up(r.label), { size: 32, font: TITLE, weight: 400, spacing: 1 }),
      t(R - 150, y + 42, up(r.book || ''), { size: 24, font: TITLE, weight: 400, fill: C.ink3, anchor: 'end', spacing: 1 }),
      t(R - 20, y + 44, r.price, { size: 38, font: TITLE, weight: 400, fill: '#FFE29A', anchor: 'end' }));
    else parts.push(t(L + 20, y + 41, fitW(r.label, 26, w - 40), { size: 26, weight: 700 }));
  });
  parts.push(t(PW / 2, 1548, 'THESLIPLAB.COM', { size: 34, font: TITLE, weight: 400, fill: 'url(#holoH)', anchor: 'middle', spacing: 8 }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${PW}" height="${PH}" viewBox="0 0 ${PW} ${PH}">
<defs><linearGradient id="holo" x1="0" y1="0" x2="1" y2="1">${stops}</linearGradient><linearGradient id="holoH" x1="0" y1="0" x2="1" y2="0">${stops}</linearGradient>
<pattern id="shine" width="44" height="44" patternUnits="userSpaceOnUse" patternTransform="rotate(-35)"><rect width="22" height="44" fill="#FFFFFF" opacity="0.035"/></pattern></defs>
<rect width="${PW}" height="${PH}" fill="#07050D"/><rect x="14" y="14" width="${PW - 28}" height="${PH - 28}" rx="34" fill="url(#holo)"/>
<rect x="30" y="30" width="${PW - 60}" height="${PH - 60}" rx="24" fill="#120B22"/><rect x="30" y="30" width="${PW - 60}" height="${PH - 60}" rx="24" fill="url(#shine)"/>
${parts.join('')}</svg>`;
}

// ---------------------------------------------------------------- NHL shot-map card

// Statpede-style card (owner's pick, Dec 30 2026), 1600×900: goal chance in a
// big green box, an infrared shot map built from every shot's spot (red = he
// shoots there more than the average skater), percentile tiles. The map's
// pixels come in as a PNG (heatImage) because SVG can't draw them itself.
export const HW = 1600, HH = 900;
export const HEAT_W = 520, HEAT_H = Math.round(rinkHeight(HEAT_W));
// The surface each sport's map is drawn on (NBA added Dec 30 2026: ESPN's half court).
const SURFACE = {
  NHL: { h: HEAT_H, overlay: image => rinkOverlay(HEAT_W, HEAT_H, image.goals || []), pixels: heatPixels },
  NBA: { h: Math.round(courtHeight(HEAT_W)), overlay: () => courtOverlay(HEAT_W, Math.round(courtHeight(HEAT_W))), pixels: courtPixels }
};
const surfaceOf = image => SURFACE[image.sport] || SURFACE.NHL;
export function heatCardSvg(image, heatPng) {
  const c = teamColor(image.sport || 'NHL', image.team) || { fill: '#2A1F4A', ink: '#FFFFFF' };
  const surf = surfaceOf(image), MH = surf.h;
  const box = image.box || { label: 'GOAL CHANCE TONIGHT', value: `${image.chance}%`, sub: image.rankText || '' };
  const stops = HOLO.map((h, i) => `<stop offset="${i / (HOLO.length - 1)}" stop-color="${h}"/>`).join('');
  const { first, last } = splitName(image.name);
  const parts = [], L = 70, MX = 560, RX = 1130;
  // left: chip, name, game, goal chance, last 10
  const chipW = wTitle(image.team, 34) + 40;
  parts.push(`<rect x="${L}" y="58" width="${chipW}" height="52" rx="10" fill="${c.fill}" stroke="#FFFFFF" stroke-opacity=".35" stroke-width="2"/>`,
    t(L + chipW / 2, 97, image.team, { size: 34, font: TITLE, weight: 400, fill: c.ink, anchor: 'middle', spacing: 2 }));
  const fs1 = fitSize(up(first), 92, 440, 52), fs2 = fitSize(up(last), 104, 440, 56);
  parts.push(first ? t(L, 200, up(first), { size: fs1, font: TITLE, weight: 400, spacing: 1 }) : '', t(L, 200 + fs2 * 0.92, up(last), { size: fs2, font: TITLE, weight: 400, spacing: 1 }),
    t(L, 345, fitW(image.meta, 26, 440), { size: 26, weight: 600, fill: '#C9D0DF' }),
    t(L, 382, fitW(up(image.game), 24, 440), { size: 24, weight: 700, fill: '#FFE29A', spacing: 0.5 }));
  parts.push(`<rect x="${L}" y="418" width="300" height="250" rx="18" fill="#1F6B2E" stroke="#3FAF56" stroke-width="3"/>`,
    t(L + 150, 462, fitW(up(box.label), 22, 280), { size: 22, weight: 700, fill: '#CFEBD3', anchor: 'middle', spacing: 3 }),
    t(L + 150, 608, box.value, { size: 150, font: TITLE, weight: 400, anchor: 'middle' }),
    t(L + 150, 646, fitW(box.sub || '', 20, 270), { size: 20, weight: 600, fill: '#CFEBD3', anchor: 'middle' }));
  parts.push(t(L, 718, image.last10Label || 'LAST 10 GAMES · GOALS', { size: 18, weight: 700, fill: '#A9B3C9', spacing: 3 }));
  const last10 = (image.last10 || []).slice(-10), hits = image.hits ? image.hits.slice(-10) : last10.map(Boolean);
  last10.forEach((v, i) => {
    const x = L + i * 39, on = hits[i];
    parts.push(`<rect x="${x}" y="732" width="34" height="30" rx="7" fill="${on ? '#FFE29A' : '#FFFFFF'}" fill-opacity="${on ? 1 : 0.08}"/>`,
      t(x + 17, 754, v || image.hits ? String(v) : '–', { size: 18, weight: 800, fill: on ? '#1A1F2E' : '#8A93A8', anchor: 'middle' }));
  });
  // middle: the map
  const ov = surf.overlay(image), KY = 140 + MH + 51;
  parts.push(t(MX + HEAT_W / 2, 92, 'WHERE HE SHOOTS FROM', { size: 32, weight: 800, anchor: 'middle', spacing: 1 }),
    t(MX + HEAT_W / 2, 122, image.mapSub || `${image.shots} unblocked shots vs. the league average · gold dots = his goals`, { size: 19, weight: 600, fill: '#8FB4E0', anchor: 'middle' }),
    `<clipPath id="rinkClip"><path transform="translate(${MX} 140)" d="${ov.clip}"/></clipPath>`,
    `<image x="${MX}" y="140" width="${HEAT_W}" height="${MH}" preserveAspectRatio="none" clip-path="url(#rinkClip)" href="data:image/png;base64,${heatPng}"/>`,
    `<g transform="translate(${MX} 140)">${ov.svg}</g>`,
    t(MX + 120, KY, 'Less often', { size: 16, weight: 600, fill: '#A9B3C9', anchor: 'end' }),
    `<linearGradient id="ir" x1="0" x2="1"><stop offset="0" stop-color="#2152A0"/><stop offset=".33" stop-color="#A0C8E8"/><stop offset=".5" stop-color="#F2F2F4"/><stop offset=".67" stop-color="#F2AA8C"/><stop offset="1" stop-color="#800824"/></linearGradient>`,
    `<rect x="${MX + 130}" y="${KY - 12}" width="260" height="14" rx="7" fill="url(#ir)"/>`, t(MX + 400, KY, 'More often', { size: 16, weight: 600, fill: '#A9B3C9' }));
  // right: percentile tiles, season, tonight's matchup
  parts.push(t(RX, 92, image.tilesTitle || 'PERCENTILES · NHL SKATERS', { size: 32, weight: 800, spacing: 1 }));
  (image.tiles || []).slice(0, 6).forEach((tl, i) => {
    const x = RX + (i % 2) * 212, y = 110 + Math.floor(i / 2) * 132;
    parts.push(`<rect x="${x}" y="${y}" width="198" height="118" rx="14" fill="${tileColor(tl.pct)}" stroke="#FFFFFF" stroke-opacity=".08"/>`,
      t(x + 18, y + 30, up(tl.label), { size: 17, weight: 700, fill: '#DCE7D8', spacing: 1 }),
      t(x + 18, y + 80, ordinal(tl.pct).toUpperCase(), { size: 50, font: TITLE, weight: 400 }),
      t(x + 18, y + 106, tl.value, { size: 18, weight: 600, fill: '#E6EAF3' }));
  });
  (image.season || []).slice(0, 4).forEach(([k, n], i) => {
    const x = RX + i * 106;
    parts.push(`<rect x="${x}" y="510" width="96" height="78" rx="12" fill="#FFFFFF" fill-opacity=".05" stroke="#FFFFFF" stroke-opacity=".08"/>`,
      t(x + 12, 534, k, { size: 15, weight: 700, fill: '#A9B3C9', spacing: 1.5 }), t(x + 12, 576, String(n), { size: 42, font: TITLE, weight: 400 }));
  });
  if (image.note) {
    const lines = wrapW(image.note, 19, 380, 4);
    parts.push(`<rect x="${RX}" y="604" width="410" height="${28 + lines.length * 25}" rx="12" fill="#FFB81C" fill-opacity=".10" stroke="#FFB81C" stroke-opacity=".35"/>`,
      ...lines.map((ln, i) => t(RX + 16, 632 + i * 25, ln, { size: 19, weight: 600, fill: '#F1E3C0' })));
  }
  // footer
  parts.push(t(L, 862, 'THE SLIP LAB', { size: 26, weight: 800, spacing: 5 }),
    t(MX + HEAT_W / 2, 860, fitW(image.fine || '', 15, 700), { size: 15, weight: 500, fill: '#7D879E', anchor: 'middle' }),
    t(HW - 60, 862, 'THESLIPLAB.COM', { size: 24, weight: 800, fill: '#A9B3C9', anchor: 'end', spacing: 5 }));
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${HW}" height="${HH}" viewBox="0 0 ${HW} ${HH}">
<defs><linearGradient id="holoV" x1="0" y1="0" x2="0" y2="1">${stops}</linearGradient>
<linearGradient id="bg" x1="0" y1="0" x2="1" y2="1"><stop offset="0" stop-color="#121827"/><stop offset="1" stop-color="#0B0F1A"/></linearGradient>
<radialGradient id="glow" cx="0" cy="0" r="0.75"><stop offset="0" stop-color="${c.fill}" stop-opacity=".55"/><stop offset="1" stop-color="${c.fill}" stop-opacity="0"/></radialGradient></defs>
<rect width="${HW}" height="${HH}" fill="url(#bg)"/><rect width="${HW}" height="${HH}" fill="url(#glow)"/><rect width="14" height="${HH}" fill="url(#holoV)"/>
${parts.join('')}</svg>`;
}
async function heatPng(image) {
  const surf = surfaceOf(image), px = surf.pixels(decodeHeat(image.heat), HEAT_W * 2, surf.h * 2);
  return (await sharp(Buffer.from(px.buffer), { raw: { width: HEAT_W * 2, height: surf.h * 2, channels: 4 } }).png().toBuffer()).toString('base64');
}

// ---------------------------------------------------------------- entry points

// Words for the image's alt text (screen readers).
export function altText(image) {
  if (image.kind === 'sheet') return `${image.title}. ${(image.sections || []).map(s => [s.heading, s.sub, ...(s.lines || []).map(l => `${l.text}${l.right ? ` ${l.right}` : ''}`)].filter(Boolean).join('. ')).join('. ')}`;
  if (image.kind === 'ticket') return `${image.title}. ${image.legs.map(l => `${l.name} ${l.pick} ${l.price}`).join('. ')}. ${image.book} ${image.odds}.`;
  if (image.kind === 'heat' && image.sport === 'NBA') return `${image.name}, ${image.team}. ${image.box.label}: ${image.box.value} chance. ${image.box.sub}. Shot chart: where he shoots compared with the league average. ${(image.tiles || []).map(t => `${t.label}: ${t.value}, ${ordinal(t.pct)} percentile`).join('. ')}. ${image.note || ''}`;
  if (image.kind === 'heat') return `${image.name}, ${image.team}. ${image.chance}% chance to score tonight. Shot map: where he shoots compared with the league average. ${(image.tiles || []).map(t => `${t.label}: ${t.value}, ${ordinal(t.pct)} percentile`).join('. ')}. ${image.note || ''}`;
  if (image.kind === 'player') return `${image.name}, ${image.team}. ${image.pick}. ${image.say} ${(image.numbers || []).map(([v, l]) => `${l}: ${v}`).join('. ')}. Last 10 games: ${(image.last10 || []).map(g => g.v).join(', ')} against a line of ${image.line}. ${(image.rows || []).map(r => [r.label, r.book, r.price].filter(Boolean).join(' ')).join('. ')}`;
  return `${image.title}. ${(image.rows || []).map(r => `${r.name}: ${(r.values || []).join(', ')}`).join('. ')}`;
}

export function cardSvg(image) {
  if (image.kind === 'arrows') return arrowsSvg(image);
  if (image.kind === 'sheet') return sheetSvg(image);
  if (image.kind === 'ticket') return ticketSvg(image);
  if (image.kind === 'player') return playerSvg(image);
  return tableSvg(image);
}

export const renderCard = async image => (image.kind === 'heat'
  ? sharp(Buffer.from(heatCardSvg(image, await heatPng(image)))).png().toBuffer()
  : sharp(Buffer.from(cardSvg(image))).png().toBuffer());
// A post can carry up to 4 images (defense sheet, first basket): renders each.
export const renderImages = async image => Promise.all((Array.isArray(image) ? image : [image]).slice(0, 4).map(renderCard));
