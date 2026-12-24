// Live tracker on the page: any element with data-live-id="<pick or question
// id>" shows where that pick stands during its game, from /api/live, checked
// every minute while the page is open (and paused in a background tab).
//   data-live-side="over"  the side this pick is on (free picks, your answer)
import { el } from './board.js';

const EVERY = 60e3;

// What to say about a pick on `side` given its live status.
export function verdict(status, side) {
  if (!status || !side) return null;
  if (status.settled) return status.settled === side ? { kind: 'good', text: 'Hit ✓' } : { kind: 'bad', text: 'Missed' };
  if (status.leading) return status.leading === side ? { kind: 'good', text: 'Winning so far' } : { kind: 'warn', text: 'Losing so far' };
  return null;
}

export function liveNode(status, side) {
  if (!status || status.state === 'pre' || !status.detail) return null;
  const v = verdict(status, side);
  return el('div', { class: 'tsl-live' }, [
    el('span', { class: `tsl-live__tag${status.state === 'live' ? ' tsl-live__tag--on' : ''}`, text: status.state === 'live' ? 'Live' : 'Final' }),
    el('span', { class: 'tsl-live__text', text: [status.detail, status.progress].filter(Boolean).join(' · ') }),
    v ? el('span', { class: `tsl-badge tsl-badge--${v.kind}`, text: v.text }) : null
  ]);
}

export function paintLive(statuses, root = document) {
  for (const node of root.querySelectorAll('[data-live-id]')) {
    const live = liveNode(statuses[node.dataset.liveId], node.dataset.liveSide || null);
    node.replaceChildren(...(live ? [live] : []));
    node.hidden = !live;
  }
}

let timer = null, last = {};
async function tick() {
  if (document.hidden || !document.querySelector('[data-live-id]')) return;
  try {
    const response = await fetch('/api/live', { headers: { Accept: 'application/json' } });
    if (response.ok) { last = (await response.json()).statuses || {}; paintLive(last); }
  } catch { /* try again next minute */ }
}

// Call after (re)rendering cards; repaints at once from the last answer.
export function startLive() {
  paintLive(last);
  if (!timer) { tick(); timer = setInterval(tick, EVERY); document.addEventListener('visibilitychange', () => { if (!document.hidden) tick(); }); }
}
