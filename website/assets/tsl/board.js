// Shared pieces for the sport board pages (college basketball, NHL, ...):
// loading member data, the page notice, the "Updated" and accuracy-check
// badges. Nothing here runs on import, so pages and tests can both use it.

export const REPORT_MAX_AGE_MS = 3 * 60 * 60_000;

export const easternDate = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));
export const timeET = iso => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET';
export const pct = p => (p == null ? '—' : p > 0.995 ? '>99%' : `${Math.round(p * 100)}%`);
export const minutesOld = (board, now) => Math.max(0, Math.round((now - Date.parse(board?.generatedAt)) / 60000));

// A board is current when it is for today (Eastern) and recently refreshed.
export function boardIsCurrent(board, now, { sport, maxAgeMs }) {
  const age = now - Date.parse(board?.generatedAt);
  return board?.sport === sport && board.date === easternDate(now) && age >= -60_000 && age <= maxAgeMs;
}

// Accuracy checker findings for one sport, from the encrypted report.
export function reviewState(report, now, sport) {
  if (!report || !(now - Date.parse(report.generatedAt) <= REPORT_MAX_AGE_MS)) return { known: false, failing: [] };
  const failing = (report.findings || []).filter(f => f.sport === sport && f.status === 'fail');
  return { known: true, failing: failing.map(f => f.summary) };
}

// What to tell the member when the board request fails.
export function loadProblem(error, { page, sportName }) {
  const back = `/account.html?redirect=${encodeURIComponent(page)}`;
  if (error?.status === 401) return { kind: 'warn', title: 'Sign in to see today’s board', text: ` ${sportName} boards are for members.`, link: { href: back, label: 'Sign in or create a free account' } };
  if (error?.status === 403) return { kind: 'warn', title: 'Members only', text: ' Choose a plan to unlock every sport’s daily board.', link: { href: back, label: 'See plans' } };
  if (error?.code === 'current_data_unavailable') return { kind: 'warn', title: 'Today’s board is being refreshed', text: ' The latest data couldn’t be verified as current, so nothing is shown rather than old numbers. This usually clears within the hour.' };
  return { kind: 'bad', title: 'Today’s board couldn’t be loaded', text: ' It may still be refreshing. Try again in a minute.' };
}

// ------------------------------------------------------------- browser only

export const $ = id => document.getElementById(id);

export const el = (tag, attrs = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value; else node.setAttribute(key, value === true ? '' : value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
};

export function setNotice(notice) {
  const box = $('pageNotice');
  if (!notice) { box.hidden = true; box.replaceChildren(); return; }
  box.className = `tsl-notice tsl-notice--${notice.kind}`;
  box.replaceChildren(el('div', {}, [el('strong', { text: notice.title }), notice.text, notice.link ? el('p', { class: 'tsl-mt-1' }, el('a', { href: notice.link.href, text: notice.link.label })) : null]));
  box.hidden = false;
}

export async function getJson(file) {
  const response = await fetch(`/data/${file}?t=${Date.now()}`, { cache: 'no-store' });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) { const error = new Error(body.error || `HTTP ${response.status}`); error.status = response.status; error.code = body.error; throw error; }
  return body;
}

// Header: date, "Updated N min ago", accuracy-check badge. Returns the notice
// to show (out of date, under review) or null.
export function paintHeader(board, report, { now, current, sport, hiddenWhenStale }) {
  const minutes = minutesOld(board, now);
  $('updatedBadge').textContent = `Updated ${minutes} min ago`;
  $('updatedBadge').className = `tsl-badge tsl-dot ${current ? 'tsl-badge--good' : 'tsl-badge--warn'}`;
  $('pageDate').textContent = new Date(`${board.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  const review = reviewState(report, now, sport);
  $('checksBadge').hidden = !review.known;
  $('checksBadge').textContent = review.failing.length ? 'Under review' : 'All checks passing';
  $('checksBadge').className = `tsl-badge ${review.failing.length ? 'tsl-badge--warn' : ''}`.trim();
  if (!current) return { kind: 'warn', title: 'This board is out of date', text: ` It was last updated ${minutes} minutes ago. ${hiddenWhenStale} are hidden until it refreshes.` };
  if (review.failing.length) return { kind: 'warn', title: 'Under review', text: ` Today's board didn't pass every accuracy check (${review.failing.join(' ')}) It's shown so you can see it, but double-check before relying on it.` };
  return null;
}
