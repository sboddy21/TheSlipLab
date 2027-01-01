// Discord market posts: each sport's sportsbook lines (spreads, totals,
// moneylines from the ESPN scoreboard), the model's picks against those lines,
// and a graded recap the next morning with a running record per market.
// Pure functions; scripts/x/markets-run.mjs fetches, sends and keeps the ledger.
//
// Honesty rules, kept in code:
//   - Lines are labeled as sportsbook numbers, not picks.
//   - Only college basketball winners are labeled proven (82%+ graded this
//     season). Every other market says "not yet proven" until its own graded
//     record says otherwise, and every pick is graded, misses included.
//   - No pick without a model behind it: NBA and NFL game spreads/totals are
//     posted as lines only, because there is no team-score model for them.
import { easternDate, easternParts } from './posts.mjs';
import { half } from '../../website/lib/player-number.mjs';
import { calibratedOver, NBA_POSTING } from '../../website/lib/nba-prop-chance.mjs';

export const SPORTS = {
  NBA: { label: 'NBA', emoji: '🏀', path: 'basketball/nba', query: 'limit=100' },
  NFL: { label: 'NFL', emoji: '🏈', path: 'football/nfl', query: 'limit=100' },
  NHL: { label: 'NHL', emoji: '🏒', path: 'hockey/nhl', query: 'limit=100' },
  NCAAM: { label: 'College basketball', emoji: '🏀', path: 'basketball/mens-college-basketball', query: 'groups=50&limit=400' },
  CFB: { label: 'College football', emoji: '🏈', path: 'football/college-football', query: 'groups=80&limit=200' }
};
export const scoreboardUrl = (sport, date) => `https://site.api.espn.com/apis/site/v2/sports/${SPORTS[sport].path}/scoreboard?dates=${date.replaceAll('-', '')}&${SPORTS[sport].query}`;

const MIN = 60e3, HOUR = 60 * MIN;
const num = v => { if (v === null || v === undefined || v === '') return null; const n = Number(String(v).replace(/^[ou]/i, '')); return Number.isFinite(n) ? n : null; };
export const price = n => (n === null || n === undefined ? '—' : n > 0 ? `+${n}` : String(n));
const spreadText = n => (n === 0 ? 'PK' : n > 0 ? `+${n}` : String(n));
const timeET = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
const shortDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// ---------------------------------------------------------------- ESPN games

export function parseEvent(event) {
  const c = event?.competitions?.[0];
  if (!c) return null;
  const side = s => c.competitors?.find(t => t.homeAway === s);
  const h = side('home'), a = side('away');
  if (!h || !a) return null;
  const team = t => ({ id: String(t.team?.id ?? ''), abbr: t.team?.abbreviation || t.team?.shortDisplayName || '?', name: t.team?.shortDisplayName || t.team?.displayName || t.team?.abbreviation || '?', score: num(t.score) });
  const status = event.status?.type || c.status?.type || {};
  const o = c.odds?.[0];
  let homeSpread = num(o?.pointSpread?.home?.close?.line);
  const awaySpread = num(o?.pointSpread?.away?.close?.line);
  if (homeSpread === null && awaySpread !== null) homeSpread = -awaySpread;
  const total = num(o?.total?.over?.close?.line) ?? num(o?.overUnder);
  return {
    id: String(event.id), kickoff: event.date, state: status.state || 'unknown',
    completed: status.completed === true, canceled: /CANCEL|POSTPON/.test(status.name || ''),
    home: team(h), away: team(a),
    line: o ? { provider: o.provider?.displayName || o.provider?.name || 'ESPN', homeSpread, total, homeML: num(o.moneyline?.home?.close?.odds), awayML: num(o.moneyline?.away?.close?.odds) } : null
  };
}

// The day's games that haven't started, and the time the post can go out:
// from 4 hours before the first start (never before 7:30 AM ET) until 10
// minutes before it.
export function todaysOpenGames(events, now) {
  const today = easternDate(now);
  return (events || []).map(parseEvent).filter(g => g && !g.canceled && g.state === 'pre' && Date.parse(g.kickoff) > now && easternDate(Date.parse(g.kickoff)) === today)
    .sort((x, y) => Date.parse(x.kickoff) - Date.parse(y.kickoff));
}
export function inMarketWindow(games, now) {
  if (!games.length) return false;
  const until = Date.parse(games[0].kickoff) - now;
  return until <= 4 * HOUR && until >= 10 * MIN && easternParts(now).minutes >= 7.5 * 60;
}

