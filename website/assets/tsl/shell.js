// Shared page chrome for the rebuilt site: one definition of the top bar,
// sidebar and footer, so every page and every sport matches.
//
//   <tsl-topbar active="pricing"></tsl-topbar>   public pages
//   <tsl-sidebar active="ncaam"></tsl-sidebar>   member pages
//   <tsl-footer></tsl-footer>
//   <tsl-sponsor></tsl-sponsor>                  featured sponsor card
//   <span class="tsl-ring" data-p="85">…</span>  probability ring fill
//   <span class="tsl-badge" data-season-sport="nba"></span>  in/offseason
//
// Load as a module in <head>: <script type="module" src="/assets/tsl/shell.js"></script>
import { isSportInSeason } from '../../lib/sport-seasons.mjs';

// Order and labels used everywhere. Out-of-season sports drop out of the
// sidebar automatically (website/lib/sport-seasons.mjs decides).
export const SPORTS = [
  { id: 'nba', label: 'NBA', href: '/nba.html' },
  { id: 'nhl', label: 'NHL', href: '/nhl.html' },
  { id: 'nfl', label: 'NFL', href: '/nfl.html' },
  { id: 'ncaam', label: 'College basketball', href: '/ncaam.html' },
  { id: 'mlb', label: 'MLB', href: '/mlb.html' },
  { id: 'wnba', label: 'WNBA', href: '/wnba.html' },
  { id: 'cfb', label: 'College football', href: '/cfb.html' },
  { id: 'golf', label: 'Golf', href: '/golf.html', note: 'New' },
  { id: 'soccer', label: 'Soccer', href: '/soccer.html', note: 'New' },
  { id: 'tennis', label: 'Tennis', href: '/tennis.html', note: 'New' }
];

const PUBLIC_LINKS = [
  { id: 'sports', label: 'Sports', href: '/#sports' },
  { id: 'free', label: 'Free picks', href: '/free-picks.html' },
  { id: 'pickem', label: 'Beat the Model', href: '/pickem.html' },
  { id: 'results', label: 'Track record', href: '/results.html' },
  // How it works lives in the footer, to keep the top bar on one line.
  { id: 'pricing', label: 'Pricing', href: '/#pricing' }
];

const MEMBER_LINKS = [
  { id: 'free', label: 'Free picks', href: '/free-picks.html' },
  { id: 'pickem', label: 'Beat the Model', href: '/pickem.html' },
  { id: 'slip', label: 'Slip builder', href: '/slip.html' },
  { id: 'record', label: 'My record', href: '/my-record.html' },
  { id: 'results', label: 'Track record', href: '/results.html' },
  { id: 'account', label: 'My account', href: '/account.html' }
];

const el = (tag, attrs = {}, children = []) => {
  const node = document.createElement(tag);
  for (const [key, value] of Object.entries(attrs)) {
    if (value === undefined || value === null || value === false) continue;
    if (key === 'text') node.textContent = value; else node.setAttribute(key, value);
  }
  for (const child of [].concat(children)) if (child) node.append(child);
  return node;
};

const brand = () => el('a', { class: 'tsl-brand', href: '/' }, [
  el('span', { class: 'tsl-brand__mark', 'aria-hidden': 'true', text: 'SL' }), 'The Slip Lab'
]);

const navLink = (link, active) => el('a', {
  class: 'tsl-navlink', href: link.href, 'aria-current': link.id === active ? 'page' : null
}, [link.label, link.note ? el('span', { class: 'tsl-navlink__note', text: link.note }) : null]);

export function sportsForNav(now = new Date()) {
  return SPORTS.map(sport => ({ ...sport, inSeason: isSportInSeason(sport.id, now) }));
}

// The community server: the same picks and recaps as X, plus chat. Its button
// sits in the top bar and the sidebar, so it's on screen on every page.
export const DISCORD_INVITE = 'https://discord.gg/kyQcRMq9AZ';
export const X_PROFILE = 'https://x.com/TheSlip_Lab';
// Phones show the short label ("Discord") so it fits beside the other buttons.
const discordButton = (extra = '') => el('a', {
  class: `tsl-btn tsl-btn--discord${extra ? ` ${extra}` : ''}`, href: DISCORD_INVITE, rel: 'noopener', target: '_blank', 'aria-label': 'Join the Discord'
}, [el('span', { class: 'tsl-wide-only', text: 'Join the Discord' }), el('span', { class: 'tsl-narrow-only', text: 'Discord' })]);

