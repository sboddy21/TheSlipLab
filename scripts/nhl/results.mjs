import { NHL_API, GOAL_RAW_MODEL } from './core.mjs';

const finite = value => value !== null && value !== '' && Number.isFinite(Number(value));
export function updateNhlResults(history, board, boxes = [], now = Date.now()) {
  const out = structuredClone(history || { sport: 'NHL', schemaVersion: 1, snapshots: [] });
  const existing = new Set(out.snapshots.map(row => `${row.gameId}:${row.playerId}`));
  const games = new Map(board.games.map(game => [String(game.gameId), game]));
  for (const player of board.players) {
    const game = games.get(String(player.gameId)), key = `${player.gameId}:${player.playerId}`;
    if (!game || existing.has(key) || game.state !== 'FUT' || !Number.isFinite(Date.parse(game.startTimeUTC)) || Date.parse(game.startTimeUTC) <= now) continue;
    if (![player.shotsProjection, player.pointsProjection, player.assistsProjection, player.goalProbability].every(finite)) continue;
    out.snapshots.push({ gameId: player.gameId, playerId: player.playerId, player: player.playerName, team: player.team, date: board.date, kickoff: game.startTimeUTC, capturedAt: new Date(now).toISOString(), status: 'pending', projections: { shots: player.shotsProjection, points: player.pointsProjection, assists: player.assistsProjection, goalProbability: player.goalProbability / 100, rawModel: GOAL_RAW_MODEL, ...(Number.isFinite(player.goalProbabilityRaw) ? { goalProbabilityRaw: player.goalProbabilityRaw / 100, goalModel: board.goalModel } : {}) } });
    existing.add(key);
  }
  const finals = new Map(boxes.filter(box => ['FINAL', 'OFF'].includes(box.gameState)).map(box => [String(box.id), box]));
  for (const row of out.snapshots) {
    if (row.status !== 'pending' || !Number.isFinite(Date.parse(row.capturedAt)) || !Number.isFinite(Date.parse(row.kickoff)) || Date.parse(row.capturedAt) >= Date.parse(row.kickoff)) continue;
    const box = finals.get(String(row.gameId));
    if (!box) continue;
    const players = ['awayTeam', 'homeTeam'].flatMap(side => ['forwards', 'defense'].flatMap(group => box.playerByGameStats?.[side]?.[group] || []));
    const matches = players.filter(player => String(player.playerId) === String(row.playerId));
    // A player absent from a complete final box score didn't play (scratched or
    // injured). Close the prediction as void rather than grading it as zeros;
    // left pending, these rows filled the 40-game fetch window and stopped all
    // grading after Dec 3, 2026. An incomplete box score proves nothing.
    const completeBox = ['awayTeam', 'homeTeam'].every(side => ['forwards', 'defense'].reduce((n, group) => n + (box.playerByGameStats?.[side]?.[group]?.length || 0), 0) >= 10);
    if (matches.length === 0 && completeBox) {
      row.status = 'void'; row.voidReason = 'did_not_play'; row.settledAt = new Date(now).toISOString(); row.actualSource = `${NHL_API}/gamecenter/${row.gameId}/boxscore`;
      continue;
    }
    if (matches.length !== 1) continue;
    const player = matches[0];
    if (![player.goals, player.assists, player.sog].every(finite)) continue;
    row.actual = { shots: Number(player.sog), assists: Number(player.assists), points: Number(player.goals) + Number(player.assists), scored: Number(player.goals) > 0 ? 1 : 0 };
    row.status = 'graded'; row.settledAt = new Date(now).toISOString(); row.actualSource = `${NHL_API}/gamecenter/${row.gameId}/boxscore`;
  }
  out.generatedAt = new Date(now).toISOString();
  const graded = out.snapshots.filter(row => row.status === 'graded');
  out.counts = { captured: out.snapshots.length, graded: graded.length, pending: out.snapshots.filter(row => row.status === 'pending').length, void: out.snapshots.filter(row => row.status === 'void').length };
  out.metrics = Object.fromEntries(['shots', 'points', 'assists'].map(key => [key, { samples: graded.length, mae: graded.length ? graded.reduce((sum, row) => sum + Math.abs(row.projections[key] - row.actual[key]), 0) / graded.length : null }]));
  out.metrics.goalProbability = { samples: graded.length, brier: graded.length ? graded.reduce((sum, row) => sum + (row.projections.goalProbability - row.actual.scored) ** 2, 0) / graded.length : null };
  out.pricedStrategyValidated = false;
  return out;
}

