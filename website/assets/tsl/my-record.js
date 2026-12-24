// My record page: your saved slips and totals from /api/my-slips.
import { $, el, setNotice } from './board.js';
import { pctText } from '../../lib/slip.mjs';
import { newBadgeNotice, renderProgress } from './badges.js';

const account = () => window.TSLAccount;
const MARK = { hit: '✓', miss: '✗', void: '–' };
const RESULT = { hit: ['tsl-badge--good', 'Hit'], miss: ['tsl-badge--bad', 'Missed'], void: ['', "Didn't count"] };

const tile = (label, value) => el('div', { class: 'tsl-tile' }, [el('p', { class: 'tsl-tile__label', text: label }), el('p', { class: 'tsl-tile__value', text: value })]);

export function tiles(s) {
  return [
    ['Slips saved', String(s.slips)],
    ['Slips hit', s.graded ? `${s.hits} of ${s.graded}` : '—'],
    ['Model expected', s.graded ? `${s.expected}` : '—'],
    ['Legs hit', s.legs ? `${s.legHits} of ${s.legs}` : '—'],
    ['Legs expected', s.legs ? `${s.legExpected}` : '—'],
    ['Waiting', String(s.pending)]
  ];
}

function slipCard(slip) {
  const [cls, text] = RESULT[slip.result] || ['', 'Waiting on games'];
  const date = new Date(`${slip.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'short', month: 'short', day: 'numeric', timeZone: 'UTC' });
  return el('article', { class: 'tsl-card tsl-card--tight' }, [
    el('div', { class: 'tsl-row tsl-row--between' }, [
      el('p', { class: 'tsl-label', text: `${date} · ${slip.legs.length}-leg slip · ${pctText(slip.chance)} chance` }),
      el('span', { class: `tsl-badge ${cls}`.trim(), text })
    ]),
    el('ul', { class: 'tsl-list tsl-mt-1' }, slip.legs.map(leg => el('li', { text: `${leg.result ? `${MARK[leg.result]} ` : ''}${leg.label} (${pctText(leg.chance)})` })))
  ]);
}

async function show(session) {
  $('signedOut').hidden = Boolean(session?.user);
  if (!session?.user) { $('skeleton').hidden = true; return; }
  try {
    const token = await account().accessToken();
    const response = await fetch('/api/my-slips', { headers: { Accept: 'application/json', Authorization: `Bearer ${token}` } });
    const data = await response.json();
    if (!response.ok) throw new Error(data.error || 'My record is unavailable right now.');
    $('skeleton').hidden = true;
    $('tilesCard').hidden = false;
    renderProgress($('progressCard'), data.progress);
    const notice = newBadgeNotice(data.progress);
    if (notice) setNotice(notice);
    $('tiles').replaceChildren(...tiles(data.summary).map(([l, v]) => tile(l, v)));
    $('slips').replaceChildren(...(data.slips.length ? data.slips.map(slipCard)
      : [el('section', { class: 'tsl-card' }, [el('h2', { class: 'tsl-h3', text: 'No slips yet' }), el('p', { class: 'tsl-text tsl-mt-1' }, ['Build one in the ', el('a', { href: '/slip.html', text: 'Slip builder' }), ' and tap "Save to my record".'])])]));
  } catch (error) { $('skeleton').hidden = true; setNotice({ kind: 'warn', title: 'Unavailable. ', text: error.message }); }
}

if (typeof window !== 'undefined') {
  window.addEventListener('tsl-account-ready', event => show(event.detail.session));
  window.addEventListener('tsl-account-changed', event => show(event.detail.session));
  window.addEventListener('tsl-account-error', () => show(null));
}
