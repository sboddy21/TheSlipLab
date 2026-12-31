// Infrared shot maps for NHL player cards (Dec 30 2026). Shared by the X bot
// (server, through sharp) and the NHL page (browser canvas), so the map on a
// post and on the site are the same picture. No imports: the browser loads it.
//
// A map is the player's smoothed shot density minus the league's, on the
// offensive zone (net at x = 89), scaled so his largest gap is ±1: red where he
// shoots more often than the average skater, blue where less. Stored as one
// signed byte per 2-foot cell, base64 (about 2 KB a player).

export const GRID = { x0: 25, y0: -42, step: 2, nx: 38, ny: 43 };   // x 25..99, y -42..42

export function encodeHeat(values) {
  const bytes = Uint8Array.from(values, v => (Math.max(-127, Math.min(127, Math.round(v * 127))) + 256) % 256);
  let s = ''; for (const b of bytes) s += String.fromCharCode(b);
  return btoa(s);
}
export function decodeHeat(b64) {
  const s = atob(b64), out = new Float32Array(s.length);
  for (let i = 0; i < s.length; i++) { const b = s.charCodeAt(i); out[i] = (b > 127 ? b - 256 : b) / 127; }
  return out;
}

// Rink-to-picture: the net at the top, the blue line at the bottom.
export const RINK = { x0: 25, x1: 100, y0: -42.5, y1: 42.5 };

// Infrared scale, with contour bands like the maps it's modeled on.
const STOPS = [[-1, [33, 82, 160]], [-0.55, [80, 140, 210]], [-0.25, [160, 200, 232]], [-0.06, [240, 242, 246]], [0.06, [244, 240, 236]], [0.25, [242, 170, 140]], [0.55, [214, 72, 62]], [1, [128, 8, 36]]];
export function heatColor(t) {
  t = Math.max(-1, Math.min(1, Math.sign(t) * Math.round(Math.abs(t) * 9) / 9));
  for (let k = 1; k < STOPS.length; k++) if (t <= STOPS[k][0]) {
    const [a, ca] = STOPS[k - 1], [b, cb] = STOPS[k], f = (t - a) / (b - a);
    return ca.map((x, i) => Math.round(x + (cb[i] - x) * f));
  }
  return STOPS.at(-1)[1];
}

// Value at a rink point (feet), bilinear between cells.
export function heatAt(values, x, y) {
  const fi = (x - GRID.x0) / GRID.step, fj = (y - GRID.y0) / GRID.step;
  const i = Math.floor(fi), j = Math.floor(fj), u = fi - i, w = fj - j;
  const g = (a, b) => values[Math.min(GRID.ny - 1, Math.max(0, b)) * GRID.nx + Math.min(GRID.nx - 1, Math.max(0, a))];
  return (g(i, j) * (1 - u) + g(i + 1, j) * u) * (1 - w) + (g(i, j + 1) * (1 - u) + g(i + 1, j + 1) * u) * w;
}

// RGBA pixels for a width × height picture of the zone (net at the top).
// Seen from the shooter's skates: NHL +y is the attacker's left, so it is drawn on the left.
export function heatPixels(values, width, height) {
  const px = new Uint8ClampedArray(width * height * 4);
  for (let py = 0; py < height; py++) for (let pxi = 0; pxi < width; pxi++) {
    const x = RINK.x1 - ((py + 0.5) / height) * (RINK.x1 - RINK.x0), y = RINK.y1 - ((pxi + 0.5) / width) * (RINK.y1 - RINK.y0);
    const [r, g, b] = heatColor(heatAt(values, x, y) * 1.15), k = (py * width + pxi) * 4;
    px[k] = r; px[k + 1] = g; px[k + 2] = b; px[k + 3] = 255;
  }
  return px;
}

// Rink markings and goal dots as SVG, sized width × height (same mapping).
export function rinkOverlay(width, height, goals = [], { stroke = '#C8102E', blue = '#2B5BD7' } = {}) {
  const sc = width / (RINK.y1 - RINK.y0), X = y => (RINK.y1 - y) * sc, Y = x => (RINK.x1 - x) * sc, r = 28 * sc;
  const edge = `M0 ${height} V${r} Q0 0 ${r} 0 H${width - r} Q${width} 0 ${width} ${r} V${height}`;
  return {
    clip: `M0 ${height} V${r} Q0 0 ${r} 0 H${width - r} Q${width} 0 ${width} ${r} V${height} Z`,
    svg: `<g fill="none" stroke="${stroke}" stroke-opacity=".75" stroke-width="${Math.max(1.5, sc * 0.4)}">
<circle cx="${X(-22)}" cy="${Y(69)}" r="${15 * sc}"/><circle cx="${X(22)}" cy="${Y(69)}" r="${15 * sc}"/></g>
<circle cx="${X(-22)}" cy="${Y(69)}" r="${sc * 0.7}" fill="${stroke}"/><circle cx="${X(22)}" cy="${Y(69)}" r="${sc * 0.7}" fill="${stroke}"/>
<line x1="${sc * 3}" x2="${width - sc * 3}" y1="${Y(89)}" y2="${Y(89)}" stroke="${stroke}" stroke-width="${Math.max(2, sc * 0.5)}"/>
<path d="M${X(4)} ${Y(89)} A ${4 * sc} ${4 * sc} 0 0 0 ${X(-4)} ${Y(89)}" fill="rgba(80,150,230,.25)" stroke="${stroke}" stroke-width="${Math.max(1.5, sc * 0.4)}"/>
<rect x="${X(3)}" y="${Y(89) - 3.3 * sc}" width="${6 * sc}" height="${3.3 * sc}" fill="none" stroke="${stroke}" stroke-width="${Math.max(2, sc * 0.5)}"/>
<line x1="0" x2="${width}" y1="${height - sc}" y2="${height - sc}" stroke="${blue}" stroke-width="${sc * 2}"/>
${goals.map(([x, y]) => `<circle cx="${X(y)}" cy="${Y(x)}" r="${Math.max(3.5, sc * 0.75)}" fill="#FFE29A" stroke="#1A1F2E" stroke-width="1.5"/>`).join('')}
<path d="${edge}" fill="none" stroke="${stroke}" stroke-width="${Math.max(3, sc * 0.65)}"/>`
  };
}
export const rinkHeight = width => width * (RINK.x1 - RINK.x0) / (RINK.y1 - RINK.y0);

// Percentile tiles: green strong, olive middling, brown weak.
export const tileColor = p => (p >= 80 ? '#1F6B2E' : p >= 60 ? '#3F6B22' : p >= 40 ? '#5E6122' : p >= 20 ? '#6B4A22' : '#6B2A2A');
export const ordinal = n => `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;
export const TILES = [['g60', 'Goals / 60', v => v.toFixed(2)], ['s60', 'Shots / 60', v => v.toFixed(1)], ['shpct', 'Shooting %', v => `${(v * 100).toFixed(1)}%`],
  ['ppgpg', 'PP goals / game', v => v.toFixed(2)], ['toipg', 'Ice time', v => `${Math.floor(v)}:${String(Math.round((v % 1) * 60)).padStart(2, '0')}`], ['inside', 'Slot + net front', v => `${Math.round(v * 100)}%`]];
