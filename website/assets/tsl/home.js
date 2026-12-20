// Home page: fills tonight's free preview pick and the season record from
// /api/home-preview. If anything is missing or stale, those cards stay hidden
// and the static, held-out evidence on the page still stands.
import { paintRings } from './shell.js';

const timeET = iso => new Date(iso).toLocaleTimeString('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }) + ' ET';
const minutesAgo = iso => Math.max(0, Math.round((Date.now() - Date.parse(iso)) / 60000));
const team = (label, rank) => (rank ? `(${rank}) ${label}` : label);
const set = (root, field, text) => { const node = root.querySelector(`[data-field="${field}"]`); if (node) node.textContent = text; };

export function renderPreview(data, doc = document) {
  const pick = data?.topPick;
  const pickCard = doc.querySelector('[data-preview="pick"]');
  if (pickCard && pick) {
    set(pickCard, 'matchup', `${team(pick.away, pick.awayRank)} at ${team(pick.home, pick.homeRank)}`);
    set(pickCard, 'meta', `Pick: ${pick.selection} · ${timeET(pick.kickoff)}`);
    set(pickCard, 'percent', `${pick.probability}%`);
    set(pickCard, 'updated', `Updated ${minutesAgo(pick.boardUpdatedAt)} min ago`);
    pickCard.querySelector('.tsl-ring')?.setAttribute('data-p', String(pick.probability));
    pickCard.hidden = false;
    paintRings(pickCard);
  }
  const record = data?.record;
  const recordCard = doc.querySelector('[data-preview="record"]');
  if (recordCard && record) {
    set(recordCard, 'accuracy', `${record.accuracy.toFixed(1)}%`);
    set(recordCard, 'record-meta', `of winner picks correct this season: ${record.wins.toLocaleString()} right, ${record.losses.toLocaleString()} wrong`);
    recordCard.hidden = false;
  }
}

async function load() {
  try {
    const response = await fetch('/api/home-preview', { headers: { Accept: 'application/json' } });
    if (response.ok) renderPreview(await response.json());
  } catch { /* Preview is optional; the page works without it. */ }
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'home') load();
