// Free picks: one pick per sport for signed-in accounts (data: /api/free-picks,
// built by website/lib/free-picks.mjs) and the daily-email opt-in, saved in
// member_preferences like the account page's email settings.
import { $, el, setNotice } from './board.js';
import { shareButton } from './share.js';
import { initAppCard } from './app.js';
import { startLive } from './live.js';

const account = () => window.TSLAccount;

function card(p, subscribed) {
  return el('article', { class: 'tsl-card' }, [
    el('p', { class: 'tsl-label', text: `${p.sport} · ${p.startLabel}${p.started ? ' · under way' : ''}` }),
    el('h2', { class: 'tsl-h3 tsl-mt-1', text: p.headline }),
    el('p', { class: 'tsl-meta', text: p.matchup }),
    el('p', { class: 'tsl-stat__value tsl-stat__value--md tsl-mt-2', text: p.stat }),
    el('p', { class: 'tsl-fine', text: p.statLabel }),
    p.detail ? el('p', { class: 'tsl-text tsl-mt-1', text: p.detail }) : null,
    p.id ? el('div', { class: 'tsl-mt-1', 'data-live-id': p.id, 'data-live-side': p.track?.side || null, hidden: true }) : null,
    el('div', { class: 'tsl-row tsl-row--between tsl-mt-1' }, [
      el('a', { class: 'tsl-fine', href: subscribed ? p.page : '/account.html?plan=weekly', text: subscribed ? `Open the ${p.sport} board` : `See the full ${p.sport} board` }),
      shareButton({ kind: 'pick', sport: p.sport, kicker: `${p.sport} · ${p.startLabel}`, title: p.headline, subtitle: p.matchup, stat: p.stat, statLabel: p.statLabel.toLowerCase(), note: p.detail })
    ])
  ]);
}

export function optedIn(preferences, user) {
  if (preferences && Object.keys(preferences).length) return preferences.communication_consent === true && preferences.email_frequency !== 'off';
  return user?.user_metadata?.free_picks_email === true;
}

// Asks the server for the one-time welcome email. It checks everything itself
// (confirmed, opted in, not sent before), so calling it twice is harmless.
async function requestWelcome() {
  try {
    const token = await account().accessToken();
    if (token) await fetch('/api/welcome-email', { method: 'POST', headers: { Authorization: `Bearer ${token}` } });
  } catch { /* the daily job catches anyone missed */ }
}

async function loadPicks() {
  const token = await account().accessToken();
  const response = await fetch('/api/free-picks', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
  if (!response.ok) throw new Error('Free picks are unavailable right now. Please try again in a minute.');
  return response.json();
}

function render(data) {
  $('skeleton').hidden = true;
  $('dateLabel').textContent = new Date(`${data.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  $('statusBadge').textContent = data.picks.length ? `${data.picks.length} free pick${data.picks.length === 1 ? '' : 's'} today` : 'No picks left today';
  $('picks').replaceChildren(...(data.picks.length
    ? data.picks.map(p => card(p, data.subscribed))
    : [el('section', { class: 'tsl-card' }, [el('h2', { class: 'tsl-h3', text: "Today's games have started" }), el('p', { class: 'tsl-text tsl-mt-1', text: 'New free picks go up every morning. Turn on the email and they come to you.' })])]));
  startLive();
  $('upgradeCard').hidden = data.subscribed;
  initAppCard(data.vapidPublicKey || null).catch(() => {});
  $('recordCard').hidden = !data.record.length;
  $('recordList').replaceChildren(...data.record.flatMap(r => [el('dt', { text: r.sport }), el('dd', { text: `${r.value} ${r.label}` })]));
}

// The top-of-page email prompt (Dec 31 2026: nobody had ticked the signup box
// or the sidebar one). Shown to accounts under a week old that haven't opted in.
// One button; the person chooses, nothing is on by default.
export function showEmailPrompt({ preferences, user, now = Date.now(), welcome = false }) {
  if (optedIn(preferences, user)) return false;
  const created = Date.parse(user?.created_at || '');
  return welcome || (Number.isFinite(created) && now - created <= 7 * 86400000);
}

async function wireEmail(session) {
  const box = $('emailOptIn'), message = $('emailMessage');
  const prompt = $('emailPrompt'), promptButton = $('emailPromptButton'), promptMessage = $('emailPromptMessage');
  let prefs = {};
  try { prefs = await account().getPreferences(); } catch { /* shown as off */ }
  box.checked = optedIn(prefs, session.user);
  prompt.hidden = !showEmailPrompt({ preferences: prefs, user: session.user, welcome: new URLSearchParams(location.search).has('welcome') });
  const save = async on => {
    prefs = await account().savePreferences({
      notifyLineups: prefs.notify_lineups ?? true, notifyScratches: prefs.notify_scratches ?? true,
      notifyModelMoves: prefs.notify_model_moves ?? true, notifyResults: prefs.notify_results ?? true,
      emailFrequency: on ? 'daily' : 'off', communicationConsent: on
    });
    if (on) requestWelcome();
  };
  box.addEventListener('change', async () => {
    box.disabled = true;
    try {
      await save(box.checked);
      if (box.checked) prompt.hidden = true;
      message.textContent = box.checked ? "You're in. The free picks arrive every afternoon." : 'Done. No more free-picks emails.';
      message.className = 'tsl-msg tsl-msg--good tsl-mt-1';
    } catch {
      box.checked = !box.checked;
      message.textContent = "That didn't save. Please try again.";
      message.className = 'tsl-msg tsl-msg--error tsl-mt-1';
    } finally { box.disabled = false; }
  });
  promptButton.addEventListener('click', async () => {
    promptButton.disabled = true;
    try {
      await save(true);
      box.checked = true;
      promptButton.hidden = true;
      promptMessage.textContent = "You're in. The free picks arrive every afternoon. Turn it off anytime in the email card.";
      promptMessage.className = 'tsl-msg tsl-msg--good tsl-mt-1';
    } catch {
      promptMessage.textContent = "That didn't save. Please try again.";
      promptMessage.className = 'tsl-msg tsl-msg--error tsl-mt-1';
      promptButton.disabled = false;
    }
  });
}

let shownFor = null;
async function show(session) {
  const key = session?.user?.id || 'out';
  if (key === shownFor) return;
  shownFor = key;
  $('signedOut').hidden = Boolean(session?.user);
  $('signedIn').hidden = !session?.user;
  if (!session?.user) { $('statusBadge').textContent = 'Free with an account'; return; }
  if (new URLSearchParams(location.search).has('welcome')) $('welcome').textContent = "Welcome to The Slip Lab. Here are today's free picks: the strongest pick in each sport, straight from the member boards.";
  if (new URLSearchParams(location.search).has('welcome')) requestWelcome();
  wireEmail(session);
  try { render(await loadPicks()); }
  catch (error) { $('skeleton').hidden = true; setNotice({ kind: 'warn', title: 'Free picks unavailable. ', text: error.message }); }
}

if (typeof window !== 'undefined') {
  window.addEventListener('tsl-account-ready', event => show(event.detail.session));
  window.addEventListener('tsl-account-changed', event => show(event.detail.session));
  window.addEventListener('tsl-account-error', () => setNotice({ kind: 'warn', title: 'Accounts are unavailable. ', text: 'Please refresh in a minute.' }));
  window.TSLAccount?.ready?.then(() => show(window.TSLAccount.session));
}
