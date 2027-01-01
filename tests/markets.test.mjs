import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as M from '../scripts/x/markets.mjs';
import { runMarkets, discordSender } from '../scripts/x/markets-run.mjs';

const fx = n => JSON.parse(fs.readFileSync(new URL(`./fixtures/x/${n}`, import.meta.url), 'utf8'));
const at = iso => Date.parse(iso);
const side = (line, odds) => ({ close: { line, odds } });
// An ESPN scoreboard event in the shape the site already parses for college football.
function event({ id, date, home, away, spread = -4.5, total = 220.5, homeML = -185, awayML = 154, state = 'pre', completed = false, hs = '0', as = '0' }) {
  return { id, date, status: { type: { state, completed, name: completed ? 'STATUS_FINAL' : 'STATUS_SCHEDULED' } }, competitions: [{
    competitors: [{ homeAway: 'home', score: hs, team: { id: home, abbreviation: home, shortDisplayName: home } }, { homeAway: 'away', score: as, team: { id: away, abbreviation: away, shortDisplayName: away } }],
    odds: [{ provider: { name: 'DraftKings' }, pointSpread: { home: side(String(spread), '-110'), away: side(String(-spread), '-110') }, total: { over: side(`o${total}`, '-110'), under: side(`u${total}`, '-110') }, moneyline: { home: side(null, String(homeML)), away: side(null, `+${awayML}`) } }] }] };
}

test('ESPN lines parse, and the lines post says they are sportsbook numbers', () => {
  const now = at('2026-12-25T13:00:00Z');
  const games = M.todaysOpenGames([event({ id: '1', date: '2026-12-25T17:00:00Z', home: 'NYK', away: 'CLE', spread: -3.5 }), event({ id: '2', date: '2026-12-25T22:00:00Z', home: 'SAS', away: 'OKC', spread: 2, total: 231 })], now);
  assert.deepEqual(games[0].line, { provider: 'DraftKings', homeSpread: -3.5, total: 220.5, homeML: -185, awayML: 154 });
  const post = M.linesPost('NBA', games, now);
  assert.equal(post.id, 'lines:NBA:2026-12-25');
  assert.match(post.messages[0], /Sportsbook numbers, not picks/);
  assert.match(post.messages[0], /CLE @ NYK\s+NYK -3.5\s+O\/U 220.5\s+CLE \+154 \/ NYK -185/);
  assert.match(post.messages[0], /OKC @ SAS\s+OKC -2/, 'favorite shown with the minus');
  assert.ok(post.messages.every(m => m.length <= 1900));
});

test('the window opens 4 hours before the first game and never before 7:30 AM ET', () => {
  const games = M.todaysOpenGames([event({ id: '1', date: '2026-12-25T17:00:00Z', home: 'A', away: 'B' })], at('2026-12-25T12:00:00Z'));
  assert.equal(M.inMarketWindow(games, at('2026-12-25T12:20:00Z')), false, '7:20 AM');
  assert.equal(M.inMarketWindow(games, at('2026-12-25T13:05:00Z')), true, '8:05 AM, 4h before noon');
  assert.equal(M.inMarketWindow(games, at('2026-12-25T16:55:00Z')), false, '5 minutes before tip');
});

test('long slates split into several messages', () => {
  const now = at('2026-12-28T15:00:00Z');
  const evs = Array.from({ length: 70 }, (_, i) => event({ id: String(i), date: '2026-12-28T23:00:00Z', home: `H${i}`, away: `A${i}` }));
  const post = M.linesPost('NCAAM', M.todaysOpenGames(evs, now), now);
  assert.ok(post.messages.length >= 2);
  assert.ok(post.messages.every(m => m.length <= 1900 && m.includes('```')));
  assert.equal(post.messages.join('').match(/@/g).length, 70);
});

