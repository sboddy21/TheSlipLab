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

async function get(url) {
  try {
    const r = await fetch(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) });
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
      const res = await get(url);
      if (step.save) step.save(ctx, res.json);
      results.push({ label: step.label, url, status: res.status, bytes: res.bytes, error: res.error, sample: trim(res.json, step.keep || 4) });
    }
  }
  fs.writeFileSync(new URL(`${name}.json`, OUT), `${JSON.stringify({ fetchedAt: new Date().toISOString(), results }, null, 1)}\n`);
  console.log(`${name}: ${results.map(r => `${r.status} ${r.label}`).join(' | ')}`);
}

await sport('golf', [
  { label: 'pga scoreboard now', url: `${SITE}/golf/pga/scoreboard`, save: (c, j) => { c.now = j; c.ids = competitorIds(j, 3); } },
  { label: 'pga leaderboard', url: `${WEB}/site/v2/sports/golf/leaderboard?league=pga` },
  { label: 'pga scoreboard completed event (late Jan 2026)', url: `${SITE}/golf/pga/scoreboard?dates=20260125`, keep: 6, save: (c, j) => { c.past = j; c.pastIds = competitorIds(j, 2); } },
  { label: 'pga scoreboard completed event (Aug 2026)', url: `${SITE}/golf/pga/scoreboard?dates=20260823` },
  { label: 'golfer overview', url: c => (c.ids?.length ? c.ids : c.pastIds || []).slice(0, 2).map(id => `${WEB}/common/v3/sports/golf/pga/athletes/${id}/overview`) },
  { label: 'golfer stats', url: c => (c.ids?.length ? c.ids : c.pastIds || []).slice(0, 2).map(id => `${WEB}/common/v3/sports/golf/pga/athletes/${id}/stats`) },
  { label: 'golfer event log', url: c => (c.ids?.length ? c.ids : c.pastIds || []).slice(0, 1).map(id => `${WEB}/common/v3/sports/golf/pga/athletes/${id}/eventlog`) },
  { label: 'pga rankings', url: `${SITE}/golf/pga/rankings` }
]);

const SOCCER = ['eng.1', 'uefa.champions', 'usa.1'];
await sport('soccer', [
  ...SOCCER.map(league => ({ label: `${league} scoreboard now`, url: `${SITE}/soccer/${league}/scoreboard` })),
  { label: 'eng.1 scoreboard past week', url: `${SITE}/soccer/eng.1/scoreboard?dates=${ymd(daysAgo(10))}-${ymd(daysAgo(1))}`, keep: 3, save: (c, j) => {
    const done = (j?.events || []).find(e => e.status?.type?.completed);
    c.eventId = done?.id; c.teamId = done?.competitions?.[0]?.competitors?.[0]?.team?.id;
  } },
  { label: 'eng.1 standings', url: `${CORE}/soccer/eng.1/standings` },
  { label: 'eng.1 teams', url: `${SITE}/soccer/eng.1/teams` },
  { label: 'completed match summary', url: c => c.eventId && `${SITE}/soccer/eng.1/summary?event=${c.eventId}`, keep: 6, save: (c, j) => {
    const roster = j?.rosters?.[0]?.roster || [];
    c.playerIds = roster.map(p => p.athlete?.id).filter(Boolean).slice(0, 2);
  } },
  { label: 'team roster', url: c => c.teamId && `${SITE}/soccer/eng.1/teams/${c.teamId}/roster` },
  { label: 'team schedule', url: c => c.teamId && `${SITE}/soccer/eng.1/teams/${c.teamId}/schedule` },
  { label: 'player overview', url: c => (c.playerIds || []).map(id => `${WEB}/common/v3/sports/soccer/eng.1/athletes/${id}/overview`) },
  { label: 'player stats', url: c => (c.playerIds || []).map(id => `${WEB}/common/v3/sports/soccer/eng.1/athletes/${id}/stats`) },
  { label: 'player game log', url: c => (c.playerIds || []).slice(0, 1).map(id => `${WEB}/common/v3/sports/soccer/eng.1/athletes/${id}/gamelog`) },
  { label: 'scorer leaders', url: `${SITE}/soccer/eng.1/statistics` }
]);

await sport('tennis', [
  ...['atp', 'wta'].map(tour => ({ label: `${tour} scoreboard now`, url: `${SITE}/tennis/${tour}/scoreboard`, save: (c, j) => { c[`${tour}Ids`] = competitorIds(j, 2); } })),
  { label: 'atp scoreboard completed (ATP Finals, Nov 2026)', url: `${SITE}/tennis/atp/scoreboard?dates=20261115`, keep: 5, save: (c, j) => { c.pastIds = competitorIds(j, 2); } },
  { label: 'atp scoreboard completed (US Open, Sep 2026)', url: `${SITE}/tennis/atp/scoreboard?dates=20260913` },
  ...['atp', 'wta'].map(tour => ({ label: `${tour} rankings`, url: `${SITE}/tennis/${tour}/rankings` })),
  { label: 'player overview', url: c => (c.atpIds?.length ? c.atpIds : c.pastIds || []).slice(0, 2).map(id => `${WEB}/common/v3/sports/tennis/atp/athletes/${id}/overview`) },
  { label: 'player results', url: c => (c.atpIds?.length ? c.atpIds : c.pastIds || []).slice(0, 1).map(id => `${WEB}/common/v3/sports/tennis/atp/athletes/${id}/results`) }
]);