export async function collectNhlFinals(history, { fetcher = fetch, now = Date.now(), limit = 40 } = {}) {
  const ids = [...new Set((history.snapshots || []).filter(row => row.status === 'pending' && Date.parse(row.kickoff) < now).map(row => String(row.gameId)))].slice(0, limit);
  const boxes = [], errors = [];
  for (let index = 0; index < ids.length; index += 4) {
    await Promise.all(ids.slice(index, index + 4).map(async id => {
      try {
        if (!/^\d+$/.test(id)) throw Error('Invalid NHL game ID');
        const response = await fetcher(`${NHL_API}/gamecenter/${id}/boxscore`, { signal: AbortSignal.timeout(15000) });
        if (!response.ok) throw Error(`HTTP ${response.status}`);
        const box = await response.json();
        if (String(box.id) !== id) throw Error('Box-score identity mismatch');
        boxes.push(box);
      } catch (error) { errors.push({ gameId: id, message: error.message }); }
    }));
  }
  return { boxes, errors };
}

// Small summary for the NHL page (the full results archive is several MB).
// Calibration compares the goal chance shown with how often those skaters
// scored; "top picks" is the five highest goal chances each fully graded night.
export function summarizeNhlRecord(results, { topPerNight = 5, minBucket = 30, now = Date.now() } = {}) {
  const rows = results?.snapshots || [];
  const graded = rows.filter(row => row.status === 'graded' && Number.isFinite(row.projections?.goalProbability) && row.actual);
  const buckets = new Map();
  for (const row of graded) {
    const p = row.projections.goalProbability, b = Math.min(Math.floor(p * 10), 9);
    const entry = buckets.get(b) || { count: 0, scored: 0, sum: 0 };
    entry.count++; entry.scored += row.actual.scored ? 1 : 0; entry.sum += p;
    buckets.set(b, entry);
  }
  const calibration = [...buckets].sort((a, b) => a[0] - b[0]).filter(([, e]) => e.count >= minBucket)
    .map(([b, e]) => ({ range: `${b * 10}–${b * 10 + 10}%`, count: e.count, shown: +(e.sum / e.count * 100).toFixed(1), scored: +(e.scored / e.count * 100).toFixed(1) }));
  const byDate = new Map();
  for (const row of rows) byDate.set(row.date, [...(byDate.get(row.date) || []), row]);
  let nights = 0, picks = 0, scored = 0, expected = 0;
  for (const [, day] of byDate) {
    // A night counts once it's essentially fully graded; one stuck row can't hide it.
    const open = day.filter(row => row.status !== 'void');
    if (!open.length || open.filter(row => row.status === 'graded').length / open.length < 0.9) continue;
    const top = day.filter(row => row.status === 'graded').sort((a, b) => b.projections.goalProbability - a.projections.goalProbability).slice(0, topPerNight);
    if (!top.length) continue;
    nights++; picks += top.length;
    scored += top.filter(row => row.actual.scored).length;
    expected += top.reduce((sum, row) => sum + row.projections.goalProbability, 0);
  }
  const dates = graded.map(row => row.date).sort();
  return {
    schemaVersion: 1, sport: 'NHL', generatedAt: new Date(now).toISOString(),
    firstDate: dates[0] || null, lastDate: dates.at(-1) || null,
    counts: results?.counts || null,
    topPicks: { perNight: topPerNight, nights, picks, scored, expectedRate: picks ? +(expected / picks * 100).toFixed(1) : null, scoredRate: picks ? +(scored / picks * 100).toFixed(1) : null },
    calibration,
    averageMiss: { shots: results?.metrics?.shots?.mae ?? null, points: results?.metrics?.points?.mae ?? null }
  };
}
