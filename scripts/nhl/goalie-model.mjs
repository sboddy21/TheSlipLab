// NHL goalie-aware game model (Jan 1 2027).
//
// Goals for a team = the shots it should get against this opponent x the
// chance each gets past tonight's goalie, plus a small allowance for empty-net
// and overtime goals. Shots come from each team's shots for and against
// (recent games count more, shrunk toward league average). The goalie's save
// rate is his own, shrunk hard toward league average, because save rates are
// noisy: a backup who has faced 300 shots has told us little.
//
// Starting goalies: confirmed when a source says so; otherwise projected from
// the team's rotation (back-to-backs, recent starts). Every projection says
// which it is.
//
// Inputs are data/nhl/games.json rows: { date, home, away, hs, as, end, hsog,
// asog, goalies: [{ id, name, team, starter, toi, sa, ga }] }.

export const SETTINGS = {
  halfLifeGames: 25,   // a team's shot rates: weight halves every 25 games back
  shotPrior: 10,       // games of league-average shots mixed into each team
  savePrior: 1500,     // shots of league-average save rate mixed into each goalie
  finishPrior: 2500,   // shots of league-average shooting mixed into each team
  extraGoals: 0.35,    // empty-net and overtime goals per game, both teams (refit on data)
  dispersion: 1.1      // variance / mean of the game total (refit on data)
};

const DAY = 86_400_000;
const days = (a, b) => Math.round((Date.parse(`${a}T12:00:00Z`) - Date.parse(`${b}T12:00:00Z`)) / DAY);
const starterOf = (g, team) => g.goalies?.find(x => x.team === team && x.starter) || null;

// League and team numbers from the games before `date`.
export function buildState(games, date, settings = SETTINGS) {
  const s = { ...SETTINGS, ...settings };
  const past = games.filter(g => g.date < date && Number.isFinite(g.hsog) && Number.isFinite(g.asog)).sort((a, b) => a.date.localeCompare(b.date));
  const league = { games: past.length, shots: 0, goals: 0, saves: 0, faced: 0 };
  const teams = new Map(), goalies = new Map();
  const team = t => teams.get(t) || teams.set(t, { log: [], shots: 0, goals: 0 }).get(t);
  for (const g of past) {
    league.shots += g.hsog + g.asog;
    for (const [t, sf, sa, gf] of [[g.home, g.hsog, g.asog, g.hs], [g.away, g.asog, g.hsog, g.as]]) {
      const x = team(t);
      x.log.push({ date: g.date, sf, sa });
      x.shots += sf;
    }
    for (const k of g.goalies || []) {
      if (!Number.isFinite(k.sa) || !Number.isFinite(k.ga)) continue;
      const x = goalies.get(k.id) || goalies.set(k.id, { id: k.id, name: k.name, team: k.team, faced: 0, allowed: 0, starts: 0, last: null }).get(k.id);
      x.faced += k.sa; x.allowed += k.ga; x.team = k.team; x.name = k.name || x.name;
      if (k.starter) { x.starts++; x.last = g.date; }
      league.faced += k.sa; league.saves += k.sa - k.ga;
      // Goals that beat a goalie count toward the shooting team's finishing.
      const shooter = k.team === g.home ? g.away : g.home;
      team(shooter).goals += k.ga;
    }
  }
  const shotsPerTeamGame = past.length ? league.shots / (2 * past.length) : 30;
  const saveRate = league.faced ? league.saves / league.faced : 0.9;
  const rates = new Map();
  for (const [t, x] of teams) {
    let w = 0, sf = 0, sa = 0;
    x.log.slice().reverse().forEach((r, i) => { const wt = 0.5 ** (i / s.halfLifeGames); w += wt; sf += wt * r.sf; sa += wt * r.sa; });
    const mix = v => (v + s.shotPrior * shotsPerTeamGame) / (w + s.shotPrior);
    const finish = (x.goals + s.finishPrior * (1 - saveRate)) / (x.shots + s.finishPrior) / (1 - saveRate);
    rates.set(t, { shotsFor: mix(sf), shotsAgainst: mix(sa), finish, games: x.log.length });
  }
  const goalieRates = new Map([...goalies].map(([id, x]) => [id, { ...x, save: (x.faced - x.allowed + s.savePrior * saveRate) / (x.faced + s.savePrior) }]));
  return { date, settings: s, league: { ...league, shotsPerTeamGame, saveRate }, teams: rates, goalies: goalieRates };
}