// Discord messages stay under 2,000 characters: long slates are split.
function chunk(header, lines, footer) {
  const out = []; let body = [];
  const fits = rows => `${header}\n\`\`\`\n${rows.join('\n')}\n\`\`\`${footer ? `\n${footer}` : ''}`.length <= 1900;
  for (const row of lines) { if (!fits([...body, row]) && body.length) { out.push(body); body = []; } body.push(row); }
  if (body.length) out.push(body);
  return out.map((rows, i) => `${i ? `${header} (cont.)` : header}\n\`\`\`\n${rows.join('\n')}\n\`\`\`${i === out.length - 1 && footer ? `\n${footer}` : ''}`);
}

export function linesPost(sport, games, now) {
  const priced = games.filter(g => g.line && (g.line.homeSpread !== null || g.line.total !== null || g.line.homeML !== null));
  if (!priced.length) return null;
  const date = easternDate(now), S = SPORTS[sport];
  const books = [...new Set(priced.map(g => g.line.provider))].join(', ');
  const rows = priced.map(g => {
    const l = g.line;
    const fav = l.homeSpread === null ? null : l.homeSpread <= 0 ? `${g.home.abbr} ${spreadText(l.homeSpread)}` : `${g.away.abbr} ${spreadText(-l.homeSpread)}`;
    return [timeET(g.kickoff).padEnd(8), `${g.away.abbr} @ ${g.home.abbr}`.padEnd(15), (fav || '').padEnd(13), (l.total !== null ? `O/U ${l.total}` : '').padEnd(10),
      l.homeML !== null || l.awayML !== null ? `${g.away.abbr} ${price(l.awayML)} / ${g.home.abbr} ${price(l.homeML)}` : ''].join(' ').trimEnd();
  });
  return { id: `lines:${sport}:${date}`, sport, kind: 'lines', date, channel: 'lines',
    messages: chunk(`${S.emoji} **${S.label} lines · ${shortDate(date)}** (${books} via ESPN). Sportsbook numbers, not picks.`, rows, '') };
}

// --------------------------------------------------------------------- picks

const MARKET_NAMES = { spread: 'Spread', total: 'Total', moneyline: 'Winner', player_points: 'Points', player_rebounds: 'Rebounds', player_assists: 'Assists', player_threes: 'Threes', player_pass_yds: 'Passing yards', player_rush_yds: 'Rushing yards', player_receptions: 'Receptions', player_pass_tds: 'Passing TDs', player_reception_yds: 'Receiving yards' };
// Only markets with a strong graded record are "proven"; the rest say so.
export const PROVEN = new Set(['NCAAM:moneyline']);
// Paused Jan 1 2027 until the models know who's playing: NHL totals (no
// starting goalies yet) and college football spreads and totals (team scores
// only; the closing line did better in 2024 and 2025). Winner picks and props go on.
export const PAUSED = new Set(['NHL:total', 'CFB:spread', 'CFB:total']);
export const notPaused = p => !PAUSED.has(`${p.sport}:${p.market}`);
export const marketKey = p => `${p.sport}:${p.market.startsWith('player_') ? 'props' : p.market}`;
const provenLabel = keys => (keys.every(k => PROVEN.has(k)) ? 'Proven market: graded all season.' : 'Not yet proven: every pick is graded here tomorrow, wins and misses.');

// NBA player props (nba-props-prob1). Comparing the average projection to the
// line loses: on held-out games that rule hit 49.6%, because these stats are
// lopsided (a 2.7-three average still misses 2.5 most nights) and books shade
// lines toward the over. Instead, each pick uses the chance the player finishes
// over or under the line, from a negative binomial fitted on graded games
// (variance = dispersion x mean), and posts only above a tuned threshold.
// Tuned Nov 25 - Dec 8, checked on Dec 9-20 (never seen while tuning):
//   assists  106-70 (60.2%)   threes 154-127 (54.8%)   rebounds 106-91 (53.8%)
//   points: 45% on the same check, so points props are not picked; the line wins.
export const NBA_PROP_MODEL = {
  version: 'nba-props-gap1',
  dispersion: { rebounds: 1.71, assists: 1.58, threes: 1.63 },
  threshold: { rebounds: 0.62, assists: 0.62, threes: 0.58 }
};

