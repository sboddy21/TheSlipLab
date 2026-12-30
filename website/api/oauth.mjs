// OAuth endpoints for The Slip Lab connector (see website/lib/mcp-auth.mjs).
// vercel.json rewrites the public addresses here:
//   /.well-known/oauth-protected-resource[/api/mcp]  -> ?op=resource
//   /.well-known/oauth-authorization-server[/api/mcp] -> ?op=server
//   /oauth/register -> ?op=register      /oauth/token -> ?op=token
// connect.html (the approval page) calls ?op=check and ?op=approve.
import { json, readJson, authenticatedUser, serviceFetch } from '../lib/account-server.mjs';
import { isAdmin } from './funnel-report.mjs';
import { resourceMetadata, serverMetadata, register, checkAuthorize, issueCode, redirectWith, token, secretOk } from '../lib/mcp-auth.mjs';

const ACTIVE = new Set(['active', 'trialing']);
const paidAccessEnabled = env => String(env.TSL_PAID_ACCESS_ENABLED || env.PAID_ACCESS_ENABLED || '').toLowerCase() === 'true';

// Members: an active or trialing subscription, or an owner account (ADMIN_EMAILS).
export function membershipChecker({ env = process.env, fetchService = serviceFetch } = {}) {
  return async function isMember(userId, email) {
    if (!userId) return false;
    if (!paidAccessEnabled(env)) return true;
    const sub = await fetchService(`/rest/v1/user_subscriptions?user_id=eq.${encodeURIComponent(userId)}&select=status&limit=1`);
    if (!sub.ok) throw new Error('Subscription lookup failed');
    if (ACTIVE.has((await sub.json())?.[0]?.status)) return true;
    if (email === undefined) {
      const user = await fetchService(`/auth/v1/admin/users/${encodeURIComponent(userId)}`);
      email = user.ok ? (await user.json())?.email : '';
    }
    return isAdmin(email, env.ADMIN_EMAILS || '');
  };
}

async function readForm(request) {
  if (request.body && typeof request.body === 'object') return request.body;
  if (typeof request.body === 'string') {
    const text = request.body.trim();
    return text.startsWith('{') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
  }
  const chunks = [];
  for await (const chunk of request) chunks.push(Buffer.from(chunk));
  const text = Buffer.concat(chunks).toString('utf8').trim();
  return text.startsWith('{') ? JSON.parse(text) : Object.fromEntries(new URLSearchParams(text));
}

export function createOAuthHandler({ env = process.env, getUser = authenticatedUser, isMember = membershipChecker({ env }), now = Date.now } = {}) {
  return async function handler(request, response) {
    const op = String(request.query?.op || new URL(request.url || '/', 'https://x').searchParams.get('op') || '');
    response.setHeader('Access-Control-Allow-Origin', '*');
    response.setHeader('Access-Control-Allow-Headers', 'Authorization, Content-Type, MCP-Protocol-Version');
    response.setHeader('Access-Control-Allow-Methods', 'GET, POST, OPTIONS');
    if (request.method === 'OPTIONS') { response.statusCode = 204; return response.end(); }
    if (op === 'resource') return json(response, 200, resourceMetadata());
    if (op === 'server') return json(response, 200, serverMetadata());

    const secret = env.MCP_OAUTH_SECRET || '';
    if (!secretOk(secret)) return json(response, 503, { error: 'temporarily_unavailable', error_description: 'Member sign-in is not set up yet (MCP_OAUTH_SECRET).' });
    if (request.method !== 'POST') { response.setHeader('Allow', 'POST'); return json(response, 405, { error: 'invalid_request', error_description: 'Use POST.' }); }

    let body;
    try { body = op === 'token' ? await readForm(request) : await readJson(request); } catch { return json(response, 400, { error: 'invalid_request', error_description: 'Unreadable body.' }); }

    try {
      if (op === 'register') {
        const out = register(body, secret, now());
        return json(response, out.error ? 400 : 201, out);
      }
      if (op === 'token') {
        const out = await token(body || {}, { secret, isMember: id => isMember(id), now: now() });
        return json(response, out.status, out.body);
      }
      if (op === 'check' || op === 'approve') {
        const check = checkAuthorize(body || {}, secret);
        if (check.fatal) return json(response, 400, { fatal: check.fatal });
        if (check.error) return json(response, 200, { redirect: redirectWith(check.redirect, { error: check.error, error_description: check.error_description, state: check.state }) });
        const denyUrl = redirectWith(check.redirect, { error: 'access_denied', state: check.state });
        if (op === 'check') return json(response, 200, { client: check.client.name, host: check.host, denyUrl });
        const user = await getUser(request);
        if (!user?.id) return json(response, 401, { error: 'signed_out' });
        if (!await isMember(user.id, user.email || '')) return json(response, 403, { error: 'membership_required' });
        const code = issueCode({ clientId: body.client_id, redirect: check.redirect, challenge: body.code_challenge, userId: user.id }, secret, now());
        return json(response, 200, { redirect: redirectWith(check.redirect, { code, state: check.state }) });
      }
      return json(response, 404, { error: 'invalid_request', error_description: 'Unknown endpoint.' });
    } catch {
      return json(response, 500, { error: 'server_error', error_description: 'Something went wrong. Try again.' });
    }
  };
}

export default createOAuthHandler();
