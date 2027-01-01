// Is an NBA game tipping off soon enough to re-check lineups? (Jan 1 2027)
// Prints run=true when a game that hasn't started tips within the next 40
// minutes and its first-basket sheet isn't on confirmed lineups yet. Used by
// .github/workflows/nba-lineups.yml to skip the rebuild the rest of the time.
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';

const read = file => { try { return JSON.parse(fs.readFileSync(new URL(`../../website/data/${file}`, import.meta.url), 'utf8')); } catch { return null; } };
export function lineupWindow(slate, sheet, now = Date.now(), minutes = 40) {
  const confirmed = new Set((sheet?.date === slate?.date ? sheet.games || [] : []).filter(g => g.lineupStatus === 'CONFIRMED').map(g => String(g.gameId)));
  return (slate?.games || []).filter(g => { const until = Date.parse(g.gameTimeUTC) - now; return until > 0 && until <= minutes * 60_000 && !confirmed.has(String(g.gameId)); })
    .map(g => `${g.awayTeam?.abbreviation || '?'} @ ${g.homeTeam?.abbreviation || '?'}`);
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const due = lineupWindow(read('nba_games_today.json'), read('nba_first_basket.json'));
  console.log(due.length ? `Lineups to check: ${due.join(', ')}` : 'No game tipping in the next 40 minutes without confirmed lineups');
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `run=${due.length ? 'true' : 'false'}\n`);
}