// "Get the app" in every menu. Opens the install sheet (below); hidden when
// the site is already running as the installed app.
const appLink = () => {
  if (isInstalledApp()) return null;
  const link = el('button', { class: 'tsl-navlink tsl-navlink--button', type: 'button', text: 'Get the app' });
  link.addEventListener('click', () => openAppSheet({ manual: true }));
  return link;
};

class TslTopbar extends HTMLElement {
  connectedCallback() {
    if (this.dataset.ready) return;
    this.dataset.ready = '1';
    const active = this.getAttribute('active');
    this.replaceChildren(el('header', { class: 'tsl-topbar' }, [
      brand(),
      el('nav', { class: 'tsl-topbar__nav', 'aria-label': 'Main' }, [...PUBLIC_LINKS.map(link => navLink(link, active)), appLink()]),
      el('div', { class: 'tsl-topbar__actions' }, [
        discordButton(),
        el('a', { class: 'tsl-btn', href: '/account.html', text: 'Sign in', 'data-tsl-account-link': '' }),
        el('a', { class: 'tsl-btn tsl-btn--primary', href: '/account.html?mode=signup', text: 'Start free', 'data-tsl-signed-out-only': '' })
      ])
    ]));
  }
}

class TslSidebar extends HTMLElement {
  connectedCallback() {
    if (this.dataset.ready) return;
    this.dataset.ready = '1';
    const active = this.getAttribute('active');
    const sports = sportsForNav().filter(sport => sport.inSeason || sport.id === active)
      .map(sport => ({ ...sport, note: sport.inSeason ? sport.note || null : 'Offseason' }));
    this.replaceChildren(el('nav', { class: 'tsl-sidebar', 'aria-label': 'Main' }, [
      brand(),
      el('div', { class: 'tsl-sidebar__group tsl-label', text: 'Sports' }),
      ...sports.map(sport => navLink(sport, active)),
      el('div', { class: 'tsl-sidebar__group tsl-label', text: 'You' }),
      ...MEMBER_LINKS.map(link => navLink(link, active)),
      appLink(),
      el('div', { class: 'tsl-sidebar__group tsl-label', text: 'Community' }),
      el('p', { class: 'tsl-sidebar__note', text: 'Picks, lines and graded recaps all day, plus chat.' }),
      discordButton('tsl-sidebar__cta')
    ]));
  }
}


class TslFooter extends HTMLElement {
  connectedCallback() {
    if (this.dataset.ready) return;
    this.dataset.ready = '1';
    this.replaceChildren(el('footer', { class: 'tsl-footer' }, [
      el('span', { text: `© ${new Date().getFullYear()} The Slip Lab. Research and analytics only. Not a sportsbook; we don't take bets. 21+. Gambling problem? Call or text 1-800-MY-RESET.` }),
      el('span', { class: 'tsl-footer__links' }, [
        el('a', { href: X_PROFILE, rel: 'noopener', target: '_blank', text: 'X @TheSlip_Lab' }),
        el('a', { href: DISCORD_INVITE, rel: 'noopener', target: '_blank', text: 'Discord' }),
        el('a', { href: '/how-to-use.html', text: 'How to use' }),
        el('a', { href: '/disclaimer.html', text: 'Disclaimer' }),
        el('a', { href: '/terms.html', text: 'Terms' }),
        el('a', { href: '/privacy.html', text: 'Privacy' }),
        el('a', { href: '/account.html', text: 'My account' })
      ])
    ]));
  }
}

