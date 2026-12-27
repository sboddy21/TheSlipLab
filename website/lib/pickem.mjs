// "Beat the Model": a free daily pick'em. Each day has up to five questions
// built from the same boards members see (NBA props, NHL goal scorers, NFL
// touchdowns, college basketball winners). Players answer before each game
// starts; the model answers too. Questions are graded from the site's own
// graded results, and the week's top scorer wins a free week.
//
// Everything here is pure (no network); /api/pickem does the reading and saving.
import { easternDate, easternTime } from './free-picks.mjs';
import { chanceOver, calibratedOver, NBA_CHANCE_WEIGHT } from './nba-prop-chance.mjs';

export const MAX_QUESTIONS = 5;
export const PRIZE_CENTS = 500;
const HOUR = 3600e3;
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const fresh = (time, now, hours) => { const t = Date.parse(time); return Number.isFinite(t) && t <= now + 5 * 60e3 && now - t <= hours * HOUR; };
const pct = p => Math.round(p * 100);

// Same props model as the Discord picks (nba-props-prob1).
const NBA_DISPERSION = { rebounds: 1.71, assists: 1.58, threes: 1.63 };
const STAT_WORD = { rebounds: 'rebounds', assists: 'assists', threes: 'threes' };

// ---------------------------------------------------------------- questions

function nbaQuestions(page, now) {
  if (page?.sport !== 'NBA' || page.date !== easternDate(now) || !fresh(page.projectionsAt || page.generatedAt, now, 6)) return [];
  const open = new Map((page.games || []).filter(g => Date.parse(g.start) > now).map(g => [String(g.id), g]));
  const out = [];
  for (const p of page.players || []) {
    if (!open.has(String(p.gameId)) || p.injury) continue;
    for (const [stat, d] of Object.entries(NBA_DISPERSION)) {
      const line = num(p.stats?.[stat]?.line), proj = num(p.stats?.[stat]?.projection);
      if (line === null || proj === null || NBA_CHANCE_WEIGHT[stat] === 0) continue;
      const over = calibratedOver(stat, chanceOver(line, proj, d)), side = over >= 0.5 ? 'over' : 'under', chance = side === 'over' ? over : 1 - over;
      out.push({
        id: `nba:${page.date}:${p.id}:${stat}`, sport: 'NBA', kind: 'nba_prop', start: open.get(String(p.gameId)).start,
        prompt: `${p.name}: over or under ${line} ${STAT_WORD[stat]}?`, matchup: `${p.team} vs ${p.opponent}`,
        options: [{ value: 'over', label: `Over ${line}` }, { value: 'under', label: `Under ${line}` }],
        model: { pick: side, chance: pct(chance) },
        grade: { date: page.date, gameId: String(p.gameId), playerId: String(p.id), stat, line }, rank: chance
      });
    }
  }
  // The model's most confident calls, one per player.
  const seen = new Set();
  return out.sort((a, b) => b.rank - a.rank).filter(q => !seen.has(q.grade.playerId) && seen.add(q.grade.playerId));
}

