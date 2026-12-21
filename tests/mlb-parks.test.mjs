import test from 'node:test';
import assert from 'node:assert/strict';
import { buildParks, buildPark, fitTrace, wallFromDimensions, windRelative, ANGLES, OUTLINES, REFERENCE } from '../scripts/mlb/build_mlb_parks.mjs';
import { forecastAt } from '../scripts/mlb/build_weather_board.js';
import { buildMlbPage } from '../scripts/mlb/build_mlb_page.mjs';
import { dimensionLabels, weatherLine, wallPoints, toFeet } from '../website/assets/tsl/mlb.js';

test('every current park has an outline or reference entry, with MLB bearings', () => {
  const parks = ['American Family Field', 'Angel Stadium', 'Busch Stadium', 'Chase Field', 'Citi Field', 'Citizens Bank Park', 'Comerica Park', 'Coors Field',
    'Daikin Park', 'Fenway Park', 'Globe Life Field', 'Great American Ball Park', 'Kauffman Stadium', 'Nationals Park', 'Oracle Park', 'Oriole Park at Camden Yards',
    'PNC Park', 'Petco Park', 'Progressive Field', 'Rate Field', 'Rogers Centre', 'Sutter Health Park', 'T-Mobile Park', 'Target Field', 'Tropicana Field',
    'Truist Park', 'UNIQLO Field at Dodger Stadium', 'Wrigley Field', 'Yankee Stadium', 'loanDepot park'];
  for (const name of parks) {
    assert.ok(Number.isFinite(REFERENCE[name]?.azimuth), `${name} bearing`);
    assert.ok(Number.isFinite(REFERENCE[name]?.lat), `${name} coordinates`);
  }
  assert.equal(OUTLINES.angles.length, 61);
  for (const [name, p] of Object.entries(OUTLINES.parks)) assert.ok(p.wall.length === 61 && p.wall.every(r => r > 250 && r < 470), name);
});

test('a trace is used only when it matches MLB\'s fence distances', () => {
  const trace = OUTLINES.parks['Fenway Park'].wall;
  const ok = fitTrace(trace, { leftLine: 310, center: 390, rightLine: 302 });
  assert.ok(ok && Math.abs(ok.wall[0] - 310) <= 8 && Math.abs(ok.wall[30] - 390) <= 8);
  assert.equal(fitTrace(trace, { leftLine: 310, center: 430, rightLine: 302 }), null);      // renovated: trace no longer fits
  const park = buildPark('Fenway Park', { dimensions: { leftLine: 310, center: 430, rightLine: 302 } });
  assert.equal(park.outline, 'from MLB distances');
  assert.equal(park.wall[0], 310); assert.equal(park.wall[30], 430); assert.equal(park.wall[60], 302);
  assert.equal(buildPark('Sutter Health Park', { dimensions: { leftLine: 330, leftCenter: 388, center: 403, rightCenter: 388, rightLine: 325 } }).outline, 'from MLB distances');
  assert.equal(wallFromDimensions({ center: 400 }), null);
  assert.equal(buildPark('Dodger Stadium', {}).name, 'UNIQLO Field at Dodger Stadium');
  assert.equal(buildPark('Wrigley Field', {}).outline, 'traced, unchecked');
});

test('wind reads relative to the field, side included', () => {
  // Center field due north.
  assert.equal(windRelative(180, 0, 12).text, 'Out to center');
  assert.equal(windRelative(225, 0, 12).text, 'Out to right field');
  assert.equal(windRelative(135, 0, 12).text, 'Out to left field');
  assert.equal(windRelative(315, 0, 12).text, 'In from left field');
  assert.equal(windRelative(45, 0, 12).text, 'In from right field');
  assert.equal(windRelative(270, 0, 12).text, 'Across, left to right');
  assert.equal(windRelative(0, 0, 12).text, 'In from center');
  assert.equal(windRelative(180, 0, 3).text, 'Calm');
  assert.equal(windRelative(225, 45, 10).text, 'Out to center');    // Fenway faces northeast
  assert.equal(windRelative(null, 45, 10), null);
});

test('forecast is taken for the hour of first pitch', () => {
  const data = { hourly: { time: ['2026-08-20T22:00', '2026-08-20T23:00', '2026-08-21T00:00'], temperature_2m: [80, 78, 75], relative_humidity_2m: [50, 55, 60], wind_speed_10m: [5, 9, 12], wind_direction_10m: [180, 200, 220], precipitation_probability: [10, 40, 70] } };
  const w = forecastAt(data, '2026-08-20T23:05:00Z');
  assert.equal(w.temp, 78); assert.equal(w.precipChance, 40); assert.equal(w.windDirection, 200); assert.equal(w.forecastFor, '2026-08-20T23:00:00.000Z');
  assert.equal(forecastAt(data, '2026-08-21T06:00:00Z'), null);
});

test('the page carries each game\'s park and field-relative wind; the card text reads plainly', () => {
  const games = { date: '2026-08-20', games: [{ gamePk: 1, gameDate: '2026-08-20T23:10:00Z', abstractStatus: 'Preview', venue: 'Fenway Park', awayTeam: 'New York Yankees', homeTeam: 'Boston Red Sox',
    venueInfo: { azimuth: 45, roof: 'Open', dimensions: { leftLine: 310, leftCenter: 379, center: 390, rightCenter: 380, rightLine: 302 } } }] };
  const parks = buildParks(games, { now: Date.parse('2026-08-20T18:00:00Z') });
  const { page } = buildMlbPage({ games, parks, weather: { weather: [{ venue: 'Fenway Park', temp: 81, windSpeed: 14, windDirection: 225, windCompass: 'SW', humidity: 60, precipChance: 20, forecastFor: '2026-08-20T23:00:00.000Z' }] }, now: Date.parse('2026-08-20T18:00:00Z') });
  const game = page.games[0], park = page.parks[game.park];
  assert.equal(park.outline, 'traced');
  assert.equal(game.weather.wind.text, 'Out to center');
  assert.equal(weatherLine(game, park), '81°F, wind 14 mph, out to center, 20% chance of rain');
  assert.equal(weatherLine(game, { roof: 'Dome' }), 'Indoors (dome)');
  assert.deepEqual(dimensionLabels(park).map(d => `${d.label} ${d.feet}`), ['LF 310', 'LC 379', 'CF 390', 'RC 380', 'RF 302']);
  assert.equal(wallPoints(park).length, 61);
  const [x, y] = toFeet([125.42, 203 - 400 / 2.39]); assert.ok(Math.abs(x) < 0.01 && Math.abs(y - 400) < 0.01);
});

test('a broken trace (Truist Park right field) is replaced by MLB distances', () => {
  assert.equal(buildPark('Truist Park', { dimensions: { leftLine: 335, center: 400, rightLine: 325 } }).outline, 'from MLB distances');
});
