// One-off: fetches sample public ESPN data for golf, soccer and tennis and
// saves trimmed copies to data/probe/, so the new sport models can be built
// against the real shapes of these feeds. Run by the "Fetch sport data
// samples" workflow; safe to run again (it only overwrites data/probe/).
import fs from 'node:fs';

const OUT = new URL('../../data/probe/', import.meta.url);
fs.mkdirSync(OUT, { recursive: true });
const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
const WEB = 'https://site.web.api.espn.com/apis';
const CORE = 'https://site.api.espn.com/apis/v2/sports';

// Keeps the shape, not the bulk: arrays cut to `keep` items, long strings cut.
export function trim(value, keep = 4, depth = 0) {
  if (depth > 14) return '…';
  if (Array.isArray(value)) return [...value.slice(0, keep).map(v => trim(v, keep, depth + 1)), ...(value.length > keep ? [`… ${value.length - keep} more`] : [])];
  if (value && typeof value === 'object') return Object.fromEntries(Object.entries(value).map(([k, v]) => [k, trim(v, keep, depth + 1)]));
  if (typeof value === 'string' && value.length > 300) return `${value.slice(0, 300)}…`;
  return value;
}

async function get(url, headers = {}) {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0', ...headers }, signal: AbortSignal.timeout(20000) });
    const text = await r.text();
    let json = null;
    try { json = JSON.parse(text); } catch { /* not JSON */ }
    return { url, status: r.status, bytes: text.length, json };
  } catch (error) { return { url, status: 0, error: error.message, json: null }; }
}

const ymd = d => d.toISOString().slice(0, 10).replaceAll('-', '');
const daysAgo = n => { const d = new Date(); d.setUTCDate(d.getUTCDate() - n); return d; };
const firstEvent = payload => payload?.events?.find(e => e.competitions?.[0]) || payload?.events?.[0] || null;
const competitorIds = (payload, n = 2) => (firstEvent(payload)?.competitions?.[0]?.competitors || []).map(c => c.athlete?.id || c.id || c.team?.id).filter(Boolean).slice(0, n);

async function sport(name, steps) {
  const results = [];
  const ctx = {};
  for (const step of steps) {
    const urls = [].concat(typeof step.url === 'function' ? step.url(ctx) : step.url).filter(Boolean);
    for (const url of urls) {
      const res = await get(url, step.headers);
      if (step.save) step.save(ctx, res.json);
      results.push({ label: step.label, url, status: res.status, bytes: res.bytes, error: res.error, sample: trim(res.json, step.keep || 4) });
    }
  }
  fs.writeFileSync(new URL(`${name}.json`, OUT), `${JSON.stringify({ fetchedAt: new Date().toISOString(), results }, null, 1)}\n`);
  console.log(`${name}: ${results.map(r => `${r.status} ${r.label}`).join(' | ')}`);
}

if (!process.env.PROBE_ONLY) await sport('golf', [
  { label: 'pga scoreboard now', url: `${SITE}/golf/pga/scoreboard`, save: (c, j) => { c.now = j; c.ids = competitorIds(j, 3); } },
  { label: 'pga leaderboard', url: `${WEB}/site/v2/sports/golf/leaderboard?league=pga` },
  { label: 'pga scoreboard completed event (late Jan 2026)', url: `${SITE}/golf/pga/scoreboard?dates=20260125`, keep: 6, save: (c, j) => { c.past = j; c.pastIds = competitorIds(j, 2); } },
  { label: 'pga scoreboard completed event (Aug 2026)', url: `${SITE}/golf/pga/scoreboard?dates=20260823` },
  { label: 'golfer overview', url: c => (c.ids?.length ? c.ids : c.pastIds || []).slice(0, 2).map(id => `${WEB}/common/v3/sports/golf/pga/athletes/${id}/overview`) },
  { label: 'golfer stats', url: c => (c.ids?.length ? c.ids : c.pastIds || []).slice(0, 2).map(id => `${WEB}/common/v3/sports/golf/pga/athletes/${id}/stats`) },
  { label: 'golfer event log', url: c => (c.ids?.length ? c.ids : c.pastIds || []).slice(0, 1).map(id => `${WEB}/common/v3/sports/golf/pga/athletes/${id}/eventlog`) },
  { label: 'pga rankings', url: `${SITE}/golf/pga/rankings` }
]);