// The featured sponsor, in one place. Shown as a card, never a pop-up.
class TslSponsor extends HTMLElement {
  connectedCallback() {
    if (this.dataset.ready) return;
    this.dataset.ready = '1';
    this.replaceChildren(el('aside', { class: 'tsl-card tsl-sponsor', 'aria-label': 'Featured sponsor' }, [
      el('img', { class: 'tsl-sponsor__image', src: '/assets/tsl/grip-wipes-360.webp', alt: 'A pack of Grip Wipes golf grip cleaners', width: '124', height: '180', loading: 'lazy' }),
      el('div', { class: 'tsl-stack' }, [
        el('span', { class: 'tsl-label', text: 'Featured sponsor' }),
        el('h2', { class: 'tsl-h3', text: 'Grip Wipes: your grips suck. Fix them.' }),
        el('p', { class: 'tsl-text', text: 'Bag-ready golf grip cleaners that deep-clean, restore tack and dry fast. No sprays, no towels.' }),
        el('div', { class: 'tsl-row' }, [
          el('a', { class: 'tsl-btn tsl-btn--primary', href: 'https://www.instagram.com/gripwipes/', rel: 'noopener', target: '_blank', text: 'DM “GRIP” to order' }),
          el('a', { class: 'tsl-btn', href: '/sponsor.html', text: 'About Grip Wipes' })
        ])
      ])
    ]));
  }
}

// Sport tiles and badges marked data-season-sport show live in/offseason status.
export function paintSeasons(root = document, now = new Date()) {
  for (const node of root.querySelectorAll('[data-season-sport]')) {
    const live = isSportInSeason(node.dataset.seasonSport, now);
    const badge = node.matches('.tsl-badge') ? node : node.querySelector('.tsl-badge');
    if (!badge) continue;
    badge.textContent = live ? 'In season' : 'Offseason';
    badge.classList.toggle('tsl-badge--good', live);
    badge.classList.toggle('tsl-dot', live);
  }
}

// Vercel Web Analytics queue plus the plan-selection event the old pages sent.
window.va = window.va || function () { (window.vaq = window.vaq || []).push(arguments); };
document.addEventListener('click', event => {
  const planLink = event.target.closest?.('[data-pricing-plan]');
  if (planLink) window.va('event', 'plan_selected', { plan: planLink.dataset.pricingPlan, source: document.body.dataset.page || 'site' });
});

// Probability rings read data-p (0-100); pages never write inline styles.
export function paintRings(root = document) {
  for (const ring of root.querySelectorAll('.tsl-ring[data-p]')) {
    const p = Math.max(0, Math.min(100, Number(ring.dataset.p)));
    if (Number.isFinite(p)) ring.style.setProperty('--p', String(p));
  }
}

customElements.define('tsl-topbar', TslTopbar);
customElements.define('tsl-sidebar', TslSidebar);
customElements.define('tsl-footer', TslFooter);
customElements.define('tsl-sponsor', TslSponsor);
const paint = () => { paintRings(); paintSeasons(); };
if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', paint);
else paint();
// Signed-in visitors don't need a sign-up button (account-client sends these events).
for (const type of ['tsl-account-ready', 'tsl-account-changed']) {
  window.addEventListener(type, event => {
    for (const node of document.querySelectorAll('[data-tsl-signed-out-only]')) node.hidden = Boolean(event.detail?.session?.user);
  });
}
// Tabs left open across a season boundary (or a sleeping laptop) stay correct.
setInterval(() => paintSeasons(), 60_000);
document.addEventListener('visibilitychange', () => { if (!document.hidden) paintSeasons(); });

// Installable app: register the service worker (alerts only, no caching) and
// keep Chrome/Android's install prompt for the "Get the app" card (app.js).
if (typeof window !== 'undefined' && 'serviceWorker' in navigator && window.isSecureContext) {
  window.addEventListener('load', () => navigator.serviceWorker.register('/sw.js').catch(() => {}));
}
if (typeof window !== 'undefined') {
  window.addEventListener('beforeinstallprompt', event => { event.preventDefault(); window.__tslInstallPrompt = event; window.dispatchEvent(new Event('tsl-install-ready')); });
}

