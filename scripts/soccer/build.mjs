// Builds website/data/soccer_board.json: upcoming Premier League and Champions
// League (and MLS, in season) matches with win / draw / loss chances, a likely
// score and anytime goal scorer chances (scripts/soccer/model.mjs), locked at
// kickoff and graded from the final score and scorers.
import { SITE, CORE, easternDate, getJson, readJson, record, writeJson, ymd } from '../world/common.mjs';
import { MISSED_LIMIT, expectedGoals, leagueAverage, missedGames, outcome, parseLineup, parseMatches, rating, scorerChance, scorers, teamTable, trackAppearances } from './model.mjs';
import { pathToFileURL } from 'node:url';

const FILE = new URL('../../website/data/soccer_board.json', import.meta.url);
const DAY = 864e5;
export const LEAGUES = [
  { slug: 'eng.1', name: 'Premier League' },
  { slug: 'uefa.champions', name: 'Champions League' },
  { slug: 'usa.1', name: 'MLS' }
];
const SCORERS_PER_SIDE = 3, KEEP_DAYS = 120;

export function projectMatch(m, ctx) {
  const avg = leagueAverage(ctx.table);
  const home = ctx.table.get(m.home.id), away = ctx.table.get(m.away.id);
  if (!home || !away) return null;
  const xg = expectedGoals(rating(home, avg), rating(away, avg), avg);
  const chances = outcome(xg.home, xg.away);
  const lineup = ctx.lineups?.get(m.id) || null;
  const out = [];
  const scorerRows = side => ctx.scorers.filter(p => p.teamId === m[side].id).map(p => {
    const missed = missedGames(ctx.appearances?.[p.id], ctx.table);
    const role = lineup ? (lineup.get(p.id) || 'out') : missed >= MISSED_LIMIT ? 'out' : null;
    const row = { id: p.id, name: p.name, team: m[side].abbr, goals: p.goals, role, missed, chance: scorerChance(p, side === 'home' ? home : away, xg[side], role) };
    if (role === 'out') out.push({ name: p.name, team: m[side].abbr, why: lineup ? 'not in the squad' : `missed his team's last ${missed} matches` });
    return row;
  }).filter(p => p.chance !== null && p.role !== 'out').sort((a, b) => b.chance - a.chance).slice(0, SCORERS_PER_SIDE);
  const scorersList = [...scorerRows('home'), ...scorerRows('away')].sort((a, b) => b.chance - a.chance);
  return { ...m, xg: { home: Math.round(xg.home * 100) / 100, away: Math.round(xg.away * 100) / 100 }, chances, lineupPosted: Boolean(lineup), scorers: scorersList, out };
}

const resultPick = m => {
  const best = ['home', 'draw', 'away'].sort((a, b) => m.chances[b] - m.chances[a])[0];
  return { market: 'result', side: best, label: best === 'draw' ? 'Draw' : `${m[best].name} win`, chance: m.chances[best] };
};

export function gradeMatchPick(p, m) {
  if (!m.completed) return null;
  if (p.market === 'result') {
    const side = m.home.score > m.away.score ? 'home' : m.home.score < m.away.score ? 'away' : 'draw';
    return side === p.side;
  }
  if (p.market === 'scorer') {
    const teamGoals = p.teamSide === 'home' ? m.home.score : m.away.score;
    if (m.scorers.includes(p.id)) return true;
    if (teamGoals === 0) return false;
    return m.scorers.length ? false : 'void'; // goals but no scorer list: can't tell
  }
  return null;
}

