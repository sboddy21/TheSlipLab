import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('subscriber copy never calls unavailable WNBA data live or clear',()=>{
  const page=fs.readFileSync('website/wnba.html','utf8');
  assert.doesNotMatch(page,/Player projections live\.|<strong>Live<\/strong><small>Daily matchup projections/);
  assert.match(page,/Missing injury information does not mean a player is cleared/);
  assert.match(page,/Availability unknown:<\/strong> Current injury reports are unavailable/);
});

test('health UI fails closed and expires cached evidence',()=>{
  const source=fs.readFileSync('website/health-widget.js','utf8');
  assert.match(source,/!Number\.isFinite\(freshUntil\).*return "check"/);
  assert.match(source,/publicNavigationEnabled !== true/);
  assert.match(source,/Authorization = `Bearer \$\{token\}`/);
  assert.match(source,/if \(latestHealth\) render\(latestHealth\)/);
});