// P(X > line) for a count with this mean and variance = d x mean.
export function chanceOver(line, mean, d) {
  const k = Math.floor(line);
  if (k < 0) return 1;
  mean = Math.max(mean, 0.05);
  let cdf = 0;
  if (d <= 1.02) { let t = Math.exp(-mean); for (let i = 0; i <= k; i++) { if (i) t *= mean / i; cdf += t; } }
  else { const r = mean / (d - 1), p = r / (r + mean); let t = Math.pow(p, r); for (let i = 0; i <= k; i++) { if (i) t *= ((r + i - 1) / i) * (1 - p); cdf += t; } }
  return Math.min(1, Math.max(0, 1 - cdf));
}

// Jan 1 2027: picks are the site's projection at least this far from the
// sportsbook line. Tested on every graded player-game with a saved line
// (Dec 2026, scripts/analysis/nba-props-vs-line.mjs, best price across books):
//   points 2+ off: 93 picks, 55%, +6%   (blind unders 50.5%)
//   rebounds 1+ off: 88 picks, 64%, +13% (blind unders 57%)
//   threes 0.5+ off: 111 picks, 68%, +8% (blind unders 53%)
//   assists: negative at every gap, so not picked.
// About a month of lines: posted as "not yet proven", reviewed Jan 20.
export const NBA_PICK_GAPS = { points: 2, rebounds: 1, threes: 0.5 };
export function nbaProps(page, now, limit = 10) {
  if (page?.sport !== 'NBA' || page.date !== easternDate(now) || !(now - Date.parse(page.projectionsAt || page.generatedAt) <= 3 * HOUR)) return [];
  const open = new Map((page.games || []).filter(g => Date.parse(g.start) > now).map(g => [String(g.id), g]));
  const picks = [];
  for (const p of page.players || []) {
    if (!open.has(String(p.gameId)) || p.injury) continue;
    for (const [stat, gap] of Object.entries(NBA_PICK_GAPS)) {
      const s = p.stats?.[stat], proj = num(s?.projection), line = num(s?.line);
      if (proj === null || line === null || Math.abs(proj - line) < gap) continue;
      const side = proj > line ? 'over' : 'under';
      // A chance is shown only where it has been checked against results (rebounds, threes).
      const d = NBA_PROP_MODEL.dispersion[stat], over = d ? calibratedOver(stat, chanceOver(line, proj, d)) : null;
      picks.push({ sport: 'NBA', market: `player_${stat}`, stat, player: p.name, playerId: String(p.id), team: p.team, opponent: p.opponent, model: NBA_PROP_MODEL.version,
        gameId: String(p.gameId), kickoff: open.get(String(p.gameId)).start, date: page.date, side, line, projection: proj,
        chance: over === null ? null : Math.round((side === 'over' ? over : 1 - over) * 100), strength: Math.abs(proj - line) / gap });
    }
  }
  return picks.sort((a, b) => b.strength - a.strength).slice(0, limit);
}

