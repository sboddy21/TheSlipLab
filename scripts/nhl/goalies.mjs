// Tonight's NHL goalies for the board refresh (Jan 1 2027): Daily Faceoff's
// confirmed or likely starter where it names one, our rotation guess
// otherwise, rated from data/nhl/games.json. Used by scripts/nhl/refresh.mjs
// only (the site's live board reuses what the refresh published).
import fs from 'node:fs';
import { goalieBook, tonightsGoalie } from './goalie-model.mjs';
import { fetchStartingGoalies } from './goalie-source.mjs';

export function loadGoalieGames() {
  try { return Object.values(JSON.parse(fs.readFileSync(new URL('../../data/nhl/games.json', import.meta.url), 'utf8')).games || {}); } catch { return []; }
}

export function pickGoalies({ date, fetcher = fetch, goalieGames = loadGoalieGames(), source = fetchStartingGoalies }) {
  return async games => {
    if (!goalieGames.length) return { byTeam: new Map(), note: 'no goalie history yet' };
    const found = await source(date, games, fetcher);
    const book = goalieBook(goalieGames, date), byTeam = new Map();
    for (const team of games.flatMap(g => [g.away.abbreviation, g.home.abbreviation])) {
      const g = tonightsGoalie(book, goalieGames, team, date, found.goalies.get(team) || null);
      if (g) byTeam.set(team, g);
    }
    return { byTeam, note: found.note };
  };
}
