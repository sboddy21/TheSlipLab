// NFL game projections (Dec 27 2026): a projected score for every game, so
// the Games tab can show the model's winner, spread and total next to ESPN's
// line (game lines come from ESPN), plus an honest record of how the model
// did this season. Same opponent-adjusted ridge ratings as college football
// (scripts/cfb/ratings.mjs): points = league average + a team's offense - the
// opponent's defense, +/- half the home edge, recent games weighted more.
// Pure functions; build_nfl_page.mjs calls them.
import { fitRatings, predictRatings, dayCutoff } from '../cfb/ratings.mjs';

// Settings chosen before looking at results (no tuning on this season):
// one season of games, a 90-day half-life, full trust after 3 games, a home
// edge that starts at 1.8 points and is learned from the games.
export const NFL_CONFIG = Object.freeze({ ridge: 5, halfLifeDays: 90, windowDays: 300, minGames: 3, homePrior: 1.8, homeRidge: 20 });
// NFL final margins miss a good projection by about 13.5 points (standard
// deviation); used to turn a projected margin into a win chance.
export const MARGIN_SD = 13.5;
const round1 = v => (Number.isFinite(v) ? Math.round(v * 10) / 10 : null);
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const normalCdf = z => {
  const x = Math.abs(z), t = 1 / (1 + 0.2316419 * x);
  const tail = 0.3989422804014327 * Math.exp(-x * x / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z < 0 ? tail : 1 - tail;
};
export const homeWinChance = margin => (Number.isFinite(margin) ? normalCdf(margin / MARGIN_SD) : null);

// ESPN's line for a game. "details" reads like "KC -3.5" (or "EVEN"); turned
// into the home team's spread (negative = home favored).
export function espnOdds(oddsList, homeAbbr, awayAbbr) {
  const odds = (oddsList || [])[0];
  if (!odds) return null;
  let homeSpread = null;
  const details = String(odds.details || '').trim();
  const match = details.match(/^([A-Z]{2,4})\s+([+-]?\d+(?:\.\d+)?)$/);
  if (/^(EVEN|PK|PICK)/i.test(details)) homeSpread = 0;
  else if (match && (match[1] === homeAbbr || match[1] === awayAbbr)) homeSpread = match[1] === homeAbbr ? Number(match[2]) : -Number(match[2]);
  else if (num(odds.spread) !== null) homeSpread = Number(odds.spread);
  const ml = side => num(odds[`${side}TeamOdds`]?.moneyLine) ?? num(String(odds.moneyline?.[side]?.close?.odds ?? odds.moneyline?.[side]?.open?.odds ?? '').replace(/^EVEN$/i, '100'));
  const total = num(odds.overUnder);
  if (homeSpread === null && total === null) return null;
  return { homeSpread, total, homeMoneyline: ml('home'), awayMoneyline: ml('away'), provider: odds.provider?.name || 'ESPN' };
}

// Schedule games (nfl_schedule.json) in the shape the ratings use.
export function ratingGames(schedule) {
  return (schedule?.games || []).filter(g => Number(g.seasonType) === 2 && g.homeTeam?.abbreviation && g.awayTeam?.abbreviation).map(g => ({
    id: String(g.gameId), date: g.kickoffUTC, week: Number(g.week), neutral: Boolean(g.neutralSite),
    completed: Boolean(g.completed) && num(g.homeScore) !== null && num(g.awayScore) !== null,
    home: { id: g.homeTeam.abbreviation, score: num(g.homeScore) }, away: { id: g.awayTeam.abbreviation, score: num(g.awayScore) },
    market: g.odds || null
  }));
}

// Projection for one game from the games completed before `cutoff`.
export function project(game, fit) {
  if (!fit) return null;
  const p = predictRatings({ ...game, date: fit.cutoff }, fit);
  if (!p) return null;
  const side = s => ({ offense: round1(s.offense), defense: round1(s.defense), games: s.games ?? null });
  return { homeScore: round1(p.homeScore), awayScore: round1(p.awayScore), margin: round1(p.margin), total: round1(p.total),
    homeWinChance: round1(homeWinChance(p.margin) * 1000) / 1000, limited: p.dataQuality !== 'full', ratings: { home: side(p.home), away: side(p.away) } };
}
export const fitBefore = (games, cutoff) => fitRatings(games, cutoff, NFL_CONFIG);

// Walk-forward test on this season: each week from week 4 on is projected
// using only games played before that week, then checked against the final
// score and, where ESPN kept the line, against the spread and total.
export function walkForward(games, { fromWeek = 4 } = {}) {
  const rows = [];
  const weeks = [...new Set(games.filter(g => g.completed && g.week >= fromWeek).map(g => g.week))].sort((a, b) => a - b);
  for (const week of weeks) {
    const target = games.filter(g => g.week === week && g.completed);
    const fit = fitBefore(games, dayCutoff(Math.min(...target.map(g => Date.parse(g.date)))));
    for (const g of target) {
      const p = project(g, fit);
      if (!p) continue;
      rows.push({ week, predictedMargin: p.margin, predictedTotal: p.total, actualMargin: g.home.score - g.away.score, actualTotal: g.home.score + g.away.score, market: g.market });
    }
  }
  return rows;
}

// The model's side against the line: wins and losses (pushes left out).
export function sideRecord(rows, kind) {
  let wins = 0, losses = 0;
  for (const r of rows) {
    const line = kind === 'spread' ? num(r.market?.homeSpread) : num(r.market?.total);
    if (line === null) continue;
    const gap = kind === 'spread' ? r.predictedMargin + line : r.predictedTotal - line;
    const actual = kind === 'spread' ? r.actualMargin + line : r.actualTotal - line;
    if (!gap || !actual) continue;
    if (Math.sign(gap) === Math.sign(actual)) wins++; else losses++;
  }
  return wins + losses ? { wins, losses, rate: round1(wins / (wins + losses) * 100) } : null;
}

export function testSummary(rows, season) {
  const decided = rows.filter(r => r.actualMargin !== 0);
  if (!decided.length) return null;
  const modelRight = decided.filter(r => (r.predictedMargin > 0) === (r.actualMargin > 0)).length;
  const lined = decided.filter(r => num(r.market?.homeSpread) !== null && r.market.homeSpread !== 0);
  const lineRight = lined.filter(r => (r.market.homeSpread < 0) === (r.actualMargin > 0)).length;
  const marginMiss = decided.reduce((s, r) => s + Math.abs(r.predictedMargin - r.actualMargin), 0) / decided.length;
  const out = { season, games: decided.length, modelWinnerRate: round1(modelRight / decided.length * 100), typicalMarginMiss: round1(marginMiss) };
  if (lined.length >= 20) out.lineWinnerRate = round1(lineRight / lined.length * 100);
  const spread = sideRecord(rows, 'spread'), total = sideRecord(rows, 'total');
  if (spread && spread.wins + spread.losses >= 20) out.spread = spread;
  if (total && total.wins + total.losses >= 20) out.total = total;
  return out;
}

// Everything the page needs for this week's games, keyed by game id, and the test.
export function gameProjections(schedule, weekGameIds, now = Date.now(), { history = null, injuries = null } = {}) {
  const games = ratingGames(schedule);
  const fit = fitBefore(games, now + 86_400_000); // every game finished before now
  const qbs = usualQbs(history, now);
  const out = new Map();
  for (const g of games) {
    if (!weekGameIds.has(g.id)) continue;
    const projection = g.completed ? null : withQbs(project(g, fit), qbReport(g.home.id, qbs, injuries), qbReport(g.away.id, qbs, injuries));
    out.set(g.id, { projection, line: g.market });
  }
  return { byId: out, test: testSummary(walkForward(games), schedule?.season ?? null), homeEdge: fit ? round1(fit.homeAdvantage) : null };
}

// ---------------------------------------------------------------- starting QB
// Jan 1 2027. When a team's usual QB is ruled out (injury report: Out,
// Doubtful or injured reserve), the projection drops. Measured on this season:
// in 54 team-games started by a backup QB (weeks 4-17), teams finished 3.9
// points worse than this model projected, and those games totaled about 3
// fewer points than the others (relative to the projection). Used slightly
// rounded down for the small sample: 3.5 points off the margin, 2.5 off the
// total, per team starting a backup.
export const QB_OUT = { margin: 3.5, total: 2.5 };
const OUT_STATUSES = /^(out|doubtful|injured reserve|ir|pup|suspended|did not participate - out)/i;

// The team's usual QB: most starts (most passes thrown) in its last 6 games.
export function usualQbs(history, beforeDate = Infinity) {
  const games = (history?.games || []).filter(g => Date.parse(g.gameDate) < beforeDate).sort((a, b) => Date.parse(b.gameDate) - Date.parse(a.gameDate));
  const teams = new Map();
  for (const g of games) {
    const byTeam = new Map();
    for (const p of g.players || []) if (p.passAttempts > (byTeam.get(p.team)?.passAttempts || 0)) byTeam.set(p.team, p);
    for (const [team, p] of byTeam) {
      const t = teams.get(team) || teams.set(team, { games: 0, starts: new Map(), names: new Map() }).get(team);
      if (t.games >= 6) continue;
      t.games++; t.starts.set(p.playerId, (t.starts.get(p.playerId) || 0) + 1); t.names.set(p.playerId, p.name);
    }
  }
  const out = new Map();
  for (const [team, t] of teams) {
    const ranked = [...t.starts].sort((a, b) => b[1] - a[1]);
    out.set(team, { id: ranked[0][0], name: t.names.get(ranked[0][0]), starts: ranked[0][1], of: t.games, next: ranked[1] ? { id: ranked[1][0], name: t.names.get(ranked[1][0]) } : null });
  }
  return out;
}

// { name, status, out, next } for the team's usual QB, or null when he isn't listed.
export function qbReport(team, qbs, injuries) {
  const qb = qbs.get(team);
  if (!qb) return null;
  const entry = (injuries?.injuries || []).find(i => String(i.playerId) === String(qb.id) || (i.team === team && i.playerName === qb.name));
  if (!entry) return null;
  return { name: qb.name, status: entry.status, detail: [entry.type, entry.detail].filter(Boolean).join(' · ') || null, out: OUT_STATUSES.test(String(entry.status || '')), next: qb.next?.name || null };
}

// The projection with any ruled-out QB taken off.
export function withQbs(projection, home, away) {
  if (!projection) return projection;
  const h = home?.out ? 1 : 0, a = away?.out ? 1 : 0;
  if (!h && !a) return { ...projection, qbs: home || away ? { home: home || null, away: away || null } : undefined };
  const margin = projection.margin - QB_OUT.margin * h + QB_OUT.margin * a, total = projection.total - QB_OUT.total * (h + a);
  return { ...projection, margin: round1(margin), total: round1(total), homeScore: round1((total + margin) / 2), awayScore: round1((total - margin) / 2),
    homeWinChance: round1(homeWinChance(margin) * 1000) / 1000, qbs: { home: home || null, away: away || null }, beforeQbs: { margin: projection.margin, total: projection.total } };
}
