// The Slip Lab connector for AI apps (Claude, ChatGPT, Grok), step 1 (Dec 29
// 2026): read-only tools over the site's own published numbers. Pure: the API
// (website/api/mcp.mjs) loads the data files and passes them in.
//
// Honesty rules are part of every answer: chances are our calibrated model's,
// prices are the books' (via PropLine), nothing is a lock, and the track record
// includes the misses.
import { topScorers } from '../../scripts/nfl/touchdown_ai_core.mjs';
import { NBA_POSTING } from './nba-prop-chance.mjs';
import { half } from './player-number.mjs';
import { farFromLine } from './model-line.mjs';

export const SPORTS = ['NBA', 'NHL', 'NFL', 'NCAAM', 'CFB'];
const american = n => (n > 0 ? `+${n}` : String(n));
// The win rate a price needs to break even, before the book's cut is removed.
export const breakEven = price => (Number.isFinite(price) ? Math.round((price < 0 ? -price / (-price + 100) : 100 / (price + 100)) * 1000) / 10 : null);
const r1 = v => (v == null || !Number.isFinite(Number(v)) ? null : Math.round(Number(v) * 10) / 10);
// Best book price per player, stat, line and side (same rule as the X bot:
// the highest payout among the books PropLine returned).
function nbaRows(cards, lines, now) {
  const index = new Map();
  for (const l of lines?.lines || []) {
    const key = `${l.gameId}:${l.playerId}:${l.market}:${l.line}`;
    const q = index.get(key) || index.set(key, { over: [], under: [] }).get(key);
    if (Number.isFinite(l.overOdds)) q.over.push({ book: l.book, price: l.overOdds, decimal: l.overDecimalOdds, at: l.fetchedAt });
    if (Number.isFinite(l.underOdds)) q.under.push({ book: l.book, price: l.underOdds, decimal: l.underDecimalOdds, at: l.fetchedAt });
  }
  const rows = [];
  for (const p of cards?.players || []) {
    if (p.injury || !(Date.parse(p.start) > now)) continue;
    for (const [stat, s] of Object.entries(p.stats || {})) {
      if (s.line == null || s.projection == null || !s.chance) continue;
      const list = index.get(`${p.gameId}:${p.id}:${stat}:${s.line}`)?.[s.chance.side] || [];
      if (!list.length) continue;
      rows.push({ player: p, stat, side: s.chance.side, line: s.line, projection: s.projection, pct: s.chance.pct, last10: s.last10Over, best: list.reduce((a, b) => (b.decimal > a.decimal ? b : a)) });
    }
  }
  return rows;
}
const timeET = iso => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET' : null);

export const INSTRUCTIONS = `The Slip Lab: sports betting research (NBA, NHL, NFL, college basketball, college football).
Rules for using these numbers:
- Chances are The Slip Lab model's calibrated chances, saved before games and graded after, misses included. A 60% chance still misses 4 times in 10. Never call anything a lock or guaranteed.
- Prices and lines are the sportsbooks' (via PropLine) at the time shown. Say which book and how old the price is; tell the user to confirm at the book.
- Compare a chance to the price's break-even before calling anything worth a bet; "no bet" is a fine answer.
- For how reliable the model is, use get_track_record.
- If a tool returns nothing, say so. Do not fill gaps from memory.`;

export const TOOLS = [
  { name: 'get_board', title: "Tonight's board",
    description: "The Slip Lab's board for games that haven't started yet. NBA: player props we post (rebounds for now) with our projection, calibrated chance and the best price by book. NHL: goal chances and shot projections. NFL: anytime-TD chances and player props. NCAAM: winner picks with win chance. CFB: projected scores (a warning marks games far from the betting line).",
    inputSchema: { type: 'object', properties: { sport: { type: 'string', enum: SPORTS, description: 'League' }, limit: { type: 'integer', minimum: 1, maximum: 25, default: 10 } }, required: ['sport'] } },
  { name: 'lookup_player', title: 'Player lookup',
    description: "One player's card: tonight's opponent and start, our projection, line, calibrated chance (where we have one), his last 10 games against the line, and the reasons for and against. NBA, NHL and NFL.",
    inputSchema: { type: 'object', properties: { name: { type: 'string', description: 'Player name, full or partial' }, sport: { type: 'string', enum: ['NBA', 'NHL', 'NFL'] } }, required: ['name'] } },
  { name: 'get_track_record', title: 'Track record',
    description: 'How The Slip Lab has done: graded results by sport, including how often each chance level actually happened, and for the NBA how far projections miss by stat next to the sportsbook line. Misses included.',
    inputSchema: { type: 'object', properties: { sport: { type: 'string', description: 'Optional: NBA, NHL, NFL, NCAAM, CFB, MLB, WNBA' } } } },
  { name: 'get_vulnerable_defense', title: 'Most vulnerable defense',
    description: "The defenses playing next that give up the most in one area, and the players our projection already backs against them. Context, not a pick: the line already prices in the matchup.",
    inputSchema: { type: 'object', properties: { sport: { type: 'string', enum: ['NBA', 'NHL', 'NFL'] } }, required: ['sport'] } }
];
export const FILES = {
  get_board: { NBA: ['nba_cards.json', 'nba_market_lines.json'], NHL: ['nhl_cards.json'], NFL: ['nfl_td_decision_center.json', 'nfl_props.json'], NCAAM: ['ncaam_board.json'], CFB: ['cfb_board.json'] },
  lookup_player: { NBA: ['nba_cards.json'], NHL: ['nhl_cards.json'], NFL: ['nfl_cards.json'] },
  get_track_record: ['track_record.json', 'nba_calibration.json'],
  get_vulnerable_defense: { NBA: ['nba_cards.json'], NHL: ['nhl_cards.json'], NFL: ['nfl_cards.json'] }
};

