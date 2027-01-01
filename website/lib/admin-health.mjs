// Site health for the owner's admin page (Dec 29 2026): how old each sport's
// data is, whether its GitHub job last passed, the X bot's latest post and
// PropLine's request count today. Pure: the API gathers the inputs.
import { isSportInSeason } from './sport-seasons.mjs';

export const SPORT_NAMES = { nba: 'NBA', nfl: 'NFL', nhl: 'NHL', cfb: 'College football', mlb: 'MLB', wnba: 'WNBA', ncaam: 'College basketball', odds: 'Sportsbook prices' };
export const OTHER_JOBS = [
  ['x-posts.yml', 'X and Discord posts'], ['model-tests.yml', 'Model tests'], ['site-checks.yml', 'Site checks'],
  ['accuracy-check.yml', 'Accuracy report'], ['refresh-watchdog.yml', 'Stale-data watchdog'], ['seal-member-data.yml', 'Member data lock'],
  ['nba-shot-zones.yml', 'NBA shot zones'], ['nhl-shot-zones.yml', 'NHL shot zones'], ['nhl-games.yml', 'NHL games and goalies'], ['ncaam-boxscores.yml', 'College hoops box scores'], ['nba-lineups.yml', 'NBA lineups (first basket)'], ['nba-boxscores.yml', 'NBA box scores (model lab)'], ['nfl-play-zones.yml', 'NFL play zones'], ['world-sports-refresh.yml', 'Golf, soccer, tennis']
];
const STAMPS = ['dataAsOf', 'sourceFetchedAt', 'fetchedAt', 'retrievedAt', 'generatedAt', 'updatedAt'];

// The oldest timestamp a file carries (a rebuilt file can't hide old source data).
export function dataTime(payload, now) {
  const times = STAMPS.map(k => Date.parse(payload?.[k] || '')).filter(t => Number.isFinite(t) && t <= now + 1000);
  return times.length ? Math.min(...times) : null;
}

// From a GitHub workflow badge (an SVG): passing, failing or unknown.
export function badgeStatus(svg) {
  const s = String(svg || '').toLowerCase();
  if (/>\s*passing\s*</.test(s) || s.includes(' - passing')) return 'passing';
  if (/>\s*failing\s*</.test(s) || s.includes(' - failing')) return 'failing';
  return 'unknown';
}

const minutes = ms => Math.round(ms / 60_000);
export function ageText(ms) {
  if (ms == null) return 'no timestamp';
  const m = minutes(ms);
  if (m < 1) return 'just now';
  if (m < 60) return `${m} min ago`;
  const h = Math.round(m / 6) / 10;
  return h < 48 ? `${h} hr ago` : `${Math.round(h / 24)} days ago`;
}

// targets: [[sport, workflow, mainFile, maxAgeMinutes]] (scripts/refresh-watchdog.mjs).
// files: { sport: { file: payload|null } }. badges: { workflow: 'passing'|'failing'|'unknown' }.
export function buildHealth({ targets, files, badges = {}, ledger = null, odds = null, now = Date.now() }) {
  const sports = targets.map(([sport, workflow, , maxAge]) => {
    const inSeason = sport === 'odds' || isSportInSeason(sport, new Date(now));
    const list = Object.entries(files[sport] || {}).map(([file, payload]) => {
      const at = dataTime(payload, now);
      return { file, missing: !payload, at: at ? new Date(at).toISOString() : null, ageMs: at ? now - at : null };
    });
    const worst = list.reduce((a, f) => (f.missing || f.ageMs == null ? Infinity : Math.max(a, f.ageMs)), 0);
    const limit = (inSeason ? maxAge : 24 * 60) * 60_000;
    const job = badges[workflow] || 'unknown';
    let status = 'ok';
    if (!inSeason) status = 'off';
    // Some slack: a job that runs every 30 minutes is often a few minutes over.
    else if (worst > 3 * limit || list.some(f => f.missing)) status = 'bad';
    else if (worst > 1.5 * limit || job === 'failing') status = 'warn';
    const oldest = list.filter(f => f.ageMs != null).sort((a, b) => b.ageMs - a.ageMs)[0];
    const note = list.some(f => f.missing) ? `Missing: ${list.filter(f => f.missing).map(f => f.file).join(', ')}`
      : !inSeason ? 'Out of season: checked once a day' : `Expected every ${maxAge} min`;
    return { sport, name: SPORT_NAMES[sport] || sport.toUpperCase(), workflow, inSeason, status, job,
      age: worst === Infinity ? 'missing' : ageText(oldest?.ageMs ?? null), oldestFile: oldest?.file || null, note };
  });
  const others = OTHER_JOBS.map(([workflow, name]) => ({ workflow, name, job: badges[workflow] || 'unknown' }));
  const posts = (ledger?.posts || []).filter(p => p.postedAt);
  const today = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(now));
  const postDay = p => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(p.postedAt));
  const last = posts.slice().sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt))[0];
  const x = { today: posts.filter(p => postDay(p) === today).length, lastAt: last?.postedAt || null, lastAge: last ? ageText(now - Date.parse(last.postedAt)) : null, lastId: last?.id || null };
  const q = odds?.quota || null;
  const propline = q ? { limit: Number(q.limit) || null, used: Number(q.used) || 0, remaining: Number(q.remaining) || 0, at: odds.retrievedAt || null } : null;
  const problems = [...sports.filter(s => s.status === 'bad' || s.status === 'warn').map(s => `${s.name}: data ${s.age}${s.job === 'failing' ? ', last run failed' : ''}`),
    ...others.filter(o => o.job === 'failing').map(o => `${o.name}: last run failed`)];
  if (propline?.limit && propline.used / propline.limit >= 0.8) problems.push(`PropLine: ${propline.used} of ${propline.limit} requests used today`);
  return { generatedAt: new Date(now).toISOString(), sports, others, x, propline, problems };
}
