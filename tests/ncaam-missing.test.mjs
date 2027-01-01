import test from 'node:test';
import assert from 'node:assert/strict';
import { missingLately } from '../scripts/ncaam/refresh.mjs';
import { missingText, gameView } from '../website/assets/tsl/ncaam.js';
import { loadNcaamLiveBoard } from '../website/lib/ncaam-live.mjs';

const logs = [];
for (let i = 0; i < 12; i++) {
  const date = `2026-12-${String(i + 1).padStart(2, '0')}`;
  logs.push({ date, team: '1', points: 70, players: [{ id: 's', name: 'Star Guard', min: 34, pts: 20, starter: true }, { id: 'r', name: 'Role Guy', min: 25, pts: 10, starter: true }].filter(p => !(i >= 9 && p.id === 's')) });
  logs.push({ date, team: '2', points: 60, players: [{ id: 'x', name: 'Other', min: 30, pts: 15, starter: true }, { id: 'y', name: 'One Game Out', min: 28, pts: 12, starter: true }].filter(p => !(i === 11 && p.id === 'y')) });
}
const game = { id: 'g', away: { id: '1', abbreviation: 'UCLA' }, home: { id: '2', abbreviation: 'ORE' } };

test('college hoops: regulars out 2+ straight are listed, one-game absences are not', () => {
  const m = missingLately(logs, game, '2026-12-20');
  assert.deepEqual(m, { away: [{ name: 'Star Guard', missed: 3, pointsShare: 0.286 }], home: [] });
  assert.equal(missingText({ ...game, missing: m }), 'Missing lately: Star Guard (UCLA), out 3 straight, 29% of scoring');
  assert.equal(missingText(game), null);
  assert.equal(missingLately([], game, '2026-12-20'), null);
});

test('the live board keeps the published note for the same game', async () => {
  const kickoff = '2027-01-01T23:00:00Z', now = Date.parse('2027-01-01T18:00:00Z');
  const team = (id, a) => ({ homeAway: a, team: { id, displayName: id, shortDisplayName: id, abbreviation: id }, score: '0', records: [] });
  const event = { id: 'g', date: kickoff, status: { type: { state: 'pre', name: 'STATUS_SCHEDULED' } }, competitions: [{ competitors: [team('2', 'home'), team('1', 'away')] }] };
  const published = { sport: 'NCAAM', date: '2027-01-01', generatedAt: '2027-01-01T17:00:00Z', model: { status: 'unavailable' }, games: [{ id: 'g', kickoff, home: { id: '2' }, away: { id: '1' }, missing: { away: [{ name: 'Star Guard', missed: 3, pointsShare: 0.29 }], home: [] } }] };
  const board = await loadNcaamLiveBoard(async () => published, { now, readLive: async () => ({ events: [event], observedAt: new Date(now).toISOString() }) });
  assert.equal(board.games[0].missing.away[0].name, 'Star Guard');
  assert.match(gameView(board.games[0], board, now).missing, /Star Guard \(1\), out 3 straight/);
});
