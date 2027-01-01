// Live NBA first baskets (Dec 30 2026), the NBA version of Live TDs: the first
// made field goal of each game from ESPN's live play-by-play, with the chance
// our first-basket sheet gave the scorer before tip-off. Owner only (see
// website/api/nba-first-baskets.mjs). "First basket" here is the first made field goal,
// the same thing the model predicts (free throws don't count, as at BetMGM).
// The page script loads this file in the browser too, so it imports only other
// browser-safe files. Team colors come in from the API (colorFor).
import { priceFor } from './nba-first-basket-record.mjs';

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z]/g, '');
export const ON_BOARD_RANK = 3;   // the sheet shows each game's top 3
const ORD = ['1st', '2nd', '3rd', '4th'];
const periodText = n => (n > 4 ? (n === 5 ? 'OT' : `${n - 4}OT`) : `${ORD[n - 1]} Q`);

export function scoreboardGames(scoreboard) {
  return (scoreboard?.events || []).map(e => {
    const c = e.competitions?.[0] || {};
    const side = ha => c.competitors?.find(x => x.homeAway === ha) || {};
    const home = side('home'), away = side('away');
    return { gameId: String(e.id), start: e.date, state: e.status?.type?.state || c.status?.type?.state || 'pre', status: e.status?.type?.shortDetail || '',
      home: home.team?.abbreviation || '', away: away.team?.abbreviation || '', homeId: String(home.team?.id || home.id || ''), awayId: String(away.team?.id || away.id || ''),
      homeScore: Number(home.score) || 0, awayScore: Number(away.score) || 0 };
  }).filter(g => g.home && g.away);
}

const made = p => p?.shootingPlay && p?.scoringPlay && (Number(p.scoreValue) >= 2 || (p.scoreValue == null && Number(p.pointsAttempted) >= 2));

// The first made field goal in a game's play-by-play, or null if none yet.
export function firstBasket(summary, game) {
  const plays = summary?.plays || [];
  const first = plays.find(p => (p.period?.number ?? 1) === 1 && made(p));
  if (!first) return null;
  const names = new Map();
  for (const t of summary?.boxscore?.players || []) for (const s of t.statistics || []) for (const a of s.athletes || []) names.set(String(a.athlete?.id), a.athlete?.displayName);
  const id = String(first.participants?.[0]?.athlete?.id || '');
  const text = String(first.text || '');
  const name = names.get(id) || (text.match(/^(.+?) makes /) || [])[1] || 'Unknown';
  const teamId = String(first.team?.id || '');
  const team = teamId === game.homeId ? game.home : teamId === game.awayId ? game.away : '';
  const jump = plays.find(p => /jump ?ball/i.test(String(p.type?.text || '')));
  const tipId = String(jump?.team?.id || '');
  const value = Number(first.scoreValue) || Number(first.pointsAttempted) || 2;
  const shot = (text.match(/ makes (.+?)(?: \(|$)/) || [])[1] || (value === 3 ? 'three-pointer' : 'field goal');
  return {
    id: `${game.gameId}:fb`, gameId: game.gameId, team, opponent: team === game.home ? game.away : game.home,
    scorer: { id, name }, shot, value, period: first.period?.number ?? 1, clock: first.clock?.displayValue || '',
    when: `${periodText(first.period?.number ?? 1)}${first.clock?.displayValue ? ` · ${first.clock.displayValue}` : ''}`,
    score: { away: game.away, home: game.home, awayScore: Number(first.awayScore ?? (team === game.away ? value : 0)), homeScore: Number(first.homeScore ?? (team === game.home ? value : 0)) },
    tipWonBy: tipId === game.homeId ? game.home : tipId === game.awayId ? game.away : null
  };
}

// Where the scorer stood on today's first-basket sheet (saved before tip-off).
export function boardFor(sheet, scorer, teams) {
  for (const g of sheet?.games || []) {
    const players = [...(g.players || [])].sort((a, b) => b.probability - a.probability);
    const i = players.findIndex(p => (scorer.id && String(p.playerId) === scorer.id) || norm(p.player) === norm(scorer.name));
    if (i < 0) continue;
    const top = players[0];
    return { chance: Math.round(players[i].probabilityPct), rank: i + 1, of: players.length,
      top: top ? { name: top.player, team: top.team, chance: Math.round(top.probabilityPct) } : null };
  }
  // Scorer not on the sheet: still say who we had on top in this game, if we can find it.
  const game = (sheet?.games || []).find(g => teams.every(t => (g.players || []).some(p => norm(p.team) === norm(t)) || String(g.matchup || '').includes(t)));
  const top = game ? [...game.players].sort((a, b) => b.probability - a.probability)[0] : null;
  return { chance: null, rank: null, of: null, top: top ? { name: top.player, team: top.team, chance: Math.round(top.probabilityPct) } : null };
}

export function buildFirstBasketFeed({ games = [], summaries = new Map(), sheet = null, record = null, now = Date.now(), colorFor = () => null } = {}) {
  const baskets = [];
  for (const game of games) {
    const s = summaries.get(game.gameId);
    const fb = s && firstBasket(s, game);
    if (!fb) continue;
    const color = colorFor(fb.team) || { fill: '#151A26', ink: '#FFFFFF' };
    baskets.push({ ...fb, color, board: sheet ? boardFor(sheet, fb.scorer, [game.away, game.home]) : null, price: record ? priceFor(record, game.start, fb.scorer) : null });
  }
  baskets.sort((a, b) => Date.parse(games.find(g => g.gameId === b.gameId)?.start || 0) - Date.parse(games.find(g => g.gameId === a.gameId)?.start || 0));
  return {
    generatedAt: new Date(now).toISOString(), live: games.some(g => g.state === 'in'), sheetDate: sheet?.date || null,
    recordSummary: record?.summary || null,
    games: games.map(g => ({ ...g, firstBasket: baskets.some(b => b.gameId === g.gameId) })), baskets
  };
}

export const onBoard = b => b.board?.rank != null && b.board.rank <= ON_BOARD_RANK;
// "Long shot" only when the chance really is low. Most first-basket chances
// round to about 10%, so rank alone made a 10% player a "long shot" (Jan 1 2027).
export const LONG_SHOT_PCT = 7;
export const longShot = b => !onBoard(b) && b.board?.chance != null && b.board.chance < LONG_SHOT_PCT;

// Text for an X post. No link (X posts carry none since Dec 30 2026).
export function xPostText(b) {
  const s = b.score;
  const lines = [`🏀 FIRST BASKET: ${b.team}`, '', `${b.scorer.name}: ${b.shot}`, `${b.when} · ${s.away} ${s.awayScore}, ${s.home} ${s.homeScore}`, ''];
  if (b.board?.chance != null) lines.push(b.board.rank === 1 ? `Our top pick in this game at ${b.board.chance}% 🧪` : onBoard(b) ? `We had him at ${b.board.chance}%, No. ${b.board.rank} in this game 🧪` : longShot(b) ? `Long shot: we had him at ${b.board.chance}% (No. ${b.board.rank} of ${b.board.of}) 🧪` : `We had him at ${b.board.chance}% (No. ${b.board.rank} of ${b.board.of}) 🧪`);
  else if (b.board?.top) lines.push(`Not on our sheet. Our top pick was ${b.board.top.name} (${b.board.top.chance}%) 🧪`);
  lines.push('', `#NBA #${b.team}`);
  return lines.join('\n');
}
