import test from 'node:test';
import assert from 'node:assert/strict';
import * as P from '../website/lib/pickem.mjs';
import { chanceOver } from '../website/lib/nba-prop-chance.mjs';
import { chanceOver as marketsChanceOver } from '../scripts/x/markets.mjs';
import { createPickemHandler, parseFinals } from '../website/api/pickem.mjs';

const now = Date.parse('2026-12-24T16:00:00Z'); // 11 AM ET
const later = h => new Date(now + h * 3600e3).toISOString();
const nbaPage = { sport: 'NBA', date: '2026-12-24', projectionsAt: later(-1), games: [{ id: 'g1', start: later(6) }, { id: 'g0', start: later(-1) }],
  players: [
    { id: '11', name: 'Jalen Brunson', team: 'NYK', opponent: 'SAS', gameId: 'g1', stats: { assists: { line: 6.5, projection: 8.4 }, rebounds: { line: 3.5, projection: 3.4 } } },
    { id: '12', name: 'Started Already', team: 'A', opponent: 'B', gameId: 'g0', stats: { assists: { line: 2.5, projection: 9 } } }
  ] };
const nhlBoard = { sport: 'NHL', date: '2026-12-24', generatedAt: later(-0.5), games: [{ gameId: 900, state: 'FUT', startTimeUTC: later(8) }],
  players: [{ playerId: 1, playerName: 'Nathan MacKinnon', team: 'COL', opponent: 'VGK', gameId: 900, goalProbability: 44 }, { playerId: 2, playerName: 'Cale Makar', team: 'COL', opponent: 'VGK', gameId: 900, goalProbability: 30 }] };
const tdai = { sport: 'NFL', generatedAt: later(-2), players: [{ id: '77', name: 'Travis Kelce', team: 'KC', opponent: 'DEN', kickoff: later(5), chance: 38 }] };
const ncaamBoard = { sport: 'NCAAM', date: '2026-12-24', generatedAt: later(-1), games: [
  { id: '401', state: 'pre', kickoff: later(4), home: { shortName: 'Duke' }, away: { shortName: 'Army' }, prediction: { eligible: true, probability: 0.97, side: 'home' } },
  { id: '402', state: 'pre', kickoff: later(5), home: { shortName: 'UNC' }, away: { shortName: 'Kansas' }, prediction: { eligible: true, probability: 0.66, side: 'away' } }
] };

test('the site and the Discord picks use the same props math', () => {
  for (const [l, m, d] of [[6.5, 5.1, 1.58], [2.5, 2.7, 1.63], [9.5, 10.2, 1.71]]) assert.equal(chanceOver(l, m, d), marketsChanceOver(l, m, d));
});

test('questions come from games that have not started, mixed across sports', () => {
  const list = P.buildCandidates({ nbaPage, nhlBoard, tdai, ncaamBoard, now });
  assert.deepEqual([...new Set(list.map(q => q.sport))], ['NFL', 'NBA', 'NHL', 'College basketball']);
  assert.ok(!list.some(q => q.prompt.includes('Started Already')));
  const nba = list.find(q => q.sport === 'NBA');
  assert.equal(nba.prompt, 'Jalen Brunson: over or under 3.5 rebounds?', 'assists have no skill yet (Dec 27): no question');
  assert.equal(nba.model.pick, 'under');
  assert.equal(list.filter(q => q.sport === 'NHL').length, 1, 'one goal question per game');
  const ncaam = list.filter(q => q.sport === 'College basketball');
  assert.match(ncaam[0].prompt, /Kansas at UNC/, 'closer games first');
  assert.equal(ncaam[0].model.pick, 'away');
  const slate = P.extendSlate([], list, now);
  assert.equal(slate.length, 5);
  assert.ok(slate.every((q, i) => i === 0 || Date.parse(slate[i - 1].start) <= Date.parse(q.start)));
});

test('a slate keeps its questions and only fills open slots', () => {
  const list = P.buildCandidates({ nbaPage, nhlBoard, tdai, ncaamBoard, now });
  const first = P.extendSlate([], list.slice(0, 2), now);
  const second = P.extendSlate(first, list, now);
  assert.deepEqual(second.filter(q => first.some(f => f.id === q.id)), first);
  assert.equal(second.length, 5);
  assert.equal(P.extendSlate(second, list, now), second);
});

