// Track record page. Data: /data/track_record.json (public: season totals only),
// written by the accuracy check from the same graded numbers each sport page shows.
import { $, el, getJson } from './board.js';
import { calibrationChart, isProbabilityTable } from './calibration.js';
import { shareButton } from './share.js';

export const RECORD_MAX_AGE_MS = 6 * 3600_000; // the accuracy check runs every 2 hours

export function sportCard(sport) {
  return el('section', { class: 'tsl-card tsl-stack', id: `record-${sport.sport.toLowerCase()}` }, [
    el('div', { class: 'tsl-row tsl-row--between' }, [
      el('h2', { class: 'tsl-h2', text: sport.name }),
      el('a', { href: sport.page, text: 'Open the board →' })
    ]),
    el('div', {}, [
      el('p', { class: 'tsl-stat__value tsl-stat__value--md', text: sport.headline.value }),
      el('p', { class: 'tsl-text', text: sport.headline.label })
    ]),
    el('p', { class: 'tsl-meta', text: sport.detail }),
    isProbabilityTable(sport.table) ? el('figure', {}, [calibrationChart(sport.table, { title: `${sport.name}: ${sport.table.title.toLowerCase()}` }),
      el('figcaption', { class: 'tsl-fine', text: 'Each dot is a group of picks. On the dashed line, the chance shown came true exactly as often as it said. Bigger dots mean more picks.' })]) : null,
    sport.table?.rows?.length ? el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
      el('caption', { class: 'tsl-sr-only', text: sport.table.title }),
      el('thead', {}, el('tr', {}, sport.table.columns.map((label, i) => el('th', { scope: 'col', class: i ? 'tsl-cell-num' : null, text: label })))),
      el('tbody', {}, sport.table.rows.map(row => el('tr', {}, row.map((cell, i) => (i ? el('td', { class: 'tsl-cell-num', text: cell }) : el('th', { scope: 'row', text: cell }))))))
    ])) : null,
    sport.table?.rows?.length && sport.table.caption ? el('p', { class: 'tsl-fine', text: sport.table.caption }) : null,
    sport.note ? el('p', { class: 'tsl-notice tsl-notice--warn', text: sport.note }) : null,
    sport.more ? el('p', {}, el('a', { href: sport.more.href, text: `${sport.more.label} →` })) : null,
    el('div', { class: 'tsl-share-row' }, shareButton({ kind: 'record', sport: sport.name, kicker: `${sport.name} · track record`, title: `${sport.name}, graded in public`,
      stat: sport.headline.value, statLabel: sport.headline.label, note: sport.detail, table: isProbabilityTable(sport.table) ? sport.table : null,
      footer: 'Every pick saved before the game and graded after.' }, 'Share this record'))
  ]);
}

function render(record) {
  const minutes = Math.max(0, Math.round((Date.now() - Date.parse(record.generatedAt)) / 60000));
  const old = !(Date.now() - Date.parse(record.generatedAt) <= RECORD_MAX_AGE_MS);
  $('updatedBadge').textContent = minutes < 120 ? `Updated ${minutes} min ago` : `Updated ${Math.round(minutes / 60)} hours ago`;
  $('updatedBadge').className = `tsl-badge tsl-dot ${old ? 'tsl-badge--warn' : 'tsl-badge--good'}`;
  $('recordList').replaceChildren(...(record.sports || []).map(sportCard));
  $('comingBack').textContent = record.comingBack?.length ? `${record.comingBack.join(', ')}: records return when each sport is rebuilt for its season.` : '';
  $('comingBackCard').hidden = !record.comingBack?.length;
}

async function load() {
  try {
    const record = await getJson('track_record.json');
    $('recordSkeleton').hidden = true;
    render(record);
  } catch {
    $('recordSkeleton').hidden = true;
    $('pageNotice').className = 'tsl-notice tsl-notice--bad';
    $('pageNotice').textContent = 'The track record couldn’t be loaded. Try again in a minute.';
    $('pageNotice').hidden = false;
  }
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'results') load();
