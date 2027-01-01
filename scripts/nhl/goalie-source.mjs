// Confirmed and likely NHL starting goalies (Jan 1 2027), read from Daily
// Faceoff's public starting-goalies page for the date. Owner's choice: a news
// source that follows morning skates; the NHL's own feeds don't name starters
// before the game. Read a few times a day by the NHL refresh, nothing else.
//
// Never throws: if the page can't be read or its layout changes, the board
// falls back to our rotation guess, labeled "projected".
export const SOURCE_URL = date => `https://www.dailyfaceoff.com/starting-goalies/${date}`;
const STATUSES = { confirmed: 'confirmed', likely: 'likely', expected: 'likely', unconfirmed: 'unconfirmed', projected: 'unconfirmed' };

const decode = s => s.replace(/&amp;/g, '&').replace(/&#x27;|&#39;|&apos;/g, "'").replace(/&quot;/g, '"').replace(/&nbsp;/g, ' ').replace(/&lt;/g, '<').replace(/&gt;/g, '>');
export function pageLines(html) {
  return decode(String(html || '').replace(/<!--[\s\S]*?-->/g, '').replace(/<(script|style|noscript)[\s\S]*?<\/\1>/gi, '\n').replace(/<[^>]+>/g, '\n'))
    .split('\n').map(s => s.replace(/\s+/g, ' ').trim()).filter(Boolean);
}

// The page's own data (Next.js __NEXT_DATA__, checked Jan 1 2027): one row per
// game with team codes, goalie names and a news status ("Confirmed", or none
// yet, which the page shows as "Unconfirmed").
export function parseNextData(html) {
  const m = String(html || '').match(/<script id="__NEXT_DATA__"[^>]*>([\s\S]*?)<\/script>/);
  if (!m) return null;
  let rows;
  try { rows = JSON.parse(m[1])?.props?.pageProps?.data; } catch { return null; }
  if (!Array.isArray(rows)) return null;
  const status = s => STATUSES[String(s || 'unconfirmed').toLowerCase()] || 'unconfirmed';
  return rows.filter(r => r.awayGoalieName && r.homeGoalieName && r.awayTeamAbbreviation && r.homeTeamAbbreviation).map(r => ({
    away: r.awayTeamName, home: r.homeTeamName, awayCode: r.awayTeamAbbreviation, homeCode: r.homeTeamAbbreviation, start: r.dateGmt,
    goalies: [{ name: r.awayGoalieName, status: status(r.awayNewsStrengthName) }, { name: r.homeGoalieName, status: status(r.homeNewsStrengthName) }] }));
}

// [{ away, home, start, goalies: [{ name, status }, { name, status }] }], away goalie first.
// The page's data first; the visible text if that's missing.
export function parseStartingGoalies(html) {
  return parseNextData(html) || parseTextLayout(html);
}
function parseTextLayout(html) {
  const lines = pageLines(html), games = [];
  const iso = s => /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/.test(s);
  for (let i = 0; i < lines.length - 1; i++) {
    const m = lines[i].match(/^(.+?) at (.+)$/);
    if (!m || !iso(lines[i + 1])) continue;
    const game = { away: m[1], home: m[2], start: lines[i + 1], goalies: [] };
    for (let j = i + 2; j < lines.length && game.goalies.length < 2; j++) {
      if (/^(.+?) at (.+)$/.test(lines[j]) && iso(lines[j + 1] || '')) break;
      const status = STATUSES[lines[j].toLowerCase()];
      if (!status) continue;
      // The goalie's name is the nearest line above that isn't a date, number or status.
      let k = j - 1;
      while (k > i + 1 && (iso(lines[k]) || /\d/.test(lines[k]) || STATUSES[lines[k].toLowerCase()])) k--;
      if (k > i + 1) game.goalies.push({ name: lines[k], status });
    }
    if (game.goalies.length === 2) games.push(game);
  }
  return games;
}

const words = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, ' ').split(/\s+/).filter(Boolean);
// Map each parsed game onto tonight's schedule by team name. Returns Map(team abbreviation -> { name, status }).
export function matchToSchedule(parsed, games) {
  const out = new Map();
  // Same full name, or at least the same nickname ("Blues" is not "Blue Jackets").
  const sameTeam = (theirs, ours) => { const a = words(theirs), b = words(ours); return a.length > 0 && b.length > 0 && (a.join(' ') === b.join(' ') || a.at(-1) === b.at(-1)); };
  for (const p of parsed) {
    const g = games.find(x => (p.homeCode && p.homeCode === x.home.abbreviation && p.awayCode === x.away.abbreviation) || (sameTeam(p.home, x.home.name) && sameTeam(p.away, x.away.name)));
    if (!g) continue;
    out.set(g.away.abbreviation, p.goalies[0]);
    out.set(g.home.abbreviation, p.goalies[1]);
  }
  return out;
}

export async function fetchStartingGoalies(date, games, fetcher = fetch) {
  try {
    const r = await fetcher(SOURCE_URL(date), { headers: { Accept: 'text/html', 'User-Agent': 'Mozilla/5.0 (compatible; TheSlipLab/1.0; +https://www.thesliplab.com)' }, signal: AbortSignal.timeout(15000) });
    if (!r.ok) return { goalies: new Map(), note: `Daily Faceoff answered ${r.status}` };
    const parsed = parseStartingGoalies(await r.text());
    const goalies = matchToSchedule(parsed, games);
    return { goalies, note: `${parsed.length} games read, ${goalies.size} teams matched` };
  } catch (error) {
    return { goalies: new Map(), note: `Daily Faceoff unreadable: ${error.message}` };
  }
}
