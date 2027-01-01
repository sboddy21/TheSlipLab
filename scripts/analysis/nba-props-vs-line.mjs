// The NBA props lab model against the sportsbook line (Jan 1 2027). Runs in
// .github/workflows/nba-props-lab.yml, where the saved graded history
// (website/data/nba_projection_history.json: each player's pregame
// projections and the books' lines, frozen before tip) can be unlocked.
// Writes only totals to data/analysis/nba-props-vs-line.json.
//
// For each stat: how far the line, the site's current projection and the lab
// model each landed from the result; and, when a model disagreed with the
// line by at least X, how often its side won, and the return at the best
// price across books (one unit a bet).
import fs from 'node:fs';
import { playerGames } from '../nba/boxscores.mjs';
import { indexGames, project } from '../../website/lib/nba-props-model.mjs';

const MARKET = { points: 'pts', rebounds: 'reb', assists: 'ast', threes: 'fg3' };
const GAPS = { points: [1, 2, 3, 4], rebounds: [0.5, 1, 1.5, 2], assists: [0.5, 1, 1.5, 2], threes: [0.3, 0.5, 0.8, 1] };
const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\b(jr|sr|ii|iii|iv)\b\.?/g, '').replace(/[^a-z]/g, '');
const easternDate = iso => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(iso));
const middle = v => { const s = [...v].sort((a, b) => a - b), m = Math.floor(s.length / 2); return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const payout = price => (price > 0 ? price / 100 : 100 / -price);
const r = (v, d = 3) => (Number.isFinite(v) ? Math.round(v * 10 ** d) / 10 ** d : null);

export function evaluate(snapshots, boxRows) {
  const idx = indexGames(boxRows);
  const byName = new Map(); for (const row of boxRows) byName.set(norm(row.name), row.playerId);
  const out = {};
  for (const [market, stat] of Object.entries(MARKET)) {
    const rows = [];
    for (const s of snapshots) {
      if (s.status !== 'graded' || !s.actual || !Number.isFinite(Number(s.actual[market]))) continue;
      const lines = (s.lines || []).filter(l => l.market === market && Number.isFinite(Number(l.line)));
      if (!lines.length) continue;
      const line = middle(lines.map(l => Number(l.line)));
      const espnId = byName.get(norm(s.player));
      const date = easternDate(s.gameTimeUTC);
      // The game's own box-score row gives his opponent and spread (known before tip).
      const game = espnId ? (idx.byPlayer.get(espnId) || []).find(g => g.date === date) : null;
      const lab = game ? project(idx, { date, playerId: espnId, opponent: game.opponent, spread: game.teamSpread }) : null;
      const at = lines.filter(l => Number(l.line) === line);
      const best = side => Math.max(...at.map(l => Number(side === 'over' ? l.overOdds : l.underOdds)).filter(Number.isFinite), -Infinity);
      rows.push({ line, actual: Number(s.actual[market]), current: Number(s.projections?.[market]), lab: lab ? lab[stat] : null, over: best('over'), under: best('under') });
    }
    const both = rows.filter(x => Number.isFinite(x.current) && Number.isFinite(x.lab));
    const mae = f => both.length ? r(both.reduce((n, x) => n + Math.abs(f(x) - x.actual), 0) / both.length) : null;
    const sides = model => GAPS[market].map(gap => {
      const picks = both.filter(x => Math.abs(x[model] - x.line) >= gap && x.actual !== x.line);
      let won = 0, units = 0, priced = 0;
      for (const x of picks) {
        const side = x[model] > x.line ? 'over' : 'under', hit = side === 'over' ? x.actual > x.line : x.actual < x.line, price = side === 'over' ? x.over : x.under;
        if (hit) won++;
        if (Number.isFinite(price) && Math.abs(price) >= 100) { priced++; units += hit ? payout(price) : -1; }
      }
      return { gap, picks: picks.length, winRate: picks.length ? r(won / picks.length) : null, priced, units: r(units, 2), roi: priced ? r(units / priced) : null, unders: picks.filter(x => x[model] < x.line).length };
    });
    out[market] = { samples: both.length, mae: { line: mae(x => x.line), current: mae(x => x.current), lab: mae(x => x.lab) }, current: sides('current'), lab: sides('lab'),
      // Every under, blind: is a model's side better than just taking the under?
      blindUnder: (() => { const p = both.filter(x => x.actual !== x.line); return { picks: p.length, winRate: p.length ? r(p.filter(x => x.actual < x.line).length / p.length) : null }; })() };
  }
  return out;
}

if (import.meta.url === `file://${process.argv[1]}`) {
  const history = JSON.parse(fs.readFileSync(new URL('../../website/data/nba_projection_history.json', import.meta.url), 'utf8'));
  const box = playerGames(JSON.parse(fs.readFileSync(new URL('../../data/nba/boxscores.json', import.meta.url), 'utf8')));
  const result = { ranAt: new Date().toISOString(), snapshots: (history.snapshots || []).length, markets: evaluate(history.snapshots || [], box) };
  fs.mkdirSync(new URL('../../data/analysis/', import.meta.url), { recursive: true });
  fs.writeFileSync(new URL('../../data/analysis/nba-props-vs-line.json', import.meta.url), `${JSON.stringify(result, null, 1)}\n`);
  for (const [m, v] of Object.entries(result.markets)) {
    const best = k => v[k].map(s => `${s.gap}+: ${s.picks} picks ${s.winRate == null ? '—' : Math.round(s.winRate * 100) + '%'} ${s.roi == null ? '' : (s.roi >= 0 ? '+' : '') + Math.round(s.roi * 100) + '% ROI'}`).join(' | ');
    console.log(`${m}: ${v.samples} graded with a line. Miss: line ${v.mae.line}, current ${v.mae.current}, lab ${v.mae.lab}. Blind under ${v.blindUnder.winRate}.`);
    console.log(`  current  ${best('current')}`);
    console.log(`  lab      ${best('lab')}`);
  }
}