export function buildBoard({ now = Date.now(), previous = {}, leagues }) {
  const matches = [];
  for (const L of leagues) {
    for (const m of L.matches) {
      if (Math.abs(Date.parse(m.start) - now) > 3 * DAY) continue;
      const projected = projectMatch(m, L);
      if (projected) matches.push({ ...projected, leagueName: L.name });
    }
  }
  matches.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
  const archive = new Map((previous.archive || []).map(r => [r.id, r]));
  for (const m of matches) {
    // Kept up to date until kickoff, so the locked picks use the posted lineup.
    if (m.state !== 'pre' || Date.parse(m.start) <= now || archive.get(m.id)?.gradedAt) continue;
    const picks = [resultPick(m), ...m.scorers.filter(s => s.chance >= 0.25).slice(0, 2).map(s => ({ market: 'scorer', id: s.id, label: `${s.name} to score`, chance: s.chance, teamSide: s.team === m.home.abbr ? 'home' : 'away' }))];
    archive.set(m.id, { id: m.id, league: m.leagueName, start: m.start, date: easternDate(Date.parse(m.start)), match: `${m.home.name} vs ${m.away.name}`, picks: picks.map(p => ({ ...p, hit: null })) });
  }
  const all = new Map(leagues.flatMap(L => L.matches).map(m => [m.id, m]));
  for (const row of archive.values()) {
    if (row.gradedAt) continue;
    const m = all.get(row.id);
    if (m?.completed) {
      row.picks = row.picks.map(p => ({ ...p, hit: gradeMatchPick(p, m) ?? 'void' }));
      row.final = `${m.home.score}-${m.away.score}`;
      row.gradedAt = new Date(now).toISOString();
    } else if (now - Date.parse(row.start) > 4 * DAY) { row.picks = row.picks.map(p => ({ ...p, hit: 'void' })); row.gradedAt = new Date(now).toISOString(); }
  }
  const kept = [...archive.values()].filter(r => now - Date.parse(r.start) < KEEP_DAYS * DAY).sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const picks = kept.flatMap(r => r.picks);
  return {
    schemaVersion: 1, sport: 'SOCCER', generatedAt: new Date(now).toISOString(), date: easternDate(now),
    model: { version: 'soccer-poisson-2', leagues: leagues.map(L => ({ name: L.name, teams: L.table.size, scorers: L.scorers.length })) },
    appearances: Object.fromEntries(leagues.map(L => [L.slug, L.appearances || {}])),
    matches, record: { all: record(picks), result: record(picks.filter(p => p.market === 'result')), scorer: record(picks.filter(p => p.market === 'scorer')) }, archive: kept
  };
}

async function main() {
  const now = Date.now();
  const previous = readJson(FILE, {});
  const leagues = [];
  for (const L of LEAGUES) {
    const safe = p => p.catch(() => null);
    const days = [-1, 0, 1, 2].map(d => ymd(now + d * DAY));
    const [standings, stats, ...boards] = await Promise.all([
      safe(getJson(`${CORE}/soccer/${L.slug}/standings`)), safe(getJson(`${SITE}/soccer/${L.slug}/statistics`)),
      safe(getJson(`${SITE}/soccer/${L.slug}/scoreboard`)), ...days.map(d => safe(getJson(`${SITE}/soccer/${L.slug}/scoreboard?dates=${d}`)))
    ]);
    const byId = new Map();
    for (const b of boards) for (const m of parseMatches(b, L.slug)) if (!byId.has(m.id) || m.completed) byId.set(m.id, m);
    // Grade older archived matches too (re-read their day's scoreboard).
    for (const row of previous.archive || []) {
      if (row.gradedAt || byId.has(row.id) || row.league !== L.name || Date.parse(row.start) > now) continue;
      const b = await safe(getJson(`${SITE}/soccer/${L.slug}/scoreboard?dates=${ymd(Date.parse(row.start))}`));
      for (const m of parseMatches(b, L.slug)) if (!byId.has(m.id)) byId.set(m.id, m);
    }
    const table = teamTable(standings);
    const leagueScorers = scorers(stats);
    const appearances = trackAppearances(previous.appearances?.[L.slug] || {}, leagueScorers, table);
    // Lineups for matches starting within the next 2 hours (or under way).
    const lineups = new Map();
    for (const m of byId.values()) {
      const t = Date.parse(m.start);
      if (t - now > 2 * 3600e3 || now - t > 3 * 3600e3 || m.completed) continue;
      const lineup = parseLineup(await safe(getJson(`${SITE}/soccer/${L.slug}/summary?event=${m.id}`)));
      if (lineup) lineups.set(m.id, lineup);
    }
    if (!table.size && standings) {
      const first = (standings.children?.[0] || standings).standings?.entries?.[0];
      console.warn(`${L.name}: no team table; stat names seen: ${(first?.stats || []).map(x => x.name || x.type).join(', ')}`);
    }
    leagues.push({ ...L, table, scorers: leagueScorers, appearances, lineups, matches: [...byId.values()] });
  }
  const board = buildBoard({ now, previous, leagues });
  writeJson(FILE, board);
  const outCount = board.matches.reduce((n, m) => n + (m.out?.length || 0), 0);
  console.log(`SOCCER: ${outCount} scorers left out (missed recent matches or not in the squad); ${board.matches.filter(m => m.lineupPosted).length} lineups posted`);
  console.log(`SOCCER: ${board.model.leagues.map(l => `${l.name} ${l.teams} teams/${l.scorers} scorers`).join(', ')}; ${board.matches.length} matches near today; record ${board.record.all.hits}/${board.record.all.graded}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error); process.exitCode = 1; });
