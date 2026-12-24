// Soccer: expected goals for each side from the league table (goals scored and
// allowed per game, pulled toward the league average early in the season),
// a home-field bump, then Poisson chances for every score. Anytime goal scorer
// chances come from each player's share of his team's goals.
import { num, r3 } from '../world/common.mjs';

export const HOME_EDGE = 1.12;      // home sides score ~12% more
export const PRIOR_GAMES = 6;       // games of league-average form mixed in
export const MIN_PLAYER_GOALS = 2;

const stat = (entry, ...names) => { for (const n of names) { const s = (entry.stats || []).find(x => x.name === n || x.type === n); if (s && num(s.value) !== null) return num(s.value); } return null; };

// Team table from an ESPN standings payload: Map(teamId -> {name, gp, gf, ga}).
export function teamTable(payload) {
  const map = new Map();
  const groups = payload?.children?.length ? payload.children : [payload];
  for (const g of groups) for (const e of g?.standings?.entries || []) {
    const gp = stat(e, 'gamesPlayed'), gf = stat(e, 'pointsFor', 'goalsFor'), ga = stat(e, 'pointsAgainst', 'goalsAgainst');
    if (!e.team?.id || gp === null || gf === null || ga === null) continue;
    map.set(String(e.team.id), { name: e.team.displayName || e.team.name, gp, gf, ga });
  }
  return map;
}

export function leagueAverage(table) {
  let gp = 0, goals = 0;
  for (const t of table.values()) { gp += t.gp; goals += t.gf; }
  return gp ? goals / gp : 1.35; // goals per team per game
}

// Attack and defense ratings (1 = league average), shrunk toward 1.
export function rating(team, avg) {
  if (!team || !avg) return { attack: 1, defense: 1 };
  const w = team.gp / (team.gp + PRIOR_GAMES);
  return { attack: 1 + w * (team.gf / team.gp / avg - 1), defense: 1 + w * (team.ga / team.gp / avg - 1) };
}

export function expectedGoals(home, away, avg) {
  return { home: avg * home.attack * away.defense * HOME_EDGE, away: avg * away.attack * home.defense / HOME_EDGE };
}

const poisson = (k, l) => { let p = Math.exp(-l); for (let i = 1; i <= k; i++) p *= l / i; return p; };
export function outcome(lh, la, max = 10) {
  let home = 0, draw = 0, away = 0, over25 = 0, btts = 0, best = { p: 0, score: '0-0' };
  for (let h = 0; h <= max; h++) for (let a = 0; a <= max; a++) {
    const p = poisson(h, lh) * poisson(a, la);
    if (h > a) home += p; else if (h === a) draw += p; else away += p;
    if (h + a > 2.5) over25 += p;
    if (h > 0 && a > 0) btts += p;
    if (p > best.p) best = { p, score: `${h}-${a}` };
  }
  const t = home + draw + away;
  return { home: r3(home / t), draw: r3(draw / t), away: r3(away / t), over25: r3(over25), btts: r3(btts), likelyScore: best.score };
}

// Scorers from ESPN's league statistics (goalsLeaders): [{id, name, teamId, goals, matches}]
export function scorers(payload) {
  const list = (payload?.stats || []).find(s => s.name === 'goalsLeaders')?.leaders || [];
  return list.map(l => {
    const m = /Matches:\s*(\d+)/.exec(l.displayValue || '');
    return { id: String(l.athlete?.id || ''), name: l.athlete?.displayName || '', teamId: String(l.athlete?.team?.id || ''), goals: num(l.value) || 0, matches: m ? Number(m[1]) : null };
  }).filter(p => p.id && p.teamId && p.goals >= MIN_PLAYER_GOALS);
}

// Chance a player scores at least once tonight. Before lineups are out he's
// been in `matches` of his team's games, so that's the chance he plays, and
// when he plays he scores at his usual share of the team's goals. Once the
// lineup is posted (about an hour before kickoff): a starter plays, a sub
// comes on about half the time for about a third of the match, and a player
// not in the squad can't score.
export function scorerChance(player, team, teamExpected, role = null) {
  if (!team?.gf || !team.gp) return null;
  const played = Math.min(1, Math.max(0.2, (player.matches || team.gp) / team.gp));
  const perGame = teamExpected * (player.goals / team.gf) / played;
  if (role === 'out') return 0;
  if (role === 'starter') return r3(1 - Math.exp(-perGame));
  if (role === 'bench') return r3(0.5 * (1 - Math.exp(-perGame / 3)));
  return r3(played * (1 - Math.exp(-perGame)));
}

// ESPN has no reliable soccer injury list, so absences are worked out from
// appearances: each run we note each scorer's appearance count against his
// team's games played. A player whose count hasn't moved for his team's last
// MISSED_LIMIT games is treated as out (injured, suspended or dropped) until
// he plays again.
export const MISSED_LIMIT = 2;
export function trackAppearances(previous = {}, players, table) {
  const out = {};
  for (const p of players) {
    const gp = table.get(p.teamId)?.gp;
    if (gp === undefined || p.matches === null) continue;
    const seen = previous[p.id];
    if (!seen || seen.teamId !== p.teamId) out[p.id] = { teamId: p.teamId, matches: p.matches, playedThrough: gp };
    else if (p.matches > seen.matches) out[p.id] = { teamId: p.teamId, matches: p.matches, playedThrough: gp };
    else out[p.id] = { ...seen, matches: p.matches };
  }
  return out;
}
export const missedGames = (entry, table) => (entry ? Math.max(0, (table.get(entry.teamId)?.gp ?? entry.playedThrough) - entry.playedThrough) : 0);

// Lineup from an ESPN match summary, once posted: Map(playerId -> 'starter' | 'bench'), or null.
export function parseLineup(summary) {
  const map = new Map();
  for (const side of summary?.rosters || []) for (const x of side.roster || []) {
    const id = x.athlete?.id;
    if (id) map.set(String(id), x.starter ? 'starter' : 'bench');
  }
  return map.size >= 22 ? map : null;
}

// Matches from a soccer scoreboard payload.
export function parseMatches(payload, league) {
  return (payload?.events || []).map(ev => {
    const c = ev.competitions?.[0];
    const side = s => c?.competitors?.find(t => t.homeAway === s);
    const h = side('home'), a = side('away');
    if (!h?.team?.id || !a?.team?.id) return null;
    const status = ev.status?.type || c?.status?.type || {};
    const odds = c?.odds?.[0];
    const goals = (c?.details || []).filter(d => d.scoringPlay || /goal/i.test(d.type?.text || '')).filter(d => !d.ownGoal)
      .flatMap(d => (d.athletesInvolved || []).slice(0, 1).map(x => String(x.id)));
    return {
      id: String(ev.id), league, start: ev.date, state: status.state || 'pre', completed: status.completed === true, detail: status.shortDetail || '',
      home: { id: String(h.team.id), name: h.team.shortDisplayName || h.team.displayName, abbr: h.team.abbreviation, score: num(h.score) },
      away: { id: String(a.team.id), name: a.team.shortDisplayName || a.team.displayName, abbr: a.team.abbreviation, score: num(a.score) },
      line: odds ? { provider: odds.provider?.displayName || 'Sportsbook', home: num(odds.moneyline?.home?.close?.odds) ?? num(odds.homeTeamOdds?.moneyLine), away: num(odds.moneyline?.away?.close?.odds) ?? num(odds.awayTeamOdds?.moneyLine), draw: num(odds.drawOdds?.moneyLine), total: num(odds.overUnder) } : null,
      scorers: goals
    };
  }).filter(Boolean);
}