// Soccer, round 2: where injuries, suspensions and lineups live.
const upcoming = j => (j?.events || []).find(e => e.status?.type?.state === 'pre');
const finishedYesterday = ymd(daysAgo(2));
if (!process.env.PROBE_ONLY || process.env.PROBE_ONLY === 'soccer2') await sport('soccer2', [
  { label: 'eng.1 scoreboard now', url: `${SITE}/soccer/eng.1/scoreboard`, keep: 2, save: (c, j) => {
    const ev = upcoming(j) || j?.events?.[0];
    c.eventId = ev?.id; c.teamIds = (ev?.competitions?.[0]?.competitors || []).map(t => t.team?.id).filter(Boolean);
  } },
  { label: 'upcoming match summary', url: c => c.eventId && `${SITE}/soccer/eng.1/summary?event=${c.eventId}`, keep: 30 },
  { label: 'team roster', url: c => (c.teamIds || []).slice(0, 1).map(id => `${SITE}/soccer/eng.1/teams/${id}/roster`), keep: 40 },
  { label: 'team injuries (core)', url: c => (c.teamIds || []).slice(0, 2).map(id => `https://sports.core.api.espn.com/v2/sports/soccer/leagues/eng.1/teams/${id}/injuries`), keep: 20 },
  { label: 'team detail', url: c => (c.teamIds || []).slice(0, 1).map(id => `${SITE}/soccer/eng.1/teams/${id}`), keep: 10 },
  { label: 'eng.1 single-date scoreboard (2 days ago)', url: `${SITE}/soccer/eng.1/scoreboard?dates=${finishedYesterday}`, keep: 2, save: (c, j) => {
    c.doneId = (j?.events || []).find(e => e.status?.type?.completed)?.id;
  } },
  { label: 'finished match summary (lineups)', url: c => c.doneId && `${SITE}/soccer/eng.1/summary?event=${c.doneId}`, keep: 30 }
]);

if (!process.env.PROBE_ONLY) await sport('tennis', [
  ...['atp', 'wta'].map(tour => ({ label: `${tour} scoreboard now`, url: `${SITE}/tennis/${tour}/scoreboard`, save: (c, j) => { c[`${tour}Ids`] = competitorIds(j, 2); } })),
  { label: 'atp scoreboard completed (ATP Finals, Nov 2026)', url: `${SITE}/tennis/atp/scoreboard?dates=20261115`, keep: 5, save: (c, j) => { c.pastIds = competitorIds(j, 2); } },
  { label: 'atp scoreboard completed (US Open, Sep 2026)', url: `${SITE}/tennis/atp/scoreboard?dates=20260913` },
  ...['atp', 'wta'].map(tour => ({ label: `${tour} rankings`, url: `${SITE}/tennis/${tour}/rankings` })),
  { label: 'player overview', url: c => (c.atpIds?.length ? c.atpIds : c.pastIds || []).slice(0, 2).map(id => `${WEB}/common/v3/sports/tennis/atp/athletes/${id}/overview`) },
  { label: 'player results', url: c => (c.atpIds?.length ? c.atpIds : c.pastIds || []).slice(0, 1).map(id => `${WEB}/common/v3/sports/tennis/atp/athletes/${id}/results`) }
]);

// NFL, Dec 2026: where game-day inactives and "played but no stats" live.
// The Dec 24 HOU at PHI game is the known case (Tank Dell had no stat line).
const NFL_CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';
const pickGame = (j, abbr) => (j?.events || []).find(e => (e.competitions?.[0]?.competitors || []).some(c => c.team?.abbreviation === abbr)) || j?.events?.[0];
if (!process.env.PROBE_ONLY || process.env.PROBE_ONLY === 'nflactive') await sport('nflactive', [
  { label: 'nfl scoreboard Dec 24', url: `${SITE}/football/nfl/scoreboard?dates=20261224`, keep: 2, save: (c, j) => {
    const ev = pickGame(j, 'HOU'); c.doneId = ev?.id; c.doneTeams = (ev?.competitions?.[0]?.competitors || []).map(t => t.team?.id).filter(Boolean);
  } },
  { label: 'finished game summary', url: c => c.doneId && `${SITE}/football/nfl/summary?event=${c.doneId}`, keep: 60 },
  { label: 'finished game competitor roster (core)', url: c => (c.doneTeams || []).map(id => `${NFL_CORE}/events/${c.doneId}/competitions/${c.doneId}/competitors/${id}/roster?limit=100`), keep: 80 },
  { label: 'nfl scoreboard now', url: `${SITE}/football/nfl/scoreboard`, keep: 2, save: (c, j) => {
    const ev = (j?.events || []).find(e => e.status?.type?.state === 'pre'); c.nextId = ev?.id; c.nextTeams = (ev?.competitions?.[0]?.competitors || []).map(t => t.team?.id).filter(Boolean);
  } },
  { label: 'upcoming game summary', url: c => c.nextId && `${SITE}/football/nfl/summary?event=${c.nextId}`, keep: 40 },
  { label: 'upcoming game competitor roster (core)', url: c => (c.nextTeams || []).slice(0, 1).map(id => `${NFL_CORE}/events/${c.nextId}/competitions/${c.nextId}/competitors/${id}/roster?limit=100`), keep: 80 },
  { label: 'team injuries (core)', url: c => (c.nextTeams || []).slice(0, 1).map(id => `${NFL_CORE}/teams/${id}/injuries?limit=100`), keep: 30 }
]);