function nhlQuestions(board, now) {
  if (board?.sport !== 'NHL' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return [];
  const open = new Map((board.games || []).filter(g => g.state === 'FUT' && Date.parse(g.startTimeUTC) > now).map(g => [String(g.gameId), g]));
  const seenGame = new Set();
  return (board.players || []).filter(p => open.has(String(p.gameId)) && num(p.goalProbability) !== null)
    .sort((a, b) => b.goalProbability - a.goalProbability)
    .filter(p => !seenGame.has(String(p.gameId)) && seenGame.add(String(p.gameId)))
    .map(p => {
      const chance = p.goalProbability / 100;
      return {
        id: `nhl:${board.date}:${p.gameId}:${p.playerId}`, sport: 'NHL', kind: 'nhl_goal', start: open.get(String(p.gameId)).startTimeUTC,
        prompt: `Will ${p.playerName} score a goal?`, matchup: `${p.team} vs ${p.opponent}`,
        options: [{ value: 'yes', label: 'Yes, he scores' }, { value: 'no', label: 'No goal' }],
        model: { pick: chance >= 0.5 ? 'yes' : 'no', chance: pct(chance >= 0.5 ? chance : 1 - chance), goalChance: pct(chance) },
        grade: { gameId: String(p.gameId), playerId: String(p.playerId) }, rank: chance
      };
    });
}

function nflQuestions(tdai, now) {
  if (tdai?.sport !== 'NFL' || !fresh(tdai.generatedAt, now, 12)) return [];
  const today = easternDate(now);
  return (tdai.players || []).filter(p => Date.parse(p.kickoff) > now && easternDate(Date.parse(p.kickoff)) === today && num(p.chance) !== null)
    .sort((a, b) => b.chance - a.chance)
    .map(p => {
      const chance = p.chance / 100;
      return {
        id: `nfl:${today}:${p.id}`, sport: 'NFL', kind: 'nfl_td', start: p.kickoff,
        prompt: `Will ${p.name} score a touchdown?`, matchup: `${p.team} vs ${p.opponent}`,
        options: [{ value: 'yes', label: 'Yes, he scores' }, { value: 'no', label: 'No touchdown' }],
        model: { pick: chance >= 0.5 ? 'yes' : 'no', chance: pct(chance >= 0.5 ? chance : 1 - chance), goalChance: pct(chance) },
        grade: { playerId: String(p.id), team: p.team }, rank: chance
      };
    });
}

// NFL player props with a sportsbook line (website/data/nfl_props.json).
const NFL_PROP_WORDS = { passingYards: 'passing yards', rushingYards: 'rushing yards', receptions: 'receptions', passingTds: 'passing TDs', receivingYards: 'receiving yards' };
function nflPropQuestions(props, now) {
  if (props?.sport !== 'NFL' || !fresh(props.generatedAt, now, 12)) return [];
  const today = easternDate(now), seen = new Set();
  return (props.rows || []).filter(r => r.line !== null && r.pick && Date.parse(r.kickoff) > now && easternDate(Date.parse(r.kickoff)) === today)
    .sort((a, b) => b.pickChance - a.pickChance)
    .filter(r => !seen.has(r.playerId) && seen.add(r.playerId))
    .map(r => ({
      id: `nflprop:${today}:${r.gameId}:${r.playerId}:${r.market}`, sport: 'NFL', kind: 'nfl_prop', start: r.kickoff,
      prompt: `${r.name}: over or under ${r.line} ${NFL_PROP_WORDS[r.market]}?`, matchup: `${r.team} ${r.home ? 'vs' : 'at'} ${r.opponent}`,
      options: [{ value: 'over', label: `Over ${r.line}` }, { value: 'under', label: `Under ${r.line}` }],
      model: { pick: r.pick, chance: pct(r.pickChance) },
      grade: { gameId: String(r.gameId), playerId: String(r.playerId), team: r.team, market: r.market, line: r.line }, rank: r.pickChance
    }));
}

function ncaamQuestions(board, now) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now) || !fresh(board.generatedAt, now, 3)) return [];
  const name = t => String(t?.shortName || t?.name || '');
  return (board.games || []).filter(g => g.state === 'pre' && Date.parse(g.kickoff) > now && g.prediction?.eligible && num(g.prediction.probability) !== null && g.home && g.away)
    .map(g => {
      const p = g.prediction.probability, side = g.prediction.side, chance = p > 0.5 ? p : 1 - p;
      return {
        id: `ncaam:${board.date}:${g.id}`, sport: 'College basketball', kind: 'ncaam_winner', start: g.kickoff,
        prompt: `Who wins: ${name(g.away)} at ${name(g.home)}?`, matchup: `${name(g.away)} at ${name(g.home)}`,
        options: [{ value: 'away', label: name(g.away) }, { value: 'home', label: name(g.home) }],
        model: { pick: p > 0.5 ? side : side === 'home' ? 'away' : 'home', chance: pct(chance) },
        grade: { date: board.date, gameId: String(g.id) },
        // Close-ish games make better questions than 95% favorites.
        rank: 1 - Math.abs(chance - 0.68)
      };
    }).sort((a, b) => b.rank - a.rank);
}

