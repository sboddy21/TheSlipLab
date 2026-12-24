// "Does the chance shown come true?" chart, drawn from a track-record table
// whose rows are [bucket "30–40%", count, actual "28%"]. Each dot sits at the
// middle of the bucket shown (across) and how often it happened (up); dots on
// the dashed line mean the chances were exactly right. The table stays on the
// page as the accessible version of the same numbers.
const NS = 'http://www.w3.org/2000/svg';
const W = 340, H = 270, L = 60, R = 14, T = 30, B = 42;

export function calibrationPoints(table) {
  const pct = s => Number(String(s).replace(/[^0-9.]/g, ''));
  const count = s => Number(String(s).replace(/[^0-9]/g, ''));
  return (table?.rows || []).map(([bucket, n, actual]) => {
    const [lo, hi] = String(bucket).split(/[–-]/).map(pct);
    if (!Number.isFinite(lo) || !Number.isFinite(hi) || !Number.isFinite(pct(actual))) return null;
    return { shown: (lo + hi) / 2, actual: pct(actual), count: count(n), label: bucket };
  }).filter(Boolean);
}

export function isProbabilityTable(table) {
  return /^Shown$/i.test(table?.columns?.[0] || '') && calibrationPoints(table).length >= 2;
}

function node(tag, attrs = {}, text) {
  const n = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) if (v !== null && v !== undefined) n.setAttribute(k, String(v));
  if (text !== undefined) n.textContent = text;
  return n;
}

export function calibrationChart(table, { title = 'Chance shown vs how often it happened' } = {}) {
  const points = calibrationPoints(table);
  const top = Math.min(100, Math.max(50, Math.ceil(Math.max(...points.flatMap(p => [p.shown, p.actual])) / 10) * 10 + 10));
  const x = v => L + (v / top) * (W - L - R), y = v => H - B - (v / top) * (H - T - B);
  const most = Math.max(...points.map(p => p.count), 1);
  const svg = node('svg', { viewBox: `0 0 ${W} ${H}`, class: 'tsl-calib', role: 'img',
    'aria-label': `${title}. ${points.map(p => `Shown ${p.label}: happened ${p.actual}%`).join('. ')}.` });
  for (let v = 0; v <= top; v += top > 60 ? 20 : 10) {
    svg.append(node('line', { x1: L, x2: W - R, y1: y(v), y2: y(v), class: 'tsl-calib__grid' }));
    svg.append(node('text', { x: L - 6, y: y(v) + 4, 'text-anchor': 'end', class: 'tsl-calib__tick' }, `${v}%`));
    svg.append(node('text', { x: x(v), y: H - B + 16, 'text-anchor': 'middle', class: 'tsl-calib__tick' }, `${v}%`));
  }
  svg.append(node('line', { x1: x(0), y1: y(0), x2: x(top), y2: y(top), class: 'tsl-calib__ideal' }));
  // Legend in the empty top-left corner (dots always sit near the diagonal).
  svg.append(node('line', { x1: L + 8, x2: L + 30, y1: T - 12, y2: T - 12, class: 'tsl-calib__ideal' }));
  svg.append(node('text', { x: L + 36, y: T - 8, class: 'tsl-calib__note' }, 'Exactly right'));
  for (const p of points) {
    svg.append(node('circle', { cx: x(p.shown), cy: y(p.actual), r: 4 + 6 * Math.sqrt(p.count / most), class: 'tsl-calib__dot' }));
    svg.append(node('text', { x: x(p.shown), y: y(p.actual) - 12, 'text-anchor': 'middle', class: 'tsl-calib__value' }, `${p.actual}%`));
  }
  svg.append(node('text', { x: (L + W - R) / 2, y: H - 6, 'text-anchor': 'middle', class: 'tsl-calib__axis' }, 'Chance shown before the game'));
  const yl = node('text', { x: 14, y: (T + H - B) / 2, 'text-anchor': 'middle', class: 'tsl-calib__axis', transform: `rotate(-90 14 ${(T + H - B) / 2})` }, 'How often it happened');
  svg.append(yl);
  return svg;
}
