// "Most vulnerable defense" section, shared by the NBA, NFL and NHL pages
// (Dec 27 2026). Data: the sport's cards file, field `vulnerable`, built by
// scripts/vulnerable.mjs. Only games that haven't started are shown.
import { el, timeET } from './board.js';
import { half } from '../../lib/player-number.mjs';

const when = (iso, sport) => (sport === 'NFL'
  ? new Date(iso).toLocaleString('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }) + ' ET'
  : timeET(iso));
const ordinal = n => `${n}${[, 'st', 'nd', 'rd'][n % 100 > 10 && n % 100 < 14 ? 0 : n % 10] || 'th'}`;

function propRow(p, onPlayer) {
  const name = onPlayer && p.playerId
    ? el('button', { class: 'tsl-linkbtn', type: 'button', 'data-player': p.playerId, text: p.name })
    : el('span', { text: p.name });
  const bits = [p.label];
  if (p.projection != null) bits.push(`proj ${half(p.projection)}`);
  if (p.chance != null) bits.push(`${p.chance}%`);
  return el('li', { class: 'tsl-vuln__prop' }, [name, el('span', { class: 'tsl-meta', text: bits.join(' · ') })]);
}

export function renderVulnerable(box, entries, { now = Date.now(), sport, onPlayer } = {}) {
  if (!box) return;
  const live = (entries || []).filter(v => !v.start || Date.parse(v.start) > now);
  box.hidden = !live.length;
  if (box.hidden) return;
  const titleId = `${box.id}Title`;
  box.setAttribute('aria-labelledby', titleId);
  box.replaceChildren(
    el('h2', { class: 'tsl-h2', id: titleId, text: 'Most vulnerable defense' }),
    el('p', { class: 'tsl-meta', text: `The ${sport} defenses playing next that give up the most in one area this season, ranked against the league.` }),
    el('div', { class: 'tsl-vuln' }, live.map((v, i) => el('article', { class: i === 0 ? 'tsl-vuln__item tsl-vuln__item--top' : 'tsl-vuln__item' }, [
      el('p', { class: 'tsl-vuln__rank', text: `${ordinal(v.rank)} of ${v.of}` }),
      el('h3', { class: 'tsl-h3', text: v.headline }),
      el('p', { class: 'tsl-meta', text: `${v.value} · vs ${v.offense}${v.start ? ` · ${when(v.start, sport)}` : ''}` }),
      v.props?.length
        ? el('ul', { class: 'tsl-vuln__props' }, v.props.map(p => propRow(p, onPlayer)))
        : el('p', { class: 'tsl-fine', text: 'Our projections don\'t back any of their props tonight.' })
    ]))),
    el('p', { class: 'tsl-fine', text: 'Players listed are ones our projection already has over the line on its own. The sportsbook line already prices in the matchup, and matchup splits didn\'t make our projections more accurate in testing, so this is context, not a pick.' })
  );
  if (onPlayer && !box.dataset.wired) {
    box.dataset.wired = '1';
    box.addEventListener('click', event => { const id = event.target.closest('[data-player]')?.dataset.player; if (id) onPlayer(id); });
  }
}