// Who starts in net for `team` on `date`, from the games before it.
// Rule: the goalie with the most starts in the team's last 10 games, unless the
// team played yesterday and he started that one, then his partner.
export function projectStarter(games, team, date, { confirmed = null } = {}) {
  if (confirmed) return { ...confirmed, status: 'confirmed' };
  const mine = games.filter(g => g.date < date && (g.home === team || g.away === team)).sort((a, b) => b.date.localeCompare(a.date));
  const recent = mine.slice(0, 10).map(g => starterOf(g, team)).filter(Boolean);
  if (!recent.length) return null;
  const count = new Map();
  for (const k of recent) count.set(k.id, { id: k.id, name: k.name, n: (count.get(k.id)?.n || 0) + 1 });
  const ranked = [...count.values()].sort((a, b) => b.n - a.n);
  const yesterday = mine[0] && days(date, mine[0].date) === 1 ? starterOf(mine[0], team) : null;
  let pick = ranked[0], reason = `started ${ranked[0].n} of the last ${recent.length}`;
  if (yesterday && yesterday.id === pick.id && ranked[1]) { pick = ranked[1]; reason = `back-to-back: ${ranked[0].name} started last night`; }
  return { id: pick.id, name: pick.name, status: 'projected', reason };
}

// Expected goals for each side with these two goalies in net.
export function projectGame(state, home, away, homeGoalieId, awayGoalieId) {
  const L = state.league, s = state.settings;
  const t = id => state.teams.get(id) || { shotsFor: L.shotsPerTeamGame, shotsAgainst: L.shotsPerTeamGame, finish: 1, games: 0 };
  const h = t(home), a = t(away);
  const save = id => state.goalies.get(id)?.save ?? L.saveRate;
  // Shots: team's rate x opponent's allowed rate / league rate.
  const hShots = h.shotsFor * a.shotsAgainst / L.shotsPerTeamGame, aShots = a.shotsFor * h.shotsAgainst / L.shotsPerTeamGame;
  const hGoals = hShots * (1 - save(awayGoalieId)) * h.finish + s.extraGoals / 2;
  const aGoals = aShots * (1 - save(homeGoalieId)) * a.finish + s.extraGoals / 2;
  return { home: hGoals, away: aGoals, total: hGoals + aGoals, homeShots: hShots, awayShots: aShots };
}

// P(total goals > line): negative binomial with variance = dispersion x mean
// (Poisson when dispersion is 1). Half lines only have over/under; whole
// lines can push, so the push chance is returned too.
export function totalChances(mean, line, dispersion = SETTINGS.dispersion) {
  const pmf = [];
  if (dispersion <= 1.001) { let p = Math.exp(-mean); for (let k = 0; k <= 25; k++) { pmf.push(p); p *= mean / (k + 1); } }
  else {
    const r = mean / (dispersion - 1), q = r / (r + mean);
    let p = q ** r;
    for (let k = 0; k <= 25; k++) { pmf.push(p); p *= ((r + k) / (k + 1)) * (1 - q); }
  }
  let over = 0, push = 0;
  pmf.forEach((p, k) => { if (k > line) over += p; else if (k === line) push += p; });
  return { over, under: Math.max(0, 1 - over - push), push };
}

