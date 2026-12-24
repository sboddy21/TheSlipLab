// Golf, soccer and tennis boards (data: /data/<sport>_board.json, built by
// scripts/golf, scripts/soccer and scripts/tennis). One script for the three
// pages; <body data-page> says which. Free while each builds a track record.
import { $, el, getJson, setNotice } from './board.js';

const pct = p => (p === null || p === undefined ? '—' : p < 0.01 ? '<1%' : `${Math.round(p * 100)}%`);
const time = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: '2-digit' }).format(new Date(iso)) + ' ET';
const dayOf = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'long', month: 'short', day: 'numeric' }).format(new Date(iso));
const price = n => (n === null || n === undefined ? null : n > 0 ? `+${n}` : String(n));
const table = (head, rows) => el('div', { class: 'tsl-table-wrap' }, el('table', { class: 'tsl-table' }, [
  el('thead', {}, el('tr', {}, head.map(h => el('th', { scope: 'col', text: h })))),
  el('tbody', {}, rows.map(r => el('tr', {}, r.map((c, i) => el(i ? 'td' : 'th', { scope: i ? null : 'row', text: c })))))
]));

export function recordLine(r, noun = 'picks') {
  if (!r?.graded) return `No ${noun} graded yet. Every one is saved before it starts and graded after, wins and misses alike.`;
  return `${r.hits} of ${r.graded} ${noun} hit. The chances shown added up to ${r.expected}, so that's what the model expected.`;
}

function recordCard(title, rows) {
  return el('section', { class: 'tsl-card tsl-stack', 'aria-label': title }, [
    el('h2', { class: 'tsl-h3', text: title }),
    ...rows.map(([label, r, noun]) => el('p', { class: 'tsl-text' }, [el('strong', { text: `${label}: ` }), recordLine(r, noun)]))
  ]);
}

const empty = (title, text) => el('section', { class: 'tsl-card' }, [el('h2', { class: 'tsl-h3', text: title }), el('p', { class: 'tsl-text tsl-mt-1', text })]);

// ------------------------------------------------------------------- golf
let showAll = false;
function golf(board) {
  const ev = board.event;
  $('pageTitle').textContent = ev ? ev.name : 'Golf';
  $('pageDate').textContent = ev ? `${dayOf(ev.start)} – ${dayOf(ev.end)} · PGA Tour` : 'PGA Tour';
  if (!ev) return [empty('No event on the board yet', "The next PGA Tour event's chances go up once its field is set, usually early in tournament week."), recordCard('Track record', [['All picks', board.record.all]])];
  const players = showAll ? ev.players : ev.players.slice(0, 40);
  const more = el('button', { class: 'tsl-btn tsl-mt-2', type: 'button', text: showAll ? 'Show the top 40' : `Show all ${ev.players.length}` });
  more.addEventListener('click', () => { showAll = !showAll; render(board); });
  const picks = ev.picks || [];
  const label = { win: 'Win', top10: 'Top 10', makeCut: 'Make the cut' };
  return [
    el('section', { class: 'tsl-card tsl-stack' }, [
      el('p', { class: 'tsl-text', text: ev.lockedAt ? 'Chances locked when the first group teed off. They\'re graded when the event ends.' : `Chances update until the first tee time. ${ev.cut ? 'Top 65 and ties make the cut after two rounds.' : 'No cut this week.'}` }),
      el('div', { class: 'tsl-row' }, Object.entries(label).filter(([m]) => picks.some(p => p.market === m)).map(([m, text]) => el('span', { class: 'tsl-badge', text: `${text}: ${picks.filter(p => p.market === m).map(p => `${p.player} ${pct(p.chance)}`).join(', ')}` })))
    ]),
    el('section', { class: 'tsl-card tsl-stack' }, [
      el('h2', { class: 'tsl-h3', text: `The field · ${ev.fieldSize} players` }),
      table(['Player', 'Win', 'Top 5', 'Top 10', 'Top 20', 'Make cut'], players.map(p => [p.name, pct(p.win), pct(p.top5), pct(p.top10), pct(p.top20), ev.cut ? pct(p.makeCut) : '—'])),
      ev.players.length > 40 ? more : null,
      el('p', { class: 'tsl-fine', text: `From each player's recent rounds against the field (${board.model.roundsOnFile.toLocaleString()} rounds on file), simulated 10,000 times. Players with few rounds on file are treated as about average.` })
    ]),
    recordCard('Track record', [['Win picks', board.record.win], ['Top-10 picks', board.record.top10], ['Make-the-cut picks', board.record.makeCut]])
  ];
}

