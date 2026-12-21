// Builds the two files the MLB page reads, from the files the MLB refresh
// already publishes:
//   website/data/mlb_page.json   today's games and the three boards (small)
//   website/data/mlb_cards.json  everything a player card shows (loaded on open)
// Every number is a real stat, a real measurement or the graded HR chance:
// no 0-100 composite scores.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { canonical, windRelative } from './build_mlb_parks.mjs';

const TEAM_ABBR = {
  'Arizona Diamondbacks': 'ARI', 'Athletics': 'ATH', 'Oakland Athletics': 'ATH', 'Atlanta Braves': 'ATL', 'Baltimore Orioles': 'BAL',
  'Boston Red Sox': 'BOS', 'Chicago Cubs': 'CHC', 'Chicago White Sox': 'CWS', 'Cincinnati Reds': 'CIN', 'Cleveland Guardians': 'CLE',
  'Colorado Rockies': 'COL', 'Detroit Tigers': 'DET', 'Houston Astros': 'HOU', 'Kansas City Royals': 'KC', 'Los Angeles Angels': 'LAA',
  'Los Angeles Dodgers': 'LAD', 'Miami Marlins': 'MIA', 'Milwaukee Brewers': 'MIL', 'Minnesota Twins': 'MIN', 'New York Mets': 'NYM',
  'New York Yankees': 'NYY', 'Philadelphia Phillies': 'PHI', 'Pittsburgh Pirates': 'PIT', 'San Diego Padres': 'SD', 'San Francisco Giants': 'SF',
  'Seattle Mariners': 'SEA', 'St. Louis Cardinals': 'STL', 'Tampa Bay Rays': 'TB', 'Texas Rangers': 'TEX', 'Toronto Blue Jays': 'TOR',
  'Washington Nationals': 'WSH'
};
export const abbr = team => TEAM_ABBR[team] || String(team || '').split(' ').pop().slice(0, 3).toUpperCase();
const num = value => (value === null || value === undefined || value === '' || !Number.isFinite(Number(value)) ? null : Number(value));
const r = (value, digits = 3) => (num(value) === null ? null : Number(Number(value).toFixed(digits)));
const list = x => (Array.isArray(x) ? x : x && typeof x === 'object' ? Object.values(x) : []);
const innings = ip => { const [whole, part] = String(ip ?? '').split('.'); const w = Number(whole); return Number.isFinite(w) ? w + (Number(part) || 0) / 3 : 0; };

// Season line from MLB's own season stats (the file the HR board publishes).
export function seasonLine(h = {}) {
  const hits = num(h.hits) ?? 0, doubles = num(h.doubles) ?? 0, triples = num(h.triples) ?? 0, hr = num(h.hr ?? h.homeRuns) ?? 0;
  const pa = num(h.plateAppearances ?? h.pa) ?? 0, ab = num(h.atBats ?? h.ab) ?? 0;
  if (!pa) return null;
  const tb = hits + doubles + 2 * triples + 3 * hr;
  return { pa, ab, hits, hr, rbi: num(h.rbi) ?? 0, avg: r(h.avg), obp: r(h.obp), slg: r(h.slg), ops: r(h.ops), iso: ab ? r((tb - hits) / ab) : null, tb, k: num(h.strikeOuts ?? h.k) };
}

// Expected hits and total bases tonight: the player's real season rate per
// plate appearance times his expected plate appearances. A plain baseline.
export function expectations(season, expectedPa) {
  if (!season?.pa || !(expectedPa > 0)) return null;
  return { hits: r(season.hits / season.pa * expectedPa, 2), tb: r(season.tb / season.pa * expectedPa, 2) };
}

const split = s => (s && num(s.pa) ? { pa: num(s.pa), avg: r(s.avg), obp: r(s.obp), slg: r(s.slg), ops: r(s.ops ?? (num(s.obp) + num(s.slg))), hr: num(s.hr) } : null);
// 5x5 grid (catcher's view). ab = at-bats ending in that zone, so thin cells
// can be shown as too small to judge.
const zoneGrid = zones => (zones?.slg?.length === 25 ? { slg: zones.slg.map(v => r(v)), hr: (zones.hr || []).map(v => num(v) ?? 0), ab: (zones.raw || []).map(c => num(c?.ab) ?? 0) } : null);

