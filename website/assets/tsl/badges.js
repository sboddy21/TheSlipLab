// Streak and badges card, shared by Beat the Model and My record. Fills a
// container with the streak number, earned badges, and (folded away) the ones
// still to earn with how to get each.
import { el } from './board.js';

const award = b => el('li', { class: `tsl-award${b.earned ? '' : ' tsl-award--locked'}` }, [
  el('span', { class: 'tsl-award__icon', 'aria-hidden': 'true', text: b.earned ? '★' : '☆' }),
  el('span', {}, [el('span', { class: 'tsl-award__name', text: b.name }), el('span', { class: 'tsl-award__how', text: b.earned ? `Earned ${new Date(`${b.on}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })}` : b.how })])
]);

export function streakText(p) {
  if (!p.current) return p.best ? `Best streak: ${p.best} days. Play today to start a new one.` : 'Play today to start a streak.';
  return p.playedToday ? `You've played ${p.current} day${p.current === 1 ? '' : 's'} in a row. Best: ${p.best}.` : `Play today to keep it going. Best: ${p.best}.`;
}

export function renderProgress(root, p) {
  if (!root || !p) return;
  const earned = p.badges.filter(b => b.earned), locked = p.badges.filter(b => !b.earned);
  root.replaceChildren(
    el('h2', { class: 'tsl-h3', text: 'Your streak' }),
    el('p', { class: 'tsl-stat__value tsl-stat__value--md tsl-mt-1', text: `🔥 ${p.current} day${p.current === 1 ? '' : 's'}` }),
    el('p', { class: 'tsl-fine', text: streakText(p) }),
    el('h3', { class: 'tsl-h3 tsl-mt-2', text: `Badges · ${earned.length} of ${p.badges.length}` }),
    earned.length ? el('ul', { class: 'tsl-awards tsl-mt-1' }, earned.map(award)) : el('p', { class: 'tsl-fine', text: 'None yet. Your first comes with your first answer.' }),
    locked.length ? el('details', { class: 'tsl-details tsl-mt-1' }, [el('summary', { text: `${locked.length} still to earn` }), el('div', { class: 'tsl-details__body' }, [el('ul', { class: 'tsl-awards' }, locked.map(award))])]) : null
  );
  root.hidden = false;
}

export function newBadgeNotice(p) {
  const names = (p?.newBadges || []).map(id => p.badges.find(b => b.id === id)?.name).filter(Boolean);
  return names.length ? { kind: 'good', title: `New badge${names.length > 1 ? 's' : ''}! `, text: `${names.join(', ')}.` } : null;
}
