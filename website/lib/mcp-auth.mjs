// Member sign-in for The Slip Lab connector (Dec 29 2026, connector step 2).
// A small OAuth 2.1 server, as the MCP spec asks of remote servers:
//  - discovery documents (protected resource + authorization server metadata);
//  - dynamic client registration, so Claude, ChatGPT and others can register;
//  - authorization code with PKCE (S256 only), approved on connect.html by a
//    signed-in Slip Lab member;
//  - access tokens (1 hour) and refresh tokens (30 days).
// Everything is stateless: clients, codes and tokens are signed with
// MCP_OAUTH_SECRET (HMAC-SHA256), so there is no table to keep. A refresh
// re-checks the membership, so a cancelled member loses access within an hour.
// Pure: no network here; the API (website/api/oauth.mjs) passes membership in.
import crypto from 'node:crypto';

export const SITE = 'https://www.thesliplab.com';
export const RESOURCE = `${SITE}/api/mcp`;
export const SCOPE = 'board:read';
export const ACCESS_TTL = 3600, REFRESH_TTL = 30 * 86400, CODE_TTL = 300;

const b64 = buf => Buffer.from(buf).toString('base64url');
const mac = (secret, kind, body) => b64(crypto.createHmac('sha256', secret).update(`${kind}.${body}`).digest());

export function secretOk(secret) { return typeof secret === 'string' && secret.length >= 32; }

export function sign(kind, payload, secret) {
  const body = b64(JSON.stringify(payload));
  return `${body}.${mac(secret, kind, body)}`;
}

export function verify(kind, token, secret, now = Date.now()) {
  if (!secretOk(secret) || typeof token !== 'string' || token.length > 8192) return null;
  const [body, sig, extra] = token.split('.');
  if (!body || !sig || extra !== undefined) return null;
  const want = Buffer.from(mac(secret, kind, body)), got = Buffer.from(sig);
  if (want.length !== got.length || !crypto.timingSafeEqual(want, got)) return null;
  let payload;
  try { payload = JSON.parse(Buffer.from(body, 'base64url').toString('utf8')); } catch { return null; }
  if (payload?.exp != null && !(Number(payload.exp) * 1000 > now)) return null;
  return payload;
}

const nowSec = now => Math.floor(now / 1000);

// ----------------------------------------------------------------- discovery

export function resourceMetadata() {
  return { resource: RESOURCE, authorization_servers: [SITE], scopes_supported: [SCOPE], bearer_methods_supported: ['header'],
    resource_name: 'The Slip Lab', resource_documentation: `${SITE}/connect.html` };
}

export function serverMetadata() {
  return {
    issuer: SITE,
    authorization_endpoint: `${SITE}/connect.html`,
    token_endpoint: `${SITE}/api/oauth?op=token`,
    registration_endpoint: `${SITE}/api/oauth?op=register`,
    scopes_supported: [SCOPE],
    response_types_supported: ['code'],
    grant_types_supported: ['authorization_code', 'refresh_token'],
    code_challenge_methods_supported: ['S256'],
    token_endpoint_auth_methods_supported: ['none']
  };
}

// Vercel reserves /.well-known for static files, and this project's
// vercel.json rewrites don't reach the API (seen Dec 29 2026), so: the two
// discovery documents are saved as files in website/.well-known (a test keeps
// them equal to these functions), and every endpoint is the API's own address.
export const challengeHeader = () => `Bearer resource_metadata="${SITE}/api/oauth?op=resource"`;

// -------------------------------------------------------------- registration

export function redirectOk(uri) {
  let u;
  try { u = new URL(String(uri)); } catch { return false; }
  if (u.hash || u.username || u.password) return false;
  if (u.protocol === 'https:') return true;
  return u.protocol === 'http:' && ['localhost', '127.0.0.1', '[::1]'].includes(u.hostname);
}

