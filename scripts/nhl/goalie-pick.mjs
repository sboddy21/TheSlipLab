// Pure helper for the site's live NHL board (no file reads, so Vercel bundles stay small).
// The site's live board: reuse the goalies the last refresh published for today.
export function publishedGoalies(stored, date) {
  const byTeam = new Map();
  if (stored?.date !== date) return { byTeam, note: 'published board is from another day' };
  for (const game of stored.games || []) for (const side of ['away', 'home']) if (game.goalies?.[side]) byTeam.set(game[side].abbreviation, game.goalies[side]);
  return { byTeam, note: stored.goalieSource || null };
}