test('NBA props: chance-based picks, no points props, labeled not yet proven', () => {
  // The saved board predates lines being attached: set each line from the projection.
  const page = fx('nba_page.json');
  // It also only has points: add rebounds/assists/threes for each player, some far from their line.
  page.players.forEach((p, i) => {
    p.stats.points.line = Math.round(p.stats.points.projection) - 6.5; // points far below the line: still never picked
    p.stats.rebounds = { projection: 6 + (i % 3), line: i % 2 ? 9.5 : 6.5 };
    p.stats.assists = { projection: 4.2 + (i % 4), line: i % 2 ? 7.5 : 4.5 };
    p.stats.threes = { projection: 2.1 + (i % 2), line: 2.5 };
  });
  const picks = M.nbaProps(page, at('2026-12-20T19:30:00Z'));
  assert.ok(picks.length > 0);
  assert.ok(picks.every(p => p.stat !== 'points'), 'points lines are sharper than the model: never picked');
  for (const p of picks) {
    const over = M.chanceOver(p.line, p.projection, M.NBA_PROP_MODEL.dispersion[p.stat]);
    assert.equal(p.side, over >= 0.5 ? 'over' : 'under');
    assert.ok(Math.max(over, 1 - over) >= M.NBA_PROP_MODEL.threshold[p.stat] - 0.005, 'the bar is the raw chance');
    assert.equal(p.stat, 'rebounds', 'assists and threes paused (Dec 27)');
    const shown = 0.5 + 0.45 * (Math.max(over, 1 - over) - 0.5);
    assert.equal(p.chance, Math.round(shown * 100), 'the posted chance is the calibrated one');
  }
  const post = M.picksPost('NBA', picks, at('2026-12-20T19:30:00Z'));
  assert.match(post.messages[0], /Not yet proven/);
  assert.match(post.messages[0], /% chance/);
  assert.doesNotMatch(post.messages.join(''), /\b(lock|guaranteed|edge|value)\b/i);
});

test('chance of going over matches the Poisson and negative binomial math', () => {
  // Poisson(2.7): P(X > 2.5) = 1 - P(0..2) = 1 - e^-2.7 (1 + 2.7 + 3.645)
  assert.ok(Math.abs(M.chanceOver(2.5, 2.7, 1) - (1 - Math.exp(-2.7) * (1 + 2.7 + 3.645))) < 1e-9);
  // A 2.7 average misses 2.5 more often than you'd think once spread is realistic.
  assert.ok(M.chanceOver(2.5, 2.7, 1.63) < 0.5);
  assert.ok(M.chanceOver(4.5, 8, 1.58) > 0.8 && M.chanceOver(14.5, 8, 1.58) < 0.05);
});

test('college basketball winners are the only market labeled proven', () => {
  const board = fx('ncaam_board.json');
  board.games.forEach(g => { g.prediction.score = { margin: { mean: 16 }, total: { mean: 150 } }; }); // trimmed from the fixture
  const now = at('2026-12-20T15:30:00Z');
  const games = board.games.map(g => M.parseEvent(event({ id: String(g.id), date: '2026-12-20T23:00:00Z', home: g.home.shortName, away: g.away.shortName, spread: -10, total: 140 }))).filter(Boolean);
  const picks = M.ncaamPicks(board, games, now);
  const winners = picks.filter(p => p.market === 'moneyline');
  assert.ok(winners.length > 0 && winners.every(p => p.price !== undefined));
  assert.match(M.picksPost('NCAAM', winners, now).messages[0], /Proven market/);
  assert.match(M.picksPost('NCAAM', picks, now).messages[0], /Not yet proven/, 'mixed with unproven spreads/totals');
});

test('grading: spreads, totals, winners, pushes, cancellations and props', () => {
  const final = { completed: true, canceled: false, homeScore: 110, awayScore: 104 };
  assert.equal(M.gradeGame({ market: 'spread', side: 'home', line: -5.5 }, final), 'win');
  assert.equal(M.gradeGame({ market: 'spread', side: 'away', line: 6 }, final), 'push');
  assert.equal(M.gradeGame({ market: 'total', side: 'over', line: 220.5 }, final), 'loss');
  assert.equal(M.gradeGame({ market: 'moneyline', side: 'away', line: null }, final), 'loss');
  assert.equal(M.gradeGame({ market: 'total', side: 'over', line: 1 }, { ...final, completed: false }), null);
  assert.equal(M.gradeGame({ market: 'total', side: 'over', line: 1 }, { canceled: true }), 'void');
  assert.equal(M.gradeProp({ stat: 'points', side: 'over', line: 24.5 }, { status: 'graded', actual: { points: 25 } }), 'win');
  assert.equal(M.gradeProp({ stat: 'threes', side: 'under', line: 3 }, { status: 'graded', actual: { threes: 3 } }), 'push');
  assert.equal(M.gradeProp({ stat: 'points', side: 'over', line: 24.5 }, { status: 'dnp' }), 'void');
  assert.equal(M.gradeProp({ stat: 'points', side: 'over', line: 24.5 }, { status: 'pending' }), null);
});

