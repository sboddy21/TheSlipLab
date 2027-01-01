// NBA props model, lab version (Jan 1 2027): minutes x production per minute x
// opponent, from league box scores (data/nba/boxscores.json). Fitted on last
// season and this season to Nov 30, tested on Dec 2026 (4,281 player-games it
// never saw), using only what is known when the morning board is built:
// better than season averages by 1.0% (points), 1.6% (rebounds), 0.8%
// (assists), 0.1% (threes). Whether that beats the sportsbook line is tested
// by scripts/analysis/nba-props-vs-line.mjs before it drives any pick.
export const PARAMS = {
  pts: { hm: 5, a: 0.25, c: 0, b: 0, hr: 20, k0: 50, kp: 50, o: 1 },
  reb: { hm: 5, a: 0.25, c: 0, b: 0.03, hr: 40, k0: 50, kp: 200, o: 1 },
  ast: { hm: 5, a: 0.5, c: 0, b: 0.06, hr: 40, k0: 50, kp: 200, o: 1 },
  fg3: { hm: 5, a: 0.5, c: 0.2, b: 0.06, hr: 40, k0: 50, kp: 200, o: 1 }
};
export const STATS = Object.keys(PARAMS);
const season = date => (date < `${date.slice(0, 4)}-07-01` ? Number(date.slice(0, 4)) : Number(date.slice(0, 4)) + 1);
const DAY = 86_400_000;
const ew = (vals, hl) => { let w = 0, t = 0; vals.slice().reverse().forEach((v, i) => { const k = 0.5 ** (i / hl); w += k; t += k * v; }); return w ? t / w : null; };

// Index box-score rows (scripts/nba/boxscores.mjs playerGames) for fast lookups.
export function indexGames(rows) {
  const byPlayer = new Map(), allowed = new Map(), league = new Map();
  for (const r of rows) {
    (byPlayer.get(r.playerId) || byPlayer.set(r.playerId, []).get(r.playerId)).push(r);
    const k = `${r.gameId}|${r.opponent}`, a = allowed.get(k) || allowed.set(k, { date: r.date, team: r.opponent, min: 0, pts: 0, reb: 0, ast: 0, fg3: 0 }).get(k);
    a.min += r.min; for (const s of STATS) a[s] += r[s];
  }
  const defense = new Map();
  for (const a of allowed.values()) (defense.get(a.team) || defense.set(a.team, []).get(a.team)).push(a);
  for (const list of [...byPlayer.values(), ...defense.values()]) list.sort((x, y) => x.date.localeCompare(y.date));
  // League per-minute totals this season from games before each date.
  const days = [...new Set(rows.map(r => r.date))].sort(), byDay = new Map();
  for (const r of rows) (byDay.get(r.date) || byDay.set(r.date, []).get(r.date)).push(r);
  const running = new Map();
  for (const d of days) {
    const se = season(d), cur = running.get(se) || running.set(se, { min: 0, pts: 0, reb: 0, ast: 0, fg3: 0 }).get(se);
    for (const r of byDay.get(d)) { cur.min += r.min; for (const s of STATS) cur[s] += r[s]; }
    league.set(d, { se, ...cur }); // totals through the end of day d
  }
  return { byPlayer, defense, league, days };
}

// League totals this season from games strictly before `date`.
const leagueOn = (idx, date) => {
  let lo = 0, hi = idx.days.length - 1, found = -1;
  while (lo <= hi) { const mid = (lo + hi) >> 1; if (idx.days[mid] < date) { found = mid; lo = mid + 1; } else hi = mid - 1; }
  const l = found >= 0 ? idx.league.get(idx.days[found]) : null;
  return l && l.se === season(date) ? l : null;
};

// Projection for one player-game: { date, playerId, opponent, spread (his team's) }.
export function project(idx, { date, playerId, opponent, spread = null }, minGames = 5) {
  const games = (idx.byPlayer.get(String(playerId)) || []).filter(r => r.date < date);
  const cur = games.filter(r => season(r.date) === season(date)), prev = games.filter(r => season(r.date) === season(date) - 1);
  if (cur.length < minGames) return null;
  const last = cur[cur.length - 1], starter = last.starter;
  const b2b = Date.parse(`${date}T12:00:00Z`) - Date.parse(`${last.date}T12:00:00Z`) === DAY;
  const lgAll = leagueOn(idx, date);
  const def = (idx.defense.get(opponent) || []).filter(a => a.date < date && season(a.date) === season(date)).slice(-25);
  const out = { minutes: null };
  for (const s of STATS) {
    const P = PARAMS[s];
    const ew5 = ew(cur.map(r => r.min), P.hm), role = cur.filter(r => r.starter === starter).map(r => r.min);
    let m = role.length >= 3 ? P.a * ew(role, 8) + (1 - P.a) * ew5 : ew5;
    if (starter) m *= 1 - P.c * Math.max(0, Math.abs(spread ?? 0) - 6) / 10;
    if (b2b) m *= 1 - P.b;
    let t = 0, mm = 0; cur.slice().reverse().forEach((r, i) => { const k = 0.5 ** (i / P.hr); t += k * r[s]; mm += k * r.min; });
    const pm = prev.reduce((n, r) => n + r.min, 0), prevRate = pm ? prev.reduce((n, r) => n + r[s], 0) / pm : null;
    const lg = lgAll && lgAll.min ? lgAll[s] / lgAll.min : null;
    const prior = prevRate ?? lg ?? (mm ? t / mm : 0), k = prevRate != null ? P.kp : P.k0;
    const rate = (t + prior * k) / (mm + k);
    let rel = 1;
    const dm = def.reduce((n, a) => n + a.min, 0);
    if (def.length && lg && dm) rel = 1 + ((def.reduce((n, a) => n + a[s], 0) / dm) / lg - 1) * def.length / (def.length + 10);
    out[s] = m * rate * rel ** P.o;
    if (s === 'pts') out.minutes = m;
  }
  return out;
}
