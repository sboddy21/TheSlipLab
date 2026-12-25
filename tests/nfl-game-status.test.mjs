import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fetchGameStatus, injuryStatuses, rosterPlay, SIT_OUT } from '../scripts/nfl/game-status.mjs';
import { propRows, updateArchive } from '../scripts/nfl/props.mjs';
import { statusTargets } from '../scripts/nfl/build_nfl_props.mjs';

// Real ESPN shapes from the Dec 24 2026 HOU at PHI game (data/probe/nflactive.json).
const fx = JSON.parse(fs.readFileSync(new URL('./fixtures/nfl/game-status-dec24.json', import.meta.url), 'utf8'));
const DELL = '4366031', SCHULTZ = '3117256';

test('ESPN listed Tank Dell Out before the game', () => {
  const s = injuryStatuses({ injuries: fx.summaryInjuries });
  assert.equal(s.get(DELL), 'Out');
  assert.ok(SIT_OUT.test('Out') && SIT_OUT.test('Doubtful') && SIT_OUT.test('Injured Reserve') && !SIT_OUT.test('Questionable'));
});

test('the game roster tells did-not-play apart from played-without-stats', () => {
  const r = rosterPlay(fx.houRoster);
  assert.ok(r.dnp.has(DELL));
  assert.ok(r.played.has(SCHULTZ));
});

const kick = '2026-12-25T01:15:00Z', now = Date.parse('2026-12-24T23:00:00Z');
const role = (playerId, playerName, position, seasonPerGame) => ({ playerId, playerName, position, team: 'HOU', currentSeasonUsage: { games: 14, seasonPerGame, last3PerGame: seasonPerGame } });
const roles = { roles: [role(DELL, 'Tank Dell', 'WR', { receptions: 3.9, receivingYards: 47.9, targets: 6 }), role(SCHULTZ, 'Dalton Schultz', 'TE', { receptions: 3.5, receivingYards: 33, targets: 5 })] };
const assignments = [DELL, SCHULTZ].map(playerId => ({ playerId, gameId: '401873140', opponent: 'PHI', homeAway: 'away' }));
const games = [{ gameId: '401873140', kickoffUTC: kick }];

test('players ESPN lists Out are left off the props', () => {
  const statuses = injuryStatuses({ injuries: fx.summaryInjuries });
  const rows = propRows({ roles, assignments, lines: new Map(), games, now, statuses });
  assert.ok(rows.length > 0);
  assert.ok(!rows.some(r => r.playerId === DELL));
  assert.ok(rows.some(r => r.playerId === SCHULTZ));
});

test('played with no catches grades as 0; did not play stays void', () => {
  const rows = propRows({ roles, assignments, lines: new Map(), games, now }).map(r => ({ ...r, line: 2.5, pick: 'over', pickChance: 0.64 }));
  let archive = updateArchive([], rows, null, now);
  const history = { games: [{ gameId: '401873140', players: [] }] };
  const played = new Map([['401873140', rosterPlay(fx.houRoster)]]);
  archive = updateArchive(archive, [], history, Date.parse('2026-12-25T12:00:00Z'), 150, played);
  const schultz = archive.find(r => r.playerId === SCHULTZ && r.market === 'receptions');
  assert.equal(schultz.actual, 0);
  assert.equal(schultz.result, 'miss');
  assert.equal(archive.find(r => r.playerId === DELL && r.market === 'receptions').result, 'void');
  const noRoster = updateArchive(updateArchive([], rows, null, now), [], history, Date.parse('2026-12-25T12:00:00Z'));
  assert.equal(noRoster.find(r => r.playerId === SCHULTZ && r.market === 'receptions').result, 'void', 'without the roster, the old rule stands');
});

test('fetches injury lists for games soon and rosters for games to grade', async () => {
  const targets = statusTargets({ games: [{ gameId: 'soon', kickoffUTC: '2026-12-25T18:00:00Z' }, { gameId: 'later', kickoffUTC: '2027-01-03T18:00:00Z' }] },
    { archive: [{ gameId: '401873140', result: null, kickoff: kick }, { gameId: 'old', result: 'hit', kickoff: kick }] }, Date.parse('2026-12-25T12:00:00Z'));
  assert.deepEqual(targets, { upcoming: ['soon'], finished: ['401873140'] });
  const big = { entries: [...fx.houRoster.entries, ...Array.from({ length: 40 }, (_, i) => ({ playerId: 900 + i, didNotPlay: false }))] };
  const fetcher = async url => ({ ok: true, json: async () => url.includes('roster') ? big
    : url.includes('event=soon') ? { injuries: fx.summaryInjuries } : { header: { competitions: [{ competitors: [{ id: '34' }, { id: '21' }] }] } } });
  const s = await fetchGameStatus({ ...targets, fetcher });
  assert.equal(s.statuses.get(DELL), 'Out');
  assert.ok(s.played.get('401873140').dnp.has(DELL));
  const failing = await fetchGameStatus({ ...targets, fetcher: async () => ({ ok: false, status: 500 }) });
  assert.equal(failing.statuses.size + failing.played.size, 0, 'ESPN down: nothing is left off or regraded');
});

test('voids from before the roster check are rechecked once', () => {
  const rows = propRows({ roles, assignments, lines: new Map(), games, now }).map(r => ({ ...r, line: 2.5, pick: 'over', pickChance: 0.64 }));
  const history = { games: [{ gameId: '401873140', players: [] }] };
  const later = Date.parse('2026-12-25T12:00:00Z');
  let archive = updateArchive(updateArchive([], rows, null, now), [], history, later); // graded before the fix: all void
  assert.equal(archive.find(r => r.playerId === SCHULTZ && r.market === 'receptions').result, 'void');
  assert.deepEqual(statusTargets({}, { archive }, later).finished, ['401873140']);
  archive = updateArchive(archive, [], history, later + 9e5, 150, new Map([['401873140', rosterPlay(fx.houRoster)]]));
  const schultz = archive.find(r => r.playerId === SCHULTZ && r.market === 'receptions');
  assert.equal(schultz.result, 'miss');
  assert.equal(archive.find(r => r.playerId === DELL && r.market === 'receptions').result, 'void');
  assert.ok(archive.every(r => r.rosterChecked));
  assert.deepEqual(statusTargets({}, { archive }, later + 9e5).finished, [], 'checked once, then left alone');
});

test('Discord ledger: a void NFL prop becomes a loss once the archive regrades it', async () => {
  const { runMarkets } = await import('../scripts/x/markets-run.mjs');
  const pick = { sport: 'NFL', market: 'player_receptions', field: 'receptions', gameId: '401873140', playerId: SCHULTZ, side: 'over', line: 2.5, kickoff: kick, result: 'void', postId: 'picks:NFL:2026-12-24' };
  const ledger = { schemaVersion: 1, posts: [{ id: 'picks:NFL:2026-12-24', sport: 'NFL', kind: 'picks', date: '2026-12-24' }, { id: 'recap:NFL:2026-12-24', sport: 'NFL', kind: 'recap', date: '2026-12-24' }], picks: [pick] };
  const nflProps = { rows: [], archive: [{ id: `401873140:${SCHULTZ}:receptions`, actual: 0, result: 'miss' }] };
  const r = await runMarkets({ now: Date.parse('2026-12-25T13:15:00Z'), ledger, data: { nflProps }, events: async () => [], finalsNhl: async () => new Map(), send: async () => {}, log: () => {} });
  assert.equal(pick.result, 'loss');
  assert.ok(pick.regradedAt);
  assert.equal(r.graded, 1);
});
