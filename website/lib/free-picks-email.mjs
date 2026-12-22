// The opt-in daily free-picks email: who gets it, what it says, and the
// signed unsubscribe link. Sending happens in /api/send-free-picks.
import crypto from 'node:crypto';
import { SITE } from './free-picks.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Opted in = said yes on the free-picks page or account page (member_preferences:
// consent on and email not "off"), or ticked the box at signup (user_metadata)
// and never changed it since. A saved preference row always wins, so turning
// emails off anywhere sticks. Subscribers and unconfirmed addresses are skipped.
export function recipients({ users = [], preferences = [], subscribers = [] }) {
  const prefs = new Map(preferences.map(p => [p.user_id, p]));
  const paid = new Set(subscribers.map(s => s.user_id));
  return users.filter(u => {
    if (!u?.id || !u.email || !u.email_confirmed_at || paid.has(u.id)) return false;
    const p = prefs.get(u.id);
    if (p) return p.communication_consent === true && p.email_frequency !== 'off';
    return u.user_metadata?.free_picks_email === true;
  }).map(u => ({ id: u.id, email: u.email }));
}

export function unsubscribeToken(userId, secret) {
  return crypto.createHmac('sha256', secret).update(`unsubscribe:${userId}`).digest('base64url').slice(0, 32);
}
export function validToken(userId, token, secret) {
  if (!userId || !token || !secret) return false;
  const a = Buffer.from(unsubscribeToken(userId, secret)), b = Buffer.from(String(token));
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}
export const unsubscribeUrl = (userId, secret) => `${SITE}/api/email-unsubscribe?u=${encodeURIComponent(userId)}&t=${unsubscribeToken(userId, secret)}`;

export function subject(free) {
  const [first, ...rest] = free.picks;
  return `Today's free picks: ${first.headline}${rest.length ? ` + ${rest.length} more` : ''}`;
}

export function renderEmail(free, { unsubscribe, address }) {
  const card = p => `
  <tr><td style="padding:0 0 14px">
    <table role="presentation" width="100%" style="border:1px solid #E2E6EF;border-radius:12px;border-collapse:separate">
      <tr><td style="padding:16px 18px;font-family:Arial,sans-serif">
        <div style="font-size:12px;font-weight:bold;letter-spacing:.06em;color:#5B6478;text-transform:uppercase">${esc(p.sport)} · ${esc(p.startLabel)}</div>
        <div style="font-size:20px;font-weight:bold;color:#151A26;margin-top:6px">${esc(p.headline)}</div>
        <div style="font-size:14px;color:#5B6478;margin-top:2px">${esc(p.matchup)}</div>
        <div style="font-size:16px;color:#151A26;margin-top:10px"><b style="color:#2348C7;font-size:22px">${esc(p.stat)}</b> ${esc(p.statLabel.toLowerCase())}</div>
        ${p.detail ? `<div style="font-size:14px;color:#3A4254;margin-top:6px">${esc(p.detail)}</div>` : ''}
        <div style="margin-top:10px"><a href="${SITE}${p.page}" style="color:#2348C7;font-size:14px">See the full ${esc(p.sport)} board</a></div>
      </td></tr>
    </table>
  </td></tr>`;
  const record = free.record.length ? `
  <tr><td style="padding:6px 0 16px;font-family:Arial,sans-serif;font-size:14px;color:#3A4254">
    <b style="color:#151A26">How the picks have done this season</b><br>
    ${free.record.map(r => `${esc(r.sport)}: ${esc(r.value)} ${esc(r.label)}`).join('<br>')}<br>
    <a href="${SITE}/results.html" style="color:#2348C7">Every pick, graded, misses included</a>
  </td></tr>` : '';
  const html = `<!doctype html><html><body style="margin:0;background:#F4F6FA">
<table role="presentation" width="100%" style="background:#F4F6FA"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#FFFFFF;border-radius:16px">
  <tr><td style="padding:24px 24px 8px;font-family:Arial,sans-serif">
    <div style="font-size:16px;font-weight:bold;color:#151A26">The Slip Lab</div>
    <div style="font-size:24px;font-weight:bold;color:#151A26;margin-top:14px">Today's free picks</div>
    <div style="font-size:14px;color:#5B6478;margin-top:4px">The strongest pick in each sport tonight, straight from the member boards.</div>
  </td></tr>
  <tr><td style="padding:12px 24px 0"><table role="presentation" width="100%">${free.picks.map(card).join('')}${record}</table></td></tr>
  <tr><td style="padding:0 24px 24px;font-family:Arial,sans-serif">
    <a href="${SITE}/account.html?plan=weekly" style="display:inline-block;background:#2348C7;color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 18px;border-radius:10px">Unlock every pick from $5 a week</a>
  </td></tr>
</table>
<table role="presentation" width="100%" style="max-width:560px"><tr><td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#5B6478;line-height:1.5">
  You're getting this because you asked The Slip Lab for daily free picks. Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.<br>
  <a href="${esc(unsubscribe)}" style="color:#5B6478">Unsubscribe</a> · ${esc(address)}
</td></tr></table>
</td></tr></table></body></html>`;
  const text = [
    "Today's free picks from The Slip Lab", '',
    ...free.picks.flatMap(p => [`${p.sport} · ${p.startLabel}`, `${p.headline} (${p.matchup})`, `${p.stat} ${p.statLabel.toLowerCase()}${p.detail ? ` · ${p.detail}` : ''}`, `${SITE}${p.page}`, '']),
    ...(free.record.length ? ['This season:', ...free.record.map(r => `${r.sport}: ${r.value} ${r.label}`), `${SITE}/results.html`, ''] : []),
    `Unlock every pick from $5 a week: ${SITE}/account.html?plan=weekly`, '',
    "You're getting this because you asked The Slip Lab for daily free picks. Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.",
    `Unsubscribe: ${unsubscribe}`, address
  ].join('\n');
  return { html, text };
}
