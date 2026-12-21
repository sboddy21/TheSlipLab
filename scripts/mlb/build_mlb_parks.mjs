// Builds website/data/mlb_parks.json: today's ballparks with MLB's official
// fence distances, roof, elevation, coordinates and orientation (from the
// schedule's venue data, saved by fetch_mlb_today.js), plus each park's real
// outline. Outlines come from traced stadium shapes (park-outlines.json) and
// are checked against MLB's distances; a park whose trace no longer matches
// (renovated, or never traced) is drawn from MLB's distances instead.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const here = file => new URL(file, import.meta.url);
const DATA = new URL('../../website/data/', import.meta.url);
export const OUTLINES = JSON.parse(fs.readFileSync(here('./park-outlines.json'), 'utf8'));
export const REFERENCE = JSON.parse(fs.readFileSync(here('./park-reference.json'), 'utf8')).parks;
export const ANGLES = OUTLINES.angles;            // -45 (left-field line) to 45 (right-field line)
export const TRACE_TOLERANCE_FT = 8;

const ALIASES = { 'Guaranteed Rate Field': 'Rate Field', 'Dodger Stadium': 'UNIQLO Field at Dodger Stadium', 'Camden Yards': 'Oriole Park at Camden Yards' };
export const canonical = name => ALIASES[name] || name;
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));

// MLB's distances at the angles they describe: the poles, the alleys, center.
export function knots(dimensions = {}) {
  return [[-45, dimensions.leftLine], [-22.5, dimensions.leftCenter], [0, dimensions.center], [22.5, dimensions.rightCenter], [45, dimensions.rightLine]]
    .map(([angle, feet]) => [angle, num(feet)]).filter(([, feet]) => feet !== null && feet > 200);
}

// Smooth wall through MLB's distances (Catmull-Rom by angle).
export function wallFromDimensions(dimensions) {
  const points = knots(dimensions);
  if (points.length < 3 || points[0][0] !== -45 || points.at(-1)[0] !== 45) return null;
  return ANGLES.map(angle => {
    let i = points.findIndex(([a], index) => angle <= points[index + 1]?.[0]);
    if (i < 0) i = points.length - 2;
    const p0 = points[Math.max(0, i - 1)], p1 = points[i], p2 = points[i + 1], p3 = points[Math.min(points.length - 1, i + 2)];
    const t = (angle - p1[0]) / (p2[0] - p1[0]);
    const m1 = (p2[1] - p0[1]) / ((p2[0] - p0[0]) || 1) * (p2[0] - p1[0]);
    const m2 = (p3[1] - p1[1]) / ((p3[0] - p1[0]) || 1) * (p2[0] - p1[0]);
    const t2 = t * t, t3 = t2 * t;
    return Math.round(((2 * t3 - 3 * t2 + 1) * p1[1] + (t3 - 2 * t2 + t) * m1 + (-2 * t3 + 3 * t2) * p2[1] + (t3 - t2) * m2) * 10) / 10;
  });
}

const at = (wall, angle) => wall[ANGLES.indexOf(angle)];

// Fit a traced wall to MLB's pole and center distances (one scale factor).
// Returns null when the fitted trace still misses any of them by too much.
export function fitTrace(trace, dimensions) {
  const checks = knots(dimensions).filter(([angle]) => [-45, 0, 45].includes(angle));
  if (!checks.length) return { wall: trace, scale: 1, checked: false };
  const scale = checks.reduce((s, [a, f]) => s + f * at(trace, a), 0) / checks.reduce((s, [a]) => s + at(trace, a) ** 2, 0);
  const wall = trace.map(r => Math.round(r * scale * 10) / 10);
  const worst = Math.max(...checks.map(([a, f]) => Math.abs(at(wall, a) - f)));
  return worst > TRACE_TOLERANCE_FT ? null : { wall, scale: Math.round(scale * 1000) / 1000, checked: true, worstMissFt: Math.round(worst) };
}

export function buildPark(name, info = {}) {
  const venue = canonical(name);
  const ref = REFERENCE[venue] || REFERENCE[name] || {};
  const dimensions = Object.fromEntries(Object.entries(info.dimensions || {}).map(([k, v]) => [k, num(v)]));
  const trace = OUTLINES.parks[venue]?.wall || OUTLINES.parks[name]?.wall || null;
  const fitted = trace ? fitTrace(trace, dimensions) : null;
  const drawn = fitted ? null : wallFromDimensions(dimensions);
  const wall = fitted?.wall || drawn || null;
  return {
    name: venue,
    lat: num(info.lat) ?? ref.lat ?? null, lon: num(info.lon) ?? ref.lon ?? null,
    azimuth: num(info.azimuth) ?? ref.azimuth ?? null,
    azimuthSource: num(info.azimuth) !== null ? 'MLB' : ref.azimuth != null ? 'MLB (saved)' : null,
    elevation: num(info.elevation),
    roof: info.roof || ref.roof || null,
    turf: info.turf || null,
    dimensions,
    wall,
    outline: fitted ? (fitted.checked ? 'traced' : 'traced, unchecked') : drawn ? 'from MLB distances' : null
  };
}

// Wind relative to the field. windFrom: degrees the wind comes from (weather
// convention). azimuth: home plate to center field. Positive = toward right field.
export function windRelative(windFrom, azimuth, mph) {
  if (!Number.isFinite(windFrom) || !Number.isFinite(azimuth) || !Number.isFinite(mph)) return null;
  const toward = (windFrom + 180) % 360;
  const angle = ((toward - azimuth + 540) % 360) - 180;      // -180..180, 0 = straight out to center
  const a = Math.abs(angle), side = angle > 0 ? 'right' : 'left';   // side the wind blows toward
  let text;
  if (mph < 5) text = 'Calm';
  else if (a <= 22.5) text = 'Out to center';
  else if (a <= 67.5) text = `Out to ${side} field`;
  else if (a < 112.5) text = angle > 0 ? 'Across, left to right' : 'Across, right to left';
  else if (a < 157.5) text = `In from ${angle > 0 ? 'left' : 'right'} field`;   // comes from the opposite side
  else text = 'In from center';
  return { angle: Math.round(angle), text };
}

export function buildParks(games, { now = Date.now() } = {}) {
  const parks = {};
  for (const game of games?.games || []) {
    if (!game.venue || parks[canonical(game.venue)]) continue;
    const park = buildPark(game.venue, game.venueInfo);
    parks[park.name] = park;
  }
  return {
    sport: 'MLB', date: games?.date ?? null, generatedAt: new Date(now).toISOString(),
    source: "MLB Stats API venue data; outlines traced by GeomMLBStadiums (MIT License)", angles: ANGLES, parks
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const games = JSON.parse(fs.readFileSync(new URL('mlb_games_today.json', DATA), 'utf8'));
  const output = buildParks(games);
  const target = new URL('mlb_parks.json', DATA);
  fs.writeFileSync(new URL(`${target.href}.tmp`), `${JSON.stringify(output)}\n`);
  fs.renameSync(new URL(`${target.href}.tmp`), target);
  const list = Object.values(output.parks);
  console.log(`MLB PARKS: ${list.length} parks; ${list.filter(p => p.outline === 'traced').length} traced and checked, ${list.filter(p => p.outline === 'from MLB distances').length} drawn from MLB distances, ${list.filter(p => !p.dimensions.center).length} without MLB distances`);
}
