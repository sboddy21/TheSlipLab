// Account page: sign in / sign up / password reset, membership and Stripe
// checkout, billing, and account settings. All network work goes through
// window.TSLAccount (assets/account-client.js); this file only drives the page.
const $ = id => document.getElementById(id);
const PLANS = { weekly: 'Weekly ($5/week)', monthly: 'Monthly ($15/month)', annual: 'Annual ($99/year)' };
const params = new URLSearchParams(typeof window === 'undefined' ? '' : window.location.search);
const requestedPlan = Object.hasOwn(PLANS, params.get('plan')) ? params.get('plan') : null;
const checkoutReturn = params.get('checkout');
let recoveryMode = false;
let settingsLoaded = false;
let shownFor = null; // ignore repeat events for the same session

// ---------------------------------------------------------------- helpers

export function say(element, text, kind = '') {
  if (!element) return;
  element.textContent = text || '';
  element.classList.toggle('tsl-msg--error', kind === 'error');
  element.classList.toggle('tsl-msg--good', kind === 'good');
}

function track(name, properties = {}) {
  const safe = Object.fromEntries(Object.entries(properties)
    .filter(([, value]) => ['string', 'number', 'boolean'].includes(typeof value))
    .map(([key, value]) => [key, String(value).slice(0, 80)]));
  if (typeof window.va === 'function') window.va('event', name, safe);
}

async function busy(button, label, work) {
  const original = button.textContent;
  button.disabled = true;
  button.textContent = label;
  try { return await work(); }
  finally { button.disabled = false; button.textContent = original; }
}

// Only same-site member pages; never back to this page or another site.
export function safeRedirect(raw) {
  if (!raw) return '';
  try {
    const target = decodeURIComponent(raw);
    if (!target.startsWith('/') || target.startsWith('//') || target.includes('://')) return '';
    if (target === '/account.html' || target.startsWith('/account.html?')) return '';
    return target;
  } catch { return ''; }
}

export function authErrorMessage(error) {
  const text = String(error?.message || 'Something went wrong. Please try again.');
  if (/invalid login credentials/i.test(text)) return "That email and password don't match an account.";
  if (/email not confirmed/i.test(text)) return 'Confirm your email first. Check spam or junk if the email isn’t in your inbox.';
  if (/user already registered/i.test(text)) return 'There’s already an account for that email. Sign in, or reset the password.';
  if (/rate limit/i.test(text)) return 'Too many emails were requested. Please wait a few minutes and try again.';
  return text;
}

export function passwordProblem(password, confirmation) {
  if (password.length < 8) return 'Use at least 8 characters.';
  if (password !== confirmation) return "The passwords don't match.";
  return '';
}

export function membershipView(status) {
  if (!status.required) return { state: 'active', heading: 'Your membership is active', text: 'Everything is unlocked.' };
  if (status.active) {
    const end = status.currentPeriodEnd ? new Date(status.currentPeriodEnd).toLocaleDateString('en-US', { month: 'long', day: 'numeric', year: 'numeric' }) : '';
    return {
      state: 'active', heading: 'Your membership is active',
      text: status.cancelAtPeriodEnd && end ? `Active through ${end}. It's set to cancel after that.` : 'Every sport and tool is unlocked.'
    };
  }
  return { state: 'free', heading: 'Choose a membership', text: 'Your free account is ready. Pick a plan to unlock every sport’s full daily board, player research and the complete track record.' };
}

export function billingRows(status) {
  const currency = String(status.currency || 'usd').toUpperCase();
  const money = cents => new Intl.NumberFormat('en-US', { style: 'currency', currency }).format(cents / 100);
  const plan = status.plan ? status.plan[0].toUpperCase() + status.plan.slice(1) : 'Active';
  const price = Number.isFinite(status.unitAmount) ? `${money(status.unitAmount)}${status.interval ? ` / ${status.interval}` : ''}` : 'Current price';
  const discount = status.discountPercent ? `${status.discountPercent}% off` : status.discountAmount ? `${money(status.discountAmount)} off` : 'None';
  return [['Plan', plan], ['Price', price], ['Discount', discount]];
}

