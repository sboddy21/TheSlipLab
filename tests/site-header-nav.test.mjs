import test from "node:test";
import assert from "node:assert/strict";
import fs from "node:fs";

test("NBA navigation omits retired workspace links", () => {
  const header = fs.readFileSync("website/assets/site-header.js", "utf8");
  const nbaBlock = header.slice(header.indexOf("const nbaItems"), header.indexOf("const nhlItems"));
  assert.doesNotMatch(nbaBlock, /Game Lab|Availability|Player Board/);
  assert.doesNotMatch(header, /\[\["NBA Home"[^\n]+Game Lab/);
});
