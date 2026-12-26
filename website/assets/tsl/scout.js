// Shared pieces of the NBA and NHL scouting cards (Dec 26 2026): tiles,
// sections, the last-10 bar chart and the case for and against.
import { el } from './board.js';

export const ordinal = n => { const s = ['th', 'st', 'nd', 'rd'], v = n % 100; return `${n}${s[(v - 20) % 10] || s[v] || s[0]}`; };
const SVG = 'http://www.w3.org/2000/svg';
export const svg = (tag, attrs = {}, children = []) => {
  const node = document.createElementNS(SVG, tag);
  for (const [key, value] of Object.entries(attrs)) if (value != null) node.setAttribute(key, String(value));
  for (const child of [children].flat()) if (child != null && child !== false) node.append(child);
  return node;
};
export const tile = (label, value) => el('div', { class: 'tsl-tile' }, [el('p', { class: 'tsl-tile__label', text: label }), el('p', { class: 'tsl-tile__value', text: value })]);
export const section = (title, ...children) => el('section', { class: 'tsl-card tsl-stack' }, [el('h3', { class: 'tsl-h3', text: title }), ...children.flat()]);

// Bar heights for the last-10 chart: each game against the line or mark.
export function barsView(games, line) {
  const values = games.map(g => g.v);
  const top = Math.max(1, ...values, line ?? 0) * 1.15;
  return games.map((g, i) => ({ ...g, x: 8 + i * 39, h: Math.max(2, (g.v / top) * 120), over: line != null && g.v > line })).concat(line != null ? [{ lineY: 130 - (line / top) * 120 }] : []);
}

export function lastTenChart(games10, line, label) {
  const bars = barsView(games10, line), lineY = bars.find(b => b.lineY != null)?.lineY;
  const games = bars.filter(b => b.lineY == null);
  return svg('svg', { class: 'tsl-bars', viewBox: '0 0 400 172', role: 'img', 'aria-label': `${label}, last ${games.length} games: ${games.map(g => `${g.v} vs ${g.opp}`).join(', ')}` }, [
    ...games.map(g => svg('rect', { class: `tsl-bars__bar--${g.over ? 'over' : 'under'}`, x: g.x, y: 130 - g.h, width: 30, height: g.h, rx: 4 })),
    lineY != null ? svg('line', { class: 'tsl-bars__line', x1: 0, x2: 400, y1: lineY, y2: lineY }) : null,
    ...games.map(g => svg('text', { class: 'tsl-bars__value', x: g.x + 15, y: 148 }, g.v)),
    ...games.map(g => svg('text', { class: 'tsl-bars__label', x: g.x + 15, y: 166 }, g.opp))
  ]);
}

export const caseBox = (side, label, facts) => el('div', { class: 'tsl-case' }, [
  el('p', { class: `tsl-case__side tsl-case__side--${side}`, text: label }),
  ...(facts.length ? facts.flatMap(f => [el('p', { class: 'tsl-case__title', text: f.title }), el('p', { class: 'tsl-case__text', text: f.text })])
    : [el('p', { class: 'tsl-case__text', text: 'Nothing strong in the numbers.' })])
]);

export const zoneLegend = () => el('div', { class: 'tsl-legend' }, ['soft', 'average', 'tough'].map(k => el('span', {}, [el('span', { class: `tsl-zone-dot tsl-zone-dot--${k}` }), k])));

// The dialog frame: header, stat tabs, body.
export function cardFrame({ title, meta, tabs, active, body, onClose }) {
  return [
    el('div', { class: 'tsl-dialog__head' }, [
      el('div', {}, [el('p', { class: 'tsl-label', text: 'Scouting report' }), el('h2', { class: 'tsl-h2', id: 'playerCardTitle', text: title }), el('p', { class: 'tsl-meta', text: meta })]),
      el('button', { class: 'tsl-btn', type: 'button', id: 'closeCard', text: 'Close' })
    ]),
    el('div', { class: 'tsl-jump' }, el('div', { class: 'tsl-row', role: 'group', 'aria-label': 'Stat' }, tabs.map(([k, label]) =>
      el('button', { class: 'tsl-pill', type: 'button', 'data-card-stat': k, 'aria-pressed': String(k === active), text: label })))),
    el('div', { class: 'tsl-dialog__body' }, body)
  ];
}