// NFL player props (scripts/nfl/props.mjs, nfl-props-1): the model's side when
// it's at least NFL_PROP_THRESHOLD sure, for today's games that haven't
// started. New in Week 16, so posted as "not yet proven" until graded.
export const NFL_PROP_THRESHOLD = 0.6;
const NFL_PROVIDER = { passingYards: 'player_pass_yds', rushingYards: 'player_rush_yds', receptions: 'player_receptions', passingTds: 'player_pass_tds', receivingYards: 'player_reception_yds' };
const NFL_STAT = { passingYards: 'passing yards', rushingYards: 'rushing yards', receptions: 'receptions', passingTds: 'passing TDs', receivingYards: 'receiving yards' };
// One bad game shouldn't sink a whole post (Dec 24 2026: four of six picks
// rode on Houston's passing game). At most 2 picks per team and 3 per game,
// and only one pick per team per direction on its passing game.
export const NFL_CAPS = { perTeam: 2, perGame: 3 };
const PASS_GAME = new Set(['passingYards', 'passingTds', 'receptions', 'receivingYards']);
export function nflProps(props, now, limit = 10, { kickoff = null } = {}) {
  const today = easternDate(now), seen = new Set(), team = new Map(), game = new Map(), passDir = new Set();
  return (props?.rows || []).filter(r => r.line !== null && r.pick && r.pickChance >= NFL_PROP_THRESHOLD && Date.parse(r.kickoff) > now && easternDate(Date.parse(r.kickoff)) === today && (!kickoff || r.kickoff === kickoff))
    .sort((a, b) => b.pickChance - a.pickChance)
    .filter(r => {
      if (seen.has(r.playerId) || (team.get(r.team) || 0) >= NFL_CAPS.perTeam || (game.get(r.gameId) || 0) >= NFL_CAPS.perGame) return false;
      const dir = `${r.team}:${r.pick}`;
      if (PASS_GAME.has(r.market) && passDir.has(dir)) return false;
      seen.add(r.playerId); team.set(r.team, (team.get(r.team) || 0) + 1); game.set(r.gameId, (game.get(r.gameId) || 0) + 1);
      if (PASS_GAME.has(r.market)) passDir.add(dir);
      return true;
    })
    .slice(0, limit)
    .map(r => ({ sport: 'NFL', market: NFL_PROVIDER[r.market], field: r.market, stat: NFL_STAT[r.market], player: r.name, playerId: r.playerId, team: r.team, opponent: r.opponent, model: props.model?.version || 'nfl-props-1',
      gameId: r.gameId, kickoff: r.kickoff, date: today, side: r.pick, line: r.line, projection: r.projection, chance: Math.round(r.pickChance * 100), strength: r.pickChance }));
}

// NFL props post per kickoff time, 10 to 80 minutes before kickoff: after
// teams name their inactives (90 minutes before) and the next refresh.
export function nflPropSlots(props, now) {
  const today = easternDate(now);
  return [...new Set((props?.rows || []).map(r => r.kickoff))].filter(k => { const until = Date.parse(k) - now; return easternDate(Date.parse(k)) === today && until <= 80 * MIN && until >= 10 * MIN; }).sort();
}

// Grades an NFL prop pick from the props archive (the box score stat it saved).
export function gradeNflProp(pick, props) {
  const row = (props?.archive || []).find(r => r.id === `${pick.gameId}:${pick.playerId}:${pick.field}`);
  if (!row) return null;
  if (row.result === 'void') return 'void';
  if (row.actual === undefined || row.actual === null) return null;
  const value = (row.actual - pick.line) * (pick.side === 'over' ? 1 : -1);
  return value === 0 ? 'push' : value > 0 ? 'win' : 'loss';
}

// NHL game totals: projected goals vs the sportsbook total (from the NHL board).
export function nhlTotals(board, now, limit = 5) {
  if (board?.sport !== 'NHL' || board.date !== easternDate(now) || !(now - Date.parse(board.generatedAt) <= 3 * HOUR)) return [];
  return (board.games || []).filter(g => g.state === 'FUT' && Date.parse(g.startTimeUTC) > now && num(g.marketTotal) !== null && num(g.projectedTotal) !== null && Math.abs(g.projectedTotal - g.marketTotal) >= 0.25)
    .map(g => ({ sport: 'NHL', market: 'total', gameId: String(g.gameId), kickoff: g.startTimeUTC, date: board.date, matchup: `${g.away?.abbrev || g.away?.abbreviation || g.away} @ ${g.home?.abbrev || g.home?.abbreviation || g.home}`,
      side: g.projectedTotal > g.marketTotal ? 'over' : 'under', line: g.marketTotal, projection: g.projectedTotal, strength: Math.abs(g.projectedTotal - g.marketTotal) }))
    .sort((a, b) => b.strength - a.strength).slice(0, limit);
}

// Spread and total picks from a projected home margin and total.
function gamePicks(sport, game, margin, total, date, { spreadGap, totalGap }) {
  const out = [], l = game.line;
  if (!l) return out;
  const matchup = `${game.away.abbr} @ ${game.home.abbr}`;
  const base = { sport, gameId: game.id, kickoff: game.kickoff, date, matchup, home: game.home.abbr, away: game.away.abbr };
  if (l.homeSpread !== null && margin !== null) {
    const cover = margin + l.homeSpread; // > 0: home covers
    if (Math.abs(cover) >= spreadGap) out.push({ ...base, market: 'spread', side: cover > 0 ? 'home' : 'away', line: cover > 0 ? l.homeSpread : -l.homeSpread, projection: margin, strength: Math.abs(cover) / spreadGap });
  }
  if (l.total !== null && total !== null && Math.abs(total - l.total) >= totalGap) {
    out.push({ ...base, market: 'total', side: total > l.total ? 'over' : 'under', line: l.total, projection: total, strength: Math.abs(total - l.total) / totalGap });
  }
  return out;
}

