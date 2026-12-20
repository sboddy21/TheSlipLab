// Public home-page preview: tonight's single strongest college basketball pick
// and the season's graded record. Everything else on the board stays
// members-only; this returns only the fields the home page shows.
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';

const MAX_BOARD_AGE_MS = 90 * 60 * 1000;
const easternDate = now => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(now));
const name = team => String(team?.shortName || team?.name || '').slice(0, 60);

export function topPick(board, now) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now)) return null;
  const age = now - Date.parse(board.generatedAt);
  if (!(age >= 0 && age <= MAX_BOARD_AGE_MS)) return null; // stale or unverifiable: show nothing
  const candidates = (board.games || []).filter(game => {
    const p = game.prediction;
    return game.state === 'pre' && Date.parse(game.kickoff) > now && p?.eligible
      && Number.isFinite(p.probability) && p.probability > 0.5 && p.probability < 1 && game[p.side];
  });
  if (!candidates.length) return null;
  const best = candidates.reduce((a, b) => (b.prediction.probability > a.prediction.probability ? b : a));
  const rank = team => (Number.isInteger(team?.rank) && team.rank <= 25 ? team.rank : null);
  return {
    sport: 'NCAAM',
    away: name(best.away), awayRank: rank(best.away),
    home: name(best.home), homeRank: rank(best.home),
    kickoff: best.kickoff,
    selection: name(best[best.prediction.side]),
    probability: Math.round(best.prediction.probability * 100),
    boardUpdatedAt: board.generatedAt
  };
}

export function seasonRecord(picks) {
  const graded = (picks?.picks || []).filter(pick => pick.result === 'win' || pick.result === 'loss');
  if (graded.length < 30) return null;
  const wins = graded.filter(pick => pick.result === 'win').length;
  return {
    sport: 'NCAAM', wins, losses: graded.length - wins, graded: graded.length,
    accuracy: Math.round((wins / graded.length) * 1000) / 10,
    through: graded.map(pick => easternDate(Date.parse(pick.kickoff))).sort().at(-1)
  };
}

export function createHomePreviewHandler({ readerFactory = createReleaseBackedPublishedDataReader, now = () => Date.now() } = {}) {
  return async function handler(request, response) {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      response.setHeader('Allow', 'GET, HEAD');
      return response.status(405).json({ error: 'Method not allowed' });
    }
    const read = readerFactory();
    const time = now();
    const [board, picks] = await Promise.all([
      read('ncaam_board.json').catch(() => null),
      read('ncaam_picks.json').catch(() => null)
    ]);
    // Short shared cache: one pick for everyone, refreshed every couple of minutes.
    response.setHeader('Cache-Control', 'public, s-maxage=120, stale-while-revalidate=300');
    response.setHeader('Content-Type', 'application/json; charset=utf-8');
    return response.status(200).json({ generatedAt: new Date(time).toISOString(), topPick: topPick(board, time), record: seasonRecord(picks) });
  };
}

export default createHomePreviewHandler();