// Walk forward through `games`: each game projected from the games before it.
// Compares the goalie-aware model against the same model with league-average
// goalies, and checks the starter projection against who actually started.
export function backtest(games, { from, settings = SETTINGS } = {}) {
  const sorted = games.slice().sort((a, b) => a.date.localeCompare(b.date) || a.home.localeCompare(b.home));
  const dates = [...new Set(sorted.map(g => g.date))].filter(d => !from || d >= from);
  const rows = [];
  let starters = 0, startersRight = 0;
  for (const date of dates) {
    const state = buildState(sorted, date, settings);
    if (state.league.games < 100) continue;
    for (const g of sorted.filter(x => x.date === date)) {
      const hs = starterOf(g, g.home), as = starterOf(g, g.away);
      if (!hs || !as) continue;
      const actual = g.hs + g.as;
      const withGoalies = projectGame(state, g.home, g.away, hs.id, as.id).total;
      const noGoalies = projectGame(state, g.home, g.away, null, null).total;
      const ph = projectStarter(sorted, g.home, date), pa = projectStarter(sorted, g.away, date);
      for (const [p, real] of [[ph, hs], [pa, as]]) if (p) { starters++; if (p.id === real.id) startersRight++; }
      const projected = ph && pa ? projectGame(state, g.home, g.away, ph.id, pa.id).total : null;
      rows.push({ date, actual, withGoalies, noGoalies, projected, backupIn: [hs, as].some(k => (state.goalies.get(k.id)?.starts || 0) < 15) });
    }
  }
  const mae = (rs, f) => rs.reduce((n, r) => n + Math.abs(f(r) - r.actual), 0) / rs.length;
  const mean = rows.reduce((n, r) => n + r.actual, 0) / (rows.length || 1);
  const sum = rs => ({ games: rs.length, leagueAverage: mae(rs, () => mean), noGoalies: mae(rs, r => r.noGoalies), withGoalies: mae(rs, r => r.withGoalies), bias: rs.reduce((n, r) => n + r.withGoalies - r.actual, 0) / rs.length });
  const withProjection = rows.filter(r => r.projected !== null);
  return {
    all: rows.length ? sum(rows) : null,
    backupGames: rows.filter(r => r.backupIn).length ? sum(rows.filter(r => r.backupIn)) : null,
    projectedStarters: withProjection.length ? { games: withProjection.length, mae: mae(withProjection, r => r.projected) } : null,
    starterAccuracy: starters ? startersRight / starters : null,
    dispersion: rows.length ? rows.reduce((n, r) => n + (r.actual - r.withGoalies) ** 2, 0) / rows.reduce((n, r) => n + r.withGoalies, 0) : null
  };
}

// ---------------------------------------------------------------- goalie book
// What the live board needs for tonight (Jan 1 2027): each goalie's save rate,
// each team's usual starter and shots against, and who is likely in net.
//
// Tested walk-forward on 1,909 games (2025-26 and this season, to Jan 1 2027):
// goals a starting goalie allows, from his shots faced, were predicted better
// by his own save rate (shrunk with 1,000 shots of league average, last season
// counting half) than by the league rate: squared error 2.278 vs 2.296 last
// season, 2.169 vs 2.223 this season. Backups allowed 2.92 goals a game last
// season (starters 2.73) and 3.04 this season (starters 2.77).
export const BOOK = { savePrior: 1000, lastSeasonWeight: 0.5, minFactor: 0.85, maxFactor: 1.2, alertGoals: 0.2 };
const SEASON_SPLIT = '-07-01';
export const USUAL_GAMES = 15;
const seasonStart = date => { const y = Number(date.slice(0, 4)); return date.slice(5) >= '07-01' ? `${y}${SEASON_SPLIT}` : `${y - 1}${SEASON_SPLIT}`; };

