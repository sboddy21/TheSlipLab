import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { renderMemberWelcome, sendMemberWelcome, MEMBER_WELCOME_SUBJECT } from '../website/lib/member-welcome-email.mjs';

const config = { url: 'https://db.example', serviceKey: 'service' };
function fakes(user) {
  const calls = [];
  const fetcher = async (url, init = {}) => {
    calls.push({ url: String(url), init });
    if (String(url).includes('/auth/v1/admin/users/') && (!init.method || init.method === 'GET')) return { ok: true, json: async () => user };
    return { ok: true, json: async () => ({}), text: async () => '' };
  };
  return { calls, fetcher };
}

test('member welcome: once per paying member, whatever their email settings', async () => {
  const { calls, fetcher } = fakes({ id: 'u1', email: 'a@b.co', app_metadata: { provider: 'email' } });
  const out = await sendMemberWelcome({ userId: 'u1', plan: 'weekly', status: 'active', env: { RESEND_API_KEY: 'k' }, config, fetcher, now: Date.parse('2026-12-31T16:00:00Z') });
  assert.deepEqual(out, { sent: true });
  const mail = calls.find(c => c.url === 'https://api.resend.com/emails');
  const body = JSON.parse(mail.init.body);
  assert.equal(body.subject, MEMBER_WELCOME_SUBJECT);
  assert.deepEqual(body.to, ['a@b.co']);
  assert.equal(mail.init.headers['Idempotency-Key'], 'member-welcome/u1');
  assert.match(body.text, /Your Weekly membership is active/);
  const mark = calls.find(c => c.init.method === 'PUT');
  assert.deepEqual(JSON.parse(mark.init.body).app_metadata, { provider: 'email', member_welcome_sent_at: '2026-12-31T16:00:00.000Z' });
});

test('member welcome: not twice, not for unpaid, never throws', async () => {
  const again = fakes({ id: 'u1', email: 'a@b.co', app_metadata: { member_welcome_sent_at: '2026-12-01T00:00:00Z' } });
  assert.equal((await sendMemberWelcome({ userId: 'u1', status: 'active', env: { RESEND_API_KEY: 'k' }, config, fetcher: again.fetcher })).reason, 'already sent');
  assert.ok(!again.calls.some(c => c.url.includes('resend')));
  assert.equal((await sendMemberWelcome({ userId: 'u1', status: 'incomplete', env: { RESEND_API_KEY: 'k' }, config, fetcher: again.fetcher })).sent, false);
  const broken = await sendMemberWelcome({ userId: 'u1', status: 'active', env: { RESEND_API_KEY: 'k' }, config, fetcher: async () => { throw new Error('network down'); } });
  assert.deepEqual(broken, { sent: false, reason: 'network down' });
});

test('member welcome: about the purchase, not marketing; wired into the Stripe checkout event', () => {
  const { html, text } = renderMemberWelcome({ plan: 'annual' });
  assert.match(text, /Annual membership is active/);
  assert.match(html, /connect\.html/); assert.match(html, /account\.html/);
  assert.doesNotMatch(text, /\bedge\b|\blocks?\b|guaranteed? win/i);
  const hook = fs.readFileSync(new URL('../website/api/stripe-webhook.mjs', import.meta.url), 'utf8');
  assert.match(hook, /handleCheckoutCompleted[\s\S]*sendMemberWelcome\(/);
});

test('free picks page: email prompt for new accounts that haven\'t opted in; off by default', async () => {
  const { showEmailPrompt } = await import('../website/assets/tsl/free-picks.js');
  const now = Date.parse('2026-12-31T16:00:00Z');
  const fresh = { created_at: '2026-12-29T16:00:00Z' }, old = { created_at: '2026-11-01T16:00:00Z' };
  assert.equal(showEmailPrompt({ preferences: {}, user: fresh, now }), true);
  assert.equal(showEmailPrompt({ preferences: {}, user: old, now }), false, 'older accounts are not nagged');
  assert.equal(showEmailPrompt({ preferences: {}, user: old, now, welcome: true }), true, 'right after signup');
  assert.equal(showEmailPrompt({ preferences: { communication_consent: true, email_frequency: 'daily' }, user: fresh, now }), false, 'already in');
  const page = fs.readFileSync(new URL('../website/free-picks.html', import.meta.url), 'utf8');
  assert.match(page, /id="emailPrompt"[^>]*hidden/);
  assert.doesNotMatch(page, /id="emailOptIn"[^>]*checked/);
});
