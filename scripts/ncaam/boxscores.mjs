// College basketball player box scores (Jan 1 2027), for the "who's missing"
// check (website/lib/missing-players.mjs): each player's minutes, points and
// whether he started, per game, from ESPN's game summaries (public data).
//
// Saved in data/ncaam/boxscores.json. Run by .github/workflows/ncaam-boxscores.yml:
// the first runs backfill this season's finished games (from
// data/ncaam/current-history.json), then it keeps up.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const STORE = new URL('../../data/ncaam/boxscores.json', import.meta.url);
const HISTORY = new URL('../../data/ncaam/current-history.json', import.meta.url);
const SUMMARY = id => `https://site.api.espn.com/apis/site/v2/sports/basketball/mens-college-basketball/summary?event=${id}`;
const BUDGET = Number(process.env.NCAAM_BOX_BUDGET || 500);

const num = v => { const n = Number(String(v ?? '').replace(/^\+/, '')); return Number.isFinite(n) ? n : 0; };
// One game: { date, teams: { teamId: { pts, players: [[id, name, min, pts, starter]] } } }, or null.
export function boxRecord(summary, date) {
  const teams = {};
  for (const side of summary?.boxscore?.players || []) {
    const id = String(side.team?.id || ''), table = side.statistics?.[0];
    if (!id || !table) continue;
    const keys = (table.names || table.labels || table.keys || []).map(k => String(k).toUpperCase());
    const at = want => keys.findIndex(k => want.includes(k));
    const iMin = at(['MIN', 'MINUTES']), iPts = at(['PTS', 'POINTS']);
    if (iMin < 0 || iPts < 0) continue;
    const players = [];
    for (const a of table.athletes || []) {
      if (a.didNotPlay || !a.stats?.length) continue;
      const min = num(a.stats[iMin]);
      if (!(min > 0)) continue;
      players.push([String(a.athlete?.id || ''), a.athlete?.displayName || a.athlete?.shortName || '', min, num(a.stats[iPts]), a.starter ? 1 : 0]);
    }
    if (players.length >= 5) teams[id] = { pts: players.reduce((n, p) => n + p[3], 0), players };
  }
  return Object.keys(teams).length === 2 ? { date, teams } : null;
}

// Store -> rows for missing-players.mjs.
export function teamLogs(store) {
  const logs = [];
  for (const g of Object.values(store?.games || {})) for (const [team, t] of Object.entries(g.teams || {})) {
    logs.push({ date: g.date, team, points: t.pts, players: t.players.map(([id, name, min, pts, starter]) => ({ id, name, min, pts, starter: Boolean(starter) })) });
  }
  return logs;
}

async function main() {
  const get = async url => { const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) }); if (!r.ok) throw new Error(`${r.status}`); return r.json(); };
  let store = { schemaVersion: 1, games: {}, skipped: {} };
  try { store = JSON.parse(fs.readFileSync(STORE, 'utf8')); } catch { /* first run */ }
  store.skipped ||= {};
  const history = JSON.parse(fs.readFileSync(HISTORY, 'utf8'));
  const todo = (history.games || []).filter(g => g.completed === true && !store.games[g.id] && (store.skipped[g.id] || 0) < 3)
    .sort((a, b) => b.kickoff.localeCompare(a.kickoff)); // newest first: tonight's checks need recent games most
  let added = 0, failed = 0;
  for (const g of todo.slice(0, BUDGET)) {
    try {
      const rec = boxRecord(await get(SUMMARY(g.id)), String(g.kickoff).slice(0, 10));
      if (rec) { store.games[g.id] = rec; added++; } else store.skipped[g.id] = (store.skipped[g.id] || 0) + 1;
    } catch { failed++; }
  }
  store.updatedAt = new Date().toISOString();
  fs.writeFileSync(STORE, `${JSON.stringify(store)}\n`);
  console.log(`NCAAM box scores: ${added} new, ${Object.keys(store.games).length} total, ${Math.max(0, todo.length - added)} still to do, ${failed} failed fetches`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
