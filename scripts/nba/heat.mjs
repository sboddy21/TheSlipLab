// Builds website/data/nba_heat.json (Dec 30 2026): a half-court shot chart and
// percentile profile for every player on tonight's NBA cards with 100+ shots
// this season. From data/nba/shot_zones.json (every shot's spot, and box-score
// lines). Read by the X bot (player-card posts) and the NBA page's player card.
// Same idea as scripts/nhl/heat.mjs: red is where he shoots more than the
// average player, blue less.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GRID, encodeHeat } from '../../website/lib/nba-heat.mjs';

export const MIN_SHOTS = 100, SIGMA = 2.2;
const FINE = { x0: 0, x1: 50, y0: -5, y1: 40 };

// Smoothed density of shots on a 1-foot grid, summing to 1.
export function density(spots, sigma = SIGMA) {
  const nx = FINE.x1 - FINE.x0 + 1, ny = FINE.y1 - FINE.y0 + 1, h = new Float64Array(nx * ny);
  for (const [x, y] of spots) { const i = Math.round(x - FINE.x0), j = Math.round(y - FINE.y0); if (i >= 0 && i < nx && j >= 0 && j < ny) h[j * nx + i]++; }
  const r = Math.ceil(sigma * 3), w = Array.from({ length: 2 * r + 1 }, (_, d) => Math.exp(-((d - r) ** 2) / (2 * sigma * sigma)));
  const tmp = new Float64Array(nx * ny), out = new Float64Array(nx * ny);
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let s = 0; for (let d = -r; d <= r; d++) { const k = i + d; if (k >= 0 && k < nx) s += h[j * nx + k] * w[d + r]; } tmp[j * nx + i] = s; }
  for (let j = 0; j < ny; j++) for (let i = 0; i < nx; i++) { let s = 0; for (let d = -r; d <= r; d++) { const k = j + d; if (k >= 0 && k < ny) s += tmp[k * nx + i] * w[d + r]; } out[j * nx + i] = s; }
  const total = out.reduce((a, b) => a + b, 0) || 1;
  for (let k = 0; k < out.length; k++) out[k] /= total;
  return { values: out, nx, ny };
}

// His density minus the league's on the stored grid, scaled to ±1. Square-root
// scaled so the rim (where everyone shoots most) doesn't wash out the rest.
export function heatFor(spots, league) {
  const mine = density(spots), diff = [];
  for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) {
    const x = GRID.x0 + i * GRID.step, y = GRID.y0 + j * GRID.step, k = (y - FINE.y0) * mine.nx + (x - FINE.x0);
    diff.push(mine.values[k] - league.values[k]);
  }
  const max = Math.max(...diff.map(Math.abs)) || 1;
  return diff.map(v => Math.sign(v) * Math.sqrt(Math.abs(v) / max));
}

// Season lines and percentiles among players with 15+ games and 20+ minutes a game.
// Box lines: [team, position group, minutes, points, rebounds, assists, threes].
export const KEYS = ['ppg', 'rpg', 'apg', 'tpm', 'fgpct', 'mpg'];
export function profiles(store) {
  const tot = {};
  for (const g of Object.values(store?.games || {})) {
    for (const [id, b] of Object.entries(g.box || {})) {
      const t = tot[id] ||= { team: b[0], gp: 0, min: 0, pts: 0, reb: 0, ast: 0, tpm: 0, spots: [] };
      t.team = b[0]; t.gp++; t.min += b[2]; t.pts += b[3]; t.reb += b[4]; t.ast += b[5]; t.tpm += b[6];
    }
    for (const [id, p] of Object.entries(g.players || {})) if (p.s?.length) (tot[id] ||= { team: p.team, gp: 0, min: 0, pts: 0, reb: 0, ast: 0, tpm: 0, spots: [] }).spots.push(...p.s);
  }
  const lines = Object.entries(tot).map(([id, t]) => {
    const per = v => (t.gp ? v / t.gp : 0), made = t.spots.filter(s => s[2]).length;
    return [id, { ...t, ppg: per(t.pts), rpg: per(t.reb), apg: per(t.ast), tpm: per(t.tpm), mpg: per(t.min), fgpct: t.spots.length ? made / t.spots.length * 100 : 0 }];
  });
  const pool = lines.map(([, t]) => t).filter(t => t.gp >= 15 && t.mpg >= 20);
  const sorted = Object.fromEntries(KEYS.map(k => [k, pool.map(t => t[k]).sort((a, b) => a - b)]));
  const pct = (k, v) => { const s = sorted[k]; let lo = 0; while (lo < s.length && s[lo] < v) lo++; return Math.max(1, Math.min(99, Math.round(100 * lo / (s.length || 1)))); };
  return { pool: pool.length, players: new Map(lines.map(([id, t]) => [id, { ...t, pct: Object.fromEntries(KEYS.map(k => [k, pct(k, t[k])])) }])) };
}

export function buildHeat({ cards, shots, now = Date.now() }) {
  const prof = profiles(shots);
  const league = density([...prof.players.values()].flatMap(t => t.spots));
  const players = {}, r1 = v => Math.round(v * 10) / 10;
  for (const p of cards?.players || []) {
    const id = String(p.id), t = prof.players.get(id);
    if (!t || t.spots.length < MIN_SHOTS || players[id]) continue;
    players[id] = { shots: t.spots.length, made: t.spots.filter(s => s[2]).length, heat: encodeHeat(heatFor(t.spots, league)),
      season: { gp: t.gp, pts: r1(t.ppg), reb: r1(t.rpg), ast: r1(t.apg) },
      values: Object.fromEntries(KEYS.map(k => [k, r1(t[k])])), pct: t.pct };
  }
  return { schemaVersion: 1, sport: 'NBA', date: cards?.date, generatedAt: new Date(now).toISOString(), grid: GRID, pool: prof.pool, minShots: MIN_SHOTS, players };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const cards = await read(new URL('nba_cards.json', data), null);
  if (!cards?.players?.length) { console.log('NBA shot charts: no card players, skipped'); process.exit(0); }
  const heat = buildHeat({ cards, shots: await read(new URL('../../data/nba/shot_zones.json', import.meta.url), null) });
  const target = new URL('nba_heat.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(heat)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NBA shot charts: ${Object.keys(heat.players).length} players (${MIN_SHOTS}+ shots), percentiles among ${heat.pool}`);
}