test('full flow: lines and picks posted once, graded the next day, recap with a running record', async () => {
  const ledger = { posts: [], picks: [] };
  const sent = [];
  const send = async (channel, content) => { sent.push({ channel, content }); };
  const cfb = fx('cfb_board.json'); // three bowl games on Dec 26
  const pre = cfb.games.map(g => event({ id: String(g.id), date: g.date, home: g.home.location, away: g.away.location, spread: -7, total: 50 }));
  const events = async (sport, date) => (sport === 'CFB' && date === '2026-12-26' ? pre : []);
  const day1 = at('2026-12-26T13:30:00Z'); // 8:30 AM ET, first kickoff noon
  let r = await runMarkets({ now: day1, ledger, data: { cfbBoard: cfb }, events, finalsNhl: async () => new Map(), send, log: () => {} });
  assert.deepEqual(r.sent, ['lines:CFB:2026-12-26', 'picks:CFB:2026-12-26']);
  assert.deepEqual(sent.map(s => s.channel), ['lines', 'picks']);
  const posted = () => ledger.picks.filter(p => !p.shadow);
  const picks = ledger.picks.length;
  assert.ok(posted().length > 0 && posted().every(p => p.postId === 'picks:CFB:2026-12-26' && !p.result));
  assert.ok(ledger.picks.filter(p => p.shadow).every(p => p.postId === 'shadow:CFB:2026-12-26' && p.market !== 'moneyline'), 'paused spreads/totals tracked privately');
  r = await runMarkets({ now: day1 + 15 * 60e3, ledger, data: { cfbBoard: cfb }, events, finalsNhl: async () => new Map(), send, log: () => {} });
  assert.deepEqual(r.sent, [], 'never posted twice');
  // Next morning: finals in.
  const finals = cfb.games.map(g => event({ id: String(g.id), date: g.date, home: g.home.location, away: g.away.location, spread: -7, total: 50, state: 'post', completed: true, hs: '31', as: '20' }));
  const events2 = async (sport, date) => (sport === 'CFB' && date === '2026-12-26' ? finals : []);
  r = await runMarkets({ now: at('2026-12-27T14:00:00Z'), ledger, data: { cfbBoard: cfb }, events: events2, finalsNhl: async () => new Map(), send, log: () => {} });
  assert.equal(r.graded, picks);
  assert.deepEqual(r.sent, ['recap:CFB:2026-12-26']);
  const recap = sent.at(-1).content;
  assert.match(recap, /College football picks, graded · Dec 26: \d+-\d+/);
  assert.match(recap, /Record since these posts began, by market:/);
  assert.ok(ledger.picks.every(p => ['win', 'loss', 'push', 'void'].includes(p.result)));
});

test('a failed message is retried next run, and webhooks are checked', async () => {
  const ledger = { posts: [], picks: [] };
  const cfb = fx('cfb_board.json');
  const pre = cfb.games.map(g => event({ id: String(g.id), date: g.date, home: g.home.location, away: g.away.location }));
  const events = async (sport, date) => (sport === 'CFB' && date === '2026-12-26' ? pre : []);
  const r = await runMarkets({ now: at('2026-12-26T13:30:00Z'), ledger, data: { cfbBoard: cfb }, events, finalsNhl: async () => new Map(), send: async () => { throw new Error('Discord answered 500'); }, log: () => {} });
  assert.equal(r.failures.length, 2);
  assert.equal(ledger.posts.filter(p => p.kind !== 'shadow').length, 0, 'nothing counted as posted');
  await assert.rejects(discordSender({ DISCORD_WEBHOOK_URL: 'https://evil.example/x' })('lines', 'hi'), /No Discord webhook/);
  let body;
  await discordSender({ DISCORD_WEBHOOK_PICKS: 'https://discord.com/api/webhooks/1/a' }, async (u, init) => { body = JSON.parse(init.body); return { ok: true, status: 204 }; })('picks', 'hello');
  assert.deepEqual(body, { content: 'hello', allowed_mentions: { parse: [] }, flags: 4 });
});

test('paused markets: NHL totals and college football spreads and totals are not posted', async () => {
  assert.equal(M.notPaused({ sport: 'NHL', market: 'total' }), false);
  assert.equal(M.notPaused({ sport: 'CFB', market: 'spread' }), false);
  assert.equal(M.notPaused({ sport: 'CFB', market: 'moneyline' }), true);
  assert.equal(M.notPaused({ sport: 'NCAAM', market: 'spread' }), true);
  const ledger = { posts: [], picks: [] };
  const cfb = fx('cfb_board.json');
  const pre = cfb.games.map(g => event({ id: String(g.id), date: g.date, home: g.home.location, away: g.away.location, spread: -7, total: 50 }));
  await runMarkets({ now: at('2026-12-26T13:30:00Z'), ledger, data: { cfbBoard: cfb }, events: async (sport, date) => (sport === 'CFB' && date === '2026-12-26' ? pre : []), finalsNhl: async () => new Map(), send: async () => {}, log: () => {} });
  assert.ok(ledger.picks.length && ledger.picks.filter(p => !p.shadow).every(p => p.market === 'moneyline'));
});
