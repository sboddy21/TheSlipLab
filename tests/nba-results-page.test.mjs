import assert from "node:assert/strict";
import fs from "node:fs";
import test from "node:test";
import { buildResultsPage, gradedRow, lineFor } from "../scripts/nba/build_nba_results_page.mjs";
import { updateTracking, loadBackfill } from "../scripts/nba/build_nba_results_calibration.mjs";
import { recentRows, methodView, leanText } from "../website/assets/tsl/nba-results.js";

const row = (player, model, proj, actual, lines = []) => ({
  status: "graded", player, team: "BOS", opponent: "NYK", model,
  projections: { points: proj, rebounds: 5, assists: 3, threes: 2 }, actual: { points: actual, rebounds: 6, assists: 3, threes: 1, minutes: 30 }, lines
});
const results = { slates: [
  { date: "2026-12-22", players: [row("A", "nba-rate-v1", 20, 24, [{ market: "points", line: 21.5 }, { market: "points", line: 22.5 }, { market: "points", line: 23.5 }]), row("B", "nba-rate-v1", 10, 9)] },
  { date: "2026-12-20", players: [row("C", undefined, 15, 21), { status: "pending", player: "D" }, row("E", undefined, 0, 4)] }
] };
const rateModel = { version: "nba-rate-v1", testedOn: { playerGames: 3041 }, heldOut: { points: { newModelMae: 4.419, previousModelMae: 4.566, seasonAverageMae: 4.42 } } };
const page = buildResultsPage({ results, calibration: { pendingPlayers: 3, dnpPlayers: 7, invalidProjectionPlayers: 1 }, rateModel, now: Date.parse("2026-12-23T12:00:00Z") });

test("results page file: graded rows only, by day, by method, against the line", () => {
  assert.equal(gradedRow(results.slates[1].players[2]), false);       // all-zero projection left out
  assert.equal(lineFor(results.slates[0].players[0], "points"), 22.5);
  assert.deepEqual(page.counts, { graded: 3, pending: 3, didNotPlay: 7, excluded: 1, slates: 2 });
  assert.equal(page.overall.points.typicalMiss, Math.round((4 + 1 + 6) / 3 * 100) / 100);
  assert.deepEqual(page.overall.points.vsLine, { samples: 1, projectionMiss: 4, lineMiss: 1.5 });
  assert.equal(page.byModel["nba-rate-v1"].points.typicalMiss, 2.5);
  assert.equal(page.byModel.previous.points.typicalMiss, 6);
  assert.deepEqual(page.days.map(d => d.date), ["2026-12-22", "2026-12-20"]);
  assert.equal(page.gradedThrough, "2026-12-22");
});

test("page helpers: filters, method comparison and plain lean text", () => {
  assert.deepEqual(recentRows(page, { stat: "points", day: "2026-12-22" }).map(r => [r.player, r.line, r.miss]), [["A", 22.5, 4], ["B", null, 1]]);
  assert.deepEqual(recentRows(page, { query: "c" }).map(r => r.player), ["C"]);
  const m = methodView(page, "points");
  assert.equal(m.liveSamples, 2);
  assert.deepEqual(m.rows.map(r => r[0]), ["Current method, graded", "Current method, test on unseen games", "Previous method, graded", "Each player's season average (same test)"]);
  assert.equal(leanText(0.25), "0.3 high"); assert.equal(leanText(-1), "1.0 low"); assert.equal(leanText(0.01), "on target");
});

