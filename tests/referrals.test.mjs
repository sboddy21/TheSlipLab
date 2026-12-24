import test from 'node:test';
import assert from 'node:assert/strict';
import { customerForCheckout, pendingCredits, referralCode, rewardReferral } from '../website/lib/referrals.mjs';
import { needsWelcome, renderWelcome } from '../website/lib/welcome-email.mjs';
import { sendWelcomes } from '../website/api/welcome-email.mjs';

const config = { url: 'https://db.test', serviceKey: 'svc' };

// A tiny fake of Supabase and Stripe that records every call.
function fakeServer({ referral = { referrer_user_id: 'ref-1' }, referrerCustomer = null, users = {} } = {}) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    const method = init.method || 'GET';
    const body = init.body instanceof URLSearchParams ? Object.fromEntries(init.body) : init.body ? JSON.parse(init.body) : null;
    calls.push({ url, method, body, idem: init.headers?.['Idempotency-Key'] });
    const reply = data => ({ ok: true, status: 200, text: async () => JSON.stringify(data), json: async () => data });
    if (url.includes('/rest/v1/referrals') && method === 'GET') return reply(referral ? [referral] : []);
    if (url.includes('/rest/v1/user_subscriptions')) return reply(referrerCustomer ? [{ stripe_customer_id: referrerCustomer }] : []);
    if (url.includes('/auth/v1/admin/users/') && method === 'GET') return reply(users[decodeURIComponent(url.split('/').pop())] || { app_metadata: {} });
    if (url.endsWith('/v1/customers')) return reply({ id: 'cus_new' });
    return reply({});
  };
  return { calls, fetcher };
}

test('referral code matches the database format', () => {
  assert.equal(referralCode('0a1b2c3d-4e5f-6789-abcd-ef0123456789'), '0A1B2C3D4E5F6789');
});

test('a paying referrer gets $5 off their Stripe bill, then the referral is marked', async () => {
  const { calls, fetcher } = fakeServer({ referrerCustomer: 'cus_123' });
  const result = await rewardReferral('friend-1', { config, stripeKey: 'sk', fetcher });
  assert.deepEqual(result, { referrerId: 'ref-1', credited: 'stripe' });
  const credit = calls.find(c => c.url.includes('/customers/cus_123/balance_transactions'));
  assert.equal(credit.body.amount, '-500');
  assert.equal(credit.idem, 'tsl-referral-reward-friend-1');
  const last = calls.at(-1);
  assert.equal(last.method, 'PATCH');
  assert.equal(last.body.status, 'subscribed');
});

test('a referrer who never paid has the credit held, once', async () => {
  const { calls, fetcher } = fakeServer({ users: { 'ref-1': { app_metadata: { referral_credits: ['older'] } } } });
  assert.equal((await rewardReferral('friend-2', { config, stripeKey: 'sk', fetcher })).credited, 'held');
  const put = calls.find(c => c.method === 'PUT');
  assert.deepEqual(put.body.app_metadata.referral_credits, ['older', 'friend-2']);
  assert.ok(!calls.some(c => c.url.includes('stripe.com')));

  const again = fakeServer({ users: { 'ref-1': { app_metadata: { referral_credits: ['friend-2'] } } } });
  await rewardReferral('friend-2', { config, stripeKey: 'sk', fetcher: again.fetcher });
  assert.ok(!again.calls.some(c => c.method === 'PUT'), 'no duplicate credit');
});

test('nobody is rewarded for someone who was not referred or was already counted', async () => {
  const { calls, fetcher } = fakeServer({ referral: null });
  assert.equal(await rewardReferral('walk-in', { config, stripeKey: 'sk', fetcher }), null);
  assert.equal(calls.length, 1);
});

test('held credit becomes the balance of the customer used at checkout', async () => {
  assert.deepEqual(pendingCredits({ referral_credits: ['a', 'b', 'b'], referral_credits_applied: ['a'] }), ['b']);
  const user = { id: 'me', email: 'me@x.com', app_metadata: { referral_credits: ['a', 'b'] } };
  const { calls, fetcher } = fakeServer();
  assert.equal(await customerForCheckout(user, { config, stripeKey: 'sk', fetcher }), 'cus_new');
  const made = calls.find(c => c.url.endsWith('/v1/customers'));
  assert.equal(made.body.balance, '-1000');
  const put = calls.find(c => c.method === 'PUT');
  assert.deepEqual(put.body.app_metadata.referral_credits_applied, ['a', 'b']);
  assert.equal(put.body.app_metadata.referral_customer_id, 'cus_new');

  // Next checkout reuses that customer and adds nothing more.
  const next = fakeServer();
  const done = { ...user, app_metadata: put.body.app_metadata };
  assert.equal(await customerForCheckout(done, { config, stripeKey: 'sk', fetcher: next.fetcher }), 'cus_new');
  assert.ok(!next.calls.some(c => c.url.includes('stripe.com')));
});

test('returning subscribers check out as their existing Stripe customer', async () => {
  const { fetcher } = fakeServer({ referrerCustomer: 'cus_old' });
  assert.equal(await customerForCheckout({ id: 'me', app_metadata: {} }, { config, stripeKey: 'sk', fetcher }), 'cus_old');
});

test('welcome email: who gets it, what it says, and only once', async () => {
  const now = Date.parse('2026-12-24T18:00:00Z');
  const fresh = { id: 'u1', email: 'a@x.com', email_confirmed_at: '2026-12-24T17:00:00Z', user_metadata: { free_picks_email: true }, app_metadata: {} };
  assert.equal(needsWelcome(fresh, now), true);
  assert.equal(needsWelcome({ ...fresh, app_metadata: { welcome_sent_at: 'x' } }, now), false);
  assert.equal(needsWelcome({ ...fresh, email_confirmed_at: null }, now), false);
  assert.equal(needsWelcome({ ...fresh, email_confirmed_at: '2026-12-10T00:00:00Z' }, now), false);

  const { html, text } = renderWelcome({ userId: 'u1', unsubscribe: 'https://u', address: '1 Main St' });
  assert.match(html, /Get a free week/);
  assert.match(text, /account\.html\?ref=U1/);
  assert.match(html, /Unsubscribe/);
  assert.match(html, /1 Main St/);

  const sent = [];
  const fetcher = async (url, init = {}) => {
    if (url.includes('resend.com')) sent.push(JSON.parse(init.body));
    return { ok: true, status: 200, text: async () => '{}', json: async () => ({}) };
  };
  const notOptedIn = { ...fresh, id: 'u2', email: 'b@x.com', user_metadata: {} };
  const env = { RESEND_API_KEY: 're', EMAIL_POSTAL_ADDRESS: '1 Main St' };
  const result = await sendWelcomes([fresh, notOptedIn], { config, env, now, preferences: [], subscribers: [], fetcher });
  assert.equal(result.sent, 1);
  assert.deepEqual(sent.map(e => e.to[0]), ['a@x.com']);
  assert.equal((await sendWelcomes([fresh], { config, env: {}, now, fetcher })).sent, 0);
});
