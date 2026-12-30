import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import * as A from '../website/lib/mcp-auth.mjs';
import { createOAuthHandler, membershipChecker } from '../website/api/oauth.mjs';
import { createMcpHandler } from '../website/api/mcp.mjs';
import { requestFrom } from '../website/assets/tsl/connect.js';

const SECRET = 's'.repeat(40), NOW = Date.parse('2026-12-30T01:00:00Z');
const REDIRECT = 'https://claude.ai/api/mcp/auth_callback';
const verifier = 'v'.repeat(50), challenge = crypto.createHash('sha256').update(verifier).digest('base64url');

function res() {
  return { statusCode: 200, headers: {}, body: undefined, setHeader(k, v) { this.headers[k.toLowerCase()] = v; },
    status(c) { this.statusCode = c; return this; }, json(b) { this.body = b; return this; }, end() { return this; } };
}
const call = async (h, op, body, { method = 'POST', auth } = {}) => { const r = res(); await h({ method, query: { op }, url: `/api/oauth?op=${op}`, headers: auth ? { authorization: `Bearer ${auth}` } : {}, body }, r); return r; };

test('signed values reject tampering, the wrong kind and expiry', () => {
  const t = A.sign('access', { s: 'u', exp: NOW / 1000 + 60 }, SECRET);
  assert.equal(A.verify('access', t, SECRET, NOW).s, 'u');
  assert.equal(A.verify('refresh', t, SECRET, NOW), null);
  assert.equal(A.verify('access', t, 'x'.repeat(40), NOW), null);
  assert.equal(A.verify('access', t.replace(/^./, 'A'), SECRET, NOW), null);
  assert.equal(A.verify('access', t, SECRET, NOW + 120_000), null);
  assert.equal(A.verify('access', t, 'short', NOW), null);
});

test('discovery documents point at the site', () => {
  assert.equal(A.resourceMetadata().resource, 'https://www.thesliplab.com/api/mcp');
  const s = A.serverMetadata();
  assert.equal(s.authorization_endpoint, 'https://www.thesliplab.com/connect.html');
  assert.deepEqual(s.code_challenge_methods_supported, ['S256']);
  const v = JSON.parse(fs.readFileSync('vercel.json', 'utf8'));
  for (const src of ['/oauth/protected-resource', '/oauth/register', '/oauth/token'])
    assert.ok(v.rewrites.some(r => r.source === src && r.destination.startsWith('/api/oauth?op=')), src);
  assert.ok(!v.rewrites.some(r => r.source.startsWith('/.well-known')), 'Vercel does not allow rewrites under /.well-known');
  assert.deepEqual(JSON.parse(fs.readFileSync('website/.well-known/oauth-authorization-server', 'utf8')), s);
  assert.deepEqual(JSON.parse(fs.readFileSync('website/.well-known/oauth-protected-resource/api/mcp', 'utf8')), A.resourceMetadata());
  assert.ok(v.functions['website/api/oauth.mjs']);
});

test('registration only takes https or localhost return addresses', () => {
  assert.equal(A.register({ redirect_uris: ['http://evil.example/cb'] }, SECRET).error, 'invalid_redirect_uri');
  assert.equal(A.register({ redirect_uris: [] }, SECRET).error, 'invalid_redirect_uri');
  const c = A.register({ redirect_uris: [REDIRECT, 'http://localhost:6274/cb'], client_name: 'Claude<script>' }, SECRET, NOW);
  assert.equal(c.client_name, 'Claudescript');
  assert.deepEqual(A.readClient(c.client_id, SECRET).redirectUris, [REDIRECT, 'http://localhost:6274/cb']);
});

