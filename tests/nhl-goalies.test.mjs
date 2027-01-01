import test from 'node:test';
import assert from 'node:assert/strict';
import { goalieBook, tonightsGoalie, adjustGoalChance, findGoalie } from '../scripts/nhl/goalie-model.mjs';
import { parseStartingGoalies, matchToSchedule, fetchStartingGoalies } from '../scripts/nhl/goalie-source.mjs';
import { goalieLine } from '../website/assets/tsl/nhl.js';

// Daily Faceoff's page as plain text lines (names twice: picture text, then the name).
const PAGE = `<html><body><h1>NHL Starting Goalies: Friday, January 1</h1>
<div><span>Boston Bruins at Chicago Blackhawks</span><time>2027-01-01T20:00:00.000Z</time>
<img alt="Jeremy Swayman"><p>Jeremy Swayman</p><span>Confirmed</span><span>2027-01-01T15:02:09.956Z</span><p>14-9-3</p><p>0.911</p>
<img alt="Spencer Knight"><p>Spencer Knight</p><span>Likely</span><p>10-12-2</p></div>
<div><span>Minnesota Wild at Pittsburgh Penguins</span><time>2027-01-01T23:00:00.000Z</time>
<p>Filip Gustavsson</p><span>Confirmed</span><p>Sergei Murashov</p><span>Confirmed</span></div>
<script>var x = "Fake Team at Other Team";</script></body></html>`;

test('Daily Faceoff page: each game, away goalie first, with its status', () => {
  const games = parseStartingGoalies(PAGE);
  assert.deepEqual(games.map(g => [g.away, g.home, g.goalies.map(x => `${x.name}:${x.status}`).join(' | ')]), [
    ['Boston Bruins', 'Chicago Blackhawks', 'Jeremy Swayman:confirmed | Spencer Knight:likely'],
    ['Minnesota Wild', 'Pittsburgh Penguins', 'Filip Gustavsson:confirmed | Sergei Murashov:confirmed']]);
  const schedule = [{ away: { name: 'Boston Bruins', abbreviation: 'BOS' }, home: { name: 'Chicago Blackhawks', abbreviation: 'CHI' } },
    { away: { name: 'Minnesota Wild', abbreviation: 'MIN' }, home: { name: 'Pittsburgh Penguins', abbreviation: 'PIT' } }];
  const map = matchToSchedule(games, schedule);
  assert.equal(map.get('PIT').name, 'Sergei Murashov'); assert.equal(map.get('CHI').status, 'likely');
  assert.equal(parseStartingGoalies('<p>page redesigned</p>').length, 0, 'a new layout reads as nothing, not garbage');
});

