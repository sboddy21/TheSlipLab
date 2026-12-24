import test from 'node:test';
import assert from 'node:assert/strict';
import { fileName, shareText, wrapLines, xIntentUrl } from '../website/assets/tsl/share.js';

test('share text and file names', () => {
  const pick = { kind: 'pick', sport: 'NFL', title: 'Chuba Hubbard', subtitle: 'CAR vs CIN', stat: '53%', statLabel: 'touchdown chance' };
  assert.equal(shareText(pick), 'NFL: Chuba Hubbard (CAR vs CIN), 53% touchdown chance. Via @TheSlip_Lab, every pick graded at thesliplab.com');
  const record = { kind: 'record', sport: 'NHL', title: 'NHL, graded in public', stat: '36%', statLabel: "of each night's top 5 goal picks scored" };
  assert.match(shareText(record), /^NHL, graded in public, 36% of each night's top 5 goal picks scored\. Via @TheSlip_Lab/);
  assert.ok(shareText(pick).length <= 280);
  assert.equal(xIntentUrl('a b&c'), 'https://x.com/intent/post?text=a%20b%26c');
  assert.equal(fileName({ title: "Ja'Marr Chase" }), 'the-slip-lab-ja-marr-chase.png');
  assert.doesNotMatch(shareText(pick) + shareText(record), /\b(lock|guaranteed|edge)\b/i);
});

test('text wrapping keeps to the width and marks cut text', () => {
  const ctx = { measureText: s => ({ width: s.length * 10 }) };
  assert.deepEqual(wrapLines(ctx, 'one two three four', 90, 2), ['one two', 'three…']);
  assert.deepEqual(wrapLines(ctx, 'short', 90, 2), ['short']);
});