test('answers: only open questions, only real options; model hidden until you answer', () => {
  const [a, b] = P.buildCandidates({ nbaPage, nhlBoard, tdai, ncaamBoard, now });
  const locked = { ...b, start: later(-1) };
  const kept = P.acceptAnswers([a, locked], { [a.id]: a.options[0].value, [locked.id]: locked.options[0].value, junk: 'x' }, {}, now);
  assert.deepEqual(Object.keys(kept), [a.id]);
  assert.deepEqual(P.acceptAnswers([a], { [a.id]: 'nonsense' }, {}, now), {});
  assert.equal(P.publicQuestion(a, null, now).model, null);
  assert.ok(P.publicQuestion(a, 'yes', now).model);
  assert.ok(P.publicQuestion(locked, null, now).model);
  assert.equal(P.publicQuestion(a, null, now).grade, undefined, 'grading keys stay private');
});

test('grading from the site\'s own results', () => {
  const list = P.buildCandidates({ nbaPage, nhlBoard, tdai, ncaamBoard, now });
  const q = kind => list.find(x => x.kind === kind);
  const sources = {
    nbaHistory: { snapshots: [{ date: '2026-12-24', playerId: '11', status: 'graded', actual: { assists: 9, rebounds: 5 } }] },
    nhlResults: { snapshots: [{ gameId: 900, playerId: 1, status: 'graded', actual: { scored: 0 } }] },
    nflResults: { games: [{ gameId: 'n1', completed: true }], playerResults: [{ gameId: 'n1', playerId: '77', anytimeTouchdown: true }] },
    ncaamFinals: parseFinals({ events: [{ id: '402', status: { type: { completed: true, name: 'STATUS_FINAL' } }, competitions: [{ competitors: [{ homeAway: 'home', score: '70' }, { homeAway: 'away', score: '75' }] }] }] })
  };
  const at = now + 12 * 3600e3;
  assert.equal(P.gradeQuestion(q('nba_prop'), sources, at), 'over');
  assert.equal(P.gradeQuestion(q('nhl_goal'), sources, at), 'no');
  assert.equal(P.gradeQuestion(q('nfl_td'), sources, at), 'yes');
  assert.equal(P.gradeQuestion(list.find(x => x.id === 'ncaam:2026-12-24:402'), sources, at), 'away');
  assert.equal(P.gradeQuestion(list.find(x => x.id === 'ncaam:2026-12-24:401'), sources, at), null, 'not final yet');
  assert.equal(P.gradeQuestion(list.find(x => x.id === 'ncaam:2026-12-24:401'), sources, now + 60 * 3600e3), 'void', 'never settled');
  assert.equal(P.gradeQuestion(q('nba_prop'), { nbaHistory: { snapshots: [{ date: '2026-12-24', playerId: '11', status: 'dnp' }] } }, at), 'void');
});

test('scores, weeks, leaderboard order and the weekly winner', () => {
  const qs = [{ id: 'a', result: 'yes', model: { pick: 'yes' } }, { id: 'b', result: 'over', model: { pick: 'under' } }, { id: 'c', result: 'void', model: { pick: 'x' } }, { id: 'd', model: { pick: 'home' } }];
  assert.deepEqual(P.scoreAnswers(qs, { a: 'yes', b: 'over', c: 'x', d: 'home' }), { score: 2, graded: 2 });
  assert.deepEqual(P.scoreAnswers(qs, P.modelAnswers(qs)), { score: 1, graded: 2 });
  assert.equal(P.weekStart('2026-12-24'), '2026-12-21');
  assert.equal(P.weekStart('2026-12-27'), '2026-12-21');
  assert.equal(P.weekStart('2026-12-28'), '2026-12-28');
  const entries = [
    { user_id: 'u1', date: '2026-12-21', score: 3, submitted_at: '2026-12-21T15:00:00Z' },
    { user_id: 'u2', date: '2026-12-21', score: 2, submitted_at: '2026-12-21T14:00:00Z' },
    { user_id: 'u2', date: '2026-12-22', score: 1, submitted_at: '2026-12-22T14:00:00Z' },
    { user_id: 'u3', date: '2026-12-22', score: 3, submitted_at: '2026-12-22T13:00:00Z' }
  ];
  const table = P.leaderboard(entries, new Map([['u1', 'Steve']]));
  assert.deepEqual(table.map(r => r.userId), ['u2', 'u1', 'u3'], 'tie on 3: more days first, then earliest');
  assert.equal(table[1].name, 'Steve');
  assert.match(table[0].name, /^Player [0-9A-Z]{2}$/);
  const slates = P.weekDates('2026-12-21').map(date => ({ date, graded_at: 'x' }));
  assert.equal(P.weekWinner({ start: '2026-12-21', slates, entries, today: '2026-12-27' }), null, 'week not over');
  assert.equal(P.weekWinner({ start: '2026-12-21', slates: [...slates.slice(0, 6), { date: '2026-12-27', graded_at: null }], entries, today: '2026-12-28' }), null, 'not all graded');
  assert.equal(P.weekWinner({ start: '2026-12-21', slates, entries, today: '2026-12-28' }).userId, 'u2');
});