export function board(sport, data, { now = Date.now(), limit = 10 } = {}) {
  const n = Math.max(1, Math.min(25, Number(limit) || 10));
  if (sport === 'NBA') {
    const rows = nbaRows(data['nba_cards.json'], data['nba_market_lines.json'], now)
      .filter(r => NBA_POSTING[r.stat] && r.pct != null).sort((a, b) => b.pct - a.pct).slice(0, n);
    return { sport, asOf: data['nba_market_lines.json']?.fetchedAt || null, note: 'Rebounds only for now: our assists and threes chances are paused until they test better.',
      plays: rows.map(r => ({ player: r.player.name, team: r.player.team, opponent: r.player.opponent, start: timeET(r.player.start), bet: `${r.side === 'over' ? 'Over' : 'Under'} ${r.line} ${r.stat}`,
        projection: half(r.projection), chance: `${Math.round(r.pct)}%`, lastTen: `${r.side === 'over' ? r.last10 : 10 - r.last10} of 10 went this way`, bestPrice: `${american(r.best.price)} at ${r.best.book}`, priceAsOf: timeET(r.best.at), breakEven: `${breakEven(r.best.price)}%` })) };
  }
  if (sport === 'NHL') {
    const cards = data['nhl_cards.json'];
    const players = (cards?.players || []).filter(p => p.start && Date.parse(p.start) > now && p.stats?.goals?.chance != null)
      .sort((a, b) => b.stats.goals.chance - a.stats.goals.chance).slice(0, n);
    return { sport, asOf: cards?.generatedAt || null, note: 'No sportsbook prices for NHL props; chances only.',
      plays: players.map(p => ({ player: p.name, team: p.team, opponent: p.opponent, start: timeET(p.start), goalChance: `${p.stats.goals.chance}%`, shotsProjection: r1(p.stats.shots?.projection) })) };
  }
  if (sport === 'NFL') {
    const td = data['nfl_td_decision_center.json'], props = data['nfl_props.json'];
    const tds = td?.probabilityModel && td.probabilityModel !== 'raw' ? topScorers(td, now, n) : [];
    const rows = (props?.rows || []).filter(r => Date.parse(r.kickoff) > now && r.pick && r.pickChance && r.line != null)
      .sort((a, b) => b.pickChance - a.pickChance).slice(0, n);
    return { sport, asOf: td?.generatedAt || props?.generatedAt || null,
      touchdowns: tds.map(p => ({ player: p.name, team: p.team, opponent: p.opponent, kickoff: timeET(p.kickoff), anytimeTdChance: `${p.chance}%`, why: p.headline || null })),
      props: rows.map(r => ({ player: r.name, team: r.team, opponent: r.opponent, kickoff: timeET(r.kickoff), bet: `${r.pick === 'over' ? 'Over' : 'Under'} ${r.line} ${r.market}`, projection: r1(r.projection), chance: `${Math.round(r.pickChance * 100)}%` })) };
  }
  if (sport === 'NCAAM') {
    const b = data['ncaam_board.json'], team = t => t?.shortName || t?.name || '';
    const games = (b?.games || []).filter(g => g.state === 'pre' && Date.parse(g.kickoff) > now && g.prediction?.eligible && g[g.prediction.side])
      .sort((x, y) => y.prediction.probability - x.prediction.probability).slice(0, n);
    return { sport, asOf: b?.generatedAt || null, picks: games.map(g => { const s = g.prediction.side, o = s === 'home' ? 'away' : 'home';
      return { pick: team(g[s]), opponent: team(g[o]), tipoff: timeET(g.kickoff), winChance: `${Math.round(g.prediction.probability * 100)}%` }; }) };
  }
  if (sport === 'CFB') {
    const b = data['cfb_board.json'], team = t => t?.location || t?.name || '';
    const games = (b?.games || []).filter(g => g.state === 'pre' && !g.canceled && g.projection && Date.parse(g.date) > now)
      .sort((x, y) => Date.parse(x.date) - Date.parse(y.date)).slice(0, n);
    return { sport, asOf: b?.generatedAt || null, games: games.map(g => ({ away: team(g.away), home: team(g.home), kickoff: timeET(g.date),
      projected: `${team(g.away)} ${Math.round(g.projection.awayScore)}, ${team(g.home)} ${Math.round(g.projection.homeScore)}`,
      ...(farFromLine(g.projection.margin, g.market?.homeSpread) ? { warning: 'Far from the betting line: usually opt-outs or injuries our ratings can\'t see. Don\'t lean on this projection.' } : {}) })) };
  }
  throw new Error(`Unknown sport: ${sport}`);
}

