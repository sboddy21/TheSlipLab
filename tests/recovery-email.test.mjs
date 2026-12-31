import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderRecovery, planLine, RECOVERY_SUBJECT } from '../website/lib/recovery-email.mjs';

test('recovery email: the plan they picked at the price on their checkout, and the link back', () => {
  assert.equal(planLine({ metadata: { plan: 'weekly' }, amount_total: 500 }), 'Weekly plan · $5 a week');
  assert.equal(planLine({ metadata: { plan: 'annual' }, amount_total: 9900 }), 'Annual plan · $99 a year');
  assert.equal(planLine({ metadata: { plan: 'monthly' }, amount_total: 250 }), 'Monthly plan · $2.50 a month', 'a launch price shows as charged');
  assert.equal(planLine({ metadata: { plan: 'monthly' } }), 'Monthly plan');
  assert.equal(planLine({ metadata: {} }), null);
  const { html, text } = renderRecovery({ recoveryUrl: 'https://checkout.stripe.com/r/abc', session: { metadata: { plan: 'weekly' }, amount_total: 500 } });
  assert.match(html, /href="https:\/\/checkout\.stripe\.com\/r\/abc"/);
  assert.match(text, /You picked: Weekly plan · \$5 a week/);
  assert.doesNotMatch(text, /\bedge\b|\blocks?\b/i);
  assert.equal(RECOVERY_SUBJECT, 'You left something behind 👀');
  assert.doesNotMatch(renderRecovery({ recoveryUrl: 'x', session: {} }).html, /You picked/, 'no plan box without a plan');
  const hook = fs.readFileSync(new URL('../website/api/stripe-webhook.mjs', import.meta.url), 'utf8');
  assert.match(hook, /checkout\.session\.expired[\s\S]*sendRecoveryEmail/);
  assert.match(hook, /renderRecovery\(\{ recoveryUrl, session \}\)/);
});