// A small in-memory Supabase for the API.
function fakeDb() {
  const tables = { pickem_slates: [], pickem_entries: [], pickem_winners: [], user_profiles: [], user_subscriptions: [] };
  const filt = (rows, qs) => rows.filter(r => [...qs].every(([k, v]) => {
    if (['select', 'on_conflict', 'order', 'limit'].includes(k)) return true;
    const val = r[k] === undefined || r[k] === null ? null : String(r[k]);
    if (v.startsWith('eq.')) return val === decodeURIComponent(v.slice(3));
    if (v === 'is.null') return val === null;
    if (v === 'not.is.null') return val !== null;
    if (v.startsWith('gte.')) return val !== null && val >= v.slice(4);
    if (v.startsWith('lte.')) return val !== null && val <= v.slice(4);
    if (v.startsWith('in.(')) return v.slice(4, -1).split(',').includes(val);
    return true;
  }));
  const fetcher = async (url, init = {}) => {
    const u = new URL(url), name = u.pathname.split('/').pop(), method = init.method || 'GET';
    const ok = data => ({ ok: true, status: 200, text: async () => (data === undefined ? '' : JSON.stringify(data)), json: async () => data });
    if (!u.pathname.startsWith('/rest/v1/')) return { ok: false, status: 404, text: async () => '', json: async () => ({}) };
    const qs = [...u.searchParams].filter(([k]) => !['on_conflict'].includes(k));
    const rows = tables[name];
    if (method === 'GET') return ok(filt(rows, qs));
    const body = JSON.parse(init.body);
    if (method === 'PATCH') { const hit = filt(rows, qs); hit.forEach(r => Object.assign(r, body)); return ok(); }
    const keys = { pickem_slates: ['date'], pickem_entries: ['user_id', 'date'], pickem_winners: ['week_start'] }[name];
    const inserted = [];
    for (const row of [].concat(body)) {
      const existing = rows.find(r => keys.every(k => String(r[k]) === String(row[k])));
      if (existing) { if (/merge-duplicates/.test(init.headers.Prefer)) Object.assign(existing, row); continue; }
      const fresh = { updated_at: '2026-12-24T00:00:00Z', graded_at: null, credited_at: null, ...row };
      rows.push(fresh); inserted.push(fresh);
    }
    return ok(/representation/.test(init.headers.Prefer) ? inserted : undefined);
  };
  return { tables, fetcher };
}

test('API: anyone can look, accounts can answer, answers lock with the game', async () => {
  process.env.SUPABASE_URL ||= 'https://db.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'svc';
  const { tables, fetcher } = fakeDb();
  const reader = () => async file => ({ 'nba_page.json': nbaPage, 'nfl_touchdown_ai.json': tdai })[file] ?? null;
  let clock = now, user = null;
  const handler = createPickemHandler({ readerFactory: reader, fetcher, nowFn: () => clock, userFn: async () => user });
  const call = async (method, body) => {
    const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(code) { this.code = code; return this; }, json(data) { this.body = data; return this; } };
    await handler({ method, headers: {}, body }, res);
    return res;
  };
  const look = await call('GET');
  assert.equal(look.code, 200, JSON.stringify(look.body));
  assert.equal(look.body.signedIn, false);
  const qs = look.body.today.questions;
  assert.ok(qs.length >= 2);
  assert.ok(qs.every(q => q.model === null));
  assert.equal(tables.pickem_slates.length, 1);

  assert.equal((await call('POST', { answers: { [qs[0].id]: qs[0].options[0].value } })).code, 401);
  user = { id: '00000000-0000-4000-8000-000000000001' };
  const saved = await call('POST', { answers: { [qs[0].id]: qs[0].options[1].value } });
  assert.equal(saved.code, 200);
  assert.equal(saved.body.today.questions[0].answer, qs[0].options[1].value);
  assert.ok(saved.body.today.questions[0].model, 'model call shown after answering');

  clock = Date.parse(qs[0].start) + 60e3;
  const late = await call('POST', { answers: { [qs[0].id]: qs[0].options[0].value } });
  assert.equal(late.code, 400, 'locked once the game starts');
  assert.equal(tables.pickem_entries[0].answers[qs[0].id], qs[0].options[1].value);

  const board = await call('GET');
  assert.equal(board.body.week.players, 1);
  assert.equal(board.body.week.you.rank, 1);
  assert.match(board.body.week.top[0].name, /^Player /);
});