test('full sign-in: register, check, approve as a member, swap code, use token, refresh', async () => {
  const member = new Set(['u1']);
  const h = createOAuthHandler({ env: { MCP_OAUTH_SECRET: SECRET }, getUser: async req => (req.headers.authorization === 'Bearer good' ? { id: 'u1', email: 'm@x.com' } : req.headers.authorization === 'Bearer free' ? { id: 'u2', email: 'f@x.com' } : null),
    isMember: async id => member.has(id), now: () => NOW });
  const reg = await call(h, 'register', { redirect_uris: [REDIRECT], client_name: 'Claude' });
  assert.equal(reg.statusCode, 201);
  const q = { client_id: reg.body.client_id, redirect_uri: REDIRECT, response_type: 'code', code_challenge: challenge, code_challenge_method: 'S256', state: 'st8', resource: 'https://www.thesliplab.com/api/mcp' };

  const check = await call(h, 'check', q);
  assert.equal(check.body.client, 'Claude'); assert.equal(check.body.host, 'claude.ai');
  assert.match(check.body.denyUrl, /error=access_denied/); assert.match(check.body.denyUrl, /state=st8/);

  assert.equal((await call(h, 'approve', q)).statusCode, 401);
  assert.equal((await call(h, 'approve', q, { auth: 'free' })).body.error, 'membership_required');
  const ok = await call(h, 'approve', q, { auth: 'good' });
  const back = new URL(ok.body.redirect);
  assert.equal(back.origin + back.pathname, REDIRECT); assert.equal(back.searchParams.get('state'), 'st8');
  const code = back.searchParams.get('code');

  const badPkce = await call(h, 'token', `grant_type=authorization_code&client_id=${encodeURIComponent(q.client_id)}&code=${code}&code_verifier=${'w'.repeat(50)}&redirect_uri=${encodeURIComponent(REDIRECT)}`);
  assert.equal(badPkce.body.error, 'invalid_grant');
  const tok = await call(h, 'token', `grant_type=authorization_code&client_id=${encodeURIComponent(q.client_id)}&code=${code}&code_verifier=${verifier}&redirect_uri=${encodeURIComponent(REDIRECT)}`);
  assert.equal(tok.statusCode, 200); assert.equal(tok.body.token_type, 'Bearer'); assert.equal(tok.body.expires_in, 3600);

  const other = A.register({ redirect_uris: [REDIRECT] }, SECRET, NOW + 1);
  assert.equal((await call(h, 'token', { grant_type: 'authorization_code', client_id: other.client_id, code, code_verifier: verifier })).body.error, 'invalid_grant');

  // The MCP server takes the token; a missing token gets the sign-in challenge.
  const mcp = createMcpHandler({ env: { MCP_OAUTH_SECRET: SECRET }, now: () => NOW, fetcher: async () => ({ ok: false, status: 404, json: async () => null, text: async () => '' }) });
  let r = res(); await mcp({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${tok.body.access_token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }, r);
  assert.equal(r.body.result.tools.length, 4);
  r = res(); await mcp({ method: 'POST', url: '/api/mcp', headers: {}, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }, r);
  assert.equal(r.statusCode, 401); assert.match(r.headers['www-authenticate'], /resource_metadata="https:\/\/www\.thesliplab\.com\/oauth\/protected-resource"/);
  r = res(); await mcp({ method: 'POST', url: '/api/mcp', headers: { authorization: `Bearer ${tok.body.refresh_token}` }, body: { jsonrpc: '2.0', id: 1, method: 'tools/list' } }, r);
  assert.equal(r.statusCode, 401);

  const refreshed = await call(h, 'token', { grant_type: 'refresh_token', client_id: q.client_id, refresh_token: tok.body.refresh_token });
  assert.equal(refreshed.statusCode, 200);
  member.delete('u1');
  assert.equal((await call(h, 'token', { grant_type: 'refresh_token', client_id: q.client_id, refresh_token: tok.body.refresh_token })).body.error, 'invalid_grant');
});

test('bad requests: unknown client, wrong return address, no PKCE', async () => {
  const h = createOAuthHandler({ env: { MCP_OAUTH_SECRET: SECRET }, now: () => NOW });
  assert.ok((await call(h, 'check', { client_id: 'nope' })).body.fatal);
  const c = A.register({ redirect_uris: [REDIRECT] }, SECRET, NOW);
  assert.ok((await call(h, 'check', { client_id: c.client_id, redirect_uri: 'https://evil.example/cb' })).body.fatal);
  const noPkce = await call(h, 'check', { client_id: c.client_id, redirect_uri: REDIRECT, response_type: 'code', state: 'a' });
  assert.match(noPkce.body.redirect, /error=invalid_request/);
  assert.equal((await createOAuthHandler({ env: {} })({ method: 'POST', query: { op: 'token' }, headers: {}, body: {} }, res())).statusCode, 503);
  const meta = res(); await createOAuthHandler({ env: {} })({ method: 'GET', query: { op: 'server' }, headers: {} }, meta);
  assert.equal(meta.body.issuer, 'https://www.thesliplab.com');
});

test('membership: active subscription, owner email, or paid access off', async () => {
  const fake = rows => async path => (path.includes('user_subscriptions') ? { ok: true, json: async () => rows } : { ok: true, json: async () => ({ email: 'owner@x.com' }) });
  assert.equal(await membershipChecker({ env: { TSL_PAID_ACCESS_ENABLED: 'true' }, fetchService: fake([{ status: 'active' }]) })('u'), true);
  assert.equal(await membershipChecker({ env: { TSL_PAID_ACCESS_ENABLED: 'true' }, fetchService: fake([{ status: 'canceled' }]) })('u', 'a@x.com'), false);
  assert.equal(await membershipChecker({ env: { TSL_PAID_ACCESS_ENABLED: 'true', ADMIN_EMAILS: 'owner@x.com' }, fetchService: fake([]) })('u'), true);
  assert.equal(await membershipChecker({ env: {}, fetchService: fake([]) })('u'), true);
});

test('connect page: request fields, design system, linked from nowhere public', () => {
  assert.deepEqual(requestFrom('?client_id=a&state=b&junk=c'), { client_id: 'a', state: 'b' });
  const html = fs.readFileSync('website/connect.html', 'utf8');
  assert.match(html, /noindex/); assert.match(html, /assets\/tsl\/connect\.js/);
  assert.ok(JSON.parse(fs.readFileSync('website/assets/tsl/pages.json', 'utf8')).pages.includes('connect.html'));
});
