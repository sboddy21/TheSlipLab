// NHL game results with each team's goalies (Jan 1 2027), for the goalie-aware
// totals model: who started in net, shots and goals against, and the final
// score. From the NHL's own score and box-score feeds (public data).
//
// Saved in data/nhl/games.json. Run daily by .github/workflows/nhl-games.yml:
// the first runs backfill last season and this one a batch at a time, then it
// keeps up with finished games.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const STORE = new URL('../../data/nhl/games.json', import.meta.url);
const API = 'https://api-web.nhle.com/v1';
// Regular seasons to keep: last season to train and test on, and this one.
export const SEASONS = [
  { id: '20252026', start: '2025-10-07', end: '2026-04-16' },
  { id: '20262027', start: '2026-10-07', end: '2027-04-17' }
];
const MAX_NEW_GAMES = Number(process.env.NHL_GAME_BUDGET || 300);

const minutes = toi => { const [m, s] = String(toi || '').split(':').map(Number); return Number.isFinite(m) ? Math.round((m + (s || 0) / 60) * 10) / 10 : 0; };
const int = v => (Number.isFinite(Number(v)) ? Number(v) : null);
// "25/27" (saves/shots) in older box scores; separate fields in newer ones.
function shotsAndGoals(g) {
  let sa = int(g.shotsAgainst), saves = int(g.saves);
  if ((sa === null || saves === null) && typeof g.saveShotsAgainst === 'string') {
    const [s, a] = g.saveShotsAgainst.split('/').map(Number);
    if (Number.isFinite(s) && Number.isFinite(a)) { saves = s; sa = a; }
  }
  const ga = int(g.goalsAgainst) ?? (sa !== null && saves !== null ? sa - saves : null);
  return { sa, ga };
}

// One finished game from the score-feed row and the box score.
export function gameRecord(row, box) {
  const home = row?.homeTeam?.abbrev || box?.homeTeam?.abbrev, away = row?.awayTeam?.abbrev || box?.awayTeam?.abbrev;
  const hs = int(row?.homeTeam?.score ?? box?.homeTeam?.score), as = int(row?.awayTeam?.score ?? box?.awayTeam?.score);
  if (!home || !away || hs === null || as === null) return null;
  const goalies = [];
  for (const [side, team] of [['homeTeam', home], ['awayTeam', away]]) {
    const list = box?.playerByGameStats?.[side]?.goalies || [];
    for (const g of list) {
      const toi = minutes(g.toi);
      if (!(toi > 0)) continue;
      goalies.push({ id: String(g.playerId), name: g.name?.default || g.name || '', team, starter: g.starter === true ? 1 : 0, toi, ...shotsAndGoals(g) });
    }
    // Older box scores have no starter flag: the goalie with the most ice time started.
    const mine = goalies.filter(g => g.team === team);
    if (mine.length && !mine.some(g => g.starter)) mine.sort((a, b) => b.toi - a.toi)[0].starter = 1;
  }
  if (goalies.filter(g => g.starter).length !== 2) return null;
  return {
    date: String(row?.gameDate || box?.gameDate || '').slice(0, 10), home, away, hs, as,
    end: row?.gameOutcome?.lastPeriodType || box?.gameOutcome?.lastPeriodType || 'REG',
    hsog: int(box?.homeTeam?.sog), asog: int(box?.awayTeam?.sog), goalies
  };
}

const ymd = d => d.toISOString().slice(0, 10);
export function datesToCheck(store, today) {
  const done = new Set(store?.datesDone || []), out = [];
  for (const s of SEASONS) {
    for (let d = new Date(`${s.start}T12:00:00Z`); ymd(d) < today && ymd(d) <= s.end; d.setUTCDate(d.getUTCDate() + 1)) if (!done.has(ymd(d))) out.push(ymd(d));
  }
  return out;
}

async function main() {
  const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  let store = { schemaVersion: 1, datesDone: [], games: {} };
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { /* first run */ }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  let added = 0, failed = 0;
  for (const date of datesToCheck(store, today)) {
    if (added >= MAX_NEW_GAMES) break;
    let day;
    try { day = await get(`${API}/score/${date}`); } catch { failed++; continue; }
    const games = (day.games || []).filter(g => g.gameType === 2);
    const finals = games.filter(g => ['OFF', 'FINAL'].includes(g.gameState));
    let complete = finals.length === games.length;
    for (const g of finals) {
      if (store.games[g.id]) continue;
      if (added >= MAX_NEW_GAMES) { complete = false; break; }
      try {
        const game = gameRecord(g, await get(`${API}/gamecenter/${g.id}/boxscore`));
        if (game) { store.games[g.id] = game; added++; } else complete = false;
      } catch { complete = false; failed++; }
    }
    if (complete) store.datesDone.push(date);
  }
  store.updatedAt = new Date().toISOString();
  fs.mkdirSync(new URL('.', STORE), { recursive: true });
  fs.writeFileSync(STORE, `${JSON.stringify(store)}\n`);
  const left = datesToCheck(store, today).length;
  console.log(`NHL games: ${added} new, ${Object.keys(store.games).length} total, ${left} dates still to do, ${failed} failed fetches`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