const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z ]/g, '').trim();
export function lookupPlayer(name, data, { sport } = {}) {
  const q = norm(name);
  if (!q) throw new Error('Give a player name.');
  const found = [];
  for (const s of sport ? [sport] : ['NBA', 'NHL', 'NFL']) {
    const file = FILES.lookup_player[s][0];
    for (const p of data[file]?.players || []) if (norm(p.name).includes(q)) found.push({ sport: s, p });
  }
  if (!found.length) return { found: false, message: `No ${sport || ''} player matching "${name}" on tonight's boards.`.replace('  ', ' ') };
  if (found.length > 5) return { found: false, message: `More than 5 players match "${name}". Use the full name.`, matches: found.slice(0, 10).map(f => `${f.p.name} (${f.p.team}, ${f.sport})`) };
  return { found: true, players: found.map(({ sport: s, p }) => {
    const stats = p.stats || p.markets || {};
    return { sport: s, name: p.name, team: p.team, opponent: p.opponent, start: timeET(p.start || p.kickoff), injury: p.injury || null,
      markets: Object.entries(stats).map(([stat, m]) => ({
        market: stat, projection: half(m.projection ?? null) ?? null, line: m.line ?? m.mark ?? null,
        chance: m.chance == null ? null : typeof m.chance === 'object' ? `${m.chance.side} ${Math.round(m.chance.pct)}%` : `${m.chance}%`,
        lastTen: (m.last10 || []).map(g => g.v), lastTenOverLine: m.last10Over ?? null,
        reasonsOver: (m.case?.over || []).map(c => c.text), reasonsUnder: (m.case?.under || []).map(c => c.text) })) };
  }) };
}

// NBA by stat: how far our projections miss, against how far the sportsbook's
// own line misses on the same games. Closer than the line is the real test.
export function nbaByStat(calibration) {
  const m = calibration?.markets;
  if (!m) return null;
  return Object.entries(m).map(([stat, x]) => ({ stat, gradedPlayers: x.samples, typicalMiss: x.mae,
    vsSportsbookLine: x.vsLine?.samples ? { games: x.vsLine.samples, ourMiss: x.vsLine.projectionMae, lineMiss: x.vsLine.lineMae } : null }));
}

export function trackRecord(record, { sport, calibration } = {}) {
  const want = sport ? String(sport).toUpperCase() : null;
  const sports = (record?.sports || []).filter(s => !want || String(s.sport).toUpperCase() === want);
  return { asOf: record?.generatedAt || null, sports: sports.map(s => ({ sport: s.sport, headline: s.headline ? `${s.headline.value} ${s.headline.label}` : null, detail: s.detail || null, note: s.note || null,
    table: s.table ? { title: s.table.title, columns: s.table.columns, rows: s.table.rows } : null,
    ...(String(s.sport).toUpperCase() === 'NBA' && nbaByStat(calibration) ? { byStat: nbaByStat(calibration), byStatNote: 'Typical miss of our projection by stat, and on games with a sportsbook line, our miss next to the line\'s own miss.' } : {}) })),
    comingBack: record?.comingBack || [] };
}

export function vulnerableDefense(sport, cards, { now = Date.now() } = {}) {
  const list = (cards?.vulnerable || []).filter(v => !v.start || Date.parse(v.start) > now);
  return { sport, asOf: cards?.generatedAt || null, note: 'Context, not a pick: the line already prices in the matchup. Players listed are ones our projection already has over on its own.',
    defenses: list.map(v => ({ defense: v.defense, opponent: v.offense, start: timeET(v.start), weakness: v.headline, number: v.value, rank: `${v.rank} of ${v.of}`,
      players: (v.props || []).map(p => ({ player: p.name, bet: p.label, projection: p.projection, chance: p.chance == null ? null : `${p.chance}%` })) })) };
}
