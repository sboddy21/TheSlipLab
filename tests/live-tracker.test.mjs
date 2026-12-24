import test from 'node:test';
import assert from 'node:assert/strict';
import * as L from '../website/lib/live-tracker.mjs';
import { createLiveHandler } from '../website/api/live.mjs';
import { lockPicks } from '../website/api/free-picks.mjs';

const nhlBoard = { games: [{ gameId: 900, state: 'LIVE', period: 2, clock: '10:12', away: { abbreviation: 'COL', score: 2 }, home: { abbreviation: 'VGK', score: 1 } }],
  live: { leaders: [{ gameId: 900, playerId: 1, goals: 1, shots: 4 }, { gameId: 900, playerId: 2, goals: 0, shots: 2 }] } };
const nbaBox = { game: { gameStatus: 2, gameStatusText: 'Q3 5:12 ', homeTeam: { teamTricode: 'SAS', score: 70, players: [] }, awayTeam: { teamTricode: 'NYK', score: 75, players: [{ personId: 11, played: '1', statistics: { points: 24, assists: 5, reboundsTotal: 3, threePointersMade: 2 } }] } } };
const nflSummary = { boxscore: { players: [{ team: { abbreviation: 'KC' }, statistics: [
  { name: 'receiving', labels: ['REC', 'YDS', 'AVG', 'TD', 'LONG'], athletes: [{ athlete: { id: '77' }, stats: ['5', '61', '12.2', '1', '22'] }] },
  { name: 'rushing', labels: ['CAR', 'YDS', 'AVG', 'TD', 'LONG'], athletes: [{ athlete: { id: '88' }, stats: ['12', '40', '3.3', '0', '9'] }] }] }] } };
const ncaamBoard = { games: [{ id: '402', state: 'in', status: '2nd 8:40', home: { shortName: 'UNC', score: 50 }, away: { shortName: 'Kansas', score: 55 } },
  { id: '403', state: 'post', completed: true, home: { shortName: 'Duke', score: 80 }, away: { shortName: 'Army', score: 60 } }] };

test('NHL: live goals and shots; a goal settles yes, a final with none settles no', () => {
  const s = L.nhlStatus({ gameId: '900', playerId: '1' }, nhlBoard);
  assert.equal(s.state, 'live');
  assert.equal(s.detail, 'P2 10:12 · COL 2–1 VGK');
  assert.equal(s.progress, '1 goal, 4 shots');
  assert.equal(s.settled, 'yes');
  assert.equal(L.nhlStatus({ gameId: '900', playerId: '2' }, nhlBoard).settled, null);
  const final = { ...nhlBoard, games: [{ ...nhlBoard.games[0], state: 'OFF' }] };
  assert.equal(L.nhlStatus({ gameId: '900', playerId: '2' }, final).settled, 'no');
  assert.equal(L.nhlStatus({ gameId: '900', playerId: '1' }, { ...nhlBoard, games: [{ ...nhlBoard.games[0], state: 'FUT' }] }).state, 'pre');
});

test('NBA: running total against the line', () => {
  const over = L.nbaStatus({ playerId: '11', stat: 'points', line: 22.5 }, nbaBox);
  assert.equal(over.settled, 'over');
  assert.equal(over.detail, 'Q3 5:12 · NYK 75–70 SAS');
  const short = L.nbaStatus({ playerId: '11', stat: 'assists', line: 6.5 }, nbaBox);
  assert.equal(short.settled, null);
  assert.equal(short.progress, '5 assists so far · needs 2 more for the over');
  const done = { game: { ...nbaBox.game, gameStatus: 3 } };
  assert.equal(L.nbaStatus({ playerId: '11', stat: 'assists', line: 6.5 }, done).settled, 'under');
});

test('NFL: touchdowns from the game summary', () => {
  assert.deepEqual(L.nflTouchdowns(nflSummary, '77'), { tds: 1, found: true });
  const game = { gameId: 'n1', state: 'in', status: '3rd 4:12', homeTeam: { abbreviation: 'KC' }, awayTeam: { abbreviation: 'DEN' } };
  assert.equal(L.nflGameFor({ team: 'KC' }, [game]), game);
  assert.equal(L.nflStatus({ playerId: '77' }, game, nflSummary).settled, 'yes');
  assert.equal(L.nflStatus({ playerId: '88' }, game, nflSummary).settled, null);
  assert.equal(L.nflStatus({ playerId: '88' }, { ...game, state: 'post' }, nflSummary).settled, 'no');
});

test('College basketball: who leads, and the winner once final', () => {
  const live = L.ncaamStatus({ gameId: '402' }, ncaamBoard);
  assert.equal(live.leading, 'away');
  assert.equal(live.settled, null);
  assert.equal(L.ncaamStatus({ gameId: '403' }, ncaamBoard).settled, 'home');
});