// Player scouting cards, Dec 2026: which feeds give shot locations from
// GitHub's servers. stats.nba.com often refuses cloud IPs; cdn.nba.com
// play-by-play and the NHL's play-by-play carry shot coordinates too.
const NBA_STATS_HEADERS = { 'User-Agent': 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0 Safari/537.36',
  Referer: 'https://www.nba.com/', Origin: 'https://www.nba.com', Accept: 'application/json, text/plain, */*', 'x-nba-stats-origin': 'stats', 'x-nba-stats-token': 'true' };
const shotParams = measure => new URLSearchParams({ College: '', Conference: '', Country: '', DateFrom: '', DateTo: '', DistanceRange: 'By Zone', Division: '', DraftPick: '', DraftYear: '', GameScope: '', GameSegment: '', Height: '', LastNGames: '0', LeagueID: '00', Location: '', MeasureType: measure, Month: '0', OpponentTeamID: '0', Outcome: '', PORound: '0', PaceAdjust: 'N', PerMode: 'PerGame', Period: '0', PlayerExperience: '', PlayerPosition: '', PlusMinus: 'N', Rank: 'N', Season: '2026-27', SeasonSegment: '', SeasonType: 'Regular Season', ShotClockRange: '', StarterBench: '', TeamID: '0', VsConference: '', VsDivision: '', Weight: '' });
if (!process.env.PROBE_ONLY || process.env.PROBE_ONLY === 'shots') await sport('shots', [
  { label: 'stats.nba.com team opponent shot zones', url: `https://stats.nba.com/stats/leaguedashteamshotlocations?${shotParams('Opponent')}`, headers: NBA_STATS_HEADERS, keep: 6 },
  { label: 'stats.nba.com player shot zones', url: `https://stats.nba.com/stats/leaguedashplayershotlocations?${shotParams('Base')}`, headers: NBA_STATS_HEADERS, keep: 4 },
  { label: 'cdn.nba.com season schedule', url: 'https://cdn.nba.com/static/json/staticData/scheduleLeagueV2.json', keep: 2, save: (c, j) => {
    const games = (j?.leagueSchedule?.gameDates || []).flatMap(d => d.games || []).filter(g => g.gameStatus === 3);
    c.nbaGame = games.at(-1)?.gameId; c.nbaFinals = games.length;
  } },
  { label: 'cdn.nba.com play-by-play (finished game)', url: c => c.nbaGame && `https://cdn.nba.com/static/json/liveData/playbyplay/playbyplay_${c.nbaGame}.json`, keep: 40 },
  { label: 'ESPN NBA scoreboard Dec 25', url: `${SITE}/basketball/nba/scoreboard?dates=20261225`, keep: 2, save: (c, j) => { c.espnNba = firstEvent(j)?.id; } },
  { label: 'ESPN NBA summary plays', url: c => c.espnNba && `${SITE}/basketball/nba/summary?event=${c.espnNba}`, keep: 30 },
  { label: 'NHL scores Dec 22', url: 'https://api-web.nhle.com/v1/score/2026-12-22', keep: 2, save: (c, j) => { c.nhlGame = (j?.games || []).find(g => ['OFF', 'FINAL'].includes(g.gameState))?.id; } },
  { label: 'NHL play-by-play', url: c => c.nhlGame && `https://api-web.nhle.com/v1/gamecenter/${c.nhlGame}/play-by-play`, keep: 60 },
  { label: 'NHL player game log', url: 'https://api-web.nhle.com/v1/player/8478402/game-log/20262027/2', keep: 12 }
]);

// NFL player cards, Dec 2026: does ESPN's play-by-play say where each pass
// and run went ("pass short right", "left tackle")?
if (!process.env.PROBE_ONLY || process.env.PROBE_ONLY === 'nflplays') await sport('nflplays', [
  { label: 'NFL scoreboard Dec 21', url: `${SITE}/football/nfl/scoreboard?dates=20261221`, keep: 2, save: (c, j) => { c.nflGame = (j?.events || []).find(e => e.status?.type?.completed)?.id; } },
  { label: 'NFL summary with drives', url: c => c.nflGame && `${SITE}/football/nfl/summary?event=${c.nflGame}`, keep: 40 },
  { label: 'NFL play-by-play (core)', url: c => c.nflGame && `https://sports.core.api.espn.com/v2/sports/football/leagues/nfl/events/${c.nflGame}/competitions/${c.nflGame}/plays?limit=40`, keep: 40 }
]);
