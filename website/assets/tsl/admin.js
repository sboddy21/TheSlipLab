// Owner-only admin page. Site health and money/members come from
// /api/admin-report (website/lib/admin-health.mjs, admin-money.mjs); the signup
// funnel from /api/funnel-report (website/lib/funnel.mjs).
import { $, el, setNotice } from './board.js';

const money = cents => `$${(Math.round(cents) / 100).toLocaleString('en-US', { minimumFractionDigits: 0, maximumFractionDigits: 0 })}`;
const when = iso => (iso ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' }) : '—');
const day = iso => (iso ? new Date(iso).toLocaleDateString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', year: 'numeric' }) : '—');
const STATUS = { ok: ['good', 'OK'], warn: ['warn', 'Behind'], bad: ['bad', 'Stale'], off: ['', 'Off-season'] };
const JOB = { passing: ['good', 'Passing'], failing: ['bad', 'Failing'], unknown: ['', 'Unknown'] };
const badge = ([kind, text]) => el('span', { class: kind ? `tsl-badge tsl-badge--${kind}` : 'tsl-badge', text });
const kpi = (value, label) => el('div', { class: 'tsl-admin-kpi' }, [el('span', { class: 'tsl-admin-kpi__value', text: String(value) }), el('span', { class: 'tsl-admin-kpi__label', text: label })]);

let token = '';
async function api(path, body) {
  const response = await fetch(path, body ? { method: 'POST', headers: { Accept: 'application/json', 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify(body), cache: 'no-store' } : { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` }, cache: 'no-store' });
  const out = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(out.error || `HTTP ${response.status}`);
  return out;
}

export function renderHealth(h) {
  const bad = h.problems.length;
  $('healthBadge').replaceWith(Object.assign(badge(bad ? ['bad', `${bad} to look at`] : ['good', 'All good']), { id: 'healthBadge' }));
  $('healthProblems').replaceChildren(...(bad ? h.problems.map(p => el('li', { text: p })) : [el('li', { class: 'tsl-admin-ok', text: 'Every in-season feed is fresh and no job is failing.' })]));
  const p = h.propline;
  $('healthKpis').replaceChildren(
    kpi(h.x.today, 'X posts today (16 max)'),
    kpi(h.x.lastAge || '—', 'Last X post'),
    kpi(p?.limit ? `${p.used} / ${p.limit}` : '—', 'PropLine requests today'),
    kpi(h.sports.filter(s => s.inSeason).length, 'Sports in season'));
  $('healthSports').replaceChildren(...h.sports.map(s => el('tr', {}, [
    el('th', { scope: 'row', text: s.name }), el('td', {}, badge(STATUS[s.status])), el('td', { text: s.age }), el('td', {}, badge(JOB[s.job])), el('td', { class: 'tsl-meta', text: s.note })])));
  $('healthJobs').replaceChildren(...h.others.map(o => el('li', { class: 'tsl-admin-job' }, [el('span', { text: o.name }), badge(JOB[o.job])])));
}

export function renderMoney(m) {
  $('moneyBadge').textContent = `${m.members} paying`;
  $('moneyKpis').replaceChildren(
    kpi(m.members, 'Paying members'), kpi(money(m.monthlyCents), 'Revenue per month'),
    kpi(`+${m.newWeek}`, 'New members, 7 days'), kpi(m.canceledWeek, 'Cancelled, 7 days'),
    kpi(`+${m.newMonth} / ${m.canceledMonth}`, 'New / cancelled, 30 days'),
    kpi(m.accounts, `Accounts (+${m.accountsWeek} this week)`));
  $('moneyPlans').replaceChildren(...m.plans.map(p => el('tr', {}, [el('th', { scope: 'row', text: p.name }), el('td', { class: 'tsl-cell-num', text: String(p.members) }), el('td', { class: 'tsl-cell-num', text: money(p.monthlyCents) })])));
  $('moneyProblems').replaceChildren(...(m.problems.length ? m.problems.map(p => el('li', { text: `${p.email || 'No email'} · ${p.plan} · ${p.status}` })) : [el('li', { class: 'tsl-meta', text: 'None' })]));
  $('moneyEnding').replaceChildren(...(m.endingSoon.length ? m.endingSoon.map(p => el('li', { text: `${p.email || 'No email'} · ${p.plan} · ends ${day(p.endsAt)}` })) : [el('li', { class: 'tsl-meta', text: 'None' })]));
}

export function renderMember(r) {
  const box = $('memberResult'); box.hidden = false;
  if (!r?.found) { box.replaceChildren(el('p', { class: 'tsl-text', text: `No account or subscription found for ${r?.email || 'that email'}.` })); return; }
  const s = r.subscription;
  box.replaceChildren(
    el('p', { class: 'tsl-h3', text: r.email }),
    el('p', { class: 'tsl-text', text: `Joined ${day(r.joined)} · last signed in ${when(r.lastSignIn)}` }),
    el('p', { class: 'tsl-text', text: s ? `${s.plan} · ${s.status} · ${money(s.monthlyCents)}/mo · member since ${day(s.since)}` : 'No subscription.' }),
    ...(s ? [el('p', { class: 'tsl-meta', text: s.cancels ? `Cancels at the end of the period: ${day(s.renewsAt)}` : s.canceledAt ? `Cancelled ${day(s.canceledAt)}` : `Renews ${day(s.renewsAt)}` })] : []),
    ...(r.past ? [el('p', { class: 'tsl-meta', text: `${r.past} older subscription${r.past > 1 ? 's' : ''} on file.` })] : []));
}

async function loadHealth() { try { renderHealth(await api('/api/admin-report?section=health')); } catch (e) { $('healthProblems').replaceChildren(el('li', { text: e.message })); } }
async function loadMoney() { try { renderMoney(await api('/api/admin-report?section=money')); } catch (e) { $('moneyKpis').replaceChildren(el('p', { class: 'tsl-text', text: e.message })); } }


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
  if (!session?.user) { setNotice({ kind: 'warn', title: 'Sign in first. ', text: 'This page is only for the site owner.' }); $('updatedBadge').textContent = 'Signed out'; return; }
  token = await window.TSLAccount.accessToken();
  loadHealth(); loadMoney();
  const response = await fetch('/api/funnel-report', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { setNotice({ kind: 'warn', title: 'Not available. ', text: body.error || 'Try again in a minute.' }); $('updatedBadge').textContent = 'Not available'; return; }
  render(body);
}

if (typeof window !== 'undefined' && document.body?.dataset.page === 'admin') {
  let done = false;
  $('adminRefresh')?.addEventListener('click', () => { if (token) { loadHealth(); loadMoney(); } });
  $('memberForm')?.addEventListener('submit', async e => {
    e.preventDefault();
    if (!token) return;
    try { renderMember(await api('/api/admin-report?section=member', { email: $('memberEmail').value.trim() })); }
    catch (error) { $('memberResult').hidden = false; $('memberResult').replaceChildren(el('p', { class: 'tsl-text', text: error.message })); }
  });
  const go = session => { if (done) return; done = true; load(session).catch(() => setNotice({ kind: 'warn', title: 'Not available. ', text: 'Try again in a minute.' })); };
  window.addEventListener('tsl-account-ready', e => go(e.detail.session));
  window.TSLAccount?.ready?.then(() => go(window.TSLAccount.session));
}
