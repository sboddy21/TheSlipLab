// Builds website/data/nhl_heat.json (Dec 30 2026): an infrared shot map and
// percentile profile for every skater on tonight's NHL board with 40+
// unblocked shots this season. From data/nhl/shot_zones.json (every shot's
// spot). Read by the X bot (player-card posts) and the NHL page's player card.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { GRID, encodeHeat } from '../../website/lib/nhl-heat.mjs';
import { ZONES } from './shot_zones.mjs';

export const MIN_SHOTS = 40, SIGMA = 4.5;
const FINE = { x0: 25, x1: 100, y0: -43, y1: 43 };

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

// His density minus the league's, sampled onto the stored 2-foot grid, scaled to ±1.
export function heatFor(spots, league) {
  const mine = density(spots), diff = [];
  for (let j = 0; j < GRID.ny; j++) for (let i = 0; i < GRID.nx; i++) {
    const x = GRID.x0 + i * GRID.step, y = GRID.y0 + j * GRID.step, k = (y - FINE.y0) * mine.nx + (x - FINE.x0);
    diff.push(mine.values[k] - league.values[k]);
  }
  const max = Math.max(...diff.map(Math.abs)) || 1;
  return diff.map(v => v / max);
}

// Season lines and percentiles among skaters with 15+ games and 12+ minutes a game.
export function profiles(store) {
  const tot = {};
  for (const g of Object.values(store?.games || {})) for (const [id, p] of Object.entries(g.players)) {
    const t = tot[id] ||= { team: p.team, gp: 0, g: 0, a: 0, sog: 0, toi: 0, ppg: 0, z: Object.fromEntries(ZONES.map(z => [z, 0])), spots: [] };
    if (p.toi > 0) t.gp++;
    t.g += p.g; t.a += p.a; t.sog += p.sog; t.toi += p.toi; t.ppg += p.ppg; t.team = p.team;
    for (const z of ZONES) t.z[z] += p.z[z][0];
    if (p.s) t.spots.push(...p.s);
  }
  const lines = Object.entries(tot).map(([id, t]) => {
    const att = ZONES.reduce((n, z) => n + t.z[z], 0);
    return [id, { ...t, g60: t.toi ? t.g / t.toi * 60 : 0, s60: t.toi ? t.sog / t.toi * 60 : 0, inside: att ? (t.z.crease + t.z.slot) / att : 0,
      shpct: t.sog ? t.g / t.sog : 0, ppgpg: t.gp ? t.ppg / t.gp : 0, toipg: t.gp ? t.toi / t.gp : 0 }];
  });
  const pool = lines.map(([, t]) => t).filter(t => t.gp >= 15 && t.toipg >= 12);
  const keys = ['g60', 's60', 'shpct', 'ppgpg', 'toipg', 'inside'];
  const sorted = Object.fromEntries(keys.map(k => [k, pool.map(t => t[k]).sort((a, b) => a - b)]));
  const pct = (k, v) => { const s = sorted[k]; let lo = 0; while (lo < s.length && s[lo] < v) lo++; return Math.max(1, Math.min(99, Math.round(100 * lo / (s.length || 1)))); };
  return { pool: pool.length, players: new Map(lines.map(([id, t]) => [id, { ...t, pct: Object.fromEntries(keys.map(k => [k, pct(k, t[k])])) }])) };
}

export function buildHeat({ board, shots, now = Date.now() }) {
  const prof = profiles(shots);
  const league = density([...prof.players.values()].flatMap(t => t.spots));
  const players = {};
  for (const p of board?.players || []) {
    const id = String(p.playerId), t = prof.players.get(id);
    if (!t || t.spots.length < MIN_SHOTS || players[id]) continue;
    const r3 = v => Math.round(v * 1000) / 1000;
    players[id] = { shots: t.spots.length, goals: t.spots.filter(s => s[2]).map(([x, y]) => [x, y]), heat: encodeHeat(heatFor(t.spots, league)),
      season: { gp: t.gp, g: t.g, a: t.a, sog: t.sog }, values: { g60: r3(t.g60), s60: r3(t.s60), shpct: r3(t.shpct), ppgpg: r3(t.ppgpg), toipg: r3(t.toipg), inside: r3(t.inside) }, pct: t.pct };
  }
  return { schemaVersion: 1, sport: 'NHL', date: board?.date, generatedAt: new Date(now).toISOString(), grid: GRID, pool: prof.pool, minShots: MIN_SHOTS, players };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const board = await read(new URL('nhl_board.json', data), null);
  if (!board?.players?.length) { console.log('NHL heat maps: no board players, skipped'); process.exit(0); }
  const heat = buildHeat({ board, shots: await read(new URL('../../data/nhl/shot_zones.json', import.meta.url), null) });
  const target = new URL('nhl_heat.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(heat)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NHL heat maps: ${Object.keys(heat.players).length} skaters (40+ shots), percentiles among ${heat.pool}`);
}