export function goalieBook(games, date, book = BOOK) {
  const start = seasonStart(date), lastStart = `${Number(start.slice(0, 4)) - 1}${SEASON_SPLIT}`;
  const past = games.filter(g => g.date < date && g.date >= lastStart).sort((a, b) => a.date.localeCompare(b.date));
  const faced = new Map(), team = new Map();
  let lf = 0, la = 0;
  for (const g of past) {
    const w = g.date >= start ? 1 : book.lastSeasonWeight;
    for (const k of g.goalies || []) {
      if (!Number.isFinite(k.sa) || !Number.isFinite(k.ga)) continue;
      const x = faced.get(k.id) || faced.set(k.id, { id: k.id, name: k.name, team: k.team, sa: 0, ga: 0 }).get(k.id);
      x.sa += w * k.sa; x.ga += w * k.ga;
      if (g.date >= start) { x.team = k.team; x.name = k.name; }
      lf += w * k.sa; la += w * k.ga;
    }
    if (g.date < start) continue;
    for (const [t, sa] of [[g.home, g.asog], [g.away, g.hsog]]) {
      const x = team.get(t) || team.set(t, { games: 0, shotsAgainst: 0, recent: [] }).get(t);
      x.games++; x.shotsAgainst += Number(sa) || 0;
      const s = starterOf(g, t);
      if (s) x.recent.push(s.id);
    }
  }
  const leagueRate = lf ? la / lf : 0.1; // goals per shot
  const goalies = new Map([...faced].map(([id, x]) => [id, { ...x, rate: (x.ga + book.savePrior * leagueRate) / (x.sa + book.savePrior) }]));
  const teams = new Map([...team].map(([t, x]) => {
    // The usual starter: most starts in the team's last USUAL_GAMES games (an injured
    // starter stops being the usual one after a few weeks out).
    const counts = new Map();
    for (const id of x.recent.slice(-USUAL_GAMES)) counts.set(id, (counts.get(id) || 0) + 1);
    const usual = [...counts].sort((a, b) => b[1] - a[1])[0]?.[0] || null;
    return [t, { usual, usualName: goalies.get(usual)?.name || null, shotsAgainst: x.games ? x.shotsAgainst / x.games : 30, games: x.games }];
  }));
  return { date, leagueRate, goalies, teams, book };
}

// Match a name like "Joel Hofer" to a goalie id we know for that team ("J. Hofer").
const plain = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z .'-]/g, '').trim();
export function findGoalie(book, team, fullName) {
  const n = plain(fullName), parts = n.split(/\s+/), last = parts.slice(1).join(' ') || parts[0], first = parts[0]?.[0];
  const mine = [...book.goalies.values()].filter(g => g.team === team);
  const hit = mine.find(g => plain(g.name) === n) || mine.find(g => { const p = plain(g.name); return p.endsWith(` ${last}`) && p[0] === first; })
    || [...book.goalies.values()].find(g => { const p = plain(g.name); return p.endsWith(` ${last}`) && p[0] === first; });
  return hit || null;
}

// Tonight's goalie for one team: a confirmed or likely source first, our
// rotation guess otherwise. effect = goals this goalie adds (or saves) against
// the team's usual starter, over a normal night of shots.
export function tonightsGoalie(book, games, team, date, source = null) {
  const t = book.teams.get(team);
  let pick = null;
  if (source?.name) {
    const known = findGoalie(book, team, source.name);
    pick = { id: known?.id || null, name: source.name, status: source.status, source: 'Daily Faceoff' };
  } else {
    const p = projectStarter(games, team, date);
    if (p) pick = { id: p.id, name: book.goalies.get(p.id)?.name || p.name, status: 'projected', source: 'rotation', reason: p.reason };
  }
  if (!pick) return null;
  // A goalie with no NHL shots this season or last is rated as a backup would be.
  const rate = book.goalies.get(pick.id)?.rate ?? book.leagueRate * 1.07;
  const usualRate = book.goalies.get(t?.usual)?.rate ?? book.leagueRate;
  const factor = Math.min(book.book.maxFactor, Math.max(book.book.minFactor, rate / book.leagueRate));
  const effect = (rate - usualRate) * (t?.shotsAgainst || 30);
  const usual = !t?.usual || pick.id === t.usual;
  const usualFactor = Math.min(book.book.maxFactor, Math.max(book.book.minFactor, usualRate / book.leagueRate));
  return { ...pick, usual, usualName: t?.usualName || null, savePct: +(1 - rate).toFixed(3), factor: +factor.toFixed(3), usualFactor: +usualFactor.toFixed(3), effect: +effect.toFixed(2), alert: !usual && effect >= book.book.alertGoals };
}

// A skater's goal chance against this goalie: the chance as an expected-goals
// rate, scaled by how many more (or fewer) shots the goalie lets in.
export function adjustGoalChance(pct, factor) {
  if (!Number.isFinite(pct) || !Number.isFinite(factor) || factor === 1) return pct;
  const p = Math.min(0.95, Math.max(0, pct / 100));
  return +((1 - Math.exp(Math.log(1 - p) * factor)) * 100).toFixed(1);
}