// College basketball: proven winner picks (with the moneyline) plus spreads and totals
// from the model's projected margin and total.
export function ncaamPicks(board, games, now, limit = 6) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now) || !(now - Date.parse(board.generatedAt) <= 3 * HOUR)) return [];
  const byId = new Map(games.map(g => [g.id, g]));
  const winners = [], lines = [];
  for (const b of board.games || []) {
    const g = byId.get(String(b.id)), pred = b.prediction;
    if (!g || !pred) continue;
    if (pred.eligible && num(pred.probability) > 0.5 && g.line) {
      winners.push({ sport: 'NCAAM', market: 'moneyline', gameId: g.id, kickoff: g.kickoff, date: board.date, matchup: `${g.away.abbr} @ ${g.home.abbr}`, home: g.home.abbr, away: g.away.abbr,
        side: pred.side, line: null, price: pred.side === 'home' ? g.line.homeML : g.line.awayML, projection: Math.round(pred.probability * 100), strength: pred.probability });
    }
    lines.push(...gamePicks('NCAAM', g, num(pred.score?.margin?.mean), num(pred.score?.total?.mean), board.date, { spreadGap: 3, totalGap: 5 }));
  }
  return [...winners.sort((a, b) => b.strength - a.strength).slice(0, limit), ...lines.sort((a, b) => b.strength - a.strength).slice(0, limit)];
}

// College football: projected winner (with the moneyline), spreads and totals from projected scores.
export function cfbPicks(board, games, now, limit = 6) {
  if (!Array.isArray(board?.games) || !(now - Date.parse(board.generatedAt) <= 12 * HOUR)) return [];
  const byId = new Map(games.map(g => [g.id, g]));
  const out = [];
  for (const b of board.games) {
    const g = byId.get(String(b.id)), p = b.projection;
    if (!g || !p || !g.line) continue;
    const date = easternDate(Date.parse(g.kickoff));
    out.push({ sport: 'CFB', market: 'moneyline', gameId: g.id, kickoff: g.kickoff, date, matchup: `${g.away.abbr} @ ${g.home.abbr}`, home: g.home.abbr, away: g.away.abbr,
      side: p.margin > 0 ? 'home' : 'away', line: null, price: p.margin > 0 ? g.line.homeML : g.line.awayML, projection: Math.round(Math.abs(p.margin) * 10) / 10, strength: Math.abs(p.margin) / 7 });
    out.push(...gamePicks('CFB', g, num(p.margin), num(p.total), date, { spreadGap: 3, totalGap: 4 }));
  }
  return out.sort((a, b) => b.strength - a.strength).slice(0, limit * 2);
}

const fmt1 = n => (Math.round(n * 10) / 10).toFixed(1);
export function describePick(p) {
  if (p.market.startsWith('player_')) return `${p.side === 'over' ? 'Over' : 'Under'} ${p.line} ${p.stat}: ${p.player} (${p.team} vs ${p.opponent}). ${p.sport === 'NFL' ? 'Season avg' : 'Projects'} ${half(p.projection)}${p.chance ? `, ${p.chance}% chance` : ''}`;
  const team = p.side === 'home' ? p.home : p.away;
  if (p.market === 'moneyline') return `${team} to win (${p.matchup})${p.price !== null && p.price !== undefined ? ` at ${price(p.price)}` : ''}. ${p.sport === 'NCAAM' ? `Model ${p.projection}%` : `Projected by ${fmt1(p.projection)}`}`;
  if (p.market === 'spread') return `${team} ${spreadText(p.line)} (${p.matchup}). Projected margin ${p.projection > 0 ? `${p.home} by ${fmt1(p.projection)}` : `${p.away} by ${fmt1(-p.projection)}`}`;
  return `${p.side === 'over' ? 'Over' : 'Under'} ${p.line} (${p.matchup}). Projects ${fmt1(p.projection)}`;
}