// Shape of the page's data as published (Jan 1 2027), trimmed to the fields we read.
const NEXT = rows => `<html><script id="__NEXT_DATA__" type="application/json">${JSON.stringify({ props: { pageProps: { data: rows } } })}</script><span>Florida Panthers<!-- --> at <!-- -->Nashville Predators</span></html>`;
test('Daily Faceoff data: team codes, names, Confirmed or not yet', () => {
  const html = NEXT([
    { awayTeamAbbreviation: 'FLA', homeTeamAbbreviation: 'NSH', awayTeamName: 'Florida Panthers', homeTeamName: 'Nashville Predators', dateGmt: '2027-01-01T19:00:00.000Z', awayGoalieName: 'Jacob Markstrom', homeGoalieName: 'Juuse Saros', awayNewsStrengthName: null, homeNewsStrengthName: null },
    { awayTeamAbbreviation: 'MIN', homeTeamAbbreviation: 'PIT', awayTeamName: 'Minnesota Wild', homeTeamName: 'Pittsburgh Penguins', dateGmt: '2027-01-01T23:00:00.000Z', awayGoalieName: 'Jesper Wallstedt', homeGoalieName: 'Arturs Silovs', awayNewsStrengthName: 'Confirmed', homeNewsStrengthName: 'Likely' }]);
  const games = parseStartingGoalies(html);
  assert.deepEqual(games.map(g => g.goalies.map(x => `${x.name}:${x.status}`).join(' | ')), ['Jacob Markstrom:unconfirmed | Juuse Saros:unconfirmed', 'Jesper Wallstedt:confirmed | Arturs Silovs:likely']);
  const map = matchToSchedule(games, [{ away: { name: 'Minnesota Wild', abbreviation: 'MIN' }, home: { name: 'Pittsburgh Penguins', abbreviation: 'PIT' } }]);
  assert.deepEqual([map.get('MIN').status, map.get('PIT').name], ['confirmed', 'Arturs Silovs']);
  // Without the data block, the text layout still reads (names split by <!-- --> comments).
  const text = parseStartingGoalies('<span>Florida Panthers<!-- --> at <!-- -->Nashville Predators</span><span>2027-01-01T19:00:00.000Z</span><span>Jacob Markstrom</span><span>Unconfirmed</span><span>Juuse Saros</span><span>Confirmed</span>');
  assert.deepEqual(text.map(g => [g.away, g.home, g.goalies[1].status]), [['Florida Panthers', 'Nashville Predators', 'confirmed']]);
});

test('the source never throws: a failed read falls back to our guess', async () => {
  const down = await fetchStartingGoalies('2027-01-01', [], async () => ({ ok: false, status: 403 }));
  assert.equal(down.goalies.size, 0); assert.match(down.note, /403/);
  const broken = await fetchStartingGoalies('2027-01-01', [], async () => { throw new Error('timeout'); });
  assert.equal(broken.goalies.size, 0);
});

// Team PIT: Silovs starts most; Murashov is the backup and lets in more.
function history() {
  const games = [];
  for (let i = 0; i < 40; i++) {
    const date = new Date(Date.UTC(2026, 9, 10) + i * 2 * 86400000).toISOString().slice(0, 10);
    const backup = i % 4 === 3;
    const g = backup ? { id: 'M', name: 'S. Murashov', ga: 5 } : { id: 'S', name: 'A. Silovs', ga: 2 };
    games.push({ date, home: 'PIT', away: 'OPP', hs: 3, as: g.ga, hsog: 30, asog: 30, goalies: [
      { id: g.id, name: g.name, team: 'PIT', starter: 1, toi: 60, sa: 30, ga: g.ga }, { id: 'O', name: 'O. Goalie', team: 'OPP', starter: 1, toi: 60, sa: 30, ga: 3 }] });
  }
  return games;
}

test('tonight\'s goalie: a confirmed backup raises the other side\'s goal chances, and alerts', () => {
  const games = history(), book = goalieBook(games, '2027-01-01');
  assert.equal(book.teams.get('PIT').usualName, 'A. Silovs');
  assert.equal(findGoalie(book, 'PIT', 'Sergei Murashov').id, 'M');
  const backup = tonightsGoalie(book, games, 'PIT', '2027-01-01', { name: 'Sergei Murashov', status: 'confirmed' });
  assert.deepEqual([backup.id, backup.usual, backup.status, backup.alert], ['M', false, 'confirmed', true]);
  assert.ok(backup.factor > 1 && backup.effect >= 0.2, `effect ${backup.effect}`);
  const starter = tonightsGoalie(book, games, 'PIT', '2027-01-01');
  assert.deepEqual([starter.id, starter.status, starter.usual, starter.alert], ['S', 'projected', true, false]);
  assert.ok(adjustGoalChance(30, 1.1) > 30 && adjustGoalChance(30, 0.9) < 30 && adjustGoalChance(30, 1) === 30);
  assert.deepEqual(goalieLine('PIT', backup), { team: 'PIT', text: `Sergei Murashov (confirmed) · in for A. Silovs, about +${backup.effect.toFixed(1)} goals against`, alert: true });
});

