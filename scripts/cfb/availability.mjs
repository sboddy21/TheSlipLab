// College Football Playoff availability reports (Jan 1 2027). Every CFP team
// must publish who is out, starting three days before each game, with a final
// report 90 minutes before kickoff. The CFP site shows them from its reporting
// service (HD Intelligence), which serves them as data; we read that.
// Information on the game cards: the ratings model isn't adjusted, because
// there aren't enough past reports to measure what a listed absence is worth.
export const SOURCE = 'https://app.hdintelligence.com/api/get-publish-public';
const SHOWN = new Set(['out', 'out - (1st half)', 'doubtful', 'questionable', 'game time decision']);

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\(.*?\)/g, ' ').replace(/[^a-z0-9 ]/g, ' ').replace(/\s+/g, ' ').trim();
// "QB #3 Gio Lopez" -> { pos: 'QB', number: '3', name: 'Gio Lopez' }
export function playerLine(text) {
  const m = String(text || '').match(/^([A-Z/]{1,5})\s+#(\d{1,2})\s+(.+)$/);
  return m ? { pos: m[1], number: m[2], name: m[3].trim() } : { pos: null, number: null, name: String(text || '').trim() };
}
// Posted times are Central; December and January are standard time (UTC-6).
const centralIso = (date, time) => (date && time ? new Date(`${date}T${time}-06:00`).toISOString() : null);

// The service's reports -> [{ date, venue, report, postedAt, teams: [{ team, players: [{ pos, number, name, status }] }] }]
export function parseReports(data) {
  return Object.values(data || {}).filter(r => Array.isArray(r?.games)).map(r => ({
    date: r.footer?.date || null, venue: r.footer?.venueName || null, report: r.ReportType || null, postedAt: centralIso(r.publishDate, r.postedTime),
    teams: r.games.map(g => ({ team: g.teamName || g.teamDisplayName, players: (g.rows || []).filter(x => SHOWN.has(String(x.status || '').toLowerCase())).map(x => ({ ...playerLine(x.name), status: x.status })) }))
  })).filter(r => r.date && r.teams.length === 2);
}

// "Texas" / "Miami (FL)" against the board's "Texas Longhorns" / "Miami Hurricanes".
const sameTeam = (report, team) => {
  const r = norm(report);
  if (!r) return false;
  // The school name ("Texas") must equal the team's location, not just start it ("Texas Tech").
  if (team?.location) return norm(team.location) === r || norm(team.short) === r;
  return norm(team?.name) === r || norm(team?.name).startsWith(`${r} `);
};

// Attach each report to its game (same date, both teams). Returns Map(gameId -> availability).
export function matchReports(reports, games) {
  const out = new Map();
  for (const r of reports) {
    for (const g of games) {
      const day = new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(g.date || g.kickoff));
      if (day !== r.date) continue;
      const a = r.teams.find(t => sameTeam(t.team, g.away)), h = r.teams.find(t => sameTeam(t.team, g.home));
      if (a && h && a !== h) out.set(String(g.id), { report: r.report, postedAt: r.postedAt, away: a.players, home: h.players });
    }
  }
  return out;
}

export async function fetchAvailability(fetcher = fetch) {
  try {
    const r = await fetcher(SOURCE, { method: 'POST', headers: { 'Content-Type': 'application/json', Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, body: JSON.stringify({ conference: 'CFP', sport: 'Football' }), signal: AbortSignal.timeout(20000) });
    if (!r.ok) return { reports: [], note: `CFP availability answered ${r.status}` };
    const reports = parseReports(await r.json());
    return { reports, note: `${reports.length} CFP availability reports read` };
  } catch (error) { return { reports: [], note: `CFP availability unreadable: ${error.message}` }; }
}
