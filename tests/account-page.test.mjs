import test from 'node:test';
import assert from 'node:assert/strict';
import { authErrorMessage, billingRows, membershipView, passwordProblem, safeRedirect } from '../website/assets/tsl/account.js';

test('redirects stay on this site and never loop back to the account page', () => {
  assert.equal(safeRedirect('%2Fnba.html%3Fview%3Dpoints'), '/nba.html?view=points');
  for (const bad of ['//evil.example', 'https://evil.example', '%2F%2Fevil.example', '/account.html', '/account.html?x=1', 'nba.html', '%E0%A4%A', '']) assert.equal(safeRedirect(bad), '', bad);
});

test('passwords need 8+ characters and must match', () => {
  assert.match(passwordProblem('short', 'short'), /8 characters/);
  assert.match(passwordProblem('longenough', 'different1'), /match/);
  assert.equal(passwordProblem('longenough', 'longenough'), '');
});

test('sign-in errors are in plain language', () => {
  assert.match(authErrorMessage(new Error('Invalid login credentials')), /don't match/);
  assert.match(authErrorMessage(new Error('Email not confirmed')), /Confirm your email/);
  assert.match(authErrorMessage(new Error('User already registered')), /already an account/);
  assert.match(authErrorMessage(new Error('email rate limit exceeded')), /wait/);
  assert.equal(authErrorMessage(new Error('Something specific')), 'Something specific');
});

test('membership states: free, active, canceling, and paywall switched off', () => {
  assert.equal(membershipView({ required: true, active: false }).state, 'free');
  assert.equal(membershipView({ required: true, active: true }).state, 'active');
  assert.match(membershipView({ required: true, active: true, cancelAtPeriodEnd: true, currentPeriodEnd: '2027-01-20T12:00:00Z' }).text, /Active through January 20, 2027/);
  assert.equal(membershipView({ required: false }).state, 'active');
});

test('billing details show plan, price and discount', () => {
  assert.deepEqual(billingRows({ plan: 'annual', unitAmount: 9900, currency: 'usd', interval: 'year' }), [['Plan', 'Annual'], ['Price', '$99.00 / year'], ['Discount', 'None']]);
  assert.deepEqual(billingRows({ plan: 'monthly', unitAmount: 1500, interval: 'month', discountPercent: 20 })[2], ['Discount', '20% off']);
  assert.deepEqual(billingRows({ discountAmount: 500 })[2], ['Discount', '$5.00 off']);
});
