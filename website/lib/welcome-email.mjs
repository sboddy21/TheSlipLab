// The one-time welcome email, for people who asked for the free-picks email
// at signup or on the free-picks page. Sent right after they confirm their
// address (/api/welcome-email, called from the welcome landing), with a daily
// catch-up in /api/send-free-picks for anyone who confirmed somewhere else.
import { SITE } from './free-picks.mjs';
import { referralCode, REWARD_CENTS } from './referrals.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const DISCORD = 'https://discord.gg/kyQcRMq9AZ';
export const X_PROFILE = 'https://x.com/TheSlip_Lab';
export const WELCOME_SUBJECT = 'Welcome to The Slip Lab: your free picks start today';

// Who still needs one: confirmed in the last `days`, never sent one, and on
// the free-picks email list (the list rules live in free-picks-email.mjs).
export function needsWelcome(user, now = Date.now(), days = 3) {
  if (!user?.email_confirmed_at || user.app_metadata?.welcome_sent_at) return false;
  return now - Date.parse(user.email_confirmed_at) <= days * 86400000;
}

export function referralLink(userId) {
  return `${SITE}/account.html?ref=${encodeURIComponent(referralCode(userId))}`;
}

export function renderWelcome({ userId, unsubscribe, address }) {
  const credit = `$${REWARD_CENTS / 100}`;
  const link = referralLink(userId);
  const steps = [
    ['Your free picks, every afternoon', "The strongest pick in each sport, straight from the member boards. They'll land in this inbox each day there are games.", `${SITE}/free-picks.html`, "See today's picks"],
    ['Every pick is graded in public', 'Wins and misses, every night, on one page. Check the record before you trust a single pick.', `${SITE}/results.html`, 'See the track record'],
    ['Get an alert on your phone', 'Add The Slip Lab to your home screen and turn on alerts. You get a ping when the picks are up.', `${SITE}/free-picks.html`, 'Set up alerts'],
    ['Talk it over with other members', 'Lines, picks and graded recaps go to the Discord through the day. Projections post on X too.', DISCORD, 'Join the Discord']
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
    <div style="font-size:24px;font-weight:bold;color:#151A26;margin-top:14px">You're in</div>
    <div style="font-size:14px;color:#5B6478;margin-top:4px;line-height:1.5">The Slip Lab turns each night's games into model projections and grades every one after. Here's how to get the most from your free account.</div>
  </td></tr>
  <tr><td style="padding:16px 24px 0"><table role="presentation" width="100%">${steps.map(row).join('')}</table></td></tr>
  <tr><td style="padding:0 24px 20px;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" style="background:#F4F6FA;border-radius:12px"><tr><td style="padding:16px 18px">
      <div style="font-size:16px;font-weight:bold;color:#151A26">Get a free week</div>
      <div style="font-size:14px;color:#3A4254;margin-top:4px;line-height:1.5">Share your link. When a friend joins with it and subscribes, you get ${credit} off your next bill, a free week.</div>
      <div style="font-size:13px;margin-top:8px;word-break:break-all"><a href="${esc(link)}" style="color:#2348C7">${esc(link)}</a></div>
    </td></tr></table>
  </td></tr>
  <tr><td style="padding:0 24px 24px;font-family:Arial,sans-serif">
    <a href="${SITE}/account.html?plan=weekly" style="display:inline-block;background:#2348C7;color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 18px;border-radius:10px">Unlock every board from $5 a week</a>
  </td></tr>
</table>
<table role="presentation" width="100%" style="max-width:560px"><tr><td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#5B6478;line-height:1.5">
  You're getting this because you asked The Slip Lab for daily free picks. Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.<br>
  <a href="${esc(unsubscribe)}" style="color:#5B6478">Unsubscribe</a> · ${esc(address)}
</td></tr></table>
</td></tr></table></body></html>`;
  const text = [
    "You're in. Welcome to The Slip Lab.", '',
    ...steps.flatMap(([title, body, href]) => [title, body, href, '']),
    'Get a free week',
    `Share your link. When a friend joins with it and subscribes, you get ${credit} off your next bill, a free week.`, link, '',
    `Unlock every board from $5 a week: ${SITE}/account.html?plan=weekly`, '',
    "You're getting this because you asked The Slip Lab for daily free picks. Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.",
    `Unsubscribe: ${unsubscribe}`, address
  ].join('\n');
  return { html, text };
}