// ------------------------------------------------------------ signed out

function showAuth(view) {
  const forms = { signin: $('signInForm'), signup: $('signUpForm'), reset: $('resetForm'), 'new-password': $('newPasswordForm') };
  for (const [name, form] of Object.entries(forms)) form.hidden = name !== view;
  $('authTabs').hidden = view === 'reset' || view === 'new-password';
  $('showSignIn').setAttribute('aria-pressed', String(view === 'signin'));
  $('showSignUp').setAttribute('aria-pressed', String(view === 'signup'));
  forms[view].querySelector('input')?.focus({ preventScroll: true });
}

function wireAuth() {
  const message = $('authMessage');
  $('showSignIn').addEventListener('click', () => { showAuth('signin'); say(message, ''); });
  $('showSignUp').addEventListener('click', () => { showAuth('signup'); say(message, ''); });
  $('showReset').addEventListener('click', () => { $('resetEmail').value = $('signInEmail').value.trim(); showAuth('reset'); say(message, ''); });
  $('cancelReset').addEventListener('click', () => { showAuth('signin'); say(message, ''); });

  $('signInForm').addEventListener('submit', event => {
    event.preventDefault();
    const button = event.target.querySelector('[type=submit]');
    busy(button, 'Signing in…', async () => {
      try {
        await window.TSLAccount.signInWithPassword($('signInEmail').value.trim(), $('signInPassword').value);
        track('account_signed_in', { source: 'account' });
        event.target.reset();
        say(message, '');
      } catch (error) { say(message, authErrorMessage(error), 'error'); }
    });
  });

  $('signUpForm').addEventListener('submit', event => {
    event.preventDefault();
    const email = $('signUpEmail').value.trim();
    const problem = passwordProblem($('signUpPassword').value, $('signUpPasswordConfirm').value);
    if (problem) return say(message, problem, 'error');
    busy(event.target.querySelector('[type=submit]'), 'Creating account…', async () => {
      try {
        const data = await window.TSLAccount.signUpWithPassword(email, $('signUpPassword').value, { freePicksEmail: $('signUpFreePicksEmail').checked });
        track('account_created', { confirmation_required: !data.session, plan: requestedPlan || 'none' });
        event.target.reset();
        if (data.session && !requestedPlan && !safeRedirect(params.get('redirect'))) { window.location.replace('/free-picks.html?welcome=1'); return; }
        if (data.session) say(message, 'Account created. You’re signed in.', 'good');
        else {
          showAuth('signin');
          $('signInEmail').value = email;
          say(message, `Account created. Check ${email} for a confirmation link (and your spam folder), then sign in.`, 'good');
        }
      } catch (error) { say(message, authErrorMessage(error), 'error'); }
    });
  });

  $('resetForm').addEventListener('submit', event => {
    event.preventDefault();
    const email = $('resetEmail').value.trim();
    busy(event.target.querySelector('[type=submit]'), 'Sending…', async () => {
      try {
        await window.TSLAccount.requestPasswordReset(email);
        say(message, `If there's an account for ${email}, a reset link is on its way. Check spam or junk too.`, 'good');
      } catch (error) { say(message, authErrorMessage(error), 'error'); }
    });
  });

  $('newPasswordForm').addEventListener('submit', event => {
    event.preventDefault();
    const problem = passwordProblem($('newPassword').value, $('newPasswordConfirm').value);
    if (problem) return say(message, problem, 'error');
    busy(event.target.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        await window.TSLAccount.updatePassword($('newPassword').value);
        recoveryMode = false;
        history.replaceState({}, document.title, '/account.html');
        event.target.reset();
        say(message, 'Password updated.', 'good');
        await showSession(window.TSLAccount.session, { force: true });
      } catch (error) { say(message, authErrorMessage(error), 'error'); }
    });
  });
}

// ------------------------------------------------------------- signed in

