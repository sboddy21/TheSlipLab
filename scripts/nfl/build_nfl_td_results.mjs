// NFL TD Results page data (Dec 27 2026): every anytime-TD chance we saved
// before kickoff, week by week, next to who actually scored.
// Inputs: pregame snapshots (website/data/nfl_results_tracking.json) and
// final box scores (data/nfl/current_usage_games.json).
// Output: website/data/nfl_td_results.json (member data, encrypted in the repo).
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { PROBABILITY_SINCE_WEEK } from './build_nfl_page.mjs';

const r1 = v => Math.round(v * 10) / 10;
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));

// Box scores: who scored a rushing or receiving TD in each finished game.
function boxScores(games = []) {
  const players = new Map(), teams = new Map();
  for (const game of games) {
    const set = new Set();
    for (const p of game.players || []) {
      const rush = Number(p.rushingTds) || 0, rec = Number(p.receivingTds) || 0;
      players.set(`${game.gameId}:${p.playerId}`, { id: String(p.playerId), name: p.name, team: p.team, opponent: p.opponent, rush, rec, tds: rush + rec });
      if (p.team) set.add(p.team);
    }
    teams.set(String(game.gameId), { date: game.gameDate, teams: [...set] });
  }
  return { players, teams };
}

const how = p => (p.rush && p.rec ? 'rush + catch' : p.rush ? 'rush' : p.rec ? 'catch' : null);

export function buildTdResults({ snapshots = [], games = [], sinceWeek = PROBABILITY_SINCE_WEEK, now = Date.now() } = {}) {
  const box = boxScores(games);
  const weeks = new Map();
  for (const snap of snapshots) {
    const week = Number(snap.week), gameId = String(snap.gameId);
    if (!(week >= sinceWeek) || !box.teams.has(gameId)) continue; // not graded yet
    const w = weeks.get(week) || { week, games: new Set(), picks: [] };
    w.games.add(gameId);
    for (const pick of snap.anytimeTouchdown || []) {
      const chance = num(pick.score);
      if (chance === null) continue;
      const p = box.players.get(`${gameId}:${pick.playerId}`);
      // Didn't record a stat: treat as didn't play and leave ungraded, like a void.
      if (!p) continue;
      w.picks.push({ id: String(pick.playerId), name: pick.playerName || p.name, team: p.team, opponent: p.opponent, gameId, chance: r1(chance), scored: p.tds > 0, tds: p.tds, how: how(p) });
    }
    weeks.set(week, w);
  }

  const calib = new Map(), season = { picks: 0, hits: 0, expected: 0, tds: 0 }, leaders = new Map();
  const out = [...weeks.values()].sort((a, b) => b.week - a.week).map(w => {
    const picks = w.picks.sort((a, b) => b.chance - a.chance || a.name.localeCompare(b.name));
    const onBoard = new Map(picks.map(p => [`${p.gameId}:${p.id}`, p]));
    const scorers = [];
    for (const gameId of w.games) for (const [key, p] of box.players) {
      if (!key.startsWith(`${gameId}:`) || !p.tds) continue;
      const pick = onBoard.get(key);
      scorers.push({ id: p.id, name: p.name, team: p.team, opponent: p.opponent, tds: p.tds, how: how(p), chance: pick ? pick.chance : null });
    }
    scorers.sort((a, b) => b.tds - a.tds || (b.chance ?? -1) - (a.chance ?? -1) || a.name.localeCompare(b.name));
    const hits = picks.filter(p => p.scored).length, expected = picks.reduce((s, p) => s + p.chance / 100, 0);
    const top10 = picks.slice(0, 10);
    for (const p of picks) {
      const b = Math.min(Math.floor(p.chance / 10), 9), e = calib.get(b) || { count: 0, scored: 0, sum: 0 };
      e.count++; e.scored += p.scored ? 1 : 0; e.sum += p.chance; calib.set(b, e);
      if (p.scored) { const l = leaders.get(p.id) || { id: p.id, name: p.name, team: p.team, tds: 0, games: 0, chanceSum: 0 }; l.tds += p.tds; leaders.set(p.id, l); }
      const l = leaders.get(p.id); if (l) { l.games++; l.chanceSum += p.chance; }
    }
    season.picks += picks.length; season.hits += hits; season.expected += expected; season.tds += scorers.reduce((s, p) => s + p.tds, 0);
    return {
      week: w.week, games: w.games.size, picks, scorers,
      summary: { picks: picks.length, hits, expected: r1(expected), top10: { picks: top10.length, hits: top10.filter(p => p.scored).length, expected: r1(top10.reduce((s, p) => s + p.chance / 100, 0)) },
        scorers: scorers.length, scorersOnBoard: scorers.filter(s => s.chance !== null).length }
    };
  });
  // Leaders counted from the weeks after their first hit too; recount games cleanly.
  for (const l of leaders.values()) { l.games = 0; l.chanceSum = 0; }
  for (const w of out) for (const p of w.picks) { const l = leaders.get(p.id); if (l) { l.games++; l.chanceSum += p.chance; } }
  return {
    schemaVersion: 1, sport: 'NFL', generatedAt: new Date(now).toISOString(), sinceWeek,
    season: { weeks: out.length, picks: season.picks, hits: season.hits, expected: r1(season.expected), touchdowns: season.tds,
      hitRate: season.picks ? r1(season.hits / season.picks * 100) : null, averageChance: season.picks ? r1(season.expected / season.picks * 100) : null },
    calibration: [...calib].sort((a, b) => a[0] - b[0]).filter(([, e]) => e.count >= 10)
      .map(([b, e]) => ({ range: `${b * 10}–${b * 10 + 10}%`, count: e.count, said: r1(e.sum / e.count), happened: r1(e.scored / e.count * 100) })),
    leaders: [...leaders.values()].map(l => ({ id: l.id, name: l.name, team: l.team, tds: l.tds, games: l.games, averageChance: r1(l.chanceSum / l.games) }))
      .sort((a, b) => b.tds - a.tds || a.averageChance - b.averageChance).slice(0, 10),
    weeks: out
  };
}

async function main() {
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const results = await read(new URL('../../website/data/nfl_results_tracking.json', import.meta.url), {});
  const history = await read(new URL('../../data/nfl/current_usage_games.json', import.meta.url), {});
  const page = buildTdResults({ snapshots: results.snapshots || [], games: history.games || [] });
  await fs.writeFile(new URL('../../website/data/nfl_td_results.json', import.meta.url), `${JSON.stringify(page)}\n`);
  console.log(`NFL TD RESULTS: ${page.season.weeks} weeks, ${page.season.picks} picks graded, ${page.season.hits} scored (${page.season.expected} expected)`);
}
if (process.argv[1] === fileURLToPath(import.meta.url)) main().catch(error => { console.error(error); process.exit(1); });
