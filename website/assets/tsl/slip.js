// Slip builder page: browse today's legs (/api/slip-legs), tap a side to add
// it, and see the chance the whole slip hits (lib/slip.mjs). The slip lives in
// this tab only; nothing is saved or sent anywhere except a share image.
import { $, el, setNotice } from './board.js';
import { share } from './share.js';
import { combine, MAX_LEGS, pctText } from '../../lib/slip.mjs';

const account = () => window.TSLAccount;
let legs = [], slip = [], sport = 'All', query = '', signedIn = false;

async function load() {
  let token = null;
  try { token = await account()?.accessToken?.(); } catch { /* signed out */ }
  const response = await fetch('/api/slip-legs', { headers: { Accept: 'application/json', ...(token ? { Authorization: `Bearer ${token}` } : {}) } });
  if (!response.ok) throw new Error('The slip builder is unavailable right now. Please try again in a minute.');
  return response.json();
}

const inSlip = (leg, side) => slip.some(s => s.id === leg.id && (side === undefined || s.side === side));

function toggle(leg, side) {
  const existing = slip.findIndex(s => s.id === leg.id);
  if (existing >= 0 && slip[existing].side === side.value) slip.splice(existing, 1);
  else if (existing >= 0) slip[existing] = pickOf(leg, side);
  else if (slip.length < MAX_LEGS) slip.push(pickOf(leg, side));
  else return setNotice({ kind: 'warn', title: 'Slip is full. ', text: `${MAX_LEGS} legs is the most it takes.` });
  setNotice(null);
  renderLegs(); renderSlip();
}
const pickOf = (leg, side) => ({ id: leg.id, side: side.value, label: `${leg.title}: ${side.label}`, sport: leg.sport, chance: side.chance, game: leg.game });

function legCard(leg) {
  return el('article', { class: `tsl-card tsl-card--tight${inSlip(leg) ? ' tsl-card--selected' : ''}` }, [
    el('p', { class: 'tsl-label', text: `${leg.sport} · ${leg.startLabel}` }),
    el('h2', { class: 'tsl-h3 tsl-mt-1', text: leg.title }),
    el('p', { class: 'tsl-meta', text: leg.matchup }),
    el('div', { class: 'tsl-row tsl-mt-1' }, leg.sides.map(side => {
      const button = el('button', { class: 'tsl-btn tsl-btn--choice', type: 'button', 'aria-pressed': inSlip(leg, side.value) ? 'true' : 'false', text: `${side.label} · ${pctText(side.chance)}` });
      button.addEventListener('click', () => toggle(leg, side));
      return button;
    }))
  ]);
}

export function filterLegs(all, { sport: s = 'All', query: q = '' } = {}) {
  const needle = q.trim().toLowerCase();
  return all.filter(l => (s === 'All' || l.sport === s) && (!needle || `${l.title} ${l.matchup}`.toLowerCase().includes(needle)));
}

function renderLegs() {
  const shown = filterLegs(legs, { sport, query }).slice(0, 60);
  $('legs').replaceChildren(...(shown.length ? shown.map(legCard)
    : [el('section', { class: 'tsl-card' }, [el('h2', { class: 'tsl-h3', text: legs.length ? 'Nothing matches' : 'No legs right now' }),
      el('p', { class: 'tsl-text tsl-mt-1', text: legs.length ? 'Try another sport or name.' : "Legs show up once today's boards are ready, and drop off when each game starts." })])]));
}

function renderPills() {
  const sports = ['All', ...new Set(legs.map(l => l.sport))];
  $('sportPills').replaceChildren(...sports.map(s => {
    const pill = el('button', { class: 'tsl-pill', type: 'button', 'aria-pressed': s === sport ? 'true' : 'false', text: s });
    pill.addEventListener('click', () => { sport = s; renderPills(); renderLegs(); });
    return pill;
  }));
}