async function renderMembership() {
  const badge = $('membershipBadge');
  $('planPicker').hidden = true;
  $('billingDetails').hidden = true;
  $('billingActions').hidden = true;
  say($('membershipStatus'), 'Checking your membership…');
  badge.textContent = '';
  try {
    const status = await window.TSLAccount.subscriptionStatus();
    const view = membershipView(status);
    $('membershipHeading').textContent = view.heading;
    say($('membershipStatus'), view.text);
    badge.textContent = view.state === 'active' ? 'Active' : 'Free account';
    badge.className = `tsl-badge ${view.state === 'active' ? 'tsl-badge--good tsl-dot' : ''}`.trim();
    if (view.state === 'active' && status.required) {
      if (checkoutReturn === 'success' && !sessionStorage.getItem('tsl-checkout-tracked')) {
        track('checkout_completed', { plan: status.plan || 'active', source: 'stripe_return' });
        sessionStorage.setItem('tsl-checkout-tracked', '1');
      }
      const list = $('billingDetails');
      list.replaceChildren(...billingRows(status).map(([term, value]) => {
        const row = document.createElement('div');
        const dt = document.createElement('dt'); dt.textContent = term;
        const dd = document.createElement('dd'); dd.textContent = value;
        row.append(dt, dd);
        return row;
      }));
      list.hidden = false;
      $('billingActions').hidden = false;
    } else if (view.state === 'free') {
      $('planPicker').hidden = false;
      for (const card of document.querySelectorAll('[data-plan-card]')) {
        card.classList.toggle('tsl-card--selected', card.dataset.planCard === (requestedPlan || 'monthly'));
      }
      if (checkoutReturn === 'cancelled') say($('checkoutMessage'), 'Checkout was canceled. Pick a plan whenever you’re ready.');
      if (checkoutReturn === 'success') say($('membershipStatus'), 'Payment received. Your membership can take a minute to show here. Refresh this page shortly.');
      track('pricing_viewed', { source: 'account', selected_plan: requestedPlan || 'monthly' });
    }
  } catch (error) {
    say($('membershipStatus'), error.message || 'Membership status is unavailable right now. Please refresh in a minute.', 'error');
  }
}

function wireMembership() {
  $('planPicker').addEventListener('click', event => {
    const button = event.target.closest('[data-checkout]');
    if (!button) return;
    const plan = button.dataset.checkout;
    const buttons = [...document.querySelectorAll('[data-checkout]')];
    say($('checkoutMessage'), '');
    track('checkout_clicked', { plan, source: 'account' });
    buttons.forEach(other => { other.disabled = true; });
    const original = button.textContent;
    button.textContent = 'Opening checkout…';
    window.TSLAccount.createCheckoutSession(plan).then(checkout => {
      track('checkout_opened', { plan, source: 'account' });
      window.location.href = checkout.url;
    }).catch(error => {
      track('checkout_error', { plan, source: 'account' });
      say($('checkoutMessage'), error.message || 'Checkout is unavailable right now. Please try again.', 'error');
      buttons.forEach(other => { other.disabled = false; });
      button.textContent = original;
    });
  });

  $('manageBilling').addEventListener('click', event => {
    busy(event.target, 'Opening Stripe…', async () => {
      try {
        const portal = await window.TSLAccount.createBillingPortalSession();
        track('billing_portal_opened', { source: 'account' });
        window.location.href = portal.url;
      } catch (error) { say($('billingMessage'), error.message || 'Subscription management is unavailable right now.', 'error'); }
    });
  });
}

function timezoneOptions(selected) {
  const local = Intl.DateTimeFormat().resolvedOptions().timeZone || 'America/New_York';
  const zones = [...new Set([local, selected, 'America/New_York', 'America/Chicago', 'America/Denver', 'America/Los_Angeles', 'America/Phoenix', 'America/Anchorage', 'Pacific/Honolulu', 'UTC'].filter(Boolean))];
  $('timezone').replaceChildren(...zones.map(zone => { const option = document.createElement('option'); option.value = zone; option.textContent = zone.replaceAll('_', ' '); return option; }));
  $('timezone').value = selected || local;
}

