// NFL TD Results. Data: /data/nfl_td_results.json, built by
// scripts/nfl/build_nfl_td_results.mjs from the pregame snapshots and box scores.
// A lit field with a scoreboard that counts up, a week picker the football runs
// along, flip cards that reveal who scored, and confetti on every touchdown.
import { $, el, getJson, setNotice, loadProblem, minutesOld } from './board.js';

const TOP = 12;
const state = { page: null, week: null, show: 'top', team: '', revealing: 0, allScorers: false };
const WALL = 24;
const motion = () => typeof matchMedia === 'function' && !matchMedia('(prefers-reduced-motion: reduce)').matches;
const fmt = (v, d = 0) => (v == null ? '—' : Number(v).toFixed(d));
const plural = (n, one, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

// ------------------------------------------------------------------ counters
function countUp(node, to, decimals = 0) {
  if (!motion()) { node.textContent = fmt(to, decimals); return; }
  const from = Number(node.dataset.value || 0), start = performance.now(), ms = 1100;
  node.dataset.value = to;
  const step = now => {
    const t = Math.min(1, (now - start) / ms), e = 1 - (1 - t) ** 3;
    node.textContent = fmt(from + (to - from) * e, decimals);
    if (t < 1) requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

// ------------------------------------------------------------------ confetti
const confetti = { parts: [], running: false };
const COLORS = ['#FFE29A', '#FFB020', '#FFFFFF', '#1B6B41', '#FF6AD5', '#94D0FF'];
function burst(x, y, n = 70) {
  if (!motion()) return;
  const canvas = $('confetti'), ctx = canvas.getContext('2d');
  canvas.width = innerWidth * devicePixelRatio; canvas.height = innerHeight * devicePixelRatio;
  for (let i = 0; i < n; i++) {
    const a = Math.random() * Math.PI * 2, v = 4 + Math.random() * 9;
    confetti.parts.push({ x, y, vx: Math.cos(a) * v, vy: Math.sin(a) * v - 6, r: Math.random() * Math.PI, vr: (Math.random() - .5) * .4,
      w: 6 + Math.random() * 6, h: 3 + Math.random() * 4, c: COLORS[i % COLORS.length], life: 90 + Math.random() * 40 });
  }
  if (confetti.running) return;
  confetti.running = true;
  const tick = () => {
    ctx.setTransform(devicePixelRatio, 0, 0, devicePixelRatio, 0, 0);
    ctx.clearRect(0, 0, innerWidth, innerHeight);
    confetti.parts = confetti.parts.filter(p => p.life-- > 0 && p.y < innerHeight + 40);
    for (const p of confetti.parts) {
      p.vy += .32; p.vx *= .985; p.x += p.vx; p.y += p.vy; p.r += p.vr;
      ctx.save(); ctx.translate(p.x, p.y); ctx.rotate(p.r); ctx.globalAlpha = Math.min(1, p.life / 30);
      ctx.fillStyle = p.c; ctx.fillRect(-p.w / 2, -p.h / 2, p.w, p.h); ctx.restore();
    }
    if (confetti.parts.length) requestAnimationFrame(tick); else { confetti.running = false; ctx.clearRect(0, 0, innerWidth, innerHeight); }
  };
  requestAnimationFrame(tick);
}

// ------------------------------------------------------------------ helpers
const currentWeek = () => state.page.weeks.find(w => w.week === state.week) || state.page.weeks[0];
function boardPicks(week) {
  const picks = week.picks.filter(p => !state.team || p.team === state.team);
  return state.show === 'top' ? picks.slice(0, TOP) : picks;
}

// ------------------------------------------------------------------ scoreboard + field
function renderScoreboard() {
  const week = currentWeek(), s = week.summary, season = state.page.season;
  $('fieldKicker').textContent = `Week ${week.week} · ${plural(week.games, 'game')}`;
  $('fieldTitle').textContent = s.hits >= s.expected ? 'The board came through' : 'A tough week on the board';
  countUp($('scoreHits'), s.hits);
  countUp($('scoreExpected'), s.expected, 1);
  countUp($('scorePicks'), s.picks);
  const max = Math.max(s.hits, s.expected, 1);
  $('raceSaid').style.setProperty('--w', `${(s.expected / max) * 100}%`);
  $('raceHit').style.setProperty('--w', `${(s.hits / max) * 100}%`);
  $('scoreNote').textContent = `Our top 10 this week: ${s.top10.hits} scored, chances added up to ${fmt(s.top10.expected, 1)}. `
    + `Season since week ${state.page.sinceWeek}: ${season.hits} of ${season.picks} scored, and our chances added up to ${fmt(season.expected, 1)}.`;
}

function renderWeeks() {
  const strip = $('weekStrip');
  const weeks = [...state.page.weeks].sort((a, b) => a.week - b.week);
  if (!strip.children.length) {
    strip.append(el('span', { class: 'tsl-td-ball', id: 'ball', 'aria-hidden': 'true' }),
      ...weeks.map(w => el('button', { class: 'tsl-td-yard__btn', type: 'button', 'data-week': w.week, 'aria-pressed': 'false', 'aria-label': `Week ${w.week}` },
        [el('span', { text: 'WEEK' }), el('strong', { text: String(w.week) }), el('span', { text: `${w.summary.hits} TD` })])));
  }
  for (const b of strip.querySelectorAll('[data-week]')) b.setAttribute('aria-pressed', String(Number(b.dataset.week) === state.week));
  moveBall();
}
function moveBall() {
  const strip = $('weekStrip'), btn = strip.querySelector(`[data-week="${state.week}"]`), ball = $('ball');
  if (!btn || !ball) return;
  ball.style.setProperty('--x', `${btn.offsetLeft + btn.offsetWidth / 2 - 17}px`);
  ball.classList.remove('tsl-td-ball--spin'); void ball.offsetWidth; ball.classList.add('tsl-td-ball--spin');
  btn.scrollIntoView?.({ block: 'nearest', inline: 'center', behavior: motion() ? 'smooth' : 'auto' });
}

// ------------------------------------------------------------------ the reveal
function card(p, i) {
  const result = p.scored ? (p.tds > 1 ? `${p.tds} TDs!` : 'TOUCHDOWN') : 'No TD';
  return el('li', { class: `tsl-td-card ${p.scored ? 'is-hit' : 'is-miss'}`, 'data-i': i }, [
    el('div', { class: 'tsl-td-card__inner' }, [
      el('div', { class: 'tsl-td-card__face tsl-td-card__front' }, [
        el('div', {}, [el('p', { class: 'tsl-td-card__name', text: p.name }), el('p', { class: 'tsl-td-card__team', text: `${p.team} vs ${p.opponent}` })]),
        el('p', { class: 'tsl-td-card__chance' }, [`${Math.round(p.chance)}%`, el('small', { text: ' TD CHANCE' })])
      ]),
      el('div', { class: 'tsl-td-card__face tsl-td-card__back' }, [
        el('div', {}, [el('p', { class: 'tsl-td-card__name', text: p.name }), el('p', { class: 'tsl-td-card__team', text: `${Math.round(p.chance)}% before kickoff` })]),
        el('p', { class: 'tsl-td-card__result', text: result }),
        el('p', { class: 'tsl-td-card__how', text: p.scored ? `On a ${p.how}` : 'Kept out of the end zone' })
      ])
    ]),
    el('button', { class: 'tsl-td-card__flip', type: 'button', 'aria-label': `${p.name}, ${Math.round(p.chance)}% chance. ${p.scored ? `Scored ${plural(p.tds, 'touchdown')}` : 'Did not score'}` })
  ]);
}

function renderReveal() {
  state.revealing++;
  const week = currentWeek(), picks = boardPicks(week);
  const teams = [...new Set(week.picks.map(p => p.team))].sort();
  const select = $('teamFilter');
  select.replaceChildren(el('option', { value: '', text: 'All teams' }), ...teams.map(t => el('option', { value: t, text: t })));
  select.value = teams.includes(state.team) ? state.team : (state.team = '');
  for (const b of document.querySelectorAll('[data-show]')) b.setAttribute('aria-pressed', String(b.dataset.show === state.show));
  $('revealGrid').replaceChildren(...picks.map(card));
  $('revealMeta').textContent = `${plural(picks.length, 'card')} face down. Hit reveal and watch them flip, or tap any card.`;
  $('revealBtn').disabled = !picks.length;
}

function flip(li, { celebrate = true } = {}) {
  if (!li || li.classList.contains('is-revealed')) return;
  li.classList.add('is-revealed');
  if (celebrate && li.classList.contains('is-hit')) {
    const r = li.getBoundingClientRect();
    setTimeout(() => burst(r.left + r.width / 2, r.top + r.height / 2, 55), 450);
  }
  tally();
}
function tally() {
  const cards = [...$('revealGrid').children], shown = cards.filter(c => c.classList.contains('is-revealed'));
  if (!shown.length) return;
  const week = currentWeek(), picks = boardPicks(week);
  const hits = shown.filter(c => c.classList.contains('is-hit')).length;
  const expected = shown.reduce((s, c) => s + picks[Number(c.dataset.i)].chance / 100, 0);
  $('revealMeta').textContent = shown.length === cards.length
    ? `${hits} of ${cards.length} scored. Our chances for these players added up to ${fmt(expected, 1)}.`
    : `${shown.length} of ${cards.length} flipped · ${plural(hits, 'touchdown')} so far (chances add up to ${fmt(expected, 1)})`;
}
async function revealAll(animated) {
  const run = ++state.revealing;
  const cards = [...$('revealGrid').children];
  for (const li of cards) {
    if (run !== state.revealing) return;
    if (li.classList.contains('is-revealed')) continue;
    flip(li, { celebrate: animated });
    if (animated && motion()) await new Promise(r => setTimeout(r, li.classList.contains('is-hit') ? 520 : 240));
  }
  if (animated && cards.some(c => c.classList.contains('is-hit'))) burst(innerWidth / 2, innerHeight / 3, 140);
}

// ------------------------------------------------------------------ the rest
function renderScorers() {
  const week = currentWeek(), s = week.summary;
  $('scorersMeta').textContent = `${plural(s.scorers, 'player')} scored a rushing or receiving TD in week ${week.week}. Green: on our board, with the chance we gave him.`;
  const list = state.allScorers ? week.scorers : week.scorers.slice(0, WALL);
  $('scorersWall').replaceChildren(...list.map((p, i) => el('li', {
    class: p.chance != null ? 'tsl-td-chip tsl-td-chip--ours' : 'tsl-td-chip'
  }, [el('strong', { text: p.name }), `${p.team}${p.tds > 1 ? ` · ${p.tds} TDs` : ''} · ${p.chance != null ? `${Math.round(p.chance)}%` : 'not on our board'}`])));
  if (list.length < week.scorers.length) $('scorersWall').append(el('li', {}, el('button', { class: 'tsl-pill', type: 'button', id: 'moreScorers', text: `+${week.scorers.length - list.length} more` })));
  [...$('scorersWall').children].forEach((n, i) => n.style.setProperty('--d', `${Math.min(i * 0.025, 1.2)}s`));
}

function renderCalibration() {
  const rows = state.page.calibration;
  if (!rows.length) { $('calibBars').replaceChildren(el('p', { class: 'tsl-meta', text: 'Not enough graded players yet.' })); return; }
  const max = Math.max(...rows.flatMap(r => [r.said, r.happened]), 1);
  const bars = [];
  $('calibBars').replaceChildren(...rows.map(r => {
    const said = el('span', { class: 'tsl-td-calib__bar tsl-td-calib__bar--said' }), hit = el('span', { class: 'tsl-td-calib__bar tsl-td-calib__bar--hit' });
    bars.push([said, r.said / max], [hit, r.happened / max]);
    return el('div', { class: 'tsl-td-calib' }, [
      el('div', { class: 'tsl-td-calib__head' }, [el('strong', { text: `Given ${r.range}` }), el('span', { class: 'tsl-meta', text: `${r.count} players · said ${fmt(r.said)}% · scored ${fmt(r.happened)}%` })]),
      el('div', { class: 'tsl-td-calib__bars' }, [said, hit])
    ]);
  }));
  requestAnimationFrame(() => requestAnimationFrame(() => { for (const [n, w] of bars) n.style.setProperty('--w', `${w * 100}%`); }));
}

function renderLeaders() {
  const list = state.page.leaders;
  $('leaders').replaceChildren(...(list.length ? list.map(l => el('li', {}, [
    el('div', {}, [el('strong', { text: l.name }), el('p', { class: 'tsl-meta', text: `${l.team} · ${plural(l.games, 'game')} · avg ${Math.round(l.averageChance)}%` })]),
    el('span', { class: 'tsl-td-leaders__tds', text: `${l.tds} TD` })
  ])) : [el('li', { text: 'No touchdowns graded yet.' })]));
}

function selectWeek(week) {
  state.week = week; state.team = ''; state.allScorers = false;
  renderWeeks(); renderScoreboard(); renderReveal(); renderScorers();
}

function render() {
  const page = state.page;
  $('updatedBadge').textContent = `Updated ${minutesOld(page, Date.now())} min ago`;
  if (!page.weeks?.length) {
    $('content').hidden = true;
    setNotice({ kind: 'warn', title: 'No graded weeks yet.', text: ' Touchdown chances are graded once the games are final.' });
    return;
  }
  setNotice(null);
  $('content').hidden = false;
  if (!page.weeks.some(w => w.week === state.week)) state.week = page.weeks[0].week;
  selectWeek(state.week);
  renderCalibration(); renderLeaders();
}

async function load() {
  try {
    state.page = await getJson('nfl_td_results.json');
    $('skeleton').hidden = true;
    render();
  } catch (error) {
    $('skeleton').hidden = true;
    setNotice(loadProblem(error, { page: '/nfl-td-results.html', sportName: 'NFL' }));
  }
}

function start() {
  $('weekStrip').addEventListener('click', e => { const b = e.target.closest('[data-week]'); if (b) selectWeek(Number(b.dataset.week)); });
  $('revealGrid').addEventListener('click', e => { const b = e.target.closest('.tsl-td-card__flip'); if (b) { state.revealing++; flip(b.closest('.tsl-td-card')); } });
  $('revealBtn').addEventListener('click', () => revealAll(true));
  $('skipBtn').addEventListener('click', () => revealAll(false));
  for (const b of document.querySelectorAll('[data-show]')) b.addEventListener('click', () => { state.show = b.dataset.show; renderReveal(); });
  $('teamFilter').addEventListener('change', e => { state.team = e.target.value; renderReveal(); });
  $('scorersWall').addEventListener('click', e => { if (e.target.id === 'moreScorers') { state.allScorers = true; renderScorers(); } });
  $('refresh').addEventListener('click', load);
  addEventListener('resize', moveBall);
  load();
}

if (typeof document !== 'undefined' && document.body?.dataset.page === 'nfl-td-results') start();
