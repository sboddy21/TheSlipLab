import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import * as T from '../scripts/tennis/model.mjs';
import { buildBoard as tennisBoard } from '../scripts/tennis/build.mjs';
import * as G from '../scripts/golf/model.mjs';
import { buildBoard as golfBoard, gradePick } from '../scripts/golf/build.mjs';
import * as S from '../scripts/soccer/model.mjs';
import { buildBoard as soccerBoard, gradeMatchPick } from '../scripts/soccer/build.mjs';

const fx = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/world/${name}.json`, import.meta.url), 'utf8'));

// ---------------------------------------------------------------- tennis
test('tennis: reads ESPN singles matches and rankings', () => {
  const matches = T.parseMatches(fx('tennis-usopen'), 'atp');
  assert.ok(matches.length >= 2);
  assert.ok(matches.every(m => /singles/.test(m.draw) && m.players.length === 2));
  const done = matches.find(m => m.completed);
  assert.ok(done.players.some(p => p.winner));
  assert.ok([3, 5].includes(done.sets));
  const ranks = T.rankingMap(fx('tennis-atp-rankings'));
  assert.equal(ranks.get('2375').rank, 1);
  assert.ok(ranks.get('2375').points > 5000);
});

test('tennis: more points, better chance; best-of-5 favors the favorite more', () => {
  assert.ok(T.winChance(8000, 2000, 3) > 0.6);
  assert.ok(T.winChance(8000, 2000, 5) > T.winChance(8000, 2000, 3));
  assert.equal(Math.round(T.winChance(3000, 3000) * 100), 50);
  assert.ok(Math.abs(T.winChance(1000, 4000) + T.winChance(4000, 1000) - 1) < 1e-9);
});

test('tennis: fitting finds a steeper curve when favorites win more', () => {
  const ranks = new Map(), rows = [];
  for (let i = 0; i < 300; i++) {
    const a = 1000 + (i % 50) * 150, b = 800 + ((i * 7) % 50) * 120;
    ranks.set(`a${i}`, { points: a }); ranks.set(`b${i}`, { points: b });
    const favWins = (i % 10) < 8;
    const aWins = a >= b ? favWins : !favWins;
    rows.push({ completed: true, sets: 3, players: [{ id: `a${i}`, winner: aWins }, { id: `b${i}`, winner: !aWins }] });
  }
  const k = T.fitK(rows, ranks);
  assert.equal(k.samples[3], 300);
  assert.ok(k[3] > 0.5);
});

test('tennis: chances lock before a match and are graded after', () => {
  const now = Date.parse('2027-01-20T10:00:00Z');
  const ranks = { atp: new Map([['1', { rank: 1, points: 9000 }], ['2', { rank: 40, points: 1200 }]]), wta: new Map() };
  const ev = (state, winner) => ({ events: [{ id: 'e', name: 'Australian Open', major: true, groupings: [{ grouping: { slug: 'mens-singles' }, competitions: [{ id: 'm1', startDate: '2027-01-20T12:00:00Z', format: { regulation: { periods: 5 } }, round: { displayName: 'Round 2' },
    status: { type: { state, completed: state === 'post' } }, competitors: [{ id: '1', athlete: { displayName: 'Top Player' }, winner: winner === '1' }, { id: '2', athlete: { displayName: 'Other' }, winner: winner === '2' }] }] }] }] });
  const before = tennisBoard({ now, ranks, scoreboards: [{ tour: 'atp', payload: ev('pre') }] });
  assert.equal(before.matches[0].sets, 5);
  assert.ok(before.matches[0].players[0].chance > 0.8);
  assert.equal(before.archive[0].pick, 'Top Player');
  const after = tennisBoard({ now: now + 6 * 3600e3, previous: before, ranks, scoreboards: [{ tour: 'atp', payload: ev('post', '2') }] });
  assert.equal(after.archive[0].hit, false);
  assert.deepEqual(after.record.season, { graded: 1, hits: 0, expected: after.archive[0].chance && Math.round(after.archive[0].chance * 10) / 10 });
});

// ------------------------------------------------------------------ golf
const fakeEvent = (id, date, scores) => ({ id, date, name: `Event ${id}`, competitions: [{ competitors: scores.map(([pid, rounds], i) => ({ id: pid, order: i + 1, athlete: { displayName: `P${pid}` }, linescores: rounds.map((v, r) => ({ value: v, period: r + 1 })) })) }] });

test('golf: rounds against the field and skills', () => {
  const real = G.eventRounds(fx('golf-amex').events[0]);
  assert.equal(real.length, 0, 'the trimmed sample has too few players per round to count');
  const players = Array.from({ length: 30 }, (_, i) => [String(i), [70 - (i < 5 ? 3 : 0), 70, 70, 70]]);
  const rounds = G.eventRounds(fakeEvent('e1', '2026-06-01T00:00Z', players));
  assert.equal(rounds.length, 120);
  const sk = G.skills(rounds);
  assert.ok(sk.get('0').skill > 0 && sk.get('20').skill < 0.1);
});

test('golf: better players win more often in the simulation', () => {
  const field = Array.from({ length: 120 }, (_, i) => ({ id: String(i), name: `P${i}`, skill: i === 0 ? 3 : i < 10 ? 1 : 0 }));
  const sim = G.simulate(field, { sims: 3000 });
  assert.ok(sim[0].win > sim[50].win * 5);
  assert.ok(sim[0].makeCut > sim[50].makeCut);
  assert.ok(Math.abs(sim.reduce((s, p) => s + p.win, 0) - 1) < 0.01);
  assert.ok(Math.abs(sim.reduce((s, p) => s + p.top10, 0) - 10) < 0.05);
});

test('golf: final positions with ties, the playoff winner, and grading', () => {
  const ev = fakeEvent('e9', '2026-07-01T00:00Z', [['a', [66, 67, 68, 69]], ['b', [67, 66, 68, 69]], ['c', [70, 70, 70, 70]], ['d', [75, 76]]]);
  const res = G.finishPositions(ev);
  assert.equal(res.positions.get('a'), 1);
  assert.equal(res.positions.get('b'), 2, 'lost the playoff');
  assert.equal(res.positions.get('d'), null);
  assert.equal(gradePick({ market: 'win', id: 'a' }, res), true);
  assert.equal(gradePick({ market: 'makeCut', id: 'd' }, res), false);
  assert.equal(gradePick({ market: 'top10', id: 'zz' }, res), 'void');
});

test('golf: board locks at tee-off and grades when the event is final', () => {
  const field = Array.from({ length: 40 }, (_, i) => ({ id: String(i), athlete: { displayName: `P${i}` } }));
  const current = { id: '77', name: 'The Open', date: '2027-01-08T12:00Z', endDate: '2027-01-11T23:00Z', status: { type: { state: 'pre' } }, competitions: [{ competitors: field }] };
  const now = Date.parse('2027-01-06T12:00:00Z');
  const before = golfBoard({ now, current, rounds: [] });
  assert.equal(before.event.players.length, 40);
  assert.equal(before.event.lockedAt, null);
  const live = golfBoard({ now: now + 3 * 864e5, previous: before, current: { ...current, status: { type: { state: 'in' } } }, rounds: [] });
  assert.ok(live.event.lockedAt);
  assert.equal(live.archive.length, 1);
  const fin = fakeEvent('77', current.date, field.map((p, i) => [p.id, [70 + (i % 5), 70, 70, 70]]));
  const done = golfBoard({ now: now + 7 * 864e5, previous: live, current: null, rounds: [], finished: new Map([['77', fin]]) });
  assert.ok(done.archive[0].gradedAt);
  assert.ok(done.record.all.graded > 0);
});

// ---------------------------------------------------------------- soccer
test('soccer: reads ESPN matches, lines and scorers', () => {
  const matches = S.parseMatches(fx('soccer-epl-scoreboard'), 'eng.1');
  assert.ok(matches.length >= 2);
  assert.ok(matches[0].home.name && matches[0].away.name);
  assert.ok(matches[0].line?.total === 2.5);
  assert.equal(matches[0].line.home, 120, 'moneyline from the feed');
  assert.ok(matches[0].line.away !== null);
  const sc = S.scorers(fx('soccer-epl-statistics'));
  assert.ok(sc.length >= 2);
  assert.equal(sc[0].name, 'Erling Haaland');
  assert.equal(sc[0].matches, 16);
  assert.ok(sc[0].teamId);
});

const table = new Map([['h', { name: 'Home FC', gp: 16, gf: 34, ga: 12 }], ['a', { name: 'Away FC', gp: 16, gf: 15, ga: 28 }], ['m', { name: 'Mid', gp: 16, gf: 21, ga: 21 }]]);
test('soccer: stronger home side is favored; chances add up', () => {
  const avg = S.leagueAverage(table);
  const xg = S.expectedGoals(S.rating(table.get('h'), avg), S.rating(table.get('a'), avg), avg);
  const o = S.outcome(xg.home, xg.away);
  assert.ok(o.home > 0.5 && o.home > o.away);
  assert.ok(Math.abs(o.home + o.draw + o.away - 1) < 0.002);
  const star = S.scorerChance({ goals: 15, matches: 16 }, table.get('h'), xg.home);
  const bench = S.scorerChance({ goals: 2, matches: 6 }, table.get('h'), xg.home);
  assert.ok(star > 0.4 && star < 0.8 && bench < star);
  assert.equal(S.teamTable({ children: [{ standings: { entries: [{ team: { id: '1', displayName: 'X' }, stats: [{ name: 'gamesPlayed', value: 3 }, { name: 'pointsFor', value: 5 }, { name: 'pointsAgainst', value: 2 }] }] } }] }).get('1').gf, 5);
});

test('soccer: picks lock before kickoff and are graded from the final', () => {
  const now = Date.parse('2026-12-26T10:00:00Z');
  const match = (state, hs, as, scorersList = []) => ({ id: 'x1', league: 'eng.1', start: '2026-12-26T15:00:00Z', state, completed: state === 'post', home: { id: 'h', name: 'Home FC', abbr: 'HOM', score: hs }, away: { id: 'a', name: 'Away FC', abbr: 'AWY', score: as }, scorers: scorersList });
  const L = m => [{ name: 'Premier League', table, scorers: [{ id: 'p9', name: 'Striker', teamId: 'h', goals: 15, matches: 16 }], matches: [m] }];
  const before = soccerBoard({ now, leagues: L(match('pre', null, null)) });
  assert.equal(before.archive[0].picks[0].market, 'result');
  assert.equal(before.archive[0].picks[0].side, 'home');
  assert.equal(before.archive[0].picks[1].label, 'Striker to score');
  const after = soccerBoard({ now: now + 864e5, previous: before, leagues: L(match('post', 2, 0, ['p9'])) });
  assert.deepEqual(after.archive[0].picks.map(p => p.hit), [true, true]);
  assert.equal(after.archive[0].final, '2-0');
  assert.equal(gradeMatchPick({ market: 'scorer', id: 'p9', teamSide: 'home' }, match('post', 1, 1, [])), 'void');
});

test('soccer: absent players and posted lineups', () => {
  const t = new Map([['h', { name: 'Home FC', gp: 10, gf: 20, ga: 10 }]]);
  const p = { id: 'p1', teamId: 'h', goals: 8, matches: 9 };
  let apps = S.trackAppearances({}, [p], t);
  assert.equal(S.missedGames(apps.p1, t), 0);
  const later = new Map([['h', { name: 'Home FC', gp: 12, gf: 22, ga: 11 }]]);
  apps = S.trackAppearances(apps, [p], later); // team played twice, he didn't
  assert.equal(S.missedGames(apps.p1, later), 2);
  apps = S.trackAppearances(apps, [{ ...p, matches: 10 }], later); // he's back
  assert.equal(S.missedGames(apps.p1, later), 0);
  const starter = S.scorerChance(p, t.get('h'), 1.8, 'starter'), bench = S.scorerChance(p, t.get('h'), 1.8, 'bench'), unknown = S.scorerChance(p, t.get('h'), 1.8);
  assert.ok(starter > unknown && unknown > bench && bench > 0);
  assert.equal(S.scorerChance(p, t.get('h'), 1.8, 'out'), 0);
  const roster = n => Array.from({ length: n }, (_, i) => ({ starter: i < 11, athlete: { id: String(i) } }));
  const lineup = S.parseLineup({ rosters: [{ roster: roster(18) }, { roster: roster(18).map(x => ({ ...x, athlete: { id: `a${x.athlete.id}` } })) }] });
  assert.equal(lineup.get('0'), 'starter');
  assert.equal(lineup.get('15'), 'bench');
  assert.equal(S.parseLineup({ rosters: [{ team: {} }, { team: {} }] }), null, 'not posted yet');
});

test('soccer: board leaves out absent scorers and names them', () => {
  const now = Date.parse('2026-12-26T10:00:00Z');
  const m = { id: 'x2', league: 'eng.1', start: '2026-12-26T15:00:00Z', state: 'pre', completed: false, home: { id: 'h', name: 'Home FC', abbr: 'HOM', score: null }, away: { id: 'a', name: 'Away FC', abbr: 'AWY', score: null }, scorers: [] };
  const leagues = [{ name: 'Premier League', table, scorers: [{ id: 'p9', name: 'Striker', teamId: 'h', goals: 15, matches: 16 }, { id: 'p8', name: 'Winger', teamId: 'h', goals: 6, matches: 14 }],
    appearances: { p9: { teamId: 'h', matches: 16, playedThrough: 14 } }, matches: [m] }];
  const board = soccerBoard({ now, leagues });
  assert.deepEqual(board.matches[0].scorers.map(s => s.name), ['Winger']);
  assert.equal(board.matches[0].out[0].why, "missed his team's last 2 matches");
  const withLineup = soccerBoard({ now, leagues: [{ ...leagues[0], appearances: {}, lineups: new Map([['x2', new Map([['p9', 'bench'], ['p8', 'starter']])]]) }] });
  assert.equal(withLineup.matches[0].lineupPosted, true);
  assert.equal(withLineup.matches[0].scorers.find(s => s.name === 'Striker').role, 'bench');
});
