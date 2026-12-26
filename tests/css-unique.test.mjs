import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

// Dec 26 2026: a new .tsl-dot rule for chart legends collided with the
// existing .tsl-dot status dot and squeezed every "Updated" header badge to
// a few letters. Each plain top-level class rule must be defined once.
test('each top-level class rule in tsl.css is defined once', () => {
  const css = fs.readFileSync(new URL('../website/assets/tsl/tsl.css', import.meta.url), 'utf8');
  let depth = 0; const seen = new Set(), dupes = [];
  for (const line of css.split('\n')) {
    const m = depth === 0 && line.match(/^(\.[a-z0-9_-]+) \{/);
    if (m) { if (seen.has(m[1])) dupes.push(m[1]); seen.add(m[1]); }
    depth += (line.match(/\{/g) || []).length - (line.match(/\}/g) || []).length;
  }
  assert.deepEqual(dupes, []);
});