async function loadSettings() {
  if (settingsLoaded) return;
  settingsLoaded = true;
  const [profile, preferences] = await Promise.all([
    window.TSLAccount.getProfile().catch(() => ({})),
    window.TSLAccount.getPreferences().catch(() => ({}))
  ]);
  $('displayName').value = profile.display_name || '';
  $('favoriteTeam').value = profile.favorite_team || '';
  timezoneOptions(profile.timezone);
  for (const [id, key] of [['notifyLineups', 'notify_lineups'], ['notifyScratches', 'notify_scratches'], ['notifyModelMoves', 'notify_model_moves'], ['notifyResults', 'notify_results'], ['communicationConsent', 'communication_consent']]) {
    $(id).checked = Boolean(preferences[key]);
  }
  $('emailFrequency').value = preferences.email_frequency || 'off';
  window.TSLAccount.referralSummary().then(summary => {
    $('referralLink').value = summary.code ? `${window.location.origin}/account.html?ref=${encodeURIComponent(summary.code)}` : 'Not available yet';
    const subscribed = summary.referrals.filter(item => item.status === 'subscribed').length;
    $('referralStats').textContent = `${summary.referrals.length} joined · ${subscribed} subscribed · $${subscribed * 5} in credit earned${summary.code ? ` · code ${summary.code}` : ''}`;
  }).catch(error => say($('referralMessage'), error.message, 'error'));
}

function wireSettings() {
  $('profileForm').addEventListener('submit', event => {
    event.preventDefault();
    busy(event.target.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        await window.TSLAccount.saveProfile({ displayName: $('displayName').value, timezone: $('timezone').value, favoriteTeam: $('favoriteTeam').value });
        say($('profileMessage'), 'Profile saved.', 'good');
      } catch (error) { say($('profileMessage'), error.message, 'error'); }
    });
  });
  $('preferencesForm').addEventListener('submit', event => {
    event.preventDefault();
    busy(event.target.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        await window.TSLAccount.savePreferences({
          notifyLineups: $('notifyLineups').checked, notifyScratches: $('notifyScratches').checked,
          notifyModelMoves: $('notifyModelMoves').checked, notifyResults: $('notifyResults').checked,
          emailFrequency: $('emailFrequency').value, communicationConsent: $('communicationConsent').checked
        });
        say($('preferencesMessage'), 'Notifications saved.', 'good');
      } catch (error) { say($('preferencesMessage'), error.message, 'error'); }
    });
  });
  $('changePasswordForm').addEventListener('submit', event => {
    event.preventDefault();
    const problem = passwordProblem($('changePassword').value, $('changePasswordConfirm').value);
    if (problem) return say($('passwordMessage'), problem, 'error');
    busy(event.target.querySelector('[type=submit]'), 'Saving…', async () => {
      try {
        await window.TSLAccount.updatePassword($('changePassword').value);
        event.target.reset();
        say($('passwordMessage'), 'Password changed.', 'good');
      } catch (error) { say($('passwordMessage'), authErrorMessage(error), 'error'); }
    });
  });
  $('signOutOthers').addEventListener('click', event => {
    busy(event.target, 'Signing out…', async () => {
      try { await window.TSLAccount.signOutOtherSessions(); say($('securityMessage'), 'Signed out of every other device.', 'good'); }
      catch (error) { say($('securityMessage'), error.message, 'error'); }
    });
  });
  $('signOut').addEventListener('click', event => {
    busy(event.target, 'Signing out…', async () => {
      try { await window.TSLAccount.signOut(); } catch (error) { say($('securityMessage'), error.message, 'error'); }
    });
  });
  $('copyReferral').addEventListener('click', async () => {
    try { await navigator.clipboard.writeText($('referralLink').value); say($('referralMessage'), 'Link copied.', 'good'); }
    catch { $('referralLink').select(); say($('referralMessage'), 'Link selected. Copy it from the box.'); }
  });
  $('supportForm').addEventListener('submit', event => {
    event.preventDefault();
    busy(event.target.querySelector('[type=submit]'), 'Sending…', async () => {
      try {
        const result = await window.TSLAccount.sendSupportRequest($('supportCategory').value, $('supportText').value.trim());
        event.target.reset();
        say($('supportMessage'), `Message #${result.id} sent. We'll reply to your account email.`, 'good');
      } catch (error) { say($('supportMessage'), error.message, 'error'); }
    });
  });
  $('exportData').addEventListener('click', event => {
    busy(event.target, 'Preparing…', async () => {
      try {
        const data = await window.TSLAccount.exportAccountData();
        const url = URL.createObjectURL(new Blob([JSON.stringify(data, null, 2)], { type: 'application/json' }));
        const link = Object.assign(document.createElement('a'), { href: url, download: `slip-lab-account-${new Date().toISOString().slice(0, 10)}.json` });
        link.click();
        URL.revokeObjectURL(url);
        say($('privacyMessage'), 'Your data was downloaded.', 'good');
      } catch (error) { say($('privacyMessage'), error.message, 'error'); }
    });
  });
  $('deleteForm').addEventListener('submit', event => {
    event.preventDefault();
    if ($('deleteConfirmation').value !== 'DELETE') return say($('privacyMessage'), 'Type DELETE in capitals to confirm.', 'error');
    if (!window.confirm('Send a request to delete your account?')) return;
    busy(event.target.querySelector('[type=submit]'), 'Sending…', async () => {
      try {
        const result = await window.TSLAccount.deleteAccount('DELETE');
        $('deleteConfirmation').value = '';
        say($('privacyMessage'), `Deletion request #${result.id} received. Your account stays open while it's processed.`, 'good');
      } catch (error) { say($('privacyMessage'), error.message, 'error'); }
    });
  });
}

