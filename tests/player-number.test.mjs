import test from 'node:test';
import assert from 'node:assert/strict';
import { half, halfValue } from '../website/lib/player-number.mjs';

test('player numbers show whole or half: .1-.4 down, .5 stays, .6-.9 up', () => {
  const cases = { 27.7: '28', 25.9: '26', 24.5: '24.5', 22.7: '23', 21.9: '22', 27.1: '27', 23.4: '23', 29.5: '29.5', 30: '30', 0.4: '0', 0.6: '1', 3.42: '3', 3.53: '3.5', 24.46: '24.5', 24.44: '24', 24.56: '25' };
  for (const [v, shown] of Object.entries(cases)) assert.equal(half(Number(v)), shown, String(v));
  assert.equal(half(-2.3), '-2');
  assert.equal(half(-2.5), '-2.5');
  assert.equal(half(null), '—');
  assert.equal(half(undefined), '—');
  assert.equal(half('x'), '—');
  assert.equal(halfValue(27.7), 28);
});

test('rounded projections never land on the wrong side of a half-point line', () => {
  for (let line = 0.5; line < 40; line += 1) {
    for (let p = line - 3; p <= line + 3; p += 0.01) {
      const shown = halfValue(p);
      if (Math.round(p * 10) / 10 > line) assert.ok(shown >= line, `${p} vs ${line}`);
      if (Math.round(p * 10) / 10 < line) assert.ok(shown <= line, `${p} vs ${line}`);
    }
  }
});