// Today's candidates, mixed across sports: one from each in turn, up to MAX.
export function buildCandidates({ nbaPage, nhlBoard, tdai, ncaamBoard, nflProps, now = Date.now() }) {
  const lists = [nflQuestions(tdai, now), nbaQuestions(nbaPage, now), nhlQuestions(nhlBoard, now), ncaamQuestions(ncaamBoard, now), nflPropQuestions(nflProps, now)];
  const out = [];
  for (let round = 0; out.length < MAX_QUESTIONS * 2 && lists.some(l => l[round]); round++) {
    for (const list of lists) if (list[round]) out.push(list[round]);
  }
  return out.map(({ rank, ...q }) => q);
}

// The day's slate only ever grows: questions already posted never change, and
// open slots fill as more of the day's boards come in.
export function extendSlate(existing = [], candidates = [], now = Date.now()) {
  if (existing.length >= MAX_QUESTIONS) return existing;
  const have = new Set(existing.map(q => q.id));
  const add = candidates.filter(q => !have.has(q.id) && Date.parse(q.start) > now + 15 * 60e3);
  // Prefer a sport not yet in the slate.
  const sports = new Set(existing.map(q => q.sport));
  add.sort((a, b) => Number(sports.has(a.sport)) - Number(sports.has(b.sport)));
  const out = [...existing];
  for (const q of add) { if (out.length >= MAX_QUESTIONS) break; out.push(q); sports.add(q.sport); }
  return out.sort((a, b) => Date.parse(a.start) - Date.parse(b.start));
}

export const isLocked = (q, now = Date.now()) => Date.parse(q.start) <= now;

// What a visitor sees for a question: the model's call only once they've
// answered it or it has locked.
export function publicQuestion(q, answer, now = Date.now()) {
  const locked = isLocked(q, now);
  const reveal = locked || Boolean(answer);
  return {
    id: q.id, sport: q.sport, prompt: q.prompt, matchup: q.matchup, options: q.options,
    start: q.start, startLabel: easternTime(q.start), locked,
    answer: answer || null, model: reveal ? q.model : null,
    result: q.result || null, correct: q.result && q.result !== 'void' && answer ? answer === q.result : null
  };
}

// Keeps only answers to open questions with a valid option.
export function acceptAnswers(questions, incoming = {}, previous = {}, now = Date.now()) {
  const out = { ...previous };
  for (const q of questions) {
    const value = incoming[q.id];
    if (value === undefined || isLocked(q, now)) continue;
    if (q.options.some(o => o.value === value)) out[q.id] = value;
  }
  return out;
}

// ------------------------------------------------------------------ grading

