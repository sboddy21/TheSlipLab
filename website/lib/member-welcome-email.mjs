// The one-time welcome for paying members (Dec 31 2026). Sent by the Stripe
// webhook when a checkout completes with an active or trialing subscription.
// It's about the purchase, so it goes whatever the person's email settings
// (the free-picks welcome in welcome-email.mjs is only for the opted-in list).
// Once per person: app_metadata.member_welcome_sent_at, plus an idempotency key
// so a webhook Stripe delivers twice can't send two.
import { SITE } from './free-picks.mjs';
import { DISCORD } from './welcome-email.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const MEMBER_WELCOME_SUBJECT = "You're a member: here's everything you just unlocked";
export const MEMBER_FROM = 'The Slip Lab <access@thesliplab.com>';
const PLAN = { weekly: 'Weekly', monthly: 'Monthly', annual: 'Annual' };

export function renderMemberWelcome({ plan } = {}) {
  const planName = PLAN[plan] ? `${PLAN[plan]} membership` : 'membership';
  const steps = [
    ["Tonight's boards", 'Every chance and projection for the NBA, NHL, NFL and college games, with the best price by book. Tap any player for his card: last 10 games, the case for and against, and where he shoots from.', `${SITE}/nba.html`, 'Open the boards'],
    ['The first-basket sheet', 'Who wins the tip and who scores first, every NBA game, posted each morning.', `${SITE}/nba.html`, "See today's sheet"],
    ['Ask Claude about our numbers', 'Connect The Slip Lab to Claude and ask about tonight\'s board, a player or our record. It answers from our real numbers. Takes about a minute.', `${SITE}/connect.html`, 'Set it up'],
    ['Every pick is graded', 'Wins and misses, saved before each game and graded after. Check how each model is doing before you lean on it.', `${SITE}/results.html`, 'See the track record'],
    ['Talk it over', 'Lines, picks and graded recaps go to the Discord through the day.', DISCORD, 'Join the Discord']
  ];
  const row = ([title, body, href, label]) => `
  <tr><td style="padding:0 0 18px;font-family:Arial,sans-serif">
    <div style="font-size:16px;font-weight:bold;color:#151A26">${esc(title)}</div>
    <div style="font-size:14px;color:#3A4254;margin-top:4px;line-height:1.5">${esc(body)}</div>
    <a href="${esc(href)}" style="color:#2348C7;font-size:14px;display:inline-block;margin-top:6px">${esc(label)}</a>
  </td></tr>`;
  const html = `<!doctype html><html><body style="margin:0;background:#F4F6FA">
<table role="presentation" width="100%" style="background:#F4F6FA"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#FFFFFF;border-radius:16px">
  <tr><td style="padding:24px 24px 8px;font-family:Arial,sans-serif">
    <div style="font-size:16px;font-weight:bold;color:#151A26">The Slip Lab</div>
    <div style="font-size:24px;font-weight:bold;color:#151A26;margin-top:14px">Welcome. You're a member.</div>
    <div style="font-size:14px;color:#5B6478;margin-top:4px;line-height:1.5">Your ${esc(planName)} is active. Here's what you just unlocked and where to find it.</div>
  </td></tr>
  <tr><td style="padding:16px 24px 0"><table role="presentation" width="100%">${steps.map(row).join('')}</table></td></tr>
  <tr><td style="padding:0 24px 24px;font-family:Arial,sans-serif">
    <a href="${SITE}/how-to-use.html" style="display:inline-block;background:#2348C7;color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 18px;border-radius:10px">How to use The Slip Lab</a>
  </td></tr>
</table>
<table role="presentation" width="100%" style="max-width:560px"><tr><td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#5B6478;line-height:1.5">
  You're getting this because you joined The Slip Lab. Manage or cancel your membership anytime on <a href="${SITE}/account.html" style="color:#5B6478">your account page</a>. Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.
</td></tr></table>
</td></tr></table></body></html>`;
  const text = [
    "Welcome. You're a member.", `Your ${planName} is active. Here's what you just unlocked and where to find it.`, '',
    ...steps.flatMap(([title, body, href]) => [title, body, href, '']),
    `How to use The Slip Lab: ${SITE}/how-to-use.html`, '',
    `You're getting this because you joined The Slip Lab. Manage or cancel your membership anytime: ${SITE}/account.html`,
    'Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.'
  ].join('\n');
  return { html, text };
}

// Sends it if this person hasn't had one. Never throws: a failed welcome must
// not make Stripe retry the whole checkout event.
export async function sendMemberWelcome({ userId, email, plan, status, env = process.env, config, fetcher = fetch, now = Date.now() }) {
  try {
    if (!['active', 'trialing'].includes(status)) return { sent: false, reason: 'not active' };
    if (!env.RESEND_API_KEY) return { sent: false, reason: 'RESEND_API_KEY not set' };
    if (!userId || !config?.url || !config?.serviceKey) return { sent: false, reason: 'no account' };
    const base = config.url.replace(/\/+$/, '');
    const headers = { apikey: config.serviceKey, authorization: `Bearer ${config.serviceKey}`, 'Content-Type': 'application/json' };
    const userResponse = await fetcher(`${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`, { headers });
    if (!userResponse.ok) return { sent: false, reason: `account lookup ${userResponse.status}` };
    const user = await userResponse.json();
    if (user?.app_metadata?.member_welcome_sent_at) return { sent: false, reason: 'already sent' };
    const to = email || user?.email;
    if (!to) return { sent: false, reason: 'no email' };
    const { html, text } = renderMemberWelcome({ plan });
    const result = await fetcher('https://api.resend.com/emails', {
      method: 'POST',
      headers: { Authorization: `Bearer ${env.RESEND_API_KEY}`, 'Content-Type': 'application/json', 'Idempotency-Key': `member-welcome/${userId}` },
      body: JSON.stringify({ from: MEMBER_FROM, to: [to], subject: MEMBER_WELCOME_SUBJECT, html, text })
    });
    if (!result.ok) return { sent: false, reason: `Resend ${result.status}` };
    await fetcher(`${base}/auth/v1/admin/users/${encodeURIComponent(userId)}`, { method: 'PUT', headers,
      body: JSON.stringify({ app_metadata: { ...(user.app_metadata || {}), member_welcome_sent_at: new Date(now).toISOString() } }) }).catch(() => null);
    return { sent: true };
  } catch (error) {
    console.error('member welcome', error.message);
    return { sent: false, reason: error.message };
  }
}
