// One-off model tests, run by the "Model tests" workflow with member data
// unlocked. Writes only summary numbers (no player rows) to data/analysis/.
//  1. NBA: when regular teammates are out, does a boost for the players who
//     are in beat the current projections on later games?
//  2. NHL: does the opposing starting goalie's save rate improve goal chances
//     on later games? And does missing a team's last game predict a scratch?
import fs from 'node:fs';

const OUT = new URL('../../data/analysis/', import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
const readFirst = (...names) => { for (const n of names) { try { return JSON.parse(fs.readFileSync(new URL(`../../${n}`, import.meta.url), 'utf8')); } catch { /* next */ } } return null; };
const mean = xs => (xs.length ? xs.reduce((s, x) => s + x, 0) / xs.length : null);
const r3 = x => (x === null ? null : Math.round(x * 1000) / 1000);

// ------------------------------------------------------------------- NBA
export function nbaAbsenceTest(history) {
  const MARKETS = ['points', 'rebounds', 'assists', 'threes'];
  const first = new Map();
  for (const s of history?.snapshots || []) {
    const key = `${s.playerId}:${s.gameId}`;
    if (!first.has(key) || Date.parse(s.capturedAt) < Date.parse(first.get(key).capturedAt)) first.set(key, s);
  }
  const rows = [...first.values()].filter(s => s.team && s.date).sort((a, b) => a.date.localeCompare(b.date));
  const dates = [...new Set(rows.map(r => r.date))];
  const split = dates[Math.floor(dates.length / 2)];
  const byTeamGame = new Map();
  for (const r of rows) { const k = `${r.team}:${r.gameId}`; if (!byTeamGame.has(k)) byTeamGame.set(k, []); byTeamGame.get(k).push(r); }
  // Running per-player averages from graded games before each date.
  const playerHist = new Map();
  const cases = [];
  for (const date of dates) {
    const today = rows.filter(r => r.date === date);
    const teams = new Map();
    for (const r of today) { const k = `${r.team}:${r.gameId}`; if (!teams.has(k)) teams.set(k, []); teams.get(k).push(r); }
    for (const [k, teamRows] of teams) {
      const team = k.split(':')[0];
      // Regulars: 20+ minutes a game over 5+ graded games, seen in the last 10 days.
      const regulars = [...playerHist.values()].filter(h => h.team === team && h.games >= 5 && h.minutes / h.games >= 20 && (Date.parse(date) - Date.parse(h.last)) / 864e5 <= 10);
      const playing = new Set(teamRows.filter(r => r.status === 'graded').map(r => String(r.playerId)));
      const absent = regulars.filter(h => !playing.has(h.id));
      if (!absent.length) continue;
      for (const r of teamRows) {
        if (r.status !== 'graded' || !r.actual) continue;
        const me = playerHist.get(String(r.playerId));
        if (!me || me.games < 5) continue;
        const present = regulars.filter(h => playing.has(h.id));
        for (const m of MARKETS) {
          const missing = absent.reduce((s, h) => s + h[m] / h.games, 0);
          const pool = present.reduce((s, h) => s + h[m] / h.games, 0) || 1;
          const share = (me[m] / me.games) / pool;
          cases.push({ date, market: m, x: missing * share, proj: Number(r.projections[m]), actual: Number(r.actual[m]) });
        }
      }
    }
    for (const r of today) {
      if (r.status !== 'graded' || !r.actual) continue;
      const id = String(r.playerId), h = playerHist.get(id) || { id, team: r.team, games: 0, minutes: 0, points: 0, rebounds: 0, assists: 0, threes: 0, last: date };
      const min = Number(String(r.actual.minutes || '').split(':')[0]) || Number(r.actual.minutes) || 0;
      h.team = r.team; h.games++; h.minutes += min; h.last = date;
      for (const m of MARKETS) h[m] += Number(r.actual[m]) || 0;
      playerHist.set(id, h);
    }
  }
  const out = { split, markets: {} };
  for (const m of MARKETS) {
    const c = cases.filter(x => x.market === m && Number.isFinite(x.proj) && Number.isFinite(x.actual));
    const train = c.filter(x => x.date < split), test = c.filter(x => x.date >= split);
    const beta = train.length ? train.reduce((s, x) => s + x.x * (x.actual - x.proj), 0) / (train.reduce((s, x) => s + x.x * x.x, 0) || 1) : 0;
    const mae = (rs, b) => mean(rs.map(x => Math.abs(x.proj + b * x.x - x.actual)));
    const grid = [0, 0.1, 0.2, 0.3, 0.5].map(b => ({ share: b, testMae: r3(mae(test, b)) }));
    out.markets[m] = { cases: c.length, train: train.length, test: test.length, fittedShare: r3(beta), testMaeNow: r3(mae(test, 0)), testMaeFitted: r3(mae(test, beta)), grid,
      biasWhenTeammatesOut: r3(mean(c.map(x => x.actual - x.proj))) };
  }
  return out;
}

// ------------------------------------------------------------------- NHL
async function getJson(url) {
  const r = await fetch(url, { headers: { 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) });
  if (!r.ok) throw new Error(`${url} ${r.status}`);
  return r.json();
}
const toiMinutes = t => { const [m, s] = String(t || '0:0').split(':').map(Number); return (m || 0) + (s || 0) / 60; };

function goalieLine(g) {
  let saves = Number(g.saves), shots = Number(g.shotsAgainst);
  if (!(shots > 0) && typeof g.saveShotsAgainst === 'string') [saves, shots] = g.saveShotsAgainst.split('/').map(Number);
  if (!(shots > 0) && Number.isFinite(Number(g.goalsAgainst)) && Number.isFinite(Number(g.saves))) shots = Number(g.saves) + Number(g.goalsAgainst);
  return shots > 0 && Number.isFinite(saves) ? { saves, shots } : null;
}

// Save rates are rebuilt game by game from earlier box scores only, so a
// goalie's rating never includes the game being tested. Ratings are pulled
// toward the league rate by PRIOR_SHOTS shots.
export function goalieRatings(boxes, PRIOR_SHOTS = 300) {
  const ordered = [...boxes].sort((a, b) => String(a.gameDate).localeCompare(String(b.gameDate)) || String(a.id).localeCompare(String(b.id)));
  const seen = new Map(); let lgSaves = 0, lgShots = 0;
  const before = new Map(); // `${gameId}:${team}` -> { goalie, ratio }
  for (const b of ordered) {
    const lines = [];
    for (const side of ['homeTeam', 'awayTeam']) {
      const gs = b.playerByGameStats?.[side]?.goalies || [];
      const start = gs.find(g => g.starter) || [...gs].sort((a, c) => toiMinutes(c.toi) - toiMinutes(a.toi))[0];
      const league = lgShots > 1000 ? lgSaves / lgShots : null;
      if (start && league) {
        const s = seen.get(String(start.playerId)) || { saves: 0, shots: 0 };
        const sv = (s.saves + PRIOR_SHOTS * league) / (s.shots + PRIOR_SHOTS);
        before.set(`${b.id}:${b[side]?.abbrev}`, { goalie: start.playerId, ratio: (1 - sv) / (1 - league), priorShots: s.shots });
      }
      for (const g of gs) { const l = goalieLine(g); if (l) lines.push([String(g.playerId), l]); }
    }
    for (const [id, l] of lines) { const s = seen.get(id) || { saves: 0, shots: 0 }; s.saves += l.saves; s.shots += l.shots; seen.set(id, s); lgSaves += l.saves; lgShots += l.shots; }
  }
  return { before, goaliesSeen: seen.size, leagueSavePct: lgShots ? lgSaves / lgShots : 0 };
}

export function nhlGoalieTest(results, boxes) {
  const graded = (results?.snapshots || []).filter(r => r.status === 'graded' && r.actual && Number.isFinite(r.projections?.goalProbability));
  const teamsIn = new Map();
  for (const b of boxes) teamsIn.set(String(b.id), { home: b.homeTeam?.abbrev, away: b.awayTeam?.abbrev });
  const { before } = goalieRatings(boxes);
  const rows = [];
  for (const r of graded) {
    const t = teamsIn.get(String(r.gameId));
    if (!t) continue;
    const opp = t.home === r.team ? t.away : t.home;
    const g = before.get(`${r.gameId}:${opp}`);
    if (!g) continue;
    const p = r.projections.goalProbability > 1 ? r.projections.goalProbability / 100 : r.projections.goalProbability;
    rows.push({ date: r.date, p, y: r.actual.scored ? 1 : 0, ratio: g.ratio });
  }
  rows.sort((a, b) => a.date.localeCompare(b.date));
  const half = Math.floor(rows.length / 2), train = rows.slice(0, half), test = rows.slice(half);
  const adj = (p, ratio, a) => 1 - Math.pow(1 - Math.min(p, 0.95), Math.pow(ratio, a));
  const ll = (rs, a) => mean(rs.map(x => { const q = Math.min(0.999, Math.max(0.001, adj(x.p, x.ratio, a))); return -(x.y * Math.log(q) + (1 - x.y) * Math.log(1 - q)); }));
  const brier = (rs, a) => mean(rs.map(x => (adj(x.p, x.ratio, a) - x.y) ** 2));
  let best = 0, bestLL = Infinity;
  for (let a = 0; a <= 1.5001; a += 0.1) { const v = ll(train, a); if (v < bestLL) { bestLL = v; best = Math.round(a * 10) / 10; } }
  return { rows: rows.length, train: train.length, test: test.length, fittedWeight: best,
    testLogLossNow: r3(ll(test, 0)), testLogLossWithGoalie: r3(ll(test, best)), testBrierNow: r3(brier(test, 0)), testBrierWithGoalie: r3(brier(test, best)) };
}

// Did missing the team's previous game predict not playing (a void)?
export function nhlScratchTest(results, boxes) {
  const played = new Map(); // gameId -> Set(playerId)
  const gameDate = new Map(), teamGames = new Map();
  for (const b of boxes) {
    const ids = new Set();
    for (const side of ['homeTeam', 'awayTeam']) for (const group of ['forwards', 'defense']) for (const p of b.playerByGameStats?.[side]?.[group] || []) ids.add(String(p.playerId));
    played.set(String(b.id), ids);
    gameDate.set(String(b.id), b.gameDate);
    for (const side of ['homeTeam', 'awayTeam']) { const t = b[side]?.abbrev; if (!teamGames.has(t)) teamGames.set(t, []); teamGames.get(t).push(String(b.id)); }
  }
  for (const list of teamGames.values()) list.sort((a, c) => String(gameDate.get(a)).localeCompare(String(gameDate.get(c))));
  const tally = { missedPrev: { n: 0, void: 0 }, playedPrev: { n: 0, void: 0 } };
  for (const r of results?.snapshots || []) {
    if (r.status !== 'graded' && r.status !== 'void') continue;
    const list = teamGames.get(r.team) || [];
    const i = list.indexOf(String(r.gameId));
    if (i < 1) continue;
    const key = played.get(list[i - 1])?.has(String(r.playerId)) ? 'playedPrev' : 'missedPrev';
    tally[key].n++; if (r.status === 'void') tally[key].void++;
  }
  for (const t of Object.values(tally)) t.voidRate = t.n ? r3(t.void / t.n) : null;
  return tally;
}

async function main() {
  const nba = readFirst('website/data/nba_projection_history.json', 'data/nba/nba_projection_history.json');
  const nbaOut = nba ? nbaAbsenceTest(nba) : { error: 'NBA history not found' };
  fs.writeFileSync(new URL('nba-absence.json', OUT), `${JSON.stringify({ ranAt: new Date().toISOString(), ...nbaOut }, null, 1)}\n`);
  console.log('NBA', JSON.stringify(nbaOut));

  const nhl = readFirst('website/data/nhl_results.json', 'data/nhl/nhl_results.json');
  if (!nhl) { console.log('NHL results not found'); return; }
  const ids = [...new Set(nhl.snapshots.filter(r => r.status === 'graded' || r.status === 'void').map(r => String(r.gameId)))];
  const boxes = [];
  for (const id of ids) { try { boxes.push(await getJson(`https://api-web.nhle.com/v1/gamecenter/${id}/boxscore`)); } catch { /* skip */ } }
  const ratings = goalieRatings(boxes);
  const nhlOut = { games: boxes.length, goaliesRated: ratings.goaliesSeen, leagueSavePct: r3(ratings.leagueSavePct), goalie: nhlGoalieTest(nhl, boxes), scratch: nhlScratchTest(nhl, boxes) };
  fs.writeFileSync(new URL('nhl-goalies.json', OUT), `${JSON.stringify({ ranAt: new Date().toISOString(), ...nhlOut }, null, 1)}\n`);
  console.log('NHL', JSON.stringify(nhlOut));
}

if (process.argv[1]?.endsWith('absence-goalie-tests.mjs')) main().catch(error => { console.error(error); process.exitCode = 1; });
