// Home page: fills tonight's free preview pick and the season record from
// /api/home-preview. If anything is missing or stale, those cards stay hidden
// and the static, held-out evidence on the page still stands.
import { paintRings } from './shell.js';
import { el, getJson } from './board.js';
import { calibrationChart, isProbabilityTable } from './calibration.js';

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

// "Every pick, graded in public": each sport's headline from the public track
// record, and the calibration chart with a button per sport that has one.
export function renderReceipts(record, doc = document) {
  const sports = (record?.sports || []).filter(s => s.headline?.value);
  if (!sports.length) return;
  doc.getElementById('receiptStats').replaceChildren(...sports.map(s => el('a', { class: 'tsl-card tsl-card--muted tsl-receipts__stat', href: '/results.html#record-' + s.sport.toLowerCase() }, [
    el('p', { class: 'tsl-meta', text: s.name }),
    el('p', { class: 'tsl-stat__value tsl-stat__value--md tsl-mt-1', text: s.headline.value }),
    el('p', { class: 'tsl-text', text: s.headline.label }),
    el('p', { class: 'tsl-fine tsl-mt-1', text: s.detail })
  ])));
  const charted = sports.filter(s => isProbabilityTable(s.table))
    .sort((a, b) => b.table.rows.reduce((n, r) => n + Number(String(r[1]).replace(/\D/g, '')), 0) - a.table.rows.reduce((n, r) => n + Number(String(r[1]).replace(/\D/g, '')), 0));
  if (!charted.length) return;
  const figure = doc.getElementById('receiptFigure'), buttons = doc.getElementById('receiptSports');
  const show = sport => {
    figure.replaceChildren(calibrationChart(sport.table, { title: `${sport.name}: ${sport.table.title.toLowerCase()}` }), el('figcaption', { class: 'tsl-fine', text: `${sport.name}. ${sport.table.caption}` }));
    for (const b of buttons.children) b.setAttribute('aria-pressed', String(b.dataset.sport === sport.sport));
  };
  buttons.replaceChildren(...charted.map(s => { const b = el('button', { class: 'tsl-pill', type: 'button', text: s.name }); b.dataset.sport = s.sport; b.addEventListener('click', () => show(s)); return b; }));
  show(charted[0]);
  doc.getElementById('receiptChart').hidden = false;
}

async function load() {
  getJson('track_record.json').then(renderReceipts).catch(() => { /* the static copy still explains the grading */ });
  try {
    const response = await fetch('/api/home-preview', { headers: { Accept: 'application/json' } });
    if (response.ok) renderPreview(await response.json());
  } catch { /* Preview is optional; the page works without it. */ }
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'home') load();
