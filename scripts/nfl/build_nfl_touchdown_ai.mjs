// Builds website/data/nfl_touchdown_ai.json: this week's 10 most likely
// touchdown scorers (games not yet kicked off), each with reasons written from
// the touchdown model's own inputs, the risks, and how last week's top 10 did.
// Nothing here is invented: every sentence comes from a number on the board.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { TOP, num, r1, reasoning, topScorers } from './touchdown_ai_core.mjs';
export { TOP, reasoning, topScorers };

// The latest fully graded week: its 10 highest pre-kickoff chances and who scored.
export function lastWeek(results, history) {
  const scored = new Map(), final = new Set();
  for (const game of history?.games || []) {
    final.add(String(game.gameId));
    for (const p of game.players || []) scored.set(`${game.gameId}:${p.playerId}`, (num(p.rushingTds) || 0) + (num(p.receivingTds) || 0) > 0);
  }
  const byWeek = new Map();
  for (const snap of results?.snapshots || []) (byWeek.get(Number(snap.week)) || byWeek.set(Number(snap.week), []).get(Number(snap.week))).push(snap);
  const weeks = [...byWeek.keys()].sort((a, b) => b - a);
  const week = weeks.find(w => byWeek.get(w).every(snap => final.has(String(snap.gameId))));
  if (week === undefined) return null;
  const picks = byWeek.get(week).flatMap(snap => (snap.anytimeTouchdown || []).map(p => ({ ...p, gameId: snap.gameId, model: snap.tdModel || 'raw' })))
    .filter(p => num(p.score) !== null).sort((a, b) => b.score - a.score).slice(0, TOP)
    .map(p => ({ name: p.playerName, chance: r1(num(p.score)), scored: scored.get(`${p.gameId}:${p.playerId}`) ?? null, model: p.model }));
  return { week, picks, scored: picks.filter(p => p.scored).length, graded: picks.filter(p => p.scored !== null).length };
}

export function buildTouchdownAi({ td, results, history, now = Date.now() }) {
  return {
    schemaVersion: 1, sport: 'NFL', generatedAt: new Date(now).toISOString(), boardAt: td?.generatedAt || null,
    week: num(td?.week), model: td?.probabilityModel || 'raw',
    players: topScorers(td, now), lastWeek: lastWeek(results, history)
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const td = await read(new URL('nfl_td_decision_center.json', data), null);
  if (!td?.rows) { console.log('NFL Touchdown AI: no touchdown board, skipped'); process.exit(0); }
  const page = buildTouchdownAi({ td, results: await read(new URL('nfl_results_tracking.json', data), {}), history: await read(new URL('../../data/nfl/current_usage_games.json', import.meta.url), {}) });
  const target = new URL('nfl_touchdown_ai.json', data);
  await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(page)}\n`);
  await fs.rename(new URL(`${target.href}.tmp`), target);
  console.log(`NFL Touchdown AI: week ${page.week}, ${page.players.length} players; last week ${page.lastWeek ? `${page.lastWeek.scored}/${page.lastWeek.graded}` : 'n/a'}`);
}
