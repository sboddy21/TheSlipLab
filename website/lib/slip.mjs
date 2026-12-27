// Slip builder: pick legs from today's model chances and see the honest chance
// that all of them hit. Used by /api/slip-legs (which legs are on offer) and by
// the page (the math), so both agree.
import { easternDate, easternTime } from './free-picks.mjs';
import { chanceOver, calibratedOver, NBA_CHANCE_WEIGHT } from './nba-prop-chance.mjs';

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
      if (line === null || proj === null || NBA_CHANCE_WEIGHT[stat] === 0) continue; // no skill yet: no leg
      const over = calibratedOver(stat, chanceOver(line, proj, d)); // shown chances, pulled toward 50%
      out.push({ id: `nba:${p.id}:${stat}`, sport: 'NBA', title: `${p.name} ${stat}`, matchup: `${p.team} vs ${p.opponent}`, game: `nba:${p.gameId}`, start: open.get(String(p.gameId)).start,
        grade: { kind: 'nba_prop', date: page.date, gameId: String(p.gameId), playerId: String(p.id), stat, line },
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
    grade: { kind: 'nhl_goal', gameId: String(p.gameId), playerId: String(p.playerId) },
    sides: [{ value: 'yes', label: 'Scores a goal', chance: r3(p.goalProbability / 100) }]
  }));
}

function nflLegs(tdai, now) {
  if (tdai?.sport !== 'NFL' || !fresh(tdai.generatedAt, now, 12)) return [];
  const today = easternDate(now);
  return (tdai.players || []).filter(p => Date.parse(p.kickoff) > now && easternDate(Date.parse(p.kickoff)) === today && num(p.chance) !== null).map(p => ({
    id: `nfl:${p.id}:td`, sport: 'NFL', title: `${p.name} touchdown`, matchup: `${p.team} vs ${p.opponent}`, game: `nfl:${[p.team, p.opponent].sort().join('-')}`, start: p.kickoff,
    grade: { kind: 'nfl_td', playerId: String(p.id), team: p.team },
    sides: [{ value: 'yes', label: 'Scores a TD', chance: r3(p.chance / 100) }]
  }));
}

const NFL_PROP_WORDS = { passingYards: 'passing yards', rushingYards: 'rushing yards', receptions: 'receptions', passingTds: 'passing TDs', receivingYards: 'receiving yards' };
function nflPropLegs(props, now) {
  if (props?.sport !== 'NFL' || !fresh(props.generatedAt, now, 12)) return [];
  return (props.rows || []).filter(r => r.line !== null && r.overChance !== null && Date.parse(r.kickoff) > now).map(r => ({
    id: `nflprop:${r.gameId}:${r.playerId}:${r.market}`, sport: 'NFL', title: `${r.name} ${NFL_PROP_WORDS[r.market]}`, matchup: `${r.team} ${r.home ? 'vs' : 'at'} ${r.opponent}`,
    game: `nfl:${[r.team, r.opponent].sort().join('-')}`, start: r.kickoff,
    grade: { kind: 'nfl_prop', gameId: String(r.gameId), playerId: String(r.playerId), team: r.team, market: r.market, line: r.line },
    sides: [{ value: 'over', label: `Over ${r.line}`, chance: r3(r.overChance) }, { value: 'under', label: `Under ${r.line}`, chance: r3(1 - r.overChance) }]
  }));
}

function ncaamLegs(board, now) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return [];
  const name = t => String(t?.shortName || t?.name || '');
  return (board.games || []).filter(g => g.state === 'pre' && Date.parse(g.kickoff) > now && g.prediction?.eligible && num(g.prediction.probability) !== null && g.home && g.away).map(g => {
    const p = g.prediction.probability, home = g.prediction.side === 'home' ? p : 1 - p;
    return { id: `ncaam:${g.id}:win`, sport: 'College basketball', title: `${name(g.away)} at ${name(g.home)}`, matchup: 'Winner', game: `ncaam:${g.id}`, start: g.kickoff,
      grade: { kind: 'ncaam_winner', date: board.date, gameId: String(g.id) },
      sides: [{ value: 'away', label: `${name(g.away)} win`, chance: r3(1 - home) }, { value: 'home', label: `${name(g.home)} win`, chance: r3(home) }] };
  });
}

const best = leg => Math.max(...leg.sides.map(s => s.chance));

// What the browser gets: everything but the grading keys.
export const publicLeg = ({ grade, ...leg }) => leg;

// Today's legs, most likely first in each sport. Non-members get the top few
// per sport; members get everything.
export function buildLegs({ nbaPage, nhlBoard, tdai, ncaamBoard, nflProps, now = Date.now(), full = false }) {
  const groups = [nflLegs(tdai, now), nflPropLegs(nflProps, now), nbaLegs(nbaPage, now), nhlLegs(nhlBoard, now), ncaamLegs(ncaamBoard, now)];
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

// ------------------------------------------------------------ saved slips

export const SLIP_RESULTS = ['hit', 'miss', 'void'];

// Turns what the browser sent ([{id, side}]) into a slip, using only legs on
// offer right now (so chances and lines can't be made up). Null if invalid.
export function slipFromSelection(selection, legs) {
  if (!Array.isArray(selection) || !selection.length || selection.length > MAX_LEGS) return null;
  const byId = new Map(legs.map(l => [l.id, l]));
  const seen = new Set(), out = [];
  for (const pick of selection) {
    const leg = byId.get(pick?.id), side = leg?.sides.find(s => s.value === pick?.side);
    if (!leg || !side || seen.has(leg.id)) return null;
    seen.add(leg.id);
    out.push({ id: leg.id, sport: leg.sport, label: `${leg.title}: ${side.label}`, side: side.value, chance: side.chance, game: leg.game, start: leg.start, grade: leg.grade });
  }
  return { legs: out, chance: combine(out).chance };
}

// A slip's result from its legs' results: any miss loses it; legs that
// couldn't be settled drop out; all left hit = hit; all void = void.
export function slipResult(legs) {
  if (legs.some(l => l.result === 'miss')) return 'miss';
  if (legs.some(l => !l.result)) return null;
  return legs.every(l => l.result === 'void') ? 'void' : 'hit';
}

// Record over graded slips: how many hit, against how many the model's
// chances said should have.
export function recordSummary(slips) {
  const done = slips.filter(s => s.result === 'hit' || s.result === 'miss');
  const legs = slips.flatMap(s => s.legs).filter(l => l.result === 'hit' || l.result === 'miss');
  return {
    slips: slips.length, graded: done.length, hits: done.filter(s => s.result === 'hit').length,
    expected: Math.round(done.reduce((sum, s) => sum + (s.chance || 0), 0) * 10) / 10,
    legs: legs.length, legHits: legs.filter(l => l.result === 'hit').length,
    legExpected: Math.round(legs.reduce((sum, l) => sum + l.chance, 0) * 10) / 10,
    pending: slips.filter(s => !s.result).length
  };
}