// ── Install sheet ────────────────────────────────────────────────────────────
// A small panel at the bottom of the screen offering the app. It opens by
// itself once on phones and tablets (a few seconds after the page loads, never
// on the account or admin pages), and any time from "Get the app" in the menu.
// "Not now" hides the automatic one for two weeks. Never shown inside the app.
const SHEET_SNOOZE_KEY = 'tsl_app_sheet_snoozed_until';
const SHEET_SNOOZE_MS = 14 * 86400e3;
export function isInstalledApp(win = (typeof window !== 'undefined' ? window : null)) {
  return Boolean(win && (win.matchMedia?.('(display-mode: standalone)').matches || win.navigator?.standalone));
}
const onIOS = () => /iPhone|iPad|iPod/.test(navigator.userAgent || '') || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
const onPhone = () => Boolean(window.matchMedia?.('(pointer: coarse)').matches) && Math.min(screen.width, screen.height) < 900;
const snoozed = () => { try { return Number(localStorage.getItem(SHEET_SNOOZE_KEY) || 0) > Date.now(); } catch { return false; } };
const snooze = () => { try { localStorage.setItem(SHEET_SNOOZE_KEY, String(Date.now() + SHEET_SNOOZE_MS)); } catch { /* private mode */ } };

// What the sheet says on this device.
export function sheetContent({ ios, canPrompt, phone }) {
  if (canPrompt) return { mode: 'install', text: 'Put The Slip Lab on your home screen. It opens like an app, and can alert you when the free picks are up.' };
  if (ios) return { mode: 'ios', text: 'Put The Slip Lab on your home screen. It opens like an app, and can alert you when the free picks are up.', steps: ['Tap the Share button in Safari (the square with an arrow). On newer iPhones it\'s inside the ••• menu.', 'Scroll down and tap "Add to Home Screen", then "Add".', 'Open it from your home screen, then turn on alerts on the Free picks page.'] };
  if (phone) return { mode: 'other', text: 'Open your browser menu and choose "Add to Home screen" or "Install app". It opens like an app, and can alert you when the free picks are up.' };
  return { mode: 'desktop', text: 'The app is made for your phone. Open thesliplab.com on your phone and tap "Get the app" in the menu. On a computer, Chrome and Edge show an install icon in the address bar.' };
}

let sheet = null;
export function openAppSheet({ manual = false } = {}) {
  if (isInstalledApp() || (sheet && !sheet.hidden)) return;
  const content = sheetContent({ ios: onIOS(), canPrompt: Boolean(window.__tslInstallPrompt), phone: onPhone() });
  sheet?.remove();
  const close = el('button', { class: 'tsl-btn', type: 'button', text: content.mode === 'install' ? 'Not now' : 'Got it' });
  const actions = [];
  if (content.mode === 'install') {
    const install = el('button', { class: 'tsl-btn tsl-btn--primary', type: 'button', text: 'Install the app' });
    install.addEventListener('click', async () => {
      const prompt = window.__tslInstallPrompt;
      window.__tslInstallPrompt = null;
      sheet.hidden = true;
      if (prompt) { await prompt.prompt(); snooze(); }
    });
    actions.push(install);
  }
  actions.push(close);
  sheet = el('aside', { class: 'tsl-sheet', role: 'dialog', 'aria-labelledby': 'tslSheetTitle' }, [
    el('div', { class: 'tsl-sheet__head' }, [
      el('span', { class: 'tsl-brand__mark', 'aria-hidden': 'true', text: 'SL' }),
      el('h2', { class: 'tsl-h3', id: 'tslSheetTitle', text: 'Get The Slip Lab app' })
    ]),
    el('p', { class: 'tsl-text', text: content.text }),
    content.steps ? el('ol', { class: 'tsl-sheet__steps' }, content.steps.map(step => el('li', { text: step }))) : null,
    el('div', { class: 'tsl-row' }, actions)
  ]);
  close.addEventListener('click', () => { sheet.hidden = true; if (!manual) snooze(); });
  document.body.append(sheet);
  if (manual) close.focus({ preventScroll: true });
}

if (typeof window !== 'undefined' && typeof document !== 'undefined') {
  const page = document.body?.dataset?.page || '';
  const autoOpen = () => {
    if (isInstalledApp() || snoozed() || !onPhone() || ['account', 'admin'].includes(page)) return;
    openAppSheet();
  };
  window.addEventListener('load', () => setTimeout(autoOpen, 4000));
}
