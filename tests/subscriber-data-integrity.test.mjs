import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

test('subscriber copy never calls unavailable WNBA data live or clear',()=>{
  const page=fs.readFileSync('website/wnba.html','utf8');
  assert.doesNotMatch(page,/Player projections live\.|<strong>Live<\/strong><small>Daily matchup projections/);
  assert.match(page,/Injury status comes from the latest team reports and can change before tip-off/);
});
