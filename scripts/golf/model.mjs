// Golf: a skill number for every player from their recent rounds, and a
// tournament simulation from those numbers.
//
// Skill: in every round, each player's strokes against that round's field
// average (positive = better), weighted toward recent rounds and pulled toward
// zero for players with few rounds (so one hot week doesn't make a favorite).
// Simulation: each round = skill + random spread (ROUND_SD strokes), 4 rounds,
// cut after 2 to the top 65 and ties (no cut for small no-cut fields).
import { num, normal, rng, r3 } from '../world/common.mjs';

export const ROUND_SD = 2.9;
export const HALF_LIFE = 40; // rounds
export const CUT = 65;

// Rounds from a finished (or underway) scoreboard event: [{player, name, rel, date}]
export function eventRounds(event) {
  const comp = event?.competitions?.[0];
  const players = (comp?.competitors || []).filter(c => c?.athlete);
  const byRound = new Map();
  for (const p of players) for (const l of p.linescores || []) {
    const strokes = num(l.value), round = num(l.period);
    if (strokes === null || round === null || strokes < 55 || strokes > 95) continue;
    if (!byRound.has(round)) byRound.set(round, []);
    byRound.get(round).push({ player: String(p.id), name: p.athlete.displayName, strokes });
  }
  const out = [];
  for (const [round, rows] of byRound) {
    if (rows.length < 20) continue; // a round still being played, or a tiny field
    const mean = rows.reduce((s, r) => s + r.strokes, 0) / rows.length;
    for (const r of rows) out.push({ player: r.player, name: r.name, rel: r3(mean - r.strokes), event: String(event.id), round, date: event.date });
  }
  return out;
}

// Skill per player from all stored rounds (newest get the most weight). A
// round's field strength is added back (beating a strong field counts for
// more), found by repeating the fit a few times.
export const PRIOR_WEIGHT = 4;
export function skills(rounds, iterations = 4) {
  const sorted = [...rounds].sort((a, b) => Date.parse(b.date) - Date.parse(a.date) || b.round - a.round);
  let current = new Map();
  for (let it = 0; it < iterations; it++) {
    const strength = new Map();
    if (current.size) {
      const sums = new Map();
      for (const r of sorted) {
        const key = `${r.event}:${r.round}`, s = sums.get(key) || [0, 0];
        s[0] += current.get(r.player)?.skill ?? 0; s[1]++; sums.set(key, s);
      }
      for (const [key, [sum, n]] of sums) strength.set(key, sum / n);
    }
    const by = new Map();
    for (const r of sorted) {
      const s = by.get(r.player) || { name: r.name, sum: 0, w: 0, n: 0 };
      const w = Math.pow(0.5, s.n / HALF_LIFE);
      s.sum += w * (r.rel + (strength.get(`${r.event}:${r.round}`) || 0)); s.w += w; s.n++;
      by.set(r.player, s);
    }
    current = new Map([...by].map(([id, s]) => [id, { name: s.name, rounds: s.n, skill: r3(s.sum / (s.w + PRIOR_WEIGHT)) }]));
  }
  return current;
}

// field: [{id, name, skill}] -> chances per player. A player with no rounds on
// file gets a skill a little below average (newcomers tend to be).
export function simulate(field, { sims = 10000, seed = 7, cut = true } = {}) {
  const rand = rng(seed);
  const n = field.length;
  const tally = field.map(() => ({ win: 0, top5: 0, top10: 0, top20: 0, cut: 0 }));
  const total = new Float64Array(n), order = [...Array(n).keys()];
  for (let s = 0; s < sims; s++) {
    for (let i = 0; i < n; i++) total[i] = 2 * field[i].skill + normal(rand) * ROUND_SD + normal(rand) * ROUND_SD;
    let alive = order;
    if (cut && n > CUT) {
      alive = [...order].sort((a, b) => total[b] - total[a]);
      const line = total[alive[CUT - 1]];
      alive = alive.filter(i => total[i] >= line - 1e-9);
    }
    for (const i of alive) { tally[i].cut++; total[i] += 2 * field[i].skill + normal(rand) * ROUND_SD + normal(rand) * ROUND_SD; }
    const ranked = [...alive].sort((a, b) => total[b] - total[a] || rand() - 0.5);
    ranked.forEach((i, pos) => { if (pos === 0) tally[i].win++; if (pos < 5) tally[i].top5++; if (pos < 10) tally[i].top10++; if (pos < 20) tally[i].top20++; });
  }
  return field.map((p, i) => ({ ...p, win: r3(tally[i].win / sims), top5: r3(tally[i].top5 / sims), top10: r3(tally[i].top10 / sims), top20: r3(tally[i].top20 / sims), makeCut: r3(tally[i].cut / sims) }));
}

// Final positions from a finished event (ties share a position), for grading.
export function finishPositions(event) {
  const players = (event?.competitions?.[0]?.competitors || []).filter(c => c?.athlete);
  const rows = players.map(p => {
    const rounds = (p.linescores || []).map(l => num(l.value)).filter(v => v !== null && v >= 55);
    return { id: String(p.id), rounds: rounds.length, total: rounds.reduce((s, v) => s + v, 0) };
  });
  const maxRounds = Math.max(0, ...rows.map(r => r.rounds));
  const finishers = rows.filter(r => r.rounds === maxRounds && maxRounds >= 3);
  const pos = new Map();
  for (const r of finishers) pos.set(r.id, 1 + finishers.filter(o => o.total < r.total).length);
  // Winner by ESPN's order (a playoff decides ties for first).
  const first = players.find(p => num(p.order) === 1);
  if (first && pos.get(String(first.id)) === 1) for (const [id, p] of pos) if (p === 1 && id !== String(first.id)) pos.set(id, 2);
  for (const r of rows) if (!pos.has(r.id)) pos.set(r.id, null); // missed cut / withdrew
  return { positions: pos, madeCut: new Set(finishers.map(r => r.id)), cutPlayers: rows.filter(r => r.rounds > 0).length };
}
