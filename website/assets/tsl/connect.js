// connect.html: the approval page for The Slip Lab connector (OAuth
// authorization endpoint, website/api/oauth.mjs). With no request in the
// address it shows how to add the connector.
import { $, setNotice } from './board.js';

const SAVED = 'tsl_connect_request';
const FIELDS = ['client_id', 'redirect_uri', 'response_type', 'code_challenge', 'code_challenge_method', 'state', 'scope', 'resource'];

export function requestFrom(search) {
  const q = new URLSearchParams(search);
  return Object.fromEntries(FIELDS.filter(k => q.has(k)).map(k => [k, q.get(k)]));
}

async function post(op, body, token) {
  const response = await fetch(`/api/oauth?op=${op}`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) },
    body: JSON.stringify(body)
  });
  return { status: response.status, data: await response.json().catch(() => ({})) };
}

const problem = (title, text, link) => setNotice({ kind: 'bad', title, text, link });

async function start() {
  // The sign-in page only returns to plain site paths, so the request waits in
  // this tab's storage while the member signs in (connect.html?resume=1).
  let request = requestFrom(window.location.search);
  if (!request.client_id && new URLSearchParams(window.location.search).has('resume')) {
    try { request = JSON.parse(sessionStorage.getItem(SAVED) || '{}'); } catch { request = {}; }
  }
  if (!request.client_id) { $('howto').hidden = false; return; }

  const check = await post('check', request);
  if (check.data.fatal) return problem("This connection can't continue", check.data.fatal);
  if (check.data.redirect) { window.location.replace(check.data.redirect); return; }
  if (check.status !== 200) return problem('Something went wrong', 'Try connecting again from the app.');
  const { client, host, denyUrl } = check.data;

  await window.TSLAccount?.ready;
  const token = await window.TSLAccount?.accessToken().catch(() => '');
  if (!token) {
    $('signinClient').textContent = client;
    try { sessionStorage.setItem(SAVED, JSON.stringify(request)); } catch {}
    $('signinLink').href = `/account.html?redirect=${encodeURIComponent('/connect.html?resume=1')}`;
    $('signin').hidden = false;
    return;
  }

  $('clientName').textContent = client;
  $('host').textContent = host;
  $('who').textContent = window.TSLAccount.session?.user?.email || 'your account';
  $('approve').hidden = false;
  $('deny').addEventListener('click', () => window.location.replace(denyUrl));
  $('allow').addEventListener('click', async () => {
    $('allow').disabled = true;
    const result = await post('approve', request, await window.TSLAccount.accessToken());
    if (result.data.redirect) { try { sessionStorage.removeItem(SAVED); } catch {} window.location.replace(result.data.redirect); return; }
    $('allow').disabled = false;
    if (result.data.error === 'membership_required') return problem('Members only', 'The connector comes with a Slip Lab membership.', { href: '/account.html', label: 'See plans' });
    if (result.data.error === 'signed_out') return problem('Signed out', 'Sign in again, then come back to this page.');
    problem('Something went wrong', 'Try again, or connect again from the app.');
  });
}

if (typeof document !== 'undefined') start().catch(() => problem('Something went wrong', 'Try connecting again from the app.'));
