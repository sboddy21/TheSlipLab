// Builds website/data/cfb_page.json (the one small file the college football
// page reads) and keeps website/data/cfb_picks.json, the record of winner picks
// saved before kickoff and graded from final scores.
// Runs after scripts/cfb/refresh.mjs.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { farFromLine } from '../../website/lib/model-line.mjs';
import { fetchAvailability, matchReports } from './availability.mjs';

// Turning a projected margin into a win chance: in the 2025 walk-forward test
// (814 games) actual margins missed the projection by 16 points (standard
// deviation), and win chances built with that spread matched how often
// favorites won within about two points in every 10% band.
export const MARGIN_SD = 16;
const normalCdf = z => {
  const x = Math.abs(z), t = 1 / (1 + 0.2316419 * x);
  const tail = 0.3989422804014327 * Math.exp(-x * x / 2) * t * (0.31938153 + t * (-0.356563782 + t * (1.781477937 + t * (-1.821255978 + t * 1.330274429))));
  return z < 0 ? tail : 1 - tail;
};
export const homeWinChance = margin => (Number.isFinite(margin) ? normalCdf(margin / MARGIN_SD) : null);
const round1 = value => (Number.isFinite(value) ? Math.round(value * 10) / 10 : null);
const realTeam = team => team && Number(team.id) > 0 && team.name !== 'TBD';

// First pregame projection of each game is frozen; later refreshes never change it.
export function updatePicks(previous, boardGames, historyGames, now = Date.now()) {
  const picks = new Map((previous?.picks || []).map(pick => [pick.gameId, pick]));
  for (const game of boardGames || []) {
    const margin = game.projection?.margin;
    if (picks.has(String(game.id)) || game.state !== 'pre' || !(Date.parse(game.date) > now) || !Number.isFinite(margin) || !realTeam(game.home) || !realTeam(game.away)) continue;
    const home = homeWinChance(margin);
    const side = home >= 0.5 ? 'home' : 'away';
    picks.set(String(game.id), {
      gameId: String(game.id), kickoff: game.date, home: game.home.name, away: game.away.name, side,
      selection: game[side].name, probability: side === 'home' ? home : 1 - home, margin, model: game.projection.model,
      publishedAt: new Date(now).toISOString(), result: 'pending',
      // Far from the betting line when saved: counted apart from the record (Dec 30 2026).
      ...(farFromLine(margin, game.market?.homeSpread) ? { flagged: true, homeSpread: game.market.homeSpread } : {})
    });
  }
  const finals = new Map((historyGames || []).concat(boardGames || []).filter(game => game.completed).map(game => [String(game.id), game]));
  for (const [id, pick] of picks) {
    if (pick.result !== 'pending') continue;
    const final = finals.get(id);
    if (final && Number.isFinite(final.home?.score) && Number.isFinite(final.away?.score)) {
      const margin = final.home.score - final.away.score;
      picks.set(id, { ...pick, homeScore: final.home.score, awayScore: final.away.score, result: margin === 0 ? 'push' : (margin > 0) === (pick.side === 'home') ? 'win' : 'loss' });
    } else if (Date.parse(pick.kickoff) + 7 * 86400_000 < now) {
      picks.set(id, { ...pick, result: 'void', voidReason: 'no_final_score' });
    }
  }
  return { schemaVersion: 1, sport: 'NCAAF', generatedAt: new Date(now).toISOString(), picks: [...picks.values()].sort((a, b) => b.kickoff.localeCompare(a.kickoff)) };
}

// The model's side against the closing spread and total in the 2025 test
// (Dec 26 2026). Shown next to the model's own spread and total so members can
// judge them; the frozen 2024 calibration found the model's spread gaps didn't
// predict covers, so no cover chance is shown.
export function sideRecord(rows, kind) {
  let wins = 0, losses = 0;
  for (const r of rows || []) {
    const line = kind === 'spread' ? Number(r.market?.homeSpread) : Number(r.market?.total);
    if (!Number.isFinite(line) || r.market?.[kind === 'spread' ? 'homeSpread' : 'total'] == null) continue;
    const gap = kind === 'spread' ? r.predictedMargin + line : r.predictedTotal - line;
    const actual = kind === 'spread' ? r.actualMargin + line : r.actualTotal - line;
    if (!Number.isFinite(gap) || !Number.isFinite(actual) || gap === 0 || actual === 0) continue;
    if (Math.sign(gap) === Math.sign(actual)) wins++; else losses++;
  }
  return wins + losses ? { wins, losses, rate: round1(wins / (wins + losses) * 100) } : null;
}

