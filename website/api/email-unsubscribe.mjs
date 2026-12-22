// One-click unsubscribe from the daily free-picks email. The link carries the
// user id and an HMAC token, so it works without signing in.
//   GET  shows a confirm button (link scanners can't unsubscribe anyone by opening it)
//   POST unsubscribes: the button, or the mail app's one-click (RFC 8058)
import { supabaseConfig } from './member-data.mjs';
import { validToken } from '../lib/free-picks-email.mjs';

const page = (title, body) => `<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${title} · The Slip Lab</title></head>
<body style="font-family:Arial,sans-serif;background:#F4F6FA;margin:0;padding:48px 16px;color:#151A26"><main style="max-width:460px;margin:auto;background:#fff;border-radius:16px;padding:28px">
<p style="font-weight:bold;margin:0 0 16px">The Slip Lab</p><h1 style="font-size:22px;margin:0 0 10px">${title}</h1>${body}</main></body></html>`;

export async function unsubscribe(userId, { url, serviceKey }, fetcher = fetch) {
  const base = url.replace(/\/+$/, ''), headers = { apikey: serviceKey, authorization: `Bearer ${serviceKey}`, 'Content-Type': 'application/json' };
  const prefs = await fetcher(`${base}/rest/v1/member_preferences?on_conflict=user_id`, { method: 'POST', headers: { ...headers, Prefer: 'resolution=merge-duplicates,return=minimal' },
    body: JSON.stringify({ user_id: userId, email_frequency: 'off', communication_consent: false, updated_at: new Date().toISOString() }) });
  if (!prefs.ok) throw new Error(`preferences ${prefs.status}`);
  // Also clear the signup checkbox so nothing turns it back on.
  await fetcher(`${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'PUT', headers, body: JSON.stringify({ user_metadata: { free_picks_email: false } }) }).catch(() => null);
}

export default async function handler(request, response) {
  const userId = String(request.query?.u || ''), token = String(request.query?.t || '');
  const config = supabaseConfig();
  response.setHeader('Content-Type', 'text/html; charset=utf-8');
  response.setHeader('Cache-Control', 'no-store');
  if (!/^[0-9a-f-]{36}$/i.test(userId) || !validToken(userId, token, config.serviceKey)) {
    return response.status(400).send(page('That link didn’t work', '<p>Turn emails off any time from <a href="/account.html#notifications">your account</a>.</p>'));
  }
  if (request.method === 'GET') {
    return response.status(200).send(page('Stop the daily free picks?', `<p>You'll stop getting the daily free-picks email. Your account stays as it is.</p>
<form method="post"><button style="background:#2348C7;color:#fff;border:0;border-radius:10px;padding:12px 18px;font-weight:bold;font-size:15px;cursor:pointer">Unsubscribe</button></form>`));
  }
  if (request.method !== 'POST') { response.setHeader('Allow', 'GET, POST'); return response.status(405).send(page('Not allowed', '')); }
  try {
    await unsubscribe(userId, config);
    return response.status(200).send(page('You’re unsubscribed', '<p>No more daily free-picks emails. You can turn them back on from the <a href="/free-picks.html">Free picks</a> page.</p>'));
  } catch {
    return response.status(503).send(page('Something went wrong', '<p>Please try again in a minute, or turn emails off from <a href="/account.html#notifications">your account</a>.</p>'));
  }
}