export function bullpenSummary(relievers) {
  const rows = relievers.filter(p => innings(p.inningsPitched) > 0);
  const ip = rows.reduce((s, p) => s + innings(p.inningsPitched), 0);
  if (!ip) return null;
  const er = rows.reduce((s, p) => s + (num(p.era) ?? 0) * innings(p.inningsPitched) / 9, 0);
  const hr = rows.reduce((s, p) => s + (num(p.homeRunsAllowed) ?? 0), 0);
  return {
    innings: r(ip, 1), era: r(er / ip * 9, 2), hrPer9: r(hr / ip * 9, 2), relievers: rows.length,
    mostHomers: rows.filter(p => innings(p.inningsPitched) >= 10).sort((a, b) => num(b.hr9) - num(a.hr9)).slice(0, 3)
      .map(p => ({ name: p.name || p.pitcher, hand: p.hand, innings: p.inningsPitched, hrPer9: r(p.hr9, 2), homeRuns: num(p.homeRunsAllowed) }))
  };
}

export function buildMlbPage({ games, matchups, tracking, homeRuns, cards, pitchDamage, zones, bullpen, weather, decision, parks, now = Date.now() }) {
  const byId = rows => new Map(list(rows).map(row => [String(row.playerId ?? row.mlbId ?? row.id), row]));
  const trackingById = byId(tracking?.players), hrById = byId(homeRuns), cardById = byId(cards?.players), pitchById = byId(pitchDamage?.players), decisionById = byId(decision?.allPlayers);
  const hitterZones = zones?.players || {}, pitcherZones = zones?.pitchers || {};
  const zoneFor = (map, id) => map[String(id)] || list(map).find(z => String(z.playerId ?? z.mlbId) === String(id));
  const weatherByVenue = new Map(list(weather?.weather).map(w => [canonical(w.venue), w]));
  const parkByVenue = new Map(list(parks?.parks).map(p => [canonical(p.name), p]));
  const parksUsed = {};
  const relieversByTeam = new Map();
  for (const p of list(bullpen?.players)) relieversByTeam.set(p.team, [...(relieversByTeam.get(p.team) || []), p]);
  const matchupByGame = new Map(list(matchups?.games).map(g => [String(g.gamePk), g]));

  const pitchers = {}, players = [], cardData = {};
  const gameRows = list(games?.games).map(game => {
    const m = matchupByGame.get(String(game.gamePk)) || {};
    const w = weatherByVenue.get(canonical(game.venue));
    const park = parkByVenue.get(canonical(game.venue));
    if (park) parksUsed[park.name] = { name: park.name, roof: park.roof, elevation: park.elevation, azimuth: park.azimuth, dimensions: park.dimensions, wall: park.wall, outline: park.outline };
    for (const side of ['away', 'home']) {
      const p = m[`${side}Pitcher`];
      if (p?.id && !pitchers[p.id]) {
        const s = p.stats || {};
        pitchers[p.id] = { id: String(p.id), name: p.name, hand: p.side || null, team: p.team,
          stats: s.inningsPitched ? { era: r(s.era, 2), whip: r(s.whip, 2), innings: s.inningsPitched, homeRuns: num(s.homeRuns), hrPer9: r(s.hrPer9, 2), kPer9: r(s.kPer9, 2), bbPer9: r(s.bbPer9, 2) } : null,
          zones: zoneGrid(zoneFor(pitcherZones, p.id)?.zones) };
      }
    }
    return {
      id: String(game.gamePk), start: game.gameDate, status: game.status, state: game.abstractStatus === 'Final' ? 'post' : game.abstractStatus === 'Live' ? 'in' : 'pre',
      inning: game.abstractStatus === 'Live' ? `${game.inningHalf || ''} ${game.currentInning || ''}`.trim() : null,
      venue: game.venue, park: park?.name || null,
      away: { name: game.awayTeam, abbr: abbr(game.awayTeam), score: num(game.awayScore), pitcherId: m.awayPitcher?.id ? String(m.awayPitcher.id) : null, lineup: game.awayLineupStatus || null, bullpen: bullpenSummary(relieversByTeam.get(game.awayTeam) || []) },
      home: { name: game.homeTeam, abbr: abbr(game.homeTeam), score: num(game.homeScore), pitcherId: m.homePitcher?.id ? String(m.homePitcher.id) : null, lineup: game.homeLineupStatus || null, bullpen: bullpenSummary(relieversByTeam.get(game.homeTeam) || []) },
      weather: w && num(w.temp) !== null ? {
        tempF: num(w.temp), windMph: num(w.windSpeed), windFrom: w.windCompass || null, windFromDeg: num(w.windDirection), humidity: num(w.humidity),
        precipChance: num(w.precipChance), forecastFor: w.forecastFor || null,
        wind: windRelative(num(w.windDirection), num(park?.azimuth), num(w.windSpeed))
      } : null,
      _hitters: m.hitters || {}
    };
  });

  for (const game of gameRows) {
    for (const side of ['away', 'home']) {
      const team = game[side], opp = game[side === 'away' ? 'home' : 'away'];
      for (const hitter of list(game._hitters[side])) {
        const id = String(hitter.playerId ?? hitter.mlbId ?? '');
        if (!id) continue;
        const t = trackingById.get(id) || {}, hr = hrById.get(id) || {}, card = cardById.get(id) || {}, d = decisionById.get(id) || {};
        const season = seasonLine(hitter.stats?.hitter || hr.stats?.hitter);
        const expectedPa = num(t.expectedPlateAppearances);
        const chance = num(t.realHrProbability);
        if (!season || chance === null) continue;
        const exp = expectations(season, expectedPa);
        players.push({
          id, name: hitter.player || hitter.name, team: team.abbr, opp: opp.abbr, home: side === 'home', gameId: game.id,
          spot: num(t.lineupSpot ?? hitter.lineupSpot), confirmed: Boolean(t.confirmedLineup ?? hitter.confirmedLineup),
          bats: hitter.batSide || card.batSide || null, pitcherId: opp.pitcherId,
          hrChance: chance, hrRank: num(t.rawHrEventScore), expectedPa,
          expHits: exp?.hits ?? null, expTb: exp?.tb ?? null,
          hr: season.hr, avg: season.avg, ops: season.ops
        });
        const sc = zoneFor(hitterZones, id), form = sc?.recentForm?.season;
        cardData[id] = {
          season, splits: { vsL: split(card.splits?.vsLhp), vsR: split(card.splits?.vsRhp), day: split(card.splits?.day), night: split(card.splits?.night) },
          statcast: form?.battedBalls ? { windowDays: num(form.days), battedBalls: num(form.battedBalls), exitVelo: r(form.avgExitVelocity, 1), launchAngle: r(form.avgLaunchAngle, 1), hardHit: r(form.hardHitRate), barrel: r(form.barrelRate), sweetSpot: r(form.sweetSpotRate), xwobacon: r(form.xwobaOnContact) } : null,
          recent: { last7: card.last7 || null, last15: card.last15 || null, games: list(card.gameLogs).slice(0, 7).map(g => ({ date: g.date, opp: abbr(g.opponent), ab: num(g.ab), h: num(g.hits), hr: num(g.hr), rbi: num(g.rbi), tb: num(g.tb), k: num(g.k) })) },
          pitches: list(pitchById.get(id)?.pitchDamage).filter(p => num(p.pitches) >= 20).sort((a, b) => num(b.pitches) - num(a.pitches))
            .map(p => ({ pitch: p.label, seen: num(p.pitches), inPlay: num(p.ballsInPlay), avg: r(p.avg), slg: r(p.slg), hr: num(p.hr), whiff: r(p.whiff) })),
          zones: zoneGrid(sc?.zones),
          lineup: { spot: num(t.lineupSpot ?? hitter.lineupSpot), confirmed: Boolean(t.confirmedLineup), expectedPa, before: d.hitterBefore || null, after: d.hitterAfter || null }
        };
      }
    }
    delete game._hitters;
  }
  const rankHr = [...players].sort((a, b) => b.hrChance - a.hrChance || (b.hrRank ?? 0) - (a.hrRank ?? 0));
  return {
    page: {
      schemaVersion: 1, sport: 'MLB', date: games?.date, generatedAt: new Date(now).toISOString(),
      probabilitiesAt: tracking?.generatedAt || null, hrModel: list(tracking?.players)[0]?.probabilityModel || 'raw',
      games: gameRows, pitchers, players: rankHr, parks: parksUsed, parkAngles: parks?.angles || null
    },
    cards: { schemaVersion: 1, sport: 'MLB', date: games?.date, generatedAt: new Date(now).toISOString(), players: cardData }
  };
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const data = new URL('../../website/data/', import.meta.url);
  const read = async (file, fallback = null) => { try { return JSON.parse(await fs.readFile(new URL(file, data), 'utf8')); } catch { return fallback; } };
  const games = await read('mlb_games_today.json');
  if (!games) { console.log('MLB page: no games file, skipped'); process.exit(0); }
  const { page, cards } = buildMlbPage({
    games, matchups: await read('game_pitcher_matchups.json'), tracking: await read('hr_probability_tracking.json'),
    homeRuns: await read('mlb_home_runs.json', []), cards: await read('player_card_data.json'), pitchDamage: await read('pitch_type_damage.json'),
    zones: await read('statcast_zones.json'), bullpen: await read('bullpen_relievers.json'), weather: await read('mlb_weather.json'), decision: await read('hr_decision_center.json'), parks: await read('mlb_parks.json')
  });
  for (const [file, payload] of [['mlb_page.json', page], ['mlb_cards.json', cards]]) {
    const target = new URL(file, data);
    await fs.writeFile(new URL(`${target.href}.tmp`), `${JSON.stringify(payload)}\n`);
    await fs.rename(new URL(`${target.href}.tmp`), target);
  }
  console.log(`MLB page: ${page.games.length} games, ${page.players.length} hitters`);
}
