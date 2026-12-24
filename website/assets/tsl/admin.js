// Private signup funnel (data: /api/funnel-report, built by website/lib/funnel.mjs).
import { $, el, setNotice } from './board.js';

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export function render(report) {
  const t = report.total, steps = report.steps;
  $('updatedBadge').textContent = `${t.signedUp} accounts`;
  $('steps').replaceChildren(...steps.map((s, i) => el('tr', {}, [
    el('th', { scope: 'row', text: s.label }),
    el('td', { class: 'tsl-cell-num', text: String(t[s.key]) }),
    el('td', { class: 'tsl-cell-num', text: pct(t[s.key], t.signedUp) }),
    el('td', { class: 'tsl-cell-num', text: i ? pct(t[s.key], t[steps[i - 1].key]) : '—' })
  ])));
  const d = report.drop;
  $('dropLine').textContent = d ? `Biggest drop: ${d.people} of the people who got to "${d.from}" never got to "${d.to}" (${Math.round(d.lost * 100)}% lost). That's the step to fix first.` : '';
  $('extras').textContent = `Daily free-picks email on: ${t.emailOptIn} · Alerts on: ${t.alerts} · Left a checkout without paying: ${t.abandonedCheckout}`;
  $('weeksHead').replaceChildren(el('tr', {}, [el('th', { scope: 'col', text: 'Week of' }), ...steps.map(s => el('th', { scope: 'col', class: 'tsl-cell-num', text: s.label }))]));
  $('weeks').replaceChildren(...report.weeks.map(w => el('tr', {}, [
    el('th', { scope: 'row', text: new Date(`${w.week}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' }) }),
    ...steps.map((s, i) => el('td', { class: 'tsl-cell-num', text: i ? `${w[s.key]} (${pct(w[s.key], w.signedUp)})` : String(w[s.key]) }))
  ])));
  $('report').hidden = false; $('weeksCard').hidden = false;
}

async function load(session) {
  if (!session?.user) { setNotice({ kind: 'warn', title: 'Sign in first. ', text: 'This report is only for the site owner.' }); $('updatedBadge').textContent = 'Signed out'; return; }
  const token = await window.TSLAccount.accessToken();
  const response = await fetch('/api/funnel-report', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { setNotice({ kind: 'warn', title: 'Not available. ', text: body.error || 'Try again in a minute.' }); $('updatedBadge').textContent = 'Not available'; return; }
  render(body);
}

if (typeof window !== 'undefined' && document.body?.dataset.page === 'admin') {
  let done = false;
  const go = session => { if (done) return; done = true; load(session).catch(() => setNotice({ kind: 'warn', title: 'Not available. ', text: 'Try again in a minute.' })); };
  window.addEventListener('tsl-account-ready', e => go(e.detail.session));
  window.TSLAccount?.ready?.then(() => go(window.TSLAccount.session));
}
