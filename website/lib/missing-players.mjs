// Who's missing, from box scores alone (Jan 1 2027). Works for any sport that
// keeps per-game player lines: a regular (played most of the team's recent
// games, with real minutes) who wasn't in the team's latest game is flagged
// as likely out, with how much of the team's scoring and minutes he carried.
// No injury feed needed; an injury report, when there is one, only adds to it.
//
// logs: [{ date, team, points, players: [{ id, name, min, pts, starter }] }],
// one row per team per game, players who actually played (min > 0).

export const RULES = { window: 10, minPlayedShare: 0.6, minMinutes: 15 };

const byTeam = (logs, team, beforeDate) => logs.filter(g => g.team === team && (!beforeDate || g.date < beforeDate)).sort((a, b) => b.date.localeCompare(a.date));

// The team's regulars over its last `window` games before `beforeDate`.
// Shares are of the team's points and minutes in the games he played.
export function regulars(logs, team, beforeDate, rules = RULES) {
  const games = byTeam(logs, team, beforeDate).slice(0, rules.window);
  if (games.length < 4) return [];
  const seen = new Map();
  for (const g of games) for (const p of g.players) {
    if (!(p.min > 0)) continue;
    const x = seen.get(p.id) || seen.set(p.id, { id: p.id, name: p.name, games: 0, min: 0, pts: 0, starts: 0, teamPts: 0, teamMin: 0 }).get(p.id);
    x.games++; x.min += p.min; x.pts += p.pts || 0; x.teamPts += Number(g.points) || g.players.reduce((m, q) => m + (q.pts || 0), 0); x.teamMin += g.players.reduce((m, q) => m + (q.min || 0), 0); x.starts += p.starter ? 1 : 0; x.name = p.name || x.name;
  }
  return [...seen.values()].filter(x => x.games / games.length >= rules.minPlayedShare && x.min / x.games >= rules.minMinutes)
    .map(x => ({ id: x.id, name: x.name, played: x.games, of: games.length, minutes: +(x.min / x.games).toFixed(1), pointsShare: x.teamPts ? +(x.pts / x.teamPts).toFixed(3) : 0, minutesShare: x.teamMin ? +(x.min / x.teamMin).toFixed(3) : 0, starter: x.starts / x.games >= 0.5 }))
    .sort((a, b) => b.pointsShare - a.pointsShare);
}

// Regulars who sat out the team's latest game(s) before `date`.
// missed: how many of the team's most recent games in a row he's been out of.
export function missingPlayers(logs, team, date, rules = RULES) {
  const games = byTeam(logs, team, date);
  if (!games.length) return { team, lastGame: null, missing: [], lostPointsShare: 0 };
  const out = [];
  // Regulars as of the latest game, and as of 5 games earlier, so a player who
  // has been out a while is still recognised as a regular.
  const now = regulars(logs, team, games[0].date, rules), earlier = games[5] ? regulars(logs, team, games[5].date, rules) : [];
  const known = new Map([...earlier, ...now].map(r => [r.id, r]));
  for (const r of known.values()) {
    let missed = 0;
    for (const g of games) { if (g.players.some(p => p.id === r.id && p.min > 0)) break; missed++; }
    if (missed > 0) out.push({ ...r, missed });
  }
  // Someone out for 6+ straight games is already baked into the team's recent results.
  const fresh = out.filter(p => p.missed <= 5);
  out.sort((a, b) => a.missed - b.missed || b.pointsShare - a.pointsShare);
  return { team, lastGame: games[0].date, missing: out, lostPointsShare: +fresh.reduce((n, p) => n + p.pointsShare, 0).toFixed(3) };
}
