import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import { b64u, encrypt, fromB64u, generateVapidKeys, sendPush, vapidAuthorization } from '../website/lib/web-push.mjs';
import { pushMessage, sendAlerts } from '../website/api/send-free-picks.mjs';
import { appCardState, keyBytes } from '../website/assets/tsl/app.js';

test('encryption matches the RFC 8291 worked example byte for byte', () => {
  const out = encrypt('When I grow up, I want to be a watermelon',
    { keys: { p256dh: 'BCVxsr7N_eNgVRqvHtD0zTZsEc6-VV-JvLexhqUzORcxaOzi6-AYWXvTBHm4bjyPjs7Vd8pZGH6SRpkNtoIAiw4', auth: 'BTBZMqHH6r4Tts7J_aSIgg' } },
    { salt: fromB64u('DGv6ra1nlYgDCS1FRnbzlw'), asPrivate: 'yfWPiYE-n46HLnH0KqZOF1fJJU3MYrct3AELtAQ-oRw' });
  assert.equal(b64u(out), 'DGv6ra1nlYgDCS1FRnbzlwAAEABBBP4z9KsN6nGRTbVYI_c7VJSPQTBtkgcy27mlmlMoZIIgDll6e3vCYLocInmYWAmS6TlzAC8wEqKK6PBru3jl7A_yl95bQpu6cVPTpK4Mqgkf1CXztLVBSt2Ks3oZwbuwXPXLWyouBWLVWGNWQexSgSxsj_Qulcy4a-fN');
});

test('VAPID header is a valid ES256 token for the push service', () => {
  const keys = generateVapidKeys();
  const header = vapidAuthorization('https://web.push.apple.com/abc', { ...keys, subject: 'mailto:a@b.com' }, Date.parse('2026-12-24T12:00:00Z'));
  const [, token, k] = header.match(/^vapid t=([^,]+), k=(.+)$/);
  assert.equal(k, keys.publicKey);
  const [h, c, s] = token.split('.');
  const claims = JSON.parse(fromB64u(c));
  assert.equal(claims.aud, 'https://web.push.apple.com');
  assert.equal(claims.exp, Date.parse('2026-12-24T12:00:00Z') / 1000 + 12 * 3600);
  const pub = fromB64u(keys.publicKey);
  const key = crypto.createPublicKey({ format: 'jwk', key: { kty: 'EC', crv: 'P-256', x: b64u(pub.subarray(1, 33)), y: b64u(pub.subarray(33)) } });
  assert.ok(crypto.verify('sha256', Buffer.from(`${h}.${c}`), { key, dsaEncoding: 'ieee-p1363' }, fromB64u(s)));
});

const device = () => { const ua = crypto.createECDH('prime256v1'); ua.generateKeys(); return { endpoint: 'https://fcm.googleapis.com/fcm/send/x', keys: { p256dh: b64u(ua.getPublicKey()), auth: b64u(crypto.randomBytes(16)) } }; };

test('sendPush posts an encrypted body and reports expired devices', async () => {
  const vapid = { ...generateVapidKeys(), subject: 'mailto:a@b.com' };
  let seen;
  assert.equal(await sendPush(device(), { title: 't' }, vapid, async (url, init) => { seen = init; return { ok: true, status: 201 }; }), 'sent');
  assert.equal(seen.headers['Content-Encoding'], 'aes128gcm');
  assert.match(seen.headers.Authorization, /^vapid t=/);
  assert.ok(seen.body.length > 86);
  assert.equal(await sendPush(device(), { title: 't' }, vapid, async () => ({ ok: false, status: 410 })), 'gone');
  await assert.rejects(sendPush(device(), { title: 't' }, vapid, async () => ({ ok: false, status: 500 })), /500/);
});

test('daily alerts reach every opted-in device and drop expired ones', async () => {
  const free = { date: '2026-12-24', picks: [{ sport: 'NFL', headline: 'Jalen Hurts', stat: '41%' }, { sport: 'NBA', headline: 'Victor Wembanyama', stat: '36.0 points' }] };
  assert.deepEqual(pushMessage(free), { title: "Today's free picks are up", body: 'NFL: Jalen Hurts, 41% · NBA: Victor Wembanyama, 36.0 points', url: '/free-picks.html', tag: 'free-picks-2026-12-24' });
  const a = device(), b = device(), c = device();
  const users = [{ id: 'u1', user_metadata: { push_subscriptions: [a, b] } }, { id: 'u2', user_metadata: { push_subscriptions: [c] } }, { id: 'u3', user_metadata: {} }];
  const puts = [];
  const result = await sendAlerts(users, free, {}, { url: 'https://sb', serviceKey: 'k' }, {
    send: async d => (d === b ? 'gone' : d === c ? Promise.reject(new Error('down')) : 'sent'),
    fetcher: async (url, init) => { puts.push({ url, body: JSON.parse(init.body) }); return { ok: true }; } });
  assert.deepEqual(result, { sent: 1, removed: 1 });
  assert.equal(puts.length, 1, 'only the account that lost a device is updated');
  assert.match(puts[0].url, /admin\/users\/u1$/);
  assert.deepEqual(puts[0].body.user_metadata.push_subscriptions, [a]);
});

test('app card offers the right thing on each device', () => {
  assert.deepEqual(appCardState({ standalone: false, ios: true, canPrompt: false, push: true, vapidKey: 'k' }), { install: false, iosHelp: true, alerts: false, alertsNeedInstall: true });
  assert.deepEqual(appCardState({ standalone: true, ios: true, canPrompt: false, push: true, vapidKey: 'k' }), { install: false, iosHelp: false, alerts: true, alertsNeedInstall: false });
  assert.deepEqual(appCardState({ standalone: false, ios: false, canPrompt: true, push: true, vapidKey: 'k' }), { install: true, iosHelp: false, alerts: true, alertsNeedInstall: false });
  assert.equal(appCardState({ standalone: false, ios: false, canPrompt: false, push: true, vapidKey: null }).alerts, false, 'no keys set yet: no alert option');
  assert.deepEqual([...keyBytes(b64u(Buffer.from([1, 2, 250])))], [1, 2, 250]);
});
