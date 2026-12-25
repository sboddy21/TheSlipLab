// Game-day player status from ESPN, for NFL props (Dec 25 2026).
// Before kickoff: the game summary's injury list ("Out", "Doubtful", IR...).
// The weekly practice report missed Tank Dell (listed Out) on Dec 24.
// After the game: the game roster's didNotPlay flag, so a player who played
// but never caught a pass is graded (0), and only real no-shows are void.
const SITE = 'https://site.api.espn.com/apis/site/v2/sports/football/nfl';
const CORE = 'https://sports.core.api.espn.com/v2/sports/football/leagues/nfl';
export const SIT_OUT = /^(out|doubtful|injured reserve|suspended|physically unable|pup|nfi|did not report)/i;

export function injuryStatuses(summary) {
  const out = new Map();
  for (const team of summary?.injuries || []) for (const i of team?.injuries || []) {
    const id = i?.athlete?.id;
    if (id && i.status) out.set(String(id), String(i.status));
  }
  return out;
}

export function rosterPlay(roster) {
  const played = new Set(), dnp = new Set();
  for (const e of roster?.entries || []) {
    if (!e?.playerId) continue;
    (e.didNotPlay ? dnp : played).add(String(e.playerId));
  }
  return { played, dnp };
}

const teamIds = summary => (summary?.header?.competitions?.[0]?.competitors || []).map(c => c.id || c.team?.id).filter(Boolean);

// upcoming: game ids kicking off in the next 36 hours; finished: game ids to grade.
export async function fetchGameStatus({ upcoming = [], finished = [], fetcher = fetch }) {
  const get = async url => {
    const r = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error(`${r.status}`);
    return r.json();
  };
  const statuses = new Map(), played = new Map();
  await Promise.all(upcoming.map(async id => {
    try { for (const [p, s] of injuryStatuses(await get(`${SITE}/summary?event=${id}`))) statuses.set(p, s); } catch { /* keep going */ }
  }));
  await Promise.all(finished.map(async id => {
    try {
      const ids = teamIds(await get(`${SITE}/summary?event=${id}`));
      if (ids.length !== 2) return;
      const rosters = await Promise.all(ids.map(t => get(`${CORE}/events/${id}/competitions/${id}/competitors/${t}/roster?limit=200`)));
      const merged = { played: new Set(), dnp: new Set() };
      for (const r of rosters.map(rosterPlay)) { r.played.forEach(x => merged.played.add(x)); r.dnp.forEach(x => merged.dnp.add(x)); }
      if (merged.played.size >= 40) played.set(String(id), merged); // a thin roster proves nothing
    } catch { /* fall back to the old rule */ }
  }));
  return { statuses, played };
}
