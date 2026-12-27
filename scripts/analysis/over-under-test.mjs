// Over/under test for the NBA prop picks (Dec 26 2026). The Discord/X props
// model (scripts/x/markets.mjs, nba-props-prob1) posted 10 unders and no overs.
// Question: on graded games, how do overs and unders actually hit at each
// chance level the model gives them, and what did each return at the best
// book price? If overs hit more often than the model says, they can have
// their own (lower) bar. Run by the "Model tests" workflow with member data
// unlocked; writes summary numbers only (no player rows) to data/analysis/.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { chanceOver, NBA_PROP_MODEL } from '../x/markets.mjs';

const r3 = x => (x === null || !Number.isFinite(x) ? null : Math.round(x * 1000) / 1000);
const middle = v => { const s = [...v].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
export const BUCKETS = [0.5, 0.54, 0.58, 0.62, 0.66, 0.7, 1.01];

// One row per graded player-game and stat: the model's chance for each side,
// the result, and the best price for each side at the middle line.
export function sideRows(history) {
  const first = new Map();
  for (const s of history?.snapshots || []) {
    if (s.status !== 'graded' || !s.lines?.length || !s.actual) continue;
    const key = `${s.playerId}:${s.gameId}`;
    if (!first.has(key) || Date.parse(s.capturedAt) < Date.parse(first.get(key).capturedAt)) first.set(key, s);
  }
  const rows = [];
  for (const s of first.values()) {
    for (const [stat, d] of Object.entries(NBA_PROP_MODEL.dispersion)) {
      const quotes = s.lines.filter(l => l.market === stat && Number.isFinite(Number(l.line)));
      const proj = Number(s.projections?.[stat]), actual = Number(s.actual?.[stat]);
      if (!quotes.length || !Number.isFinite(proj) || !Number.isFinite(actual)) continue;
      const line = middle(quotes.map(q => Number(q.line)));
      if (line === actual) continue; // a push on a whole-number line
      const atLine = quotes.filter(q => Number(q.line) === line);
      const best = key => { const ds = atLine.map(q => Number(q[key])).filter(Number.isFinite); return ds.length ? Math.max(...ds) : null; };
      const over = chanceOver(line, proj, d);
      rows.push({ date: s.date, stat, line, proj, actual, over, overHit: actual > line, overPrice: best('overDecimalOdds'), underPrice: best('underDecimalOdds') });
    }
  }
  return rows;
}

// For one side: count, hit rate, the model's average chance and the return
// per 1-unit bet at the best price, by chance bucket.
export function bySide(rows, side) {
  const out = [];
  for (let i = 0; i < BUCKETS.length - 1; i++) {
    const lo = BUCKETS[i], hi = BUCKETS[i + 1];
    const picks = rows.map(r => ({ ...r, chance: side === 'over' ? r.over : 1 - r.over, hit: side === 'over' ? r.overHit : !r.overHit, price: side === 'over' ? r.overPrice : r.underPrice }))
      .filter(r => r.chance >= lo && r.chance < hi);
    if (!picks.length) { out.push({ from: lo, to: Math.min(hi, 1), n: 0 }); continue; }
    const priced = picks.filter(r => r.price);
    out.push({ from: lo, to: Math.min(hi, 1), n: picks.length, hitRate: r3(picks.filter(r => r.hit).length / picks.length), modelChance: r3(picks.reduce((s, r) => s + r.chance, 0) / picks.length),
      priced: priced.length, returnPerUnit: priced.length ? r3(priced.reduce((s, r) => s + (r.hit ? r.price - 1 : -1), 0) / priced.length) : null });
  }
  return out;
}

export function fitWeight(rows) {
  let xy = 0, xx = 0;
  for (const r of rows) for (const [c, hit] of [[r.over, r.overHit], [1 - r.over, !r.overHit]]) {
    if (c <= 0.5) continue;
    xy += (c - 0.5) * ((hit ? 1 : 0) - 0.5); xx += (c - 0.5) ** 2;
  }
  return xx ? r3(Math.min(1, Math.max(0, xy / xx))) : null;
}

export function overUnderTest(history) {
  const rows = sideRows(history);
  const markets = {};
  for (const stat of Object.keys(NBA_PROP_MODEL.dispersion)) {
    const rs = rows.filter(r => r.stat === stat), t = NBA_PROP_MODEL.threshold[stat];
    const posted = side => rs.filter(r => (side === 'over' ? r.over : 1 - r.over) >= t);
    markets[stat] = {
      rows: rs.length, threshold: t,
      overRate: r3(rs.filter(r => r.overHit).length / (rs.length || 1)), // how often the over hit at all
      projAboveLine: r3(rs.filter(r => r.proj > r.line).length / (rs.length || 1)),
      wouldPost: { over: posted('over').length, under: posted('under').length },
      // The weight for website/lib/nba-prop-chance.mjs: least squares of
      // (hit - 50%) on (raw chance - 50%), both sides, kept between 0 and 1.
      fit: fitWeight(rs),
      over: bySide(rs, 'over'), under: bySide(rs, 'under')
    };
  }
  const dates = [...new Set(rows.map(r => r.date))].sort();
  return { ranAt: new Date().toISOString(), from: dates[0] || null, through: dates.at(-1) || null, model: NBA_PROP_MODEL.version, markets };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const read = n => { try { return JSON.parse(fs.readFileSync(new URL(`../../website/data/${n}`, import.meta.url), 'utf8')); } catch { return null; } };
  const result = overUnderTest(read('nba_projection_history.json'));
  const out = new URL('../../data/analysis/', import.meta.url);
  fs.mkdirSync(out, { recursive: true });
  fs.writeFileSync(new URL('nba-over-under.json', out), `${JSON.stringify(result, null, 1)}\n`);
  for (const [stat, m] of Object.entries(result.markets)) {
    console.log(`${stat}: ${m.rows} graded with a line · over hit ${Math.round(m.overRate * 100)}% · would post ${m.wouldPost.over} overs / ${m.wouldPost.under} unders · fitted weight ${m.fit}`);
    for (const side of ['over', 'under']) for (const b of m[side]) if (b.n) console.log(`  ${side} ${Math.round(b.from * 100)}-${Math.round(b.to * 100)}%: ${b.n} · hit ${Math.round(b.hitRate * 100)}% (model ${Math.round(b.modelChance * 100)}%) · return ${b.returnPerUnit ?? '—'}/unit on ${b.priced}`);
  }
}
