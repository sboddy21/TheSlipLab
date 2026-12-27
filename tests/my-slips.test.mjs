import test from 'node:test';
import assert from 'node:assert/strict';
import { buildLegs, publicLeg, recordSummary, slipFromSelection, slipResult } from '../website/lib/slip.mjs';
import { createMySlipsHandler } from '../website/api/my-slips.mjs';

const now = Date.parse('2026-12-24T16:00:00Z');
const later = h => new Date(now + h * 3600e3).toISOString();
const data = {
  nhlBoard: { sport: 'NHL', date: '2026-12-24', generatedAt: later(-0.5), games: [{ gameId: 900, state: 'FUT', startTimeUTC: later(3) }], players: [{ playerId: 1, playerName: 'Nathan MacKinnon', team: 'COL', opponent: 'VGK', gameId: 900, goalProbability: 44 }] },
  nbaPage: { sport: 'NBA', date: '2026-12-24', projectionsAt: later(-1), games: [{ id: 'g1', start: later(2) }], players: [{ id: '11', name: 'Jalen Brunson', team: 'NYK', opponent: 'SAS', gameId: 'g1', stats: { rebounds: { line: 6.5, projection: 8.4 } } }] }
};

test('slips are built only from legs on offer; grading keys never reach the browser', () => {
  const legs = buildLegs({ ...data, now });
  assert.ok(legs.every(l => l.grade));
  assert.equal(publicLeg(legs[0]).grade, undefined);
  const slip = slipFromSelection([{ id: 'nhl:1:goal', side: 'yes' }, { id: 'nba:11:rebounds', side: 'over' }], legs);
  assert.equal(slip.legs.length, 2);
  assert.ok(Math.abs(slip.chance - slip.legs[0].chance * slip.legs[1].chance) < 1e-9);
  assert.equal(slipFromSelection([{ id: 'nhl:1:goal', side: 'no' }], legs), null, 'no such side');
  assert.equal(slipFromSelection([{ id: 'fake', side: 'yes' }], legs), null);
  assert.equal(slipFromSelection([{ id: 'nhl:1:goal', side: 'yes' }, { id: 'nhl:1:goal', side: 'yes' }], legs), null, 'no duplicates');
  assert.equal(slipFromSelection([], legs), null);
});

test('a slip result: any miss loses, voids drop out', () => {
  assert.equal(slipResult([{ result: 'hit' }, { result: 'miss' }]), 'miss');
  assert.equal(slipResult([{ result: 'hit' }, { result: null }]), null);
  assert.equal(slipResult([{ result: 'miss' }, { result: null }]), 'miss');
  assert.equal(slipResult([{ result: 'hit' }, { result: 'void' }]), 'hit');
  assert.equal(slipResult([{ result: 'void' }]), 'void');
  const s = recordSummary([
    { chance: 0.3, result: 'hit', legs: [{ chance: 0.6, result: 'hit' }, { chance: 0.5, result: 'hit' }] },
    { chance: 0.2, result: 'miss', legs: [{ chance: 0.4, result: 'miss' }, { chance: 0.5, result: null }] },
    { chance: 0.5, result: null, legs: [{ chance: 0.5 }] }
  ]);
  assert.deepEqual(s, { slips: 3, graded: 2, hits: 1, expected: 0.5, legs: 3, legHits: 2, legExpected: 1.5, pending: 1 });
});

test('API: save a slip, then it is graded after the games', async () => {
  process.env.SUPABASE_URL ||= 'https://db.test';
  process.env.SUPABASE_SERVICE_ROLE_KEY ||= 'svc';
  const rows = [];
  let clock = now;
  const fetcher = async (url, init = {}) => {
    const reply = d => ({ ok: true, status: 200, text: async () => (d === undefined ? '' : JSON.stringify(d)), json: async () => d });
    const method = init.method || 'GET';
    if (url.includes('/rest/v1/my_slips')) {
      if (method === 'POST') { const row = { id: `s${rows.length + 1}`, result: null, created_at: new Date(clock).toISOString(), ...JSON.parse(init.body) }; rows.push(row); return reply([row]); }
      if (method === 'PATCH') { const id = new URL(url).searchParams.get('id').slice(3); Object.assign(rows.find(r => r.id === id), JSON.parse(init.body)); return reply(); }
      return reply(rows.map(r => ({ ...r })));
    }
    if (url.includes('espn.com')) return reply({ events: [] });
    return reply({});
  };
  const reader = () => async file => ({
    'nba_projection_history.json': { snapshots: [{ date: '2026-12-24', playerId: '11', status: 'graded', actual: { rebounds: 9 } }] },
    'nhl_results.json': { snapshots: [{ gameId: 900, playerId: 1, status: 'graded', actual: { scored: 0 } }] }
  })[file] ?? null;
  const handler = createMySlipsHandler({ readerFactory: reader, fetcher, nowFn: () => clock, userFn: async () => ({ id: 'u1' }), memberFn: async () => false, legSources: async () => data });
  const call = async (method, body) => { const res = { headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(d) { this.body = d; return this; } }; await handler({ method, headers: {}, body }, res); return res; };

  const saved = await call('POST', { legs: [{ id: 'nhl:1:goal', side: 'yes' }, { id: 'nba:11:rebounds', side: 'over' }] });
  assert.equal(saved.code, 200, JSON.stringify(saved.body));
  assert.equal(saved.body.saved.legs[0].grade, undefined);
  assert.equal(rows[0].legs[0].grade.kind, 'nhl_goal');

  const before = await call('GET');
  assert.equal(before.body.summary.pending, 1);

  clock = now + 12 * 3600e3;
  const after = await call('GET');
  assert.equal(after.body.slips[0].result, 'miss', 'MacKinnon did not score');
  assert.deepEqual(after.body.slips[0].legs.map(l => l.result), ['miss', 'hit']);
  assert.equal(after.body.summary.legHits, 1);

  clock = now;
  assert.equal((await call('POST', { legs: [{ id: 'nhl:1:goal', side: 'no' }] })).code, 400);
});
