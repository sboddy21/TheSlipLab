import test from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { NFL_OUTDOOR_VENUES, missingOutdoorVenues } from '../scripts/nfl/weather_venues.js';

const schedule = JSON.parse(await readFile(new URL('../website/data/nfl_schedule.json', import.meta.url), 'utf8'));

test('every outdoor venue in the full NFL schedule has weather coordinates', () => {
  assert.deepEqual(missingOutdoorVenues(schedule.games), []);
  for (const game of schedule.games.filter(row => !row.indoor)) {
    const coordinates = NFL_OUTDOOR_VENUES[game.venue];
    assert.equal(coordinates.length, 2, game.venue);
    assert.ok(coordinates.every(Number.isFinite), game.venue);
  }
});