test('hit alerts only for the pick\'s own side', () => {
  const pick = { id: 'free:nhl', sport: 'NHL', headline: 'Nathan MacKinnon', matchup: 'COL vs VGK', track: { kind: 'nhl_goal', gameId: '900', playerId: '1', side: 'yes' } };
  const alert = L.hitAlert(pick, L.trackStatus(pick.track, { nhlBoard }));
  assert.equal(alert.title, '✅ It hit: Nathan MacKinnon scored');
  assert.equal(L.hitAlert({ ...pick, track: { ...pick.track, playerId: '2' } }, L.trackStatus({ ...pick.track, playerId: '2' }, { nhlBoard })), null);
  const ncaam = { id: 'x', sport: 'College basketball', headline: 'Duke to win', matchup: 'Army at Duke', track: { kind: 'ncaam_winner', gameId: '403', side: 'home' } };
  assert.equal(L.hitAlert(ncaam, L.trackStatus(ncaam.track, { ncaamBoard })).title, '✅ It hit: Duke won');
  assert.equal(L.hitAlert({ ...ncaam, track: { ...ncaam.track, side: 'away' } }, L.trackStatus(ncaam.track, { ncaamBoard })), null);
});

test('Beat the Model questions map to live tracks', () => {
  assert.deepEqual(L.questionTrack({ kind: 'nhl_goal', grade: { gameId: '900', playerId: '1' } }), { kind: 'nhl_goal', gameId: '900', playerId: '1' });
  assert.equal(L.questionTrack({ kind: 'nba_prop', grade: { playerId: '1', stat: 'assists', line: 6.5 } }), null, 'older questions without a game id are skipped');
});

test('free picks are fixed for the day the first time they are shown', async () => {
  const rows = [];
  const fetcher = async (url, init = {}) => {
    if ((init.method || 'GET') === 'POST') { for (const r of JSON.parse(init.body)) if (!rows.some(x => x.sport === r.sport)) rows.push({ ...r, alerted_at: null }); return { ok: true, json: async () => [] }; }
    return { ok: true, json: async () => rows };
  };
  const config = { url: 'https://db.test', serviceKey: 'svc' };
  const now = Date.parse('2026-12-24T16:00:00Z');
  const morning = await lockPicks({ date: '2026-12-24', picks: [{ sport: 'NHL', headline: 'A', start: '2026-12-25T00:00:00Z' }] }, { config, fetcher, now });
  const later = await lockPicks({ date: '2026-12-24', picks: [{ sport: 'NHL', headline: 'B', start: '2026-12-25T01:00:00Z' }, { sport: 'NBA', headline: 'C', start: '2026-12-24T17:00:00Z' }] }, { config, fetcher, now: now + 7200e3 });
  assert.equal(morning.picks[0].headline, 'A');
  assert.deepEqual(later.picks.map(p => p.headline), ['C', 'A'], 'NHL stays A; NBA added');
  assert.equal(later.picks[0].started, true);
});

test('API: statuses by id, and each hit alerts once', async () => {
  process.env.SUPABASE_URL ||= 'https://db.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'svc';
  process.env.VAPID_PUBLIC_KEY = 'pub'; process.env.VAPID_PRIVATE_KEY = 'priv';
  const now = Date.parse('2026-12-25T02:00:00Z');
  const pick = { id: 'free:nhl', sport: 'NHL', headline: 'Nathan MacKinnon', matchup: 'COL vs VGK', start: '2026-12-25T01:00:00Z', track: { kind: 'nhl_goal', gameId: '900', playerId: '1', side: 'yes' } };
  let alerted = false;
  const pushes = [];
  const fetcher = async (url, init = {}) => {
    const reply = data => ({ ok: true, status: 200, json: async () => data, text: async () => JSON.stringify(data) });
    if (url.includes('pickem_slates')) return reply([{ questions: [{ id: 'q1', kind: 'nhl_goal', start: '2026-12-25T01:00:00Z', grade: { gameId: '900', playerId: '2' } }] }]);
    if (url.includes('free_pick_log') && init.method === 'PATCH') { const won = !alerted; alerted = true; return reply(won ? [{}] : []); }
    if (url.includes('/auth/v1/admin/users')) return reply({ users: [{ id: 'u', user_metadata: { push_subscriptions: [{ endpoint: 'https://push.test/1' }] } }] });
    return reply({});
  };
  const handler = createLiveHandler({ fetcher, nowFn: () => now, freePicks: async () => ({ picks: [pick] }), readerFactory: () => async () => null,
    loaders: { nhl: async () => nhlBoard, ncaam: async () => null, nfl: async () => null }, send: async (device, message) => { pushes.push(message.title); return 'sent'; } });
  const call = async () => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(d) { this.body = d; return this; } }; await handler({ query: { check: '1' } }, res); return res; };
  const first = await call();
  assert.equal(first.body.statuses['free:nhl'].settled, 'yes');
  assert.equal(first.body.statuses.q1.progress, '0 goals, 2 shots');
  assert.deepEqual(pushes, ['✅ It hit: Nathan MacKinnon scored']);
  await call();
  assert.equal(pushes.length, 1, 'never twice');
});
