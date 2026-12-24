import test from 'node:test';
import assert from 'node:assert/strict';
import { buildFunnel, personSteps, weekOf, biggestDrop } from '../website/lib/funnel.mjs';
import { isAdmin } from '../website/api/funnel-report.mjs';

const u = (id, created, extra = {}) => ({ id, created_at: created, email_confirmed_at: created, last_sign_in_at: created, user_metadata: {}, ...extra });

test('each person is followed step by step', () => {
  assert.deepEqual(personSteps(u('a', '2026-12-01T10:00:00Z', { email_confirmed_at: null }), {}), { signedUp: true, confirmed: false, cameBack: false, startedCheckout: false, paid: false, payingNow: false, emailOptIn: false, alerts: false, abandonedCheckout: false });
  const back = personSteps(u('b', '2026-12-01T10:00:00Z', { last_sign_in_at: '2026-12-05T10:00:00Z' }), { sessions: [{ status: 'expired' }] });
  assert.equal(back.cameBack, true); assert.equal(back.startedCheckout, true); assert.equal(back.abandonedCheckout, true); assert.equal(back.paid, false);
  const sameDay = personSteps(u('c', '2026-12-01T10:00:00Z', { last_sign_in_at: '2026-12-01T20:00:00Z' }), {});
  assert.equal(sameDay.cameBack, false, 'a sign-in the same day is not coming back');
  const payer = personSteps(u('d', '2026-12-01T10:00:00Z'), { subscription: { status: 'active', stripe_subscription_id: 'sub_1' } });
  assert.equal(payer.paid && payer.payingNow && payer.startedCheckout, true);
  const churned = personSteps(u('e', '2026-12-01T10:00:00Z'), { subscription: { status: 'canceled', stripe_subscription_id: 'sub_2' } });
  assert.equal(churned.paid, true); assert.equal(churned.payingNow, false);
  assert.equal(personSteps(u('f', '2026-12-01T10:00:00Z'), { subscription: { status: 'incomplete' } }).paid, false);
});

test('totals, weekly cohorts and the biggest drop', () => {
  const users = [
    u('1', '2026-12-14T10:00:00Z'), u('2', '2026-12-15T10:00:00Z', { email_confirmed_at: null }), u('3', '2026-12-16T10:00:00Z', { last_sign_in_at: '2026-12-20T10:00:00Z' }),
    u('4', '2026-12-21T10:00:00Z', { last_sign_in_at: '2026-12-23T10:00:00Z' }), u('5', '2026-12-22T10:00:00Z')
  ];
  const r = buildFunnel({ users, sessions: [{ client_reference_id: '3', status: 'complete' }, { client_reference_id: '4', status: 'expired' }], subscriptions: [{ user_id: '3', status: 'active', stripe_subscription_id: 's' }], now: Date.parse('2026-12-24T12:00:00Z'), weeks: 3 });
  assert.equal(r.total.signedUp, 5); assert.equal(r.total.confirmed, 4); assert.equal(r.total.cameBack, 2); assert.equal(r.total.startedCheckout, 2); assert.equal(r.total.paid, 1);
  assert.deepEqual(r.weeks.map(w => [w.week, w.signedUp]), [['2026-12-07', 0], ['2026-12-14', 3], ['2026-12-21', 2]]);
  assert.equal(weekOf(Date.parse('2026-12-20T23:00:00Z')), '2026-12-14', 'Sunday belongs to the week starting Monday');
  assert.deepEqual(biggestDrop(r.total), { from: 'Confirmed email', to: 'Came back on a later day', lost: 0.5, people: 2 });
});

test('only listed owner emails can read the report', () => {
  assert.equal(isAdmin('Owner@Example.com', 'owner@example.com, other@x.com'), true);
  assert.equal(isAdmin('someone@else.com', 'owner@example.com'), false);
  assert.equal(isAdmin('owner@example.com', ''), false);
  assert.equal(isAdmin(null, 'owner@example.com'), false);
});