export function register(body, secret, now = Date.now()) {
  const uris = Array.isArray(body?.redirect_uris) ? body.redirect_uris.map(String) : [];
  if (!uris.length || uris.length > 5 || !uris.every(redirectOk)) return { error: 'invalid_redirect_uri', error_description: 'redirect_uris must be 1 to 5 https (or localhost) addresses.' };
  const name = String(body?.client_name || '').replace(/[^\p{L}\p{N} .,'&()_-]/gu, '').trim().slice(0, 60) || 'An AI app';
  const client = { r: uris, n: name, iat: nowSec(now) };
  return { client_id: sign('client', client, secret), client_name: name, redirect_uris: uris, client_id_issued_at: client.iat,
    grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: 'none' };
}

export function readClient(clientId, secret) {
  const c = verify('client', clientId, secret);
  return c && Array.isArray(c.r) ? { name: c.n || 'An AI app', redirectUris: c.r } : null;
}

// ------------------------------------------------------------- authorization

// Checks the request connect.html received. Errors that make the redirect
// address untrustworthy are shown on the page; the rest go back to the app.
export function checkAuthorize(q, secret) {
  const client = readClient(q.client_id, secret);
  if (!client) return { fatal: 'This app is not registered with The Slip Lab. Remove the connector and add it again.' };
  const redirect = q.redirect_uri || (client.redirectUris.length === 1 ? client.redirectUris[0] : '');
  if (!client.redirectUris.includes(redirect)) return { fatal: 'The return address does not match the app that registered.' };
  const back = { redirect, state: q.state };
  if (q.response_type !== 'code') return { ...back, error: 'unsupported_response_type' };
  if (q.code_challenge_method !== 'S256' || !/^[A-Za-z0-9_-]{43,128}$/.test(String(q.code_challenge || ''))) return { ...back, error: 'invalid_request', error_description: 'PKCE with S256 is required.' };
  if (q.resource && String(q.resource).replace(/\/$/, '') !== RESOURCE) return { ...back, error: 'invalid_target' };
  return { ok: true, client, redirect, host: new URL(redirect).host, state: q.state };
}

export function redirectWith(redirect, params) {
  const u = new URL(redirect);
  for (const [k, v] of Object.entries(params)) if (v != null && v !== '') u.searchParams.set(k, v);
  return u.toString();
}

export function issueCode({ clientId, redirect, challenge, userId }, secret, now = Date.now()) {
  return sign('code', { c: crypto.createHash('sha256').update(clientId).digest('base64url'), r: redirect, p: challenge, s: userId, exp: nowSec(now) + CODE_TTL }, secret);
}

// ---------------------------------------------------------------------- tokens

const clientHash = id => crypto.createHash('sha256').update(String(id)).digest('base64url');

function tokens(userId, clientId, secret, now) {
  const c = clientHash(clientId), t = nowSec(now);
  return {
    access_token: sign('access', { s: userId, c, aud: RESOURCE, exp: t + ACCESS_TTL }, secret),
    token_type: 'Bearer', expires_in: ACCESS_TTL, scope: SCOPE,
    refresh_token: sign('refresh', { s: userId, c, exp: t + REFRESH_TTL }, secret)
  };
}

const fail = (error, error_description, status = 400) => ({ status, body: { error, ...(error_description ? { error_description } : {}) } });

// form: the token request's fields. isMember(userId) -> Promise<boolean>.
export async function token(form, { secret, isMember, now = Date.now() }) {
  const clientId = form.client_id;
  if (!readClient(clientId, secret)) return fail('invalid_client', 'Unknown client.', 401);
  if (form.grant_type === 'authorization_code') {
    const code = verify('code', form.code, secret, now);
    if (!code || code.c !== clientHash(clientId)) return fail('invalid_grant', 'The sign-in code is wrong or expired. Try connecting again.');
    if (form.redirect_uri && form.redirect_uri !== code.r) return fail('invalid_grant', 'redirect_uri does not match.');
    const verifier = String(form.code_verifier || '');
    if (!/^[A-Za-z0-9._~-]{43,128}$/.test(verifier) || crypto.createHash('sha256').update(verifier).digest('base64url') !== code.p) return fail('invalid_grant', 'PKCE check failed.');
    return { status: 200, body: tokens(code.s, clientId, secret, now) };
  }
  if (form.grant_type === 'refresh_token') {
    const r = verify('refresh', form.refresh_token, secret, now);
    if (!r || r.c !== clientHash(clientId)) return fail('invalid_grant', 'Sign in again.');
    if (!await isMember(r.s)) return fail('invalid_grant', 'Your Slip Lab membership is not active.');
    return { status: 200, body: tokens(r.s, clientId, secret, now) };
  }
  return fail('unsupported_grant_type');
}

export function readAccess(bearer, secret, now = Date.now()) {
  const t = verify('access', bearer, secret, now);
  return t && t.aud === RESOURCE && t.s ? { userId: t.s } : null;
}
