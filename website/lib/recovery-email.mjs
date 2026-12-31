// The "you left something behind" email (redesigned Dec 31 2026 to match the
// member welcome): sent once when a Stripe checkout expires unpaid. Shows the
// plan they picked, what it gets them, and Stripe's link back to the same
// checkout. Prices come from the checkout itself, never hard-coded here.
import { SITE } from './free-picks.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');
export const RECOVERY_SUBJECT = 'You left something behind 👀';
const PLANS = { weekly: ['Weekly', 'week'], monthly: ['Monthly', 'month'], annual: ['Annual', 'year'] };
const money = cents => `$${(cents / 100).toFixed(cents % 100 ? 2 : 0)}`;

// "Weekly plan · $5 a week", or null when the checkout doesn't say.
export function planLine(session) {
  const plan = PLANS[String(session?.metadata?.plan || '').toLowerCase()];
  const cents = Number(session?.amount_total);
  if (!plan) return null;
  return Number.isFinite(cents) && cents > 0 ? `${plan[0]} plan · ${money(cents)} a ${plan[1]}` : `${plan[0]} plan`;
}

export function renderRecovery({ recoveryUrl, session } = {}) {
  const plan = planLine(session);
  const perks = [
    ['Every board, every night', 'NBA, NHL, NFL and college: every chance and projection, with the best price by book.'],
    ['Player cards', 'Last 10 games against the line, the case for and against, and where he shoots from.'],
    ['Graded in public', 'Every pick is saved before the game and graded after, misses included.']
  ];
  const html = `<!doctype html><html><body style="margin:0;background:#F4F6FA">
<div style="display:none;max-height:0;overflow:hidden">Your checkout is saved. Pick up where you left off.</div>
<table role="presentation" width="100%" style="background:#F4F6FA"><tr><td align="center" style="padding:24px 12px">
<table role="presentation" width="100%" style="max-width:560px;background:#FFFFFF;border-radius:16px">
  <tr><td style="padding:24px 24px 8px;font-family:Arial,sans-serif">
    <div style="font-size:16px;font-weight:bold;color:#151A26">The Slip Lab</div>
    <div style="font-size:24px;font-weight:bold;color:#151A26;margin-top:14px">Your spot is saved</div>
    <div style="font-size:14px;color:#5B6478;margin-top:4px;line-height:1.5">You started joining The Slip Lab but didn't finish. Your checkout is still there, one tap away.</div>
  </td></tr>
  ${plan ? `<tr><td style="padding:12px 24px 0;font-family:Arial,sans-serif">
    <table role="presentation" width="100%" style="background:#F4F6FA;border-radius:12px"><tr><td style="padding:14px 18px">
      <div style="font-size:12px;font-weight:bold;color:#5B6478;letter-spacing:1px;text-transform:uppercase">You picked</div>
      <div style="font-size:18px;font-weight:bold;color:#151A26;margin-top:4px">${esc(plan)}</div>
      <div style="font-size:13px;color:#5B6478;margin-top:2px">Cancel anytime from your account page.</div>
    </td></tr></table>
  </td></tr>` : ''}
  <tr><td style="padding:18px 24px 0"><table role="presentation" width="100%">${perks.map(([title, body]) => `
    <tr><td style="padding:0 0 14px;font-family:Arial,sans-serif">
      <div style="font-size:15px;font-weight:bold;color:#151A26">${esc(title)}</div>
      <div style="font-size:14px;color:#3A4254;margin-top:3px;line-height:1.5">${esc(body)}</div>
    </td></tr>`).join('')}</table></td></tr>
  <tr><td style="padding:4px 24px 8px;font-family:Arial,sans-serif">
    <a href="${esc(recoveryUrl)}" style="display:inline-block;background:#2348C7;color:#FFFFFF;text-decoration:none;font-weight:bold;font-size:15px;padding:12px 18px;border-radius:10px">Finish joining</a>
  </td></tr>
  <tr><td style="padding:8px 24px 24px;font-family:Arial,sans-serif;font-size:14px;color:#5B6478;line-height:1.5">
    Not ready yet? Today's free picks come with your account: <a href="${SITE}/free-picks.html" style="color:#2348C7">see them here</a>.
  </td></tr>
</table>
<table role="presentation" width="100%" style="max-width:560px"><tr><td style="padding:16px 24px;font-family:Arial,sans-serif;font-size:12px;color:#5B6478;line-height:1.5">
  This is a one-time reminder because you started a checkout. If you've changed your mind, you can ignore it. Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.
</td></tr></table>
</td></tr></table></body></html>`;
  const text = [
    'Your spot is saved', "You started joining The Slip Lab but didn't finish. Your checkout is still there, one tap away.", '',
    ...(plan ? [`You picked: ${plan}. Cancel anytime from your account page.`, ''] : []),
    ...perks.flatMap(([title, body]) => [title, body, '']),
    `Finish joining: ${recoveryUrl}`, '',
    `Not ready yet? Today's free picks come with your account: ${SITE}/free-picks.html`, '',
    "This is a one-time reminder because you started a checkout. If you've changed your mind, you can ignore it.",
    'Picks are model forecasts, not guarantees. 21+. Gambling problem? Call or text 1-800-MY-RESET.'
  ].join('\n');
  return { html, text };
}