export function picksPost(sport, picks, now, slot = null) {
  if (!picks.length) return null;
  const date = easternDate(now), S = SPORTS[sport];
  const keys = [...new Set(picks.map(marketKey))];
  const header = `${S.emoji} **${S.label} model picks · ${shortDate(date)}**\n${provenLabel(keys)}`;
  const groups = [...new Set(picks.map(p => p.market.startsWith('player_') ? 'Player props' : MARKET_NAMES[p.market]))];
  const lines = groups.flatMap(gname => [`${gname}:`, ...picks.filter(p => (p.market.startsWith('player_') ? 'Player props' : MARKET_NAMES[p.market]) === gname).map(p => `• ${describePick(p)}`), '']);
  const text = `${header}\n\n${lines.join('\n').trim()}\n\nResearch, not betting advice. Lines move; check your book.`;
  return { id: slot ? `picks:${sport}:${date}:${slot}` : `picks:${sport}:${date}`, sport, kind: 'picks', date, channel: 'picks', picks: picks.map(({ strength, ...p }) => p), messages: splitText(text) };
}

function splitText(text) {
  const out = []; let cur = '';
  for (const line of text.split('\n')) { if ((cur + '\n' + line).length > 1900 && cur) { out.push(cur); cur = line; } else cur = cur ? `${cur}\n${line}` : line; }
  if (cur) out.push(cur);
  return out;
}

// ------------------------------------------------------------------- grading

// Game markets, the same rule as the college basketball archive: win, loss or push.
export function gradeGame(pick, final) {
  if (!final) return null;
  if (final.canceled) return 'void';
  if (!final.completed || final.homeScore === null || final.awayScore === null) return null;
  const margin = final.homeScore - final.awayScore;
  let value;
  if (pick.market === 'total') value = (final.homeScore + final.awayScore - pick.line) * (pick.side === 'over' ? 1 : -1);
  else if (pick.market === 'spread') value = (pick.side === 'home' ? margin : -margin) + pick.line;
  else value = pick.side === 'home' ? margin : -margin;
  return value === 0 ? 'push' : value > 0 ? 'win' : 'loss';
}

// NBA props from the projection history (actual box-score stats); DNP voids.
export function gradeProp(pick, snapshot) {
  if (!snapshot) return null;
  if (snapshot.status === 'dnp') return 'void';
  if (snapshot.status !== 'graded') return null;
  const actual = num(snapshot.actual?.[pick.stat]);
  if (actual === null) return null;
  const value = (actual - pick.line) * (pick.side === 'over' ? 1 : -1);
  return value === 0 ? 'push' : value > 0 ? 'win' : 'loss';
}

export function record(picks) {
  const r = { win: 0, loss: 0, push: 0 };
  for (const p of picks) if (r[p.result] !== undefined) r[p.result]++;
  return r;
}
const recText = r => `${r.win}-${r.loss}${r.push ? `-${r.push}` : ''}`;
const pctText = r => (r.win + r.loss ? ` (${Math.round((r.win / (r.win + r.loss)) * 100)}%)` : '');

export function recapPost(post, allPicks) {
  const S = SPORTS[post.sport];
  const base = `picks:${post.sport}:${post.date}`; // one recap per day, across NFL kickoff-time posts
  allPicks = allPicks.filter(p => !p.shadow); // paused markets' private record never shows in Discord
  const day = allPicks.filter(p => p.postId === base || String(p.postId).startsWith(`${base}:`));
  if (!day.length || day.some(p => !p.result)) return null;
  const mark = r => ({ win: '✅', loss: '❌', push: '➖', void: '➖' }[r]);
  const lines = day.map(p => `${mark(p.result)} ${describePick(p)}${p.result === 'void' ? ' (did not play / no game)' : ''}`);
  const keys = [...new Set(day.map(marketKey))];
  const season = keys.map(k => { const r = record(allPicks.filter(p => marketKey(p) === k)); return `${MARKET_NAMES[k.split(':')[1]] || 'Player props'}: ${recText(r)}${pctText(r)}`; });
  const text = `${S.emoji} **${S.label} picks, graded · ${shortDate(post.date)}: ${recText(record(day))}**\n\n${lines.join('\n')}\n\nRecord since these posts began, by market: ${season.join(' · ')}`;
  return { id: `recap:${post.sport}:${post.date}`, sport: post.sport, kind: 'recap', date: post.date, channel: 'picks', messages: splitText(text) };
}
