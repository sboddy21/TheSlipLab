import test from 'node:test';
import assert from 'node:assert/strict';
import { buildTrackRecord, ncaamRecord } from '../scripts/quality/track-record.mjs';
import { PUBLIC_FILES } from '../website/lib/data-vault.mjs';
import { freshnessPolicy } from '../website/lib/data-freshness.mjs';

const NOW = Date.parse('2026-12-21T01:30:00Z');
const pick = (i, result, probability, extra = {}) => ({ gameId: String(i), home: `Home ${i}`, away: `Away ${i}`, selection: `Team ${i}`, kickoff: new Date(NOW - (i % 20) * 86400_000).toISOString(), probability, result, modelVersion: 'ncaam-elo-v1', publishedAt: new Date(NOW - (i % 20) * 86400_000 - 3600_000).toISOString(), ...extra });

test('college basketball: record, last 7 days, table by chance shown', () => {
  const picks = Array.from({ length: 40 }, (_, i) => pick(i, i % 4 ? 'win' : 'loss', 0.65));
  const r = ncaamRecord({ picks: [...picks, pick(99, 'pending', 0.7), pick(98, 'void', 0.7)] }, NOW);
  assert.equal(r.headline.value, '75.0%');
  assert.match(r.detail, /^30 right, 10 wrong this season\. Last 7 days: \d+-\d+\.$/);
  assert.deepEqual(r.table.rows, [['60–70%', '40', '75%']]);
  assert.equal(r.note, null);
});

test('college basketball: says when the shown chances were corrected', () => {
  const picks = Array.from({ length: 40 }, (_, i) => pick(i, 'win', 0.65, i < 5 ? { modelVersion: 'ncaam-elo-v1+platt1', publishedAt: '2026-12-20T15:00:00Z' } : {}));
  assert.match(ncaamRecord({ picks }, NOW).note, /^Before Dec 20, the chances shown ran low/);
});

test('sports without enough graded results are left out, not padded', () => {
  const record = buildTrackRecord({ ncaamPicks: { picks: [pick(1, 'win', 0.7)] }, nhl: { topPicks: { picks: 5 } }, nbaPage: {}, nflPage: { record: { touchdowns: { graded: 10 } } }, now: NOW });
  assert.deepEqual(record.sports, []);
  assert.deepEqual(record.comingBack, ['MLB', 'WNBA']);
});

test('the public file carries totals only: no player, team or matchup names', () => {
  const picks = Array.from({ length: 40 }, (_, i) => pick(i, 'win', 0.7));
  const nhl = { topPicks: { perNight: 5, nights: 6, picks: 30, scored: 10, expectedRate: 46.3, scoredRate: 33.3 }, calibration: [{ range: '20–30%', count: 259, shown: 24.8, scored: 20.1 }] };
  const nbaPage = { accuracy: [{ stat: 'Points', samples: 6197, typicalMiss: 4.6, seasonAverageMiss: 4.5 }], players: [{ name: 'Stephen Curry' }] };
  const nflPage = { record: { touchdowns: { sinceWeek: 9, graded: 583, averageShown: 30.6, scoredRate: 30.2, calibration: [] }, receiving: { graded: 447, typicalMiss: 22.4 } }, touchdowns: [{ name: 'Jahmyr Gibbs' }] };
  const text = JSON.stringify(buildTrackRecord({ ncaamPicks: { picks }, nhl, nbaPage, nflPage, now: NOW }));
  for (const name of ['Home 1', 'Away 1', 'Team 1', 'Stephen Curry', 'Jahmyr Gibbs']) assert.ok(!text.includes(name), name);
  assert.ok(PUBLIC_FILES.has('track_record.json'));
  assert.equal(freshnessPolicy('track_record.json'), null);
});

test('college football joins the record after 30 graded picks', async () => {
  const { cfbRecord } = await import('../scripts/quality/track-record.mjs');
  assert.equal(cfbRecord({ record: { graded: 12, wins: 9, losses: 3 } }), null);
  const r = cfbRecord({ record: { graded: 30, wins: 21, losses: 9 }, test: { season: 2025, modelWinnerRate: 71.9, lineWinnerRate: 73.7 } });
  assert.equal(r.headline.value, '70.0%'); assert.match(r.note, /line picked 73\.7%/);
});
