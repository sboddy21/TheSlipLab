// NBA shot charts (Dec 30 2026): the half-court version of nhl-heat.mjs. Shared
// by the X bot (server, through sharp) and the NBA page (browser canvas), so a
// post and the site show the same picture. Browser-safe: imports only lib files.
//
// Court: ESPN's coordinates. x runs 0-50 across, y is feet from the rim along
// the floor, rim at (25, 0); the baseline is 5.25 feet behind the rim. Drawn
// with the basket at the top, as ESPN draws its own shot charts.
import { encodeHeat, decodeHeat, heatColor, tileColor, ordinal } from './nhl-heat.mjs';
export { encodeHeat, decodeHeat, heatColor, tileColor, ordinal };

export const GRID = { x0: 0, y0: -4, step: 1, nx: 51, ny: 41 };   // x 0..50, y -4..36
export const COURT = { x0: 0, x1: 50, y0: -5.25, y1: 36 };
export const courtHeight = width => width * (COURT.y1 - COURT.y0) / (COURT.x1 - COURT.x0);

export function heatAt(values, x, y) {
  const fi = (x - GRID.x0) / GRID.step, fj = (y - GRID.y0) / GRID.step;
  const i = Math.floor(fi), j = Math.floor(fj), tx = fi - i, ty = fj - j;
  const g = (a, b) => values[Math.min(GRID.ny - 1, Math.max(0, b)) * GRID.nx + Math.min(GRID.nx - 1, Math.max(0, a))];
  return (g(i, j) * (1 - tx) + g(i + 1, j) * tx) * (1 - ty) + (g(i, j + 1) * (1 - tx) + g(i + 1, j + 1) * tx) * ty;
}

// RGBA pixels for a width × height picture of the half court (basket at the top).
export function heatPixels(values, width, height) {
  const px = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) for (let pxi = 0; pxi < width; pxi++) {
    const x = COURT.x0 + ((pxi + 0.5) / width) * (COURT.x1 - COURT.x0), y = COURT.y0 + ((py + 0.5) / height) * (COURT.y1 - COURT.y0);
    const [r, g, b] = heatColor(Math.max(-1, Math.min(1, heatAt(values, x, y) * 1.15)));
    const k = (py * width + pxi) * 4;
    px[k] = r; px[k + 1] = g; px[k + 2] = b; px[k + 3] = 255;
  }
  return px;
}

// Court lines as SVG, sized width × height, plus the outline used as a clip.
export function courtOverlay(width, height, { stroke = '#C8102E' } = {}) {
  const sc = width / (COURT.x1 - COURT.x0), X = x => (x - COURT.x0) * sc, Y = y => (y - COURT.y0) * sc;
  const lw = Math.max(1.5, sc * 0.35), r3 = 23.75, yc = Math.sqrt(r3 * r3 - 22 * 22);   // corners meet the arc 8.95 ft up
  const ft = 13.75;                                                                       // free-throw line: 19 ft from the baseline
  return {
    clip: `M0 0 H${width} V${height} H0 Z`,
    svg: `<g fill="none" stroke="${stroke}" stroke-opacity=".8" stroke-width="${lw}">
<path d="M${lw / 2} ${height} V${lw / 2} H${width - lw / 2} V${height}"/>
<rect x="${X(17)}" y="${Y(COURT.y0)}" width="${16 * sc}" height="${(ft - COURT.y0) * sc}"/>
<circle cx="${X(25)}" cy="${Y(ft)}" r="${6 * sc}"/>
<path d="M${X(21)} ${Y(0)} A ${4 * sc} ${4 * sc} 0 0 0 ${X(29)} ${Y(0)}"/>
<path d="M${X(3)} ${Y(COURT.y0)} V${Y(yc)} A ${r3 * sc} ${r3 * sc} 0 0 0 ${X(47)} ${Y(yc)} V${Y(COURT.y0)}"/>
<line x1="${X(22)}" x2="${X(28)}" y1="${Y(-1.25)}" y2="${Y(-1.25)}" stroke-width="${lw * 1.6}"/>
<circle cx="${X(25)}" cy="${Y(0)}" r="${0.75 * sc}" stroke="#FF6B1A" stroke-opacity="1" stroke-width="${lw * 1.3}"/></g>`
  };
}

// Percentile tiles: key, label, how the value reads.
const f1 = v => (v == null ? '—' : (Math.round(v * 10) / 10).toFixed(1));
export const TILES = [
  ['ppg', 'Points', f1], ['rpg', 'Rebounds', f1], ['apg', 'Assists', f1],
  ['tpm', 'Threes made', f1], ['fgpct', 'Field goal %', v => (v == null ? '—' : `${f1(v)}%`)], ['mpg', 'Minutes', f1]
];
