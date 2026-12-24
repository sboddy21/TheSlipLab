// Tennis match chances from ranking points. P(A wins) is a logistic curve in
// the log of the two players' points, steeper for best-of-5 (more sets let the
// better player win more often). The steepness is fitted on finished matches.
import { num, r3 } from '../world/common.mjs';

export const DEFAULT_K = { 3: 0.75, 5: 0.95 };
const sigmoid = x => 1 / (1 + Math.exp(-x));
const MIN_POINTS = 10;

export function winChance(pointsA, pointsB, sets = 3, k = DEFAULT_K) {
  const a = Math.max(num(pointsA) ?? MIN_POINTS, MIN_POINTS), b = Math.max(num(pointsB) ?? MIN_POINTS, MIN_POINTS);
  return sigmoid((k[sets] ?? k[3]) * Math.log(a / b));
}

// Singles matches from a tennis scoreboard payload (ATP or WTA).
export function parseMatches(payload, tour) {
  const out = [];
  for (const ev of payload?.events || []) {
    for (const g of ev.groupings || []) {
      const slug = g.grouping?.slug || '';
      if (!/singles/.test(slug)) continue;
      for (const c of g.competitions || []) {
        const [a, b] = c.competitors || [];
        if (!a?.id || !b?.id) continue;
        const status = c.status?.type || {};
        out.push({
          id: String(c.id), tour, event: ev.name, eventId: String(ev.id), major: Boolean(ev.major), draw: slug,
          round: c.round?.displayName || '', start: c.startDate || c.date, sets: num(c.format?.regulation?.periods) === 5 ? 5 : 3,
          state: status.state || 'pre', completed: status.completed === true, detail: status.shortDetail || status.detail || '',
          players: [a, b].map(p => ({ id: String(p.id), name: p.athlete?.displayName || '', country: p.athlete?.flag?.alt || '', winner: p.winner === true,
            sets: (p.linescores || []).map(l => num(l.value)).filter(v => v !== null) }))
        });
      }
    }
  }
  return out;
}

export function rankingMap(payload) {
  const map = new Map();
  for (const r of payload?.rankings?.[0]?.ranks || []) if (r.athlete?.id) map.set(String(r.athlete.id), { rank: num(r.current), points: num(r.points) });
  return map;
}

// Fits k (per 3 or 5 sets) by maximum likelihood over finished matches with
// known points, on a simple grid. Falls back to the default with too few.
export function fitK(matches, ranks) {
  const out = { ...DEFAULT_K, samples: {} };
  for (const sets of [3, 5]) {
    const rows = matches.filter(m => m.completed && m.sets === sets && m.players.some(p => p.winner))
      .map(m => { const [w, l] = m.players[0].winner ? m.players : [m.players[1], m.players[0]]; return [ranks.get(w.id)?.points, ranks.get(l.id)?.points]; })
      .filter(([a, b]) => a && b);
    out.samples[sets] = rows.length;
    if (rows.length < 80) continue;
    let best = out[sets], bestLL = -Infinity;
    for (let k = 0.2; k <= 2.0001; k += 0.05) {
      const ll = rows.reduce((s, [a, b]) => s + Math.log(Math.max(1e-9, sigmoid(k * Math.log(a / b)))), 0);
      if (ll > bestLL) { bestLL = ll; best = r3(k); }
    }
    out[sets] = best;
  }
  return out;
}
