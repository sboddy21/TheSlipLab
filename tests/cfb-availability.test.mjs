import test from 'node:test';
import assert from 'node:assert/strict';
import { parseReports, matchReports, playerLine, fetchAvailability } from '../scripts/cfb/availability.mjs';
import { buildCfbPage } from '../scripts/cfb/build_cfb_page.mjs';
import { availabilityView } from '../website/assets/tsl/cfb.js';

// The reporting service's data as published for the Rose Bowl (Dec 31 2026), trimmed.
const DATA = { 10004070: { ReportType: 'Update 2', publishDate: '2026-12-31', postedTime: '19:10:00', conferenceImage: 'data:image/png;base64,AAAA',
  footer: { date: '2027-01-01', venueName: 'Rose Bowl' },
  games: [
    { teamName: 'Texas', rows: [{ name: 'RB #2 Hollywood Smothers', status: 'Out' }, { name: 'DB #0 John Meredith III', status: 'Exempt' }, { name: 'QB #11 Backup Guy', status: 'Available' }, { name: 'OL #74 Trevor Goosby', status: 'Out' }] },
    { teamName: 'Wake Forest', rows: [{ name: 'QB #3 Gio Lopez', status: 'Questionable' }, { name: 'RB #4 Ty Clark III', status: 'Out' }] }] },
  1: { ReportType: 'Game Day', publishDate: '2026-12-30', postedTime: '17:00:00', footer: { date: '2026-12-30', venueName: 'State Farm Stadium' },
    games: [{ teamName: 'Miami (FL)', rows: [{ name: 'RB #6 CharMar Brown', status: 'Out' }] }, { teamName: 'Utah', rows: [] }] } };

const board = [
  { id: '77', date: '2027-01-02T01:00Z', home: { name: 'Texas Longhorns', location: 'Texas', short: 'TEX' }, away: { name: 'Wake Forest Demon Deacons', location: 'Wake Forest', short: 'WAKE' } },
  { id: '78', date: '2026-12-31T00:30Z', home: { name: 'Utah Utes', location: 'Utah', short: 'UTAH' }, away: { name: 'Miami Hurricanes', location: 'Miami', short: 'MIA' } },
  { id: '79', date: '2027-01-02T01:00Z', home: { name: 'Texas Tech Red Raiders', location: 'Texas Tech', short: 'TTU' }, away: { name: 'Wake Forest Demon Deacons', location: 'Wake Forest', short: 'WAKE' } }];

test('CFP availability: who is listed, when it was posted, matched to the right game', () => {
  assert.deepEqual(playerLine('QB #3 Gio Lopez'), { pos: 'QB', number: '3', name: 'Gio Lopez' });
  const reports = parseReports(DATA);
  const rose = reports.find(r => r.venue === 'Rose Bowl');
  assert.equal(rose.postedAt, '2027-01-01T01:10:00.000Z', '7:10 PM Central');
  assert.deepEqual(rose.teams[0].players.map(p => p.name), ['Hollywood Smothers', 'Trevor Goosby'], 'available and exempt players left out');
  const m = matchReports(reports, board);
  assert.deepEqual([...m.keys()].sort(), ['77', '78'], 'Texas is not Texas Tech; Miami (FL) is the Hurricanes');
  assert.equal(m.get('77').home[0].name, 'Hollywood Smothers'); assert.equal(m.get('77').away[0].status, 'Questionable');
  assert.equal(m.get('78').away[0].name, 'CharMar Brown');
});

test('the card: QBs first, statuses other than Out said, QB-out badge only for Out or Doubtful', () => {
  const m = matchReports(parseReports(DATA), board);
  const game = { home: { short: 'TEX' }, away: { short: 'WAKE' }, availability: m.get('77') };
  const v = availabilityView(game);
  assert.match(v.title, /^Official availability report \(Update 2\), posted Dec 31, 8:10 PM ET$/);
  assert.deepEqual(v.lines, ['WAKE: QB Gio Lopez (questionable), RB Ty Clark III', 'TEX: RB Hollywood Smothers, OL Trevor Goosby']);
  assert.deepEqual(v.qbOut, []);
  const out = availabilityView({ ...game, availability: { ...game.availability, away: [{ pos: 'QB', name: 'Gio Lopez', status: 'Out' }] } });
  assert.deepEqual(out.qbOut, ['WAKE QB Gio Lopez']);
  assert.equal(availabilityView({ home: {}, away: {} }), null);
});

test('the page carries it, and a failed read never stops the build', async () => {
  const page = buildCfbPage({ board: { games: [{ id: '77', date: '2027-01-02T01:00Z', state: 'pre', home: { id: '1', name: 'Texas Longhorns', short: 'TEX' }, away: { id: '2', name: 'Wake Forest', short: 'WAKE' } }] }, picks: null, backtest: null, availability: new Map([['77', { report: 'Update 2', away: [], home: [] }]]) });
  assert.equal(page.games[0].availability.report, 'Update 2');
  assert.match((await fetchAvailability(async () => ({ ok: false, status: 401 }))).note, /401/);
  assert.equal((await fetchAvailability(async () => { throw new Error('down'); })).reports.length, 0);
});
