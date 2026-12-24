// Touchdown AI. Data: /data/nfl_touchdown_ai.json, built by
// scripts/nfl/build_nfl_touchdown_ai.mjs from the NFL touchdown board.
import { $, el, getJson, setNotice, loadProblem, timeET } from './board.js';
import { shareButton } from './share.js';

export const MAX_AGE_MS = 26 * 3600_000;   // the NFL refresh runs a few times a day
export const isCurrent = (page, now) => page?.sport === 'NFL' && now - Date.parse(page.generatedAt) <= MAX_AGE_MS;
export const upcoming = (page, now) => (page?.players || []).filter(p => Date.parse(p.kickoff) > now);

export function lastWeekLine(last) {
  if (!last?.graded) return null;
  return `${last.scored} of ${last.graded} scored`;
}

const state = { page: null, loading: false };

function card(p) {
  return el('li', { class: 'tsl-card tsl-td' }, [
    el('div', { class: 'tsl-td__head' }, [
      el('span', { class: 'tsl-td__rank', text: String(p.rank) }),
      el('div', { class: 'tsl-td__who' }, [
        el('h2', { class: 'tsl-h3', text: p.name }),
        el('p', { class: 'tsl-meta', text: `${p.position} · ${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent} · ${timeET(p.kickoff)}` })
      ]),
      el('div', { class: 'tsl-td__chance' }, [
        el('p', { class: 'tsl-stat__value tsl-stat__value--md', text: `${p.chance.toFixed(1)}%` }),
        el('p', { class: 'tsl-fine', text: p.range ? `range ${Math.round(p.range[0])}–${Math.round(p.range[1])}%` : 'TD chance' })
      ])
    ]),
    el('p', { class: 'tsl-td__headline', text: p.headline }),
    p.reasons.length ? el('ul', { class: 'tsl-checks' }, p.reasons.map(r => el('li', { text: r }))) : null,
    el('div', { class: 'tsl-td__risks' }, [
      el('p', { class: 'tsl-label', text: 'What could go wrong' }),
      el('ul', { class: 'tsl-risks' }, p.risks.map(r => el('li', { text: r })))
    ]),
    el('div', { class: 'tsl-share-row' }, shareButton({ kind: 'pick', sport: 'NFL', kicker: `NFL · Touchdown AI · ${timeET(p.kickoff)}`, title: p.name,
      subtitle: `${p.team} ${p.home ? 'vs' : 'at'} ${p.opponent}`, stat: `${Math.round(p.chance)}%`, statLabel: 'touchdown chance', note: p.headline,
      footer: 'Saved before kickoff and graded after, misses included.' }))
  ]);
}

function render() {
  const page = state.page, now = Date.now();
  if (!page) return;
  $('weekLabel').textContent = page.week ? `Week ${page.week}` : 'This week';
  const age = Math.round((now - Date.parse(page.generatedAt)) / 60000);
  $('updatedBadge').textContent = age < 90 ? `Updated ${age} min ago` : `Updated ${Math.round(age / 60)} h ago`;
  const list = upcoming(page, now);
  if (!isCurrent(page, now)) setNotice({ kind: 'warn', title: 'Out of date.', text: ' The touchdown board hasn’t updated in over a day. Picks are hidden until it does.' });
  $('tdList').replaceChildren(...(!isCurrent(page, now) ? [] : list.length ? list.map(card)
    : [el('li', { class: 'tsl-card tsl-empty' }, [el('h2', { class: 'tsl-h3', text: 'No games left this week' }), el('p', { class: 'tsl-meta', text: 'Next week’s top 10 appears when the new board is published.' })])]));
  const last = page.lastWeek, line = lastWeekLine(last);
  $('lastWeekCard').hidden = !line;
  if (line) {
    $('lastWeekTitle').textContent = `Week ${last.week}'s top 10`;
    $('lastWeekScore').textContent = line;
    $('lastWeekList').replaceChildren(...last.picks.map(p => el('li', { class: p.scored === null ? 'tsl-results__none' : p.scored ? 'tsl-results__hit' : 'tsl-results__miss' }, [
      el('span', { text: p.name }), el('span', { class: 'tsl-meta', text: p.scored === null ? 'no box score' : p.scored ? 'scored' : 'no TD' })
    ])));
    $('lastWeekNote').textContent = last.picks.some(p => p.model === 'raw') ? 'Chances then were before the correction, so they ran higher than the ones shown now.' : '';
  }
}

async function load() {
  if (state.loading) return;
  state.loading = true;
  try {
    state.page = await getJson('nfl_touchdown_ai.json');
    $('skeleton').hidden = true;
    render();
  } catch (error) {
    $('skeleton').hidden = true;
    setNotice(loadProblem(error, { page: '/nfl-touchdown-ai.html', sportName: 'NFL' }));
  } finally { state.loading = false; }
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nfl-touchdown-ai') {
  $('refresh').addEventListener('click', load);
  load();
  setInterval(render, 60_000);
}