// The 2025 walk-forward test: how often the model and the closing line picked the winner.
export function backtestSummary(rows) {
  const decided = (rows || []).filter(row => row.actualMargin !== 0 && Number.isFinite(row.predictedMargin) && Number(row.market?.homeSpread));
  if (!decided.length) return null;
  const model = decided.filter(row => (row.predictedMargin > 0) === (row.actualMargin > 0)).length;
  const line = decided.filter(row => (row.market.homeSpread < 0) === (row.actualMargin > 0)).length;
  const out = { season: decided[0].season, games: decided.length, modelWinnerRate: round1(model / decided.length * 100), lineWinnerRate: round1(line / decided.length * 100) };
  const spread = sideRecord(rows, 'spread'), total = sideRecord(rows, 'total');
  return { ...out, ...(spread ? { spread } : {}), ...(total ? { total } : {}) };
}

export function buildCfbPage({ board, picks, backtest, availability = new Map(), now = Date.now() }) {
  const decided = (picks?.picks || []).filter(pick => pick.result === 'win' || pick.result === 'loss');
  const graded = decided.filter(pick => !pick.flagged), flagged = decided.filter(pick => pick.flagged);
  const wins = graded.filter(pick => pick.result === 'win').length;
  return {
    schemaVersion: 1, sport: 'NCAAF', season: board.season, weekStart: board.weekStart, weekEnd: board.weekEnd,
    generatedAt: new Date(now).toISOString(), boardGeneratedAt: board.generatedAt,
    games: (board.games || []).filter(game => realTeam(game.home) && realTeam(game.away)).map(game => {
      const team = side => ({ name: game[side].name, short: game[side].short, rank: game[side].rank ?? null, record: game[side].record || '', score: Number.isFinite(game[side].score) ? game[side].score : null });
      const p = game.projection;
      const home = p ? homeWinChance(p.margin) : null;
      const market = game.market;
      return {
        id: String(game.id), kickoff: game.date, state: game.state, status: game.status, completed: Boolean(game.completed),
        neutral: Boolean(game.neutral), venue: game.venue || '', broadcast: game.broadcast || '',
        away: team('away'), home: team('home'),
        projection: p ? { homeScore: round1(p.homeScore), awayScore: round1(p.awayScore), margin: round1(p.margin), total: round1(p.total), homeWinChance: home, limited: p.dataQuality !== 'full',
          ratings: p.home && p.away ? { home: { offense: round1(p.home.offense), defense: round1(p.home.defense), games: p.home.games ?? null }, away: { offense: round1(p.away.offense), defense: round1(p.away.defense), games: p.away.games ?? null } } : null } : null,
        ...(availability.get(String(game.id)) ? { availability: availability.get(String(game.id)) } : {}),
        line: market && (Number.isFinite(market.homeSpread) || Number.isFinite(market.total))
          ? { homeSpread: market.homeSpread ?? null, total: market.total ?? null, source: market.source || market.provider || '', lineSeenAt: game.oddsRetrievedAt || null } : null
      };
    }),
    record: { graded: graded.length, wins, losses: graded.length - wins, pending: (picks?.picks || []).filter(pick => pick.result === 'pending').length,
      ...(flagged.length ? { flagged: { wins: flagged.filter(pick => pick.result === 'win').length, losses: flagged.filter(pick => pick.result === 'loss').length } } : {}) },
    test: backtestSummary(backtest?.rows)
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (url, fallback) => { try { return JSON.parse(await fs.readFile(url, 'utf8')); } catch { return fallback; } };
  const board = await read(new URL('cfb_board.json', data), null);
  if (!board?.games) { console.log('College football page: no board, skipped'); process.exit(0); }
  const history = await read(new URL('../../data/cfb/live-history.json', import.meta.url), { games: [] });
  const picks = updatePicks(await read(new URL('cfb_picks.json', data), null), board.games, history.games);
  const found = await fetchAvailability();
  const availability = matchReports(found.reports, board.games);
  console.log(`College football availability: ${found.note}, ${availability.size} matched to games`);
  const page = buildCfbPage({ board, picks, backtest: await read(new URL('cfb_backtest_predictions.json', data), null), availability });
  for (const [file, payload] of [['cfb_picks.json', picks], ['cfb_page.json', page]]) {
    const target = new URL(file, data);
    await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(payload)}\n`);
    await fs.rename(new URL(`${target.href}.tmp`), target);
  }
  console.log(`College football page: ${page.games.length} games; record ${page.record.wins}-${page.record.losses}, ${page.record.pending} pending`);
}
