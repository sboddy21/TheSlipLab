// Touchdown AI's ranking and reasons, with no file access, so the website's
// serverless functions (the AI connector) can use them without bundling data.
// Moved from build_nfl_touchdown_ai.mjs (Dec 29 2026), which re-exports them.
export const TOP = 10;
export const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
export const r1 = value => Math.round(value * 10) / 10;
const per = value => (value >= 0.95 ? r1(value).toFixed(1) : value.toFixed(1));
const POSITION = { RB: 'running backs', WR: 'wide receivers', TE: 'tight ends', QB: 'quarterbacks' };
const STATUS_RISK = /questionable|doubtful|limited|uncertain|out/i;

const goalLine = p => (num(p?.inside10Carries) || 0) + (num(p?.inside10Targets) || 0);
const redZone = p => (num(p?.redZoneCarries) || 0) + (num(p?.redZoneTargets) || 0);

// Reasons, strongest first, and risks. Each is one plain sentence.
export function reasoning(row) {
  const season = row.historicalPerGame || {}, recent = row.recentSixPerGame || {}, inputs = row.probabilityInputs || {};
  const c = row.components || {}, m = row.matchup || {}, w = row.weather?.forecast || {};
  const games = num(inputs.currentSeasonGames) || num(row.historicalGames) || 0;
  const tdPerGame = num(inputs.currentSeasonTdPerGame) ?? num(season.touchdowns);
  const name = row.playerName;
  const pos = POSITION[row.position] || 'his position';
  const reasons = [], risks = [];
  const add = (weight, text) => reasons.push({ weight, text });

  const gl = goalLine(season), glRecent = goalLine(recent);
  if (gl >= 0.3) {
    const parts = [num(season.inside10Carries) >= 0.3 ? `${per(season.inside10Carries)} carries` : null, num(season.inside10Targets) >= 0.3 ? `${per(season.inside10Targets)} targets` : null].filter(Boolean);
    if (!parts.length) parts.push(`${per(gl)} touches`);
    add(num(c.goalLineOpportunity) ?? 50, `Gets the ball near the goal line: ${parts.join(' and ')} inside the 10 per game this season.`);
  }
  if (redZone(season) >= 1) add((num(c.redZoneOpportunity) ?? 50) - 5, `${per(redZone(season))} red-zone touches and targets per game, ${redZone(recent) > redZone(season) * 1.15 ? `up to ${per(redZone(recent))} over his last six` : redZone(recent) < redZone(season) * 0.85 ? `though only ${per(redZone(recent))} over his last six` : 'steady over his last six'}.`);
  if (tdPerGame !== null && games) {
    const total = Math.round(tdPerGame * games);
    add(num(c.touchdownHistory) ?? 50, `${total} rushing and receiving touchdown${total === 1 ? '' : 's'} in ${games} game${games === 1 ? '' : 's'} this season (${tdPerGame.toFixed(2)} per game).`);
  }
  const vuln = num(m.defensiveVulnerabilityPercentile) ?? num(c.defensiveVulnerability);
  if (vuln !== null && vuln >= 60) add(vuln, `${row.opponent}'s defense has been more generous than ${Math.round(vuln)}% of the league to touchdowns by ${pos}.`);
  const teamTds = num(m.projectedTeamTouchdownsBaseline), league = num(m.leagueTouchdownsPerGame);
  if (teamTds !== null && league && teamTds >= league * 1.1) add(num(c.scoringEnvironment) ?? 50, `${row.team} projects for about ${teamTds.toFixed(1)} touchdowns in this game, above the league's ${league.toFixed(1)}.`);
  const ROLE = { 'Lead-back candidate': 'The lead back', 'Starting receiver': 'A starting receiver', 'Starting tight end': 'The starting tight end', 'Starting quarterback': 'The starting quarterback' };
  if (ROLE[row.roleLabel]) add((num(c.roleCertainty) ?? 50) - 10, `${ROLE[row.roleLabel]} on ${row.team}'s current depth chart.`);

  // Risks
  const status = row.practiceReport?.gameStatus || '';
  if (row.readiness === 'limited' || STATUS_RISK.test(status) && !/monitored/i.test(status)) risks.push(`Injury report: ${status && status !== 'uncertain' ? status : 'status uncertain'}. Check his status before kickoff.`);
  if (/committee|rotational|depth/i.test(row.roleLabel || '')) risks.push(`Shares the work (${(row.roleLabel || '').replace(/ candidate$/i, '').toLowerCase()}), so his touches can swing week to week.`);
  if (gl >= 0.3 && glRecent < gl * 0.7) risks.push(`His goal-line work has dropped lately: ${per(glRecent)} inside-10 touches per game over his last six, down from ${per(gl)}.`);
  if (vuln !== null && vuln <= 35) risks.push(`${row.opponent} has been one of the tougher defenses against ${pos}.`);
  if (games && games < 5) risks.push(`Small sample: only ${games} game${games === 1 ? '' : 's'} of data this season.`);
  if (num(w.windMph) >= 18 && row.position !== 'RB') risks.push(`Windy forecast (${Math.round(w.windMph)} mph) can slow down passing offenses.`);
  if (num(w.precipitationProbability) >= 60) risks.push(`${Math.round(w.precipitationProbability)}% chance of rain or snow.`);
  if (!risks.length) risks.push(`No specific red flags this week, but a touchdown is never a sure thing.`);

  const ordered = reasons.sort((x, y) => y.weight - x.weight).map(r => r.text);
  return { headline: ordered[0] || `${name} grades well across the model's inputs.`, reasons: ordered.slice(1), risks };
}

export function topScorers(td, now = Date.now(), top = TOP) {
  return (td?.rows || [])
    .filter(row => row.launchEligible && num(row.touchdownProbability) !== null && Date.parse(row.kickoffUTC) > now && !/\bout\b/i.test(row.practiceReport?.gameStatus || ''))
    .sort((a, b) => num(b.touchdownProbability) - num(a.touchdownProbability))
    .slice(0, top)
    .map((row, i) => {
      const why = reasoning(row);
      return {
        rank: i + 1, id: String(row.playerId), name: row.playerName, team: row.team, opponent: row.opponent, home: row.homeAway === 'home',
        position: row.position, kickoff: row.kickoffUTC, chance: r1(num(row.touchdownProbability)),
        range: row.probabilityRange ? [r1(num(row.probabilityRange.low)), r1(num(row.probabilityRange.high))] : null,
        ...why
      };
    });
}