// ------------------------------------------------------------------ flow

async function showSession(session, { force = false } = {}) {
  const key = `${session?.user?.id || 'signed-out'}:${recoveryMode}`;
  if (key === shownFor && !force) return;
  shownFor = key;
  const signedIn = Boolean(session?.user);
  const state = $('accountState');
  state.textContent = recoveryMode ? 'Password reset' : signedIn ? 'Signed in' : 'Signed out';
  state.className = `tsl-badge ${signedIn && !recoveryMode ? 'tsl-badge--good tsl-dot' : ''}`.trim();
  $('signedOutView').hidden = signedIn && !recoveryMode;
  $('signedInView').hidden = !signedIn || recoveryMode;
  if (recoveryMode) { showAuth('new-password'); return; }
  if (!signedIn) return;
  const target = safeRedirect(params.get('redirect'));
  if (target && !checkoutReturn) { window.location.replace(target); return; }
  $('accountEmail').textContent = session.user.email || '';
  await renderMembership();
  loadSettings();
}

function start() {
  if (requestedPlan) {
    $('planIntent').textContent = `${PLANS[requestedPlan]} selected. Create an account or sign in to continue to checkout.`;
    $('planIntent').hidden = false;
  }
  showAuth(params.get('mode') === 'signup' || requestedPlan ? 'signup' : 'signin');
  if (safeRedirect(params.get('redirect'))) say($('authMessage'), 'Sign in or create an account to open that member page.');
  wireAuth(); wireMembership(); wireSettings();
  window.addEventListener('tsl-account-ready', event => showSession(event.detail.session));
  window.addEventListener('tsl-account-changed', event => showSession(event.detail.session));
  window.addEventListener('tsl-account-recovery', event => { recoveryMode = true; showSession(event.detail.session); });
  window.addEventListener('tsl-account-error', event => {
    $('accountState').textContent = 'Unavailable';
    const error = $('accountServiceError');
    error.textContent = `Accounts are unavailable right now: ${event.detail.message}. Please refresh in a minute.`;
    error.hidden = false;
  });
  // account-client may have finished before this script ran.
  window.TSLAccount?.ready?.then(() => showSession(window.TSLAccount.session));
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'account') start();
