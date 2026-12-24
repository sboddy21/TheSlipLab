// Slip builder: pick legs from today's model chances and see the honest chance
// that all of them hit. Used by /api/slip-legs (which legs are on offer) and by
// the page (the math), so both agree.
import { easternDate, easternTime } from './free-picks.mjs';
import { chanceOver } from './nba-prop-chance.mjs';

export const MAX_LEGS = 10;
export const FREE_PER_SPORT = 3;
const HOUR = 3600e3;
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const fresh = (time, now, hours) => { const t = Date.parse(time); return Number.isFinite(t) && t <= now + 5 * 60e3 && now - t <= hours * HOUR; };
const r3 = x => Math.round(x * 1000) / 1000;
const NBA_DISPERSION = { rebounds: 1.71, assists: 1.58, threes: 1.63 };

function nbaLegs(page, now) {
  if (page?.sport !== 'NBA' || page.date !== easternDate(now) || !fresh(page.projectionsAt || page.generatedAt, now, 6)) return [];
  const open = new Map((page.games || []).filter(g => Date.parse(g.start) > now).map(g => [String(g.id), g]));
  const out = [];
  for (const p of page.players || []) {
    if (!open.has(String(p.gameId)) || p.injury) continue;
    for (const [stat, d] of Object.entries(NBA_DISPERSION)) {
      const line = num(p.stats?.[stat]?.line), proj = num(p.stats?.[stat]?.projection);
      if (line === null || proj === null) continue;
      const over = chanceOver(line, proj, d);
      out.push({ id: `nba:${p.id}:${stat}`, sport: 'NBA', title: `${p.name} ${stat}`, matchup: `${p.team} vs ${p.opponent}`, game: `nba:${p.gameId}`, start: open.get(String(p.gameId)).start,
        sides: [{ value: 'over', label: `Over ${line}`, chance: r3(over) }, { value: 'under', label: `Under ${line}`, chance: r3(1 - over) }] });
    }
  }
  return out;
}

function nhlLegs(board, now) {
  if (board?.sport !== 'NHL' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return [];
  const open = new Map((board.games || []).filter(g => g.state === 'FUT' && Date.parse(g.startTimeUTC) > now).map(g => [String(g.gameId), g]));
  return (board.players || []).filter(p => open.has(String(p.gameId)) && num(p.goalProbability) !== null).map(p => ({
    id: `nhl:${p.playerId}:goal`, sport: 'NHL', title: `${p.playerName} to score`, matchup: `${p.team} vs ${p.opponent}`, game: `nhl:${p.gameId}`, start: open.get(String(p.gameId)).startTimeUTC,
    sides: [{ value: 'yes', label: 'Scores a goal', chance: r3(p.goalProbability / 100) }]
  }));
}

function nflLegs(tdai, now) {
  if (tdai?.sport !== 'NFL' || !fresh(tdai.generatedAt, now, 12)) return [];
  const today = easternDate(now);
  return (tdai.players || []).filter(p => Date.parse(p.kickoff) > now && easternDate(Date.parse(p.kickoff)) === today && num(p.chance) !== null).map(p => ({
    id: `nfl:${p.id}:td`, sport: 'NFL', title: `${p.name} touchdown`, matchup: `${p.team} vs ${p.opponent}`, game: `nfl:${[p.team, p.opponent].sort().join('-')}`, start: p.kickoff,
    sides: [{ value: 'yes', label: 'Scores a TD', chance: r3(p.chance / 100) }]
  }));
}

function ncaamLegs(board, now) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return [];
  const name = t => String(t?.shortName || t?.name || '');
  return (board.games || []).filter(g => g.state === 'pre' && Date.parse(g.kickoff) > now && g.prediction?.eligible && num(g.prediction.probability) !== null && g.home && g.away).map(g => {
    const p = g.prediction.probability, home = g.prediction.side === 'home' ? p : 1 - p;
    return { id: `ncaam:${g.id}:win`, sport: 'College basketball', title: `${name(g.away)} at ${name(g.home)}`, matchup: 'Winner', game: `ncaam:${g.id}`, start: g.kickoff,
      sides: [{ value: 'away', label: `${name(g.away)} win`, chance: r3(1 - home) }, { value: 'home', label: `${name(g.home)} win`, chance: r3(home) }] };
  });
}

const best = leg => Math.max(...leg.sides.map(s => s.chance));

// Today's legs, most likely first in each sport. Non-members get the top few
// per sport; members get everything.
export function buildLegs({ nbaPage, nhlBoard, tdai, ncaamBoard, now = Date.now(), full = false }) {
  const groups = [nflLegs(tdai, now), nbaLegs(nbaPage, now), nhlLegs(nhlBoard, now), ncaamLegs(ncaamBoard, now)];
  return groups.flatMap(list => list.sort((a, b) => best(b) - best(a)).slice(0, full ? 400 : FREE_PER_SPORT))
    .map(leg => ({ ...leg, startLabel: easternTime(leg.start) }));
}

// The chance all legs hit, treating them as independent; the running chance
// after each leg; and whether two legs share a game (then they aren't
// independent, so the real chance can be higher or lower).
export function combine(selections = []) {
  let chance = 1;
  const steps = selections.map(s => (chance *= s.chance));
  const games = selections.map(s => s.game);
  return {
    legs: selections.length, chance: selections.length ? chance : null,
    oneIn: selections.length && chance > 0 ? Math.max(1, Math.round(1 / chance)) : null,
    steps, sameGame: new Set(games).size < games.length
  };
}

export const pctText = p => (p === null || p === undefined ? '—' : p >= 0.995 ? '99%+' : p < 0.001 ? 'under 0.1%' : p < 0.1 ? `${(p * 100).toFixed(1)}%` : `${Math.round(p * 100)}%`);
