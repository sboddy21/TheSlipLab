// Accuracy checks. Every function here is pure: it takes data that has already
// been loaded or fetched and returns findings, so each rule can be tested offline.
//
// A finding is { sport, check, status, summary, details? } where status is
//   pass    - checked and correct
//   warn    - worth a look, not wrong enough to hold a board
//   fail    - members could be shown wrong or outdated information
//   unknown - could not be checked (source unreachable, nothing to compare)

export const STATUS_ORDER = { pass: 0, unknown: 1, warn: 2, fail: 3 };

export function easternDate(value) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
}

const finding = (sport, check, status, summary, details) => ({ sport, check, status, summary, ...(details ? { details } : {}) });
const minutesBetween = (a, b) => Math.round((b - a) / 60000);

// Team names differ in accents, punctuation and abbreviations between sources.
export function teamKey(name) {
  return String(name || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();
}

// ---------------------------------------------------------------- freshness

export function checkFreshness(sport, board, { now, maxAgeMinutes, label = 'board' }) {
  if (!board) return finding(sport, 'freshness', 'fail', `The ${label} file is missing.`);
  const generated = Date.parse(board.generatedAt || board.fetchedAt || '');
  const today = easternDate(now);
  if (!Number.isFinite(generated)) return finding(sport, 'freshness', 'fail', `The ${label} has no update time, so its age can't be verified.`);
  const age = minutesBetween(generated, now);
  if (board.date && board.date !== today) {
    return finding(sport, 'freshness', 'fail', `The ${label} is for ${board.date}, not today (${today}). Last updated ${age} minutes ago.`, { boardDate: board.date, today, ageMinutes: age });
  }
  if (age > maxAgeMinutes) {
    return finding(sport, 'freshness', 'fail', `The ${label} was last updated ${age} minutes ago; it should refresh at least every ${maxAgeMinutes} minutes.`, { ageMinutes: age, maxAgeMinutes });
  }
  return finding(sport, 'freshness', 'pass', `Updated ${age} minutes ago for ${today}.`, { ageMinutes: age });
}

// ------------------------------------------------------------ schedule match

// boardGames / referenceGames: [{ away, home, start }] with full team names.
export function checkSchedule(sport, boardGames, referenceGames, { source, independent, startToleranceMinutes = 20 }) {
  if (!referenceGames) return finding(sport, 'schedule', 'unknown', `Couldn't reach ${source} to compare the schedule.`);
  const key = game => `${teamKey(game.away)}@${teamKey(game.home)}`;
  const board = new Map(boardGames.map(game => [key(game), game]));
  const reference = new Map(referenceGames.map(game => [key(game), game]));
  const missing = [...reference.keys()].filter(k => !board.has(k)).map(k => `${reference.get(k).away} at ${reference.get(k).home}`);
  const extra = [...board.keys()].filter(k => !reference.has(k)).map(k => `${board.get(k).away} at ${board.get(k).home}`);
  const timeMismatches = [...board.keys()].filter(k => reference.has(k)).flatMap(k => {
    const a = Date.parse(board.get(k).start), b = Date.parse(reference.get(k).start);
    return Number.isFinite(a) && Number.isFinite(b) && Math.abs(a - b) > startToleranceMinutes * 60000
      ? [`${board.get(k).away} at ${board.get(k).home}: board ${board.get(k).start}, ${source} ${reference.get(k).start}`] : [];
  });
  const sourceNote = independent ? source : `${source} (the same source the board is built from)`;
  const details = { source: sourceNote, boardGames: board.size, referenceGames: reference.size, missing, extra, timeMismatches };
  if (missing.length || extra.length) {
    return finding(sport, 'schedule', 'fail', `${missing.length} game(s) missing from the board and ${extra.length} on the board that ${source} doesn't list.`, details);
  }
  if (timeMismatches.length) return finding(sport, 'schedule', 'warn', `${timeMismatches.length} start time(s) differ from ${source}.`, details);
  return finding(sport, 'schedule', 'pass', `All ${board.size} games match ${sourceNote}.`, details);
}

// ------------------------------------------------------------ NHL integrity

export function checkNhlBoardIntegrity(board) {
  const games = new Map((board?.games || []).map(game => [String(game.gameId), game]));
  const problems = [];
  const seen = new Set();
  for (const player of board?.players || []) {
    const game = games.get(String(player.gameId));
    const label = `${player.playerName} (${player.team})`;
    if (!game) { problems.push(`${label}: listed for a game that isn't on the board`); continue; }
    const teams = [game.away?.abbreviation, game.home?.abbreviation];
    if (!teams.includes(player.team)) problems.push(`${label}: team isn't playing in game ${player.gameId}`);
    if (player.opponent && !teams.includes(player.opponent)) problems.push(`${label}: opponent ${player.opponent} isn't in that game`);
    const id = `${player.gameId}:${player.playerId}`;
    if (seen.has(id)) problems.push(`${label}: listed twice for the same game`);
    seen.add(id);
    if (!(player.goalProbability >= 0 && player.goalProbability <= 100)) problems.push(`${label}: goal probability ${player.goalProbability} is outside 0-100%`);
    if (!(player.shotsProjection >= 0 && player.shotsProjection <= 10)) problems.push(`${label}: shots projection ${player.shotsProjection} is unrealistic`);
  }
  const teamsPlaying = new Set([...games.values()].flatMap(game => [game.away?.abbreviation, game.home?.abbreviation]));
  const teamsWithPlayers = new Set((board?.players || []).map(player => player.team));
  const teamsWithoutPlayers = [...teamsPlaying].filter(team => !teamsWithPlayers.has(team));
  if (teamsWithoutPlayers.length) problems.push(`No players listed for: ${teamsWithoutPlayers.join(', ')}`);
  return problems.length
    ? finding('NHL', 'player-integrity', 'fail', `${problems.length} player listing problem(s).`, { problems: problems.slice(0, 50) })
    : finding('NHL', 'player-integrity', 'pass', `All ${(board?.players || []).length} players belong to a team in today's games, with realistic numbers.`);
}

// ---------------------------------------------------------- results grading

// Predictions whose games ended long ago but were never graded mean the
// published track record is incomplete.
export function checkUngraded(sport, records, { now, isPending, kickoffOf, graceHours = 36 }) {
  const overdue = records.filter(record => isPending(record) && Date.parse(kickoffOf(record)) + graceHours * 3600000 < now);
  if (!overdue.length) return finding(sport, 'results-grading', 'pass', 'Every finished game has been graded.');
  const dates = overdue.map(record => easternDate(kickoffOf(record))).sort();
  // A handful is usually postponed or cancelled games; many means grading has stopped.
  const status = overdue.length > 3 ? 'fail' : 'warn';
  return finding(sport, 'results-grading', status, `${overdue.length} prediction(s) from finished games were never graded (oldest ${dates[0]}).`, { overdue: overdue.length, oldest: dates[0], newest: dates.at(-1) });
}

export function checkNcaamPickGrading(picks) {
  const wrong = picks.filter(pick => ['win', 'loss'].includes(pick.result)).filter(pick => {
    const homeWon = pick.homeScore > pick.awayScore;
    return (homeWon === (pick.side === 'home')) !== (pick.result === 'win');
  });
  return wrong.length
    ? finding('NCAAM', 'grading-consistency', 'fail', `${wrong.length} pick(s) are marked win/loss opposite to their final score.`, { examples: wrong.slice(0, 10).map(p => `${p.away} at ${p.home} ${p.awayScore}-${p.homeScore}: picked ${p.selection}, marked ${p.result}`) })
    : finding('NCAAM', 'grading-consistency', 'pass', 'Every graded pick matches its final score.');
}

// --------------------------------------------------------------- calibration

// rows: [{ probability: 0..1, hit: boolean }]. Compares the probabilities the
// site showed with how often those outcomes happened, in 10-point buckets.
export function checkCalibration(sport, label, rows, { minBucket = 30, tolerance = 0.05 } = {}) {
  if (rows.length < minBucket) return finding(sport, `calibration:${label}`, 'unknown', `Only ${rows.length} graded ${label} so far; not enough to judge.`);
  const buckets = new Map();
  for (const { probability, hit } of rows) {
    const b = Math.min(Math.floor(probability * 10), 9);
    const entry = buckets.get(b) || { n: 0, hits: 0, sum: 0 };
    entry.n++; entry.hits += hit ? 1 : 0; entry.sum += probability;
    buckets.set(b, entry);
  }
  const table = [...buckets.entries()].sort((a, b) => a[0] - b[0]).map(([b, e]) => ({
    range: `${b * 10}-${b * 10 + 10}%`, count: e.n,
    shown: +(e.sum / e.n * 100).toFixed(1), actual: +(e.hits / e.n * 100).toFixed(1)
  }));
  // A bucket is flagged only when the gap is bigger than both the tolerance and
  // what chance alone would explain (two standard errors for that sample size).
  const allowed = row => Math.max(tolerance * 100, 2 * 100 * Math.sqrt((row.shown / 100) * (1 - row.shown / 100) / row.count));
  for (const row of table) row.allowedGap = +allowed(row).toFixed(1);
  const off = table.filter(row => row.count >= minBucket && Math.abs(row.shown - row.actual) > row.allowedGap);
  const overall = rows.reduce((s, r) => s + (r.hit ? 1 : 0), 0) / rows.length;
  if (!off.length) return finding(sport, `calibration:${label}`, 'pass', `Shown probabilities match real outcomes (within ${tolerance * 100} points or normal chance) across ${rows.length} graded ${label}.`, { table, hitRate: +(overall * 100).toFixed(1) });
  const worst = off.reduce((a, b) => Math.abs(a.shown - a.actual) >= Math.abs(b.shown - b.actual) ? a : b);
  const direction = worst.shown > worst.actual ? 'higher' : 'lower';
  return finding(sport, `calibration:${label}`, 'warn', `Shown probabilities run ${direction} than reality: in the ${worst.range} range the site showed ${worst.shown}% but ${worst.actual}% happened (${worst.count} ${label}).`, { table, hitRate: +(overall * 100).toFixed(1) });
}

// ------------------------------------------------------- model vs. the line

// games: [{ label, eligible, gap }] where gap comes from lib/model-line.mjs.
// A big disagreement with the betting market usually means bad data for one of
// the teams (wrong team matched, missing history), not a hidden opportunity.
export function checkModelLineAgreement(sport, games, { maxShare = 0.25, minGames = 4 } = {}) {
  const compared = games.filter(game => game.gap);
  if (!compared.length) return finding(sport, 'model-vs-line', 'unknown', 'No upcoming games with both a forecast and a betting line to compare.');
  const disagree = compared.filter(game => game.gap.disagrees);
  const picks = disagree.filter(game => game.eligible);
  const details = { compared: compared.length, disagreements: disagree.map(game => `${game.label}: model ${Math.round(game.gap.model * 100)}%, line implies ${Math.round(game.gap.market * 100)}%${game.eligible ? ' (published pick)' : ''}`) };
  if (!disagree.length) return finding(sport, 'model-vs-line', 'pass', `Model and betting line broadly agree on all ${compared.length} upcoming games.`, details);
  const widespread = compared.length >= minGames && disagree.length / compared.length > maxShare;
  return finding(sport, 'model-vs-line', widespread ? 'fail' : 'warn',
    `Model and betting line disagree sharply on ${disagree.length} of ${compared.length} upcoming games${picks.length ? `, including ${picks.length} published pick(s)` : ''}.${widespread ? ' That many points to a data problem.' : ''}`, details);
}

// ------------------------------------------------------- NBA matchup inputs

// Projections adjust for the opponent's defense and pace. A team missing from
// those files gets no adjustment, silently, so report every gap.
export function checkNbaMatchupInputs(games, defense, pace) {
  const playing = [...new Set((games?.games || []).flatMap(game => [game.awayTeam?.abbreviation, game.homeTeam?.abbreviation]).filter(Boolean))];
  if (!playing.length) return finding('NBA', 'matchup-inputs', 'unknown', 'No NBA games today to check.');
  const has = rows => new Set((rows?.teams || []).map(row => row.teamAbbr));
  const defended = has(defense), paced = has(pace);
  const noDefense = playing.filter(team => !defended.has(team)), noPace = playing.filter(team => !paced.has(team));
  const details = { teamsPlaying: playing.length, missingDefense: noDefense, missingPace: noPace };
  if (noDefense.length === playing.length) return finding('NBA', 'matchup-inputs', 'fail', 'No opponent defense data for any team playing today; projections have no defense adjustment.', details);
  const gaps = [noDefense.length ? `defense data for ${noDefense.length} team(s) (${noDefense.join(', ')})` : '', noPace.length ? `pace data for ${noPace.length} of ${playing.length} teams` : ''].filter(Boolean);
  return gaps.length
    ? finding('NBA', 'matchup-inputs', 'warn', `Projections are missing ${gaps.join(' and ')}, so those adjustments are skipped.`, details)
    : finding('NBA', 'matchup-inputs', 'pass', `Defense and pace data cover all ${playing.length} teams playing today.`, details);
}

// ------------------------------------------------------------- game lines

const validAmerican = price => Number.isFinite(price) && Math.abs(price) >= 100 && Math.abs(price) <= 100000;

export function checkGameLines(sport, games, { now, maxQuoteAgeMinutes = 30 }) {
  const problems = [];
  let quotes = 0;
  for (const game of games) {
    const label = `${game.away?.name || game.away} at ${game.home?.name || game.home}`;
    const pregame = game.state === 'pre' && Date.parse(game.kickoff) > now;
    for (const quote of game.quotes || []) {
      quotes++;
      if (!validAmerican(quote.price)) problems.push(`${label}: ${quote.market} ${quote.side} price ${quote.price} isn't a valid price`);
      if (quote.providerEventId && String(quote.providerEventId) !== String(game.id)) problems.push(`${label}: a ${quote.market} price belongs to a different game`);
      if (pregame && minutesBetween(Date.parse(quote.quotedAt), now) > maxQuoteAgeMinutes) problems.push(`${label}: ${quote.market} price is ${minutesBetween(Date.parse(quote.quotedAt), now)} minutes old`);
    }
    if (!pregame && (game.quotes || []).length) problems.push(`${label}: still shows prices after the game started`);
    const byMarket = market => (game.quotes || []).filter(q => q.market === market);
    const spread = byMarket('spread');
    if (spread.length === 2 && Math.abs((spread[0].line ?? 0) + (spread[1].line ?? 0)) > 0.01) problems.push(`${label}: the two spread lines don't mirror each other (${spread.map(q => q.line).join(' / ')})`);
    const total = byMarket('total');
    if (total.length === 2 && total[0].line !== total[1].line) problems.push(`${label}: over and under show different totals`);
    const moneyline = byMarket('moneyline');
    if (moneyline.length === 2 && moneyline.every(q => validAmerican(q.price))) {
      const implied = moneyline.reduce((s, q) => s + 1 / (q.decimalOdds || (q.price > 0 ? 1 + q.price / 100 : 1 + 100 / -q.price)), 0);
      if (implied < 0.98 || implied > 1.15) problems.push(`${label}: moneyline prices don't add up (${(implied * 100).toFixed(1)}% combined)`);
    }
  }
  if (!quotes) return finding(sport, 'game-lines', 'unknown', 'No game lines on the board to check.');
  return problems.length
    ? finding(sport, 'game-lines', 'fail', `${problems.length} game line problem(s) across ${quotes} prices.`, { problems: problems.slice(0, 50) })
    : finding(sport, 'game-lines', 'pass', `All ${quotes} game line prices are valid, current and attached to the right game.`);
}

// --------------------------------------------------------------- providers

export function checkPropLineQuota(odds, { warnBelow = 200 } = {}) {
  const quota = odds?.quota;
  if (!quota || quota.remaining === undefined) return finding('Providers', 'propline-quota', 'unknown', 'PropLine usage was not reported in the latest NBA odds file.');
  const remaining = Number(quota.remaining), limit = Number(quota.limit);
  const summary = `PropLine free plan: ${remaining} of ${limit} daily requests left.`;
  return finding('Providers', 'propline-quota', remaining < warnBelow ? 'warn' : 'pass', summary, { remaining, limit, used: Number(quota.used) });
}

export function overallStatus(findings) {
  return findings.reduce((worst, f) => STATUS_ORDER[f.status] > STATUS_ORDER[worst] ? f.status : worst, 'pass');
}