// ----------------------------------------------------------------- soccer
let league = 'All';
function soccer(board) {
  $('pageTitle').textContent = 'Soccer';
  $('pageDate').textContent = 'Premier League · Champions League · MLS';
  const leagues = ['All', ...new Set(board.matches.map(m => m.leagueName))];
  const pills = el('div', { class: 'tsl-row', role: 'group', 'aria-label': 'League' }, leagues.map(l => {
    const b = el('button', { class: 'tsl-pill', type: 'button', 'aria-pressed': l === league ? 'true' : 'false', text: l });
    b.addEventListener('click', () => { league = l; render(board); });
    return b;
  }));
  const shown = board.matches.filter(m => league === 'All' || m.leagueName === league);
  const card = m => {
    const line = m.line && [m.line.home, m.line.draw, m.line.away].every(v => v !== null) ? `${m.line.provider}: ${m.home.abbr} ${price(m.line.home)}, draw ${price(m.line.draw)}, ${m.away.abbr} ${price(m.line.away)}` : null;
    const score = m.state === 'pre' ? null : `${m.state === 'post' ? 'Final' : m.detail}: ${m.home.score ?? 0}–${m.away.score ?? 0}`;
    return el('article', { class: 'tsl-card tsl-stack' }, [
      el('p', { class: 'tsl-label', text: `${m.leagueName} · ${time(m.start)}` }),
      el('h2', { class: 'tsl-h3', text: `${m.home.name} vs ${m.away.name}` }),
      score ? el('p', { class: 'tsl-meta', text: score }) : null,
      el('div', { class: 'tsl-tiles' }, [[`${m.home.abbr} win`, m.chances.home], ['Draw', m.chances.draw], [`${m.away.abbr} win`, m.chances.away], ['Over 2.5 goals', m.chances.over25]]
        .map(([l, v]) => el('div', { class: 'tsl-tile' }, [el('p', { class: 'tsl-tile__label', text: l }), el('p', { class: 'tsl-tile__value', text: pct(v) })]))),
      el('p', { class: 'tsl-text', text: `Most likely score ${m.chances.likelyScore}. Expected goals ${m.xg.home}–${m.xg.away}.` }),
      m.scorers.length ? el('p', { class: 'tsl-text', text: `To score anytime${m.lineupPosted ? ' (lineups posted)' : ''}: ${m.scorers.slice(0, 4).map(s => `${s.name}${s.role === 'bench' ? ' (bench)' : ''} ${pct(s.chance)}`).join(', ')}` }) : null,
      m.out?.length ? el('p', { class: 'tsl-fine', text: `Left out: ${m.out.slice(0, 4).map(o => `${o.name} (${o.why})`).join('; ')}` }) : null,
      line ? el('p', { class: 'tsl-fine', text: `Sportsbook line for reference (${line}).` }) : null
    ]);
  };
  return [
    el('section', { class: 'tsl-card' }, [pills]),
    ...(shown.length ? shown.map(card) : [empty('No matches in the next few days', 'Matches show up a few days before kickoff.')]),
    el('p', { class: 'tsl-fine', text: 'Chances come from each team\'s goals scored and allowed this season, plus home field. Before lineups are posted, goal scorer chances assume a player plays about as often as he has, and players who've missed their team's last 2 matches are left out. Once lineups are posted (about an hour before kickoff), starters, subs and players not in the squad are handled separately.' }),
    recordCard('Track record', [['Result picks', board.record.result], ['Goal scorer picks', board.record.scorer]])
  ];
}

// ----------------------------------------------------------------- tennis
let tour = 'atp';
function tennis(board) {
  $('pageTitle').textContent = 'Tennis';
  $('pageDate').textContent = "Men's (ATP) and women's (WTA) singles";
  const pills = el('div', { class: 'tsl-row', role: 'group', 'aria-label': 'Tour' }, [['atp', "Men's (ATP)"], ['wta', "Women's (WTA)"]].map(([t, l]) => {
    const b = el('button', { class: 'tsl-pill', type: 'button', 'aria-pressed': t === tour ? 'true' : 'false', text: l });
    b.addEventListener('click', () => { tour = t; render(board); });
    return b;
  }));
  const shown = board.matches.filter(m => m.tour === tour);
  const who = p => `${p.name}${p.rank ? ` (#${p.rank})` : ''}`;
  const status = m => (m.state === 'pre' ? time(m.start) : m.state === 'post' ? `Final${m.players.find(p => p.winner) ? `: ${m.players.find(p => p.winner).name} won` : ''}` : `Live · ${m.detail}`);
  return [
    el('section', { class: 'tsl-card' }, [pills]),
    shown.length ? el('section', { class: 'tsl-card tsl-stack' }, [
      table(['Match', 'Chance', 'Event', 'When'], shown.map(m => {
        const [a, b] = m.players, fav = a.chance >= b.chance ? a : b;
        return [`${who(a)} vs ${who(b)}`, `${fav.name} ${pct(fav.chance)}`, `${m.event} · ${m.round}${m.sets === 5 ? ' · best of 5' : ''}`, status(m)];
      })),
      el('p', { class: 'tsl-fine', text: `Chances come from the two players' ranking points, fitted on finished matches (${board.model.fittedOn === 'archive' ? 'our own graded matches' : 'recent tournaments'}). Best-of-five matches favor the better player more.` })
    ]) : empty('No matches right now', 'Matches show up the day before they\'re played. The tennis season starts again in late December, with the Australian Open in January.'),
    recordCard('Track record', [['Last 30 days', board.record.last30, 'favorites'], ['Season', board.record.season, 'favorites']])
  ];
}

let current = null;
function render(board) {
  current = board;
  const sport = document.body.dataset.page;
  const parts = sport === 'golf' ? golf(board) : sport === 'soccer' ? soccer(board) : tennis(board);
  $('skeleton').hidden = true;
  $('content').replaceChildren(...parts.filter(Boolean));
  $('updated').textContent = `Updated ${new Date(board.generatedAt).toLocaleString('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric', hour: 'numeric', minute: '2-digit' })} ET`;
}

if (typeof window !== 'undefined') {
  const sport = document.body.dataset.page;
  getJson(`${sport}_board.json`).then(render).catch(() => {
    $('skeleton').hidden = true;
    setNotice({ kind: 'warn', title: 'Not ready yet. ', text: `The ${sport} board is being built for the first time. Check back in an hour.` });
  });
}
