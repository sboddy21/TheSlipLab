// Beat the Model page: today's questions, tap to answer (saved at once),
// the model's call once you've answered, yesterday's results and the week's
// leaderboard. Data and saving: /api/pickem (website/api/pickem.mjs).
import { $, el, setNotice } from './board.js';
import { startLive } from './live.js';
import { newBadgeNotice, renderProgress } from './badges.js';

const account = () => window.TSLAccount;
let state = null;
let signedIn = false;

async function token() {
  try { return await account()?.accessToken?.(); } catch { return null; }
}

async function load() {
  const t = await token();
  const response = await fetch('/api/pickem', { headers: { Accept: 'application/json', ...(t ? { Authorization: `Bearer ${t}` } : {}) } });
  if (!response.ok) throw new Error('Beat the Model is unavailable right now. Please try again in a minute.');
  return response.json();
}

async function save(questionId, value) {
  const t = await token();
  const response = await fetch('/api/pickem', { method: 'POST', headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${t}` }, body: JSON.stringify({ answers: { [questionId]: value } }) });
  const body = await response.json().catch(() => ({}));
  if (!response.ok) throw new Error(body.error || "That didn't save. Please try again.");
  return body.today;
}

const optionLabel = (q, value) => q.options.find(o => o.value === value)?.label || value;

export function modelLine(q) {
  if (!q.model) return null;
  const extra = q.model.goalChance !== undefined ? ` (scoring chance ${q.model.goalChance}%)` : '';
  return `Model says: ${optionLabel(q, q.model.pick)}, ${q.model.chance}% sure${extra}`;
}

export function resultBadge(q) {
  if (!q.result) return q.locked ? el('span', { class: 'tsl-badge', text: 'Locked · waiting on the result' }) : null;
  if (q.result === 'void') return el('span', { class: 'tsl-badge', text: "Didn't count (player sat or game moved)" });
  const answer = `Answer: ${optionLabel(q, q.result)}`;
  if (!q.answer) return el('span', { class: 'tsl-badge', text: answer });
  return el('span', { class: `tsl-badge ${q.correct ? 'tsl-badge--good' : 'tsl-badge--bad'}`, text: `${q.correct ? 'You got it' : 'Missed'} · ${answer}` });
}

function questionCard(q, { live }) {
  const message = el('p', { class: 'tsl-msg tsl-mt-1', role: 'status' });
  const buttons = q.options.map(o => {
    const button = el('button', { class: 'tsl-btn tsl-btn--choice', type: 'button', 'aria-pressed': q.answer === o.value ? 'true' : 'false', text: o.label, disabled: !live || q.locked || !signedIn });
    button.addEventListener('click', async () => {
      if (!signedIn) return;
      for (const b of buttons) b.disabled = true;
      try {
        state.today = await save(q.id, o.value);
        render();
      } catch (error) {
        message.textContent = error.message; message.className = 'tsl-msg tsl-msg--error tsl-mt-1';
        for (const b of buttons) b.disabled = false;
      }
    });
    return button;
  });
  const model = modelLine(q);
  return el('article', { class: 'tsl-card' }, [
    el('p', { class: 'tsl-label', text: `${q.sport} · ${q.locked ? 'started' : q.startLabel}` }),
    el('h2', { class: 'tsl-h3 tsl-mt-1', text: q.prompt }),
    el('p', { class: 'tsl-meta', text: q.matchup }),
    el('div', { class: 'tsl-row tsl-mt-2' }, buttons),
    live && !q.result ? el('div', { class: 'tsl-mt-1', 'data-live-id': q.id, 'data-live-side': q.answer || null, hidden: true }) : null,
    model ? el('p', { class: 'tsl-text tsl-mt-1', text: model }) : (live && !q.locked ? el('p', { class: 'tsl-fine tsl-mt-1', text: "Answer to see the model's call." }) : null),
    (badge => (badge ? el('div', { class: 'tsl-row tsl-mt-1' }, [badge]) : null))(resultBadge(q)),
    message
  ]);
}

export function scoreText(day) {
  if (!day?.questions?.length) return 'No questions yet';
  const answered = day.questions.filter(q => q.answer).length;
  if (day.you.graded || day.model.graded) return `You ${day.you.score} · Model ${day.model.score}`;
  return `${answered} of ${day.questions.length} answered`;
}

function render() {
  const { today, yesterday, week } = state;
  $('skeleton').hidden = true;
  $('signedOut').hidden = signedIn;
  $('scoreBadge').textContent = scoreText(today);
  if (today.date) $('dateLabel').textContent = new Date(`${today.date}T12:00:00Z`).toLocaleDateString('en-US', { weekday: 'long', month: 'long', day: 'numeric', timeZone: 'UTC' });
  $('questions').replaceChildren(...(today.questions.length
    ? today.questions.map(q => questionCard(q, { live: true }))
    : [el('section', { class: 'tsl-card' }, [el('h2', { class: 'tsl-h3', text: "Today's questions aren't up yet" }), el('p', { class: 'tsl-text tsl-mt-1', text: 'They go up once the day\'s boards are ready, usually by late morning. Check back soon.' })])]));

  $('yesterdayCard').hidden = !yesterday?.questions?.length;
  if (yesterday?.questions?.length) {
    $('yesterdayScore').textContent = yesterday.played ? `You ${yesterday.you.score} · Model ${yesterday.model.score}` : `Model ${yesterday.model.score} of ${yesterday.model.graded}`;
    $('yesterday').replaceChildren(...yesterday.questions.map(q => questionCard(q, { live: false })));
  }

  startLive();
  $('weekLabel').textContent = `Week of ${new Date(`${week.start}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' })} · ${week.players} player${week.players === 1 ? '' : 's'} · prize ${state.prize} credit`;
  $('board').replaceChildren(...(week.top.length
    ? week.top.map(r => el('tr', {}, [el('td', { text: String(r.rank) }), el('td', { text: `${r.you ? `${r.name} (you)` : r.name}${r.streak >= 2 ? ` 🔥${r.streak}` : ''}` }), el('td', { text: String(r.score) })]))
    : [el('tr', {}, [el('td', { colspan: '3', text: 'No one yet. Be the first.' })])]));
  $('youLine').textContent = week.you ? `You're #${week.you.rank} with ${week.you.score} point${week.you.score === 1 ? '' : 's'}${week.you.score > week.modelScore ? ', ahead of the model.' : '.'}` : (signedIn ? 'Answer today\'s questions to get on the board.' : '');
  $('modelLine').textContent = `The model has ${week.modelScore} point${week.modelScore === 1 ? '' : 's'} this week.`;
  $('winnerLine').textContent = week.lastWinner ? `Last week's winner: ${week.lastWinner.name} with ${week.lastWinner.score}.` : '';
}

let shownFor = null;
async function show(session) {
  const key = session?.user?.id || 'out';
  if (key === shownFor) return;
  shownFor = key;
  signedIn = Boolean(session?.user);
  try {
    state = await load(); signedIn = state.signedIn; render();
    renderProgress($('progressCard'), state.progress);
    const notice = newBadgeNotice(state.progress);
    if (notice) setNotice(notice);
  }
  catch (error) { $('skeleton').hidden = true; setNotice({ kind: 'warn', title: 'Unavailable. ', text: error.message }); }
}

if (typeof window !== 'undefined') {
  window.addEventListener('tsl-account-ready', event => show(event.detail.session));
  window.addEventListener('tsl-account-changed', event => show(event.detail.session));
  window.addEventListener('tsl-account-error', () => show(null));
  window.TSLAccount?.ready?.then(() => show(window.TSLAccount.session));
}