// sources: { nbaHistory, nhlResults, nflResults, ncaamFinals: Map(gameId -> {completed, canceled, homeScore, awayScore}) }
export function gradeQuestion(q, sources, now = Date.now()) {
  if (q.result) return q.result;
  const g = q.grade || {};
  let result = null;
  if (q.kind === 'nba_prop') {
    const rank = { graded: 3, dnp: 2, pending: 1 };
    let snap = null;
    for (const s of sources.nbaHistory?.snapshots || []) if (s.date === g.date && String(s.playerId) === g.playerId && (!snap || (rank[s.status] || 0) > (rank[snap.status] || 0))) snap = s;
    if (snap?.status === 'dnp') result = 'void';
    else if (snap?.status === 'graded') {
      const actual = num(snap.actual?.[g.stat]);
      if (actual !== null) result = actual === g.line ? 'void' : actual > g.line ? 'over' : 'under';
    }
  } else if (q.kind === 'nhl_goal') {
    const row = (sources.nhlResults?.snapshots || []).find(r => String(r.gameId) === g.gameId && String(r.playerId) === g.playerId);
    if (row?.status === 'void') result = 'void';
    else if (row?.status === 'graded') result = row.actual?.scored ? 'yes' : 'no';
  } else if (q.kind === 'nfl_td') {
    const done = new Set((sources.nflResults?.games || []).filter(x => x.completed).map(x => String(x.gameId)));
    const rows = (sources.nflResults?.playerResults || []).filter(r => String(r.playerId) === g.playerId && done.has(String(r.gameId)));
    if (rows.length) result = rows.some(r => r.anytimeTouchdown === true) ? 'yes' : 'no';
  } else if (q.kind === 'nfl_prop') {
    // The props archive keeps each player's box-score stat once the game is in.
    const row = (sources.nflProps?.archive || []).find(r => r.id === `${g.gameId}:${g.playerId}:${g.market}`);
    if (row?.result === 'void') result = 'void';
    else if (row && row.actual !== undefined && row.actual !== null) result = row.actual === g.line ? 'void' : row.actual > g.line ? 'over' : 'under';
  } else if (q.kind === 'ncaam_winner') {
    const f = sources.ncaamFinals?.get(g.gameId);
    if (f?.canceled) result = 'void';
    else if (f?.completed && f.homeScore !== null && f.awayScore !== null && f.homeScore !== f.awayScore) result = f.homeScore > f.awayScore ? 'home' : 'away';
  }
  // Never settled two days after the start (postponed, player didn't appear): doesn't count.
  if (!result && now - Date.parse(q.start) > 48 * HOUR) result = 'void';
  return result;
}

export function scoreAnswers(questions, answers = {}) {
  let score = 0, graded = 0;
  for (const q of questions) {
    if (!q.result || q.result === 'void' || !answers[q.id]) continue;
    graded++;
    if (answers[q.id] === q.result) score++;
  }
  return { score, graded };
}

export const modelAnswers = questions => Object.fromEntries(questions.map(q => [q.id, q.model.pick]));

// ------------------------------------------------------------------- weeks

// Monday of the week (Eastern), as YYYY-MM-DD.
export function weekStart(date) {
  const d = new Date(`${date}T12:00:00Z`);
  d.setUTCDate(d.getUTCDate() - ((d.getUTCDay() + 6) % 7));
  return d.toISOString().slice(0, 10);
}
export function weekDates(start) {
  return Array.from({ length: 7 }, (_, i) => { const d = new Date(`${start}T12:00:00Z`); d.setUTCDate(d.getUTCDate() + i); return d.toISOString().slice(0, 10); });
}

// Public name: the display name they set, or "Player" plus 4 characters of
// their id. Never an email.
export const playerName = (userId, displayName) => String(displayName || '').trim().slice(0, 24) || `Player ${String(userId).replace(/-/g, '').slice(0, 4).toUpperCase()}`;

// Week table from entries [{user_id, date, score, submitted_at}]. Ties go to
// whoever played more days, then whoever got their first answers in earliest.
export function leaderboard(entries, names = new Map()) {
  const by = new Map();
  for (const e of entries) {
    const row = by.get(e.user_id) || { userId: e.user_id, score: 0, days: 0, first: e.submitted_at };
    row.score += e.score || 0; row.days++;
    if (Date.parse(e.submitted_at) < Date.parse(row.first)) row.first = e.submitted_at;
    by.set(e.user_id, row);
  }
  return [...by.values()].sort((a, b) => b.score - a.score || b.days - a.days || Date.parse(a.first) - Date.parse(b.first))
    .map((r, i) => ({ ...r, rank: i + 1, name: playerName(r.userId, names.get(r.userId)) }));
}

// The week's winner, once every day of it is over and graded. Needs a score of
// at least 1. Null when there is no winner (yet).
export function weekWinner({ start, slates, entries, today }) {
  const dates = weekDates(start);
  if (today <= dates[6]) return null;
  const weekSlates = slates.filter(s => dates.includes(s.date));
  if (weekSlates.some(s => !s.graded_at)) return null;
  const top = leaderboard(entries.filter(e => dates.includes(e.date)))[0];
  return top && top.score > 0 ? top : null;
}
