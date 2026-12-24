// "Get the app" card: install to the home screen, and turn on the daily
// free-picks alert for this device. Push needs the site installed on iPhone
// (iOS 16.4+); Android and desktop browsers can alert straight from the site.
import { $ } from './board.js';

export const isStandalone = (win = window) => Boolean(win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone);
export const isIOS = (nav = navigator) => /iPhone|iPad|iPod/.test(nav.userAgent || '') || (nav.platform === 'MacIntel' && nav.maxTouchPoints > 1);
export const pushSupported = (win = window) => 'serviceWorker' in win.navigator && 'PushManager' in win && 'Notification' in win;

export function keyBytes(base64url) {
  const raw = atob(base64url.replace(/-/g, '+').replace(/_/g, '/') + '='.repeat((4 - (base64url.length % 4)) % 4));
  return Uint8Array.from(raw, ch => ch.charCodeAt(0));
}

// What the card should offer on this device.
export function appCardState({ standalone, ios, canPrompt, push, vapidKey }) {
  return {
    install: !standalone && canPrompt,
    iosHelp: !standalone && ios,
    alerts: Boolean(vapidKey) && push && (!ios || standalone),
    alertsNeedInstall: Boolean(vapidKey) && ios && !standalone
  };
}

const say = (text, kind = '') => { const m = $('alertsMessage'); m.textContent = text; m.className = `tsl-msg tsl-mt-1${kind ? ` tsl-msg--${kind}` : ''}`; };

export async function initAppCard(vapidKey) {
  const card = $('appCard');
  if (!card || card.dataset.ready) return;
  card.dataset.ready = '1';
  const paint = () => {
    const state = appCardState({ standalone: isStandalone(), ios: isIOS(), canPrompt: Boolean(window.__tslInstallPrompt), push: pushSupported(), vapidKey });
    $('installButton').hidden = !state.install;
    $('installHelp').hidden = !(state.iosHelp || state.alertsNeedInstall);
    $('installHelp').textContent = 'On iPhone: tap the Share button, then "Add to Home Screen". Open it from your home screen to turn on alerts.';
    $('alertsRow').hidden = !state.alerts;
    card.hidden = !(state.install || state.iosHelp || state.alerts);
    return state;
  };
  const state = paint();
  window.addEventListener('tsl-install-ready', paint);
  $('installButton').addEventListener('click', async () => {
    const prompt = window.__tslInstallPrompt;
    if (!prompt) return;
    window.__tslInstallPrompt = null;
    await prompt.prompt();
    paint();
  });
  if (!state.alerts) return;
  const box = $('alertsOptIn');
  const registration = await navigator.serviceWorker.ready;
  box.checked = Boolean(await registration.pushManager.getSubscription()) && Notification.permission === 'granted';
  box.addEventListener('change', async () => {
    box.disabled = true;
    try {
      if (box.checked) {
        if (await Notification.requestPermission() !== 'granted') { box.checked = false; say('Alerts are blocked for this site. You can allow them in your browser or phone settings.', 'error'); return; }
        const subscription = await registration.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: keyBytes(vapidKey) });
        await window.TSLAccount.setPushSubscription(subscription.toJSON());
        say("You're set. This device gets an alert when today's free picks are up.", 'good');
      } else {
        const subscription = await registration.pushManager.getSubscription();
        if (subscription) { await window.TSLAccount.setPushSubscription(subscription.toJSON(), { remove: true }); await subscription.unsubscribe(); }
        say('Alerts are off on this device.', 'good');
      }
    } catch {
      box.checked = !box.checked;
      say("That didn't work. Please try again.", 'error');
    } finally { box.disabled = false; }
  });
}
