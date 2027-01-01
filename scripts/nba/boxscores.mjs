// NBA player box scores for the model lab (Jan 1 2027): every regular-season
// game last season and this one, each player's minutes, points, rebounds,
// assists, threes made and whether he started, plus the final score and the
// game's closing spread and total where ESPN kept them. ESPN scoreboard and
// game summaries (public box-score data).
//
// Saved in data/nba/boxscores.json. Run by .github/workflows/nba-boxscores.yml:
// the first runs backfill, then it keeps up with finished games.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const STORE = new URL('../../data/nba/boxscores.json', import.meta.url);
const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
export const SEASONS = [{ start: '2025-10-21', end: '2026-04-12' }, { start: '2026-10-20', end: '2027-04-11' }];
const BUDGET = Number(process.env.NBA_BOX_BUDGET || 400);

const num = v => { const n = Number(String(v ?? '').replace(/^\+/, '')); return Number.isFinite(n) ? n : null; };
const made = v => num(String(v ?? '').split('-')[0]);

// One game from ESPN's summary: { date, home, away, hs, as, spread, total, p: [[id, name, team, min, pts, reb, ast, fg3, starter]] }
export function boxGame(summary, date) {
  const comp = summary?.header?.competitions?.[0];
  const side = s => comp?.competitors?.find(c => c.homeAway === s);
  const home = side('home')?.team?.abbreviation, away = side('away')?.team?.abbreviation;
  if (!home || !away) return null;
  const p = [];
  for (const t of summary?.boxscore?.players || []) {
    const team = t.team?.abbreviation, table = t.statistics?.[0];
    if (!team || !table) continue;
    const keys = (table.names || table.labels || table.keys || []).map(k => String(k).toUpperCase());
    const at = k => keys.indexOf(k);
    const iMin = at('MIN'), iPts = at('PTS'), iReb = at('REB'), iAst = at('AST'), i3 = keys.findIndex(k => k === '3PT' || k === '3PM');
    if ([iMin, iPts, iReb, iAst, i3].some(i => i < 0)) continue;
    for (const a of table.athletes || []) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const min = num(a.stats[iMin]);
      if (!(min > 0)) continue;
      p.push([String(a.athlete?.id || ''), a.athlete?.displayName || '', team, min, num(a.stats[iPts]) ?? 0, num(a.stats[iReb]) ?? 0, num(a.stats[iAst]) ?? 0, made(a.stats[i3]) ?? 0, a.starter ? 1 : 0]);
    }
  }
  if (p.filter(x => x[8]).length < 10) return null; // both starting fives, or it's not a usable box score
  const pick = summary?.pickcenter?.[0];
  // Home team's spread, negative when home is favored ("SA -8.5" with SA away: +8.5).
  let spread = num(pick?.spread);
  if (spread !== null) spread = pick?.homeTeamOdds?.favorite ? -Math.abs(spread) : pick?.awayTeamOdds?.favorite ? Math.abs(spread) : spread;
  return { date, home, away, hs: num(side('home')?.score), as: num(side('away')?.score), spread, total: num(pick?.overUnder), p };
}

// Store -> player-game rows, oldest first.
export function playerGames(store) {
  const rows = [];
  for (const [id, g] of Object.entries(store?.games || {})) for (const [pid, name, team, min, pts, reb, ast, fg3, starter] of g.p) {
    const home = team === g.home;
    rows.push({ gameId: id, date: g.date, playerId: pid, name, team, opponent: home ? g.away : g.home, home, min, pts, reb, ast, fg3, starter: Boolean(starter),
      teamSpread: g.spread === null || g.spread === undefined ? null : home ? g.spread : -g.spread, total: g.total ?? null });
  }
  return rows.sort((a, b) => a.date.localeCompare(b.date) || a.gameId.localeCompare(b.gameId));
}

const ymd = d => d.toISOString().slice(0, 10);
export function datesToCheck(store, today) {
  const done = new Set(store?.datesDone || []), out = [];
  for (const s of SEASONS) for (let d = new Date(`${s.start}T12:00:00Z`); ymd(d) < today && ymd(d) <= s.end; d.setUTCDate(d.getUTCDate() + 1)) if (!done.has(ymd(d))) out.push(ymd(d));
  return out.reverse(); // newest first: this season's games matter most
}

async function main() {
  const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  let store = { schemaVersion: 1, datesDone: [], games: {} };
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { /* first run */ }
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date());
  let added = 0, failed = 0;
  for (const date of datesToCheck(store, today)) {
    if (added >= BUDGET) break;
    let events;
    try { events = (await get(`${ESPN}/scoreboard?dates=${date.replaceAll('-', '')}&limit=40`)).events || []; } catch { failed++; continue; }
    const regular = events.filter(e => (e.season?.type ?? 2) === 2);
    let complete = true;
    for (const e of regular) {
      if (store.games[e.id]) continue;
      if (!e.status?.type?.completed) { complete = false; continue; }
      if (added >= BUDGET) { complete = false; break; }
      try { const g = boxGame(await get(`${ESPN}/summary?event=${e.id}`), date); if (g) { store.games[e.id] = g; added++; } else complete = false; }
      catch { complete = false; failed++; }
    }
    if (complete) store.datesDone.push(date);
  }
  store.updatedAt = new Date().toISOString();
  fs.mkdirSync(new URL('.', STORE), { recursive: true });
  fs.writeFileSync(STORE, `${JSON.stringify(store)}\n`);
  console.log(`NBA box scores: ${added} new, ${Object.keys(store.games).length} total, ${datesToCheck(store, today).length} dates still to do, ${failed} failed fetches`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