test("grading matches game logs by player and tip-off time, not game ID, and marks players who did not play", () => {
  const snap = (playerId, tip) => ({ gameId: "0022600500", playerId, gameTimeUTC: tip, capturedAt: "2026-12-10T15:00:00Z", frozenPregame: true, status: "pending", projections: { points: 20, rebounds: 5, assists: 4, threes: 2 } });
  const history = { snapshots: [snap("1", "2026-12-11T00:00:00Z"), snap("2", "2026-12-11T00:00:00Z"), snap("3", "2026-12-11T00:00:00Z")] };
  const playerHistory = { players: [
    { playerId: "1", recentGames: [{ gameId: "401999", gameDate: "2026-12-11T00:00:00.000+00:00", points: 25, rebounds: 7, assists: 4, threesMade: 3, minutes: 34 }] },
    { playerId: "2", recentGames: [{ gameId: "402000", gameDate: "2026-12-13T00:30:00.000+00:00", points: 12, rebounds: 2, assists: 1, threesMade: 1, minutes: 20 }] }
  ] };
  const empty = { players: [] };
  const out = updateTracking({ games: { games: [] }, pool: empty, points: empty, rebounds: empty, assists: empty, threes: empty, lines: {}, history, playerHistory }, Date.parse("2026-12-14T12:00:00Z"));
  const [a, b, c] = out.snapshots;
  assert.equal(a.status, "graded"); assert.equal(a.actual.points, 25); assert.equal(a.errors.points, 5);
  assert.equal(b.status, "dnp");
  assert.equal(c.status, "pending");                                  // no logs at all: not evidence either way
});

test("the one-time recovery grades stuck projections from saved box scores", () => {
  const backfill = loadBackfill([["0022600500", "9", 18, 4, 2, 1, 28], ["0022600500", "8", null, null, null, null, 0]]);
  const snap = playerId => ({ gameId: "0022600500", playerId, gameTimeUTC: "2026-12-11T00:00:00Z", capturedAt: "2026-12-10T15:00:00Z", frozenPregame: true, status: "pending", projections: { points: 20, rebounds: 5, assists: 4, threes: 2 } });
  const empty = { players: [] };
  const out = updateTracking({ games: { games: [] }, pool: empty, points: empty, rebounds: empty, assists: empty, threes: empty, lines: {}, history: { snapshots: [snap("9"), snap("8")] }, backfill }, Date.parse("2026-12-21T12:00:00Z"));
  assert.equal(out.snapshots[0].status, "graded"); assert.equal(out.snapshots[0].errors.points, 2); assert.equal(out.snapshots[0].settledFrom, "recovered");
  assert.equal(out.snapshots[1].status, "dnp");
  const recovery = JSON.parse(fs.readFileSync(new URL("../scripts/nba/results-recovery.json", import.meta.url), "utf8"));
  assert.ok(recovery.rows.length > 9000 && recovery.rows.every(r => r.length === 7));
});

test("the page is on the shared design and the NBA page links to it", () => {
  const html = fs.readFileSync(new URL("../website/nba-results.html", import.meta.url), "utf8");
  assert.match(html, /assets\/tsl\/nba-results\.js/);
  assert.doesNotMatch(html, /site-header|nba_results\.json/);
  const hub = fs.readFileSync(new URL("../website/nba.html", import.meta.url), "utf8");
  const link = hub.match(/<a[^>]+href="\.?\/nba-results\.html"[^>]*>([\s\S]*?)<\/a>/);
  assert.ok(link); assert.match(link[1], /graded/i);
});

import { firstSnapshotPerPlayerGame } from "../scripts/nba/build_nba_results_calibration.mjs";
test("one snapshot per player-game even when the schedule switches between NBA.com and ESPN game IDs", () => {
  const base = { playerId: "7", gameTimeUTC: "2026-12-20T00:00:00Z", status: "pending", projections: { points: 12 } };
  const kept = firstSnapshotPerPlayerGame([
    { ...base, gameId: "0022600397", capturedAt: "2026-12-19T17:53:28Z" },
    { ...base, gameId: "401910146", gameTimeUTC: "2026-12-20T00:00Z", capturedAt: "2026-12-19T05:36:49Z" },
    { ...base, gameId: "0022600410", gameTimeUTC: "2026-12-22T00:00:00Z", capturedAt: "2026-12-21T12:00:00Z" }
  ]);
  assert.deepEqual(kept.map(r => r.gameId).sort(), ["0022600410", "401910146"]);   // the earliest frozen copy wins
});