export function slipCard(result, picks) {
  return {
    kind: 'slip', sport: 'Slip', kicker: `${picks.length}-leg slip`, title: `${picks.length}-leg slip`,
    legs: picks.map(p => `${p.label} (${pctText(p.chance)})`), stat: pctText(result.chance), statLabel: 'chance all hit',
    note: `About 1 in ${result.oneIn}. Model chances, legs treated as unrelated.`
  };
}

function renderSlip() {
  const result = combine(slip);
  $('slipEmpty').hidden = slip.length > 0;
  $('slipResult').hidden = slip.length === 0;
  $('slipList').replaceChildren(...slip.map((pick, i) => {
    const remove = el('button', { class: 'tsl-linkbtn', type: 'button', 'aria-label': `Remove ${pick.label}`, text: 'Remove' });
    remove.addEventListener('click', () => { slip.splice(i, 1); renderLegs(); renderSlip(); });
    return el('li', {}, [`${pick.label} · ${pctText(pick.chance)} `, remove]);
  }));
  if (!slip.length) return;
  $('slipChance').textContent = pctText(result.chance);
  $('slipOneIn').textContent = `chance all ${slip.length} hit · about 1 in ${result.oneIn}`;
  $('slipSteps').replaceChildren(...result.steps.map((p, i) => el('li', { text: `${i + 1} leg${i ? 's' : ''}: ${pctText(p)}` })));
  $('sameGame').hidden = !result.sameGame;
  const shareBtn = el('button', { class: 'tsl-btn tsl-btn--primary', type: 'button', text: 'Share this slip' });
  shareBtn.addEventListener('click', async () => {
    shareBtn.disabled = true;
    try { const r = await share(slipCard(result, slip)); shareBtn.textContent = r === 'downloaded' ? 'Image saved. Attach it to your post' : 'Shared'; }
    catch { shareBtn.textContent = 'Couldn’t make the image'; }
    setTimeout(() => { shareBtn.textContent = 'Share this slip'; shareBtn.disabled = false; }, 4000);
  });
  const save = signedIn
    ? el('button', { class: 'tsl-btn', type: 'button', text: 'Save to my record' })
    : el('a', { class: 'tsl-btn', href: '/account.html?redirect=/slip.html', text: 'Sign in to save' });
  if (signedIn) save.addEventListener('click', async () => {
    save.disabled = true;
    try {
      const token = await account()?.accessToken?.();
      const response = await fetch('/api/my-slips', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` }, body: JSON.stringify({ legs: slip.map(p => ({ id: p.id, side: p.side })) }) });
      const body = await response.json().catch(() => ({}));
      if (!response.ok) throw new Error(body.error || "That didn't save. Please try again.");
      setNotice({ kind: 'good', title: 'Saved. ', text: "It's graded after the games.", link: { href: '/my-record.html', label: 'See my record' } });
      save.textContent = 'Saved ✓';
    } catch (error) { setNotice({ kind: 'warn', title: 'Not saved. ', text: error.message }); save.disabled = false; }
  });
  const clear = el('button', { class: 'tsl-btn', type: 'button', text: 'Clear' });
  clear.addEventListener('click', () => { slip = []; renderLegs(); renderSlip(); });
  $('slipActions').replaceChildren(shareBtn, save, clear);
}

let loading = null;
// Loads (or reloads, once the account is known: members see every leg).
function start() {
  loading ??= load().then(data => {
    legs = data.legs;
    signedIn = data.signedIn;
    $('skeleton').hidden = true;
    $('memberNote').hidden = data.member;
    const ids = new Set(legs.map(l => l.id));
    slip = slip.filter(p => ids.has(p.id));
    renderPills(); renderLegs(); renderSlip();
  }).catch(error => { $('skeleton').hidden = true; setNotice({ kind: 'warn', title: 'Unavailable. ', text: error.message }); })
    .finally(() => { setTimeout(() => { loading = null; }, 0); });
  return loading;
}

if (typeof window !== 'undefined') {
  $('search')?.addEventListener('input', event => { query = event.target.value; renderLegs(); });
  start();
  window.addEventListener('tsl-account-ready', () => start());
  window.addEventListener('tsl-account-changed', () => start());
}
