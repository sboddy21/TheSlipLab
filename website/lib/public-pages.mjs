// Public, search-friendly pages: one per sport, at a plain address such as
// /free-nba-picks. Each is rendered on the server (so search engines read the
// full text without running any script) from the same data as the Free picks
// page and the public track record: today's free pick for that sport, how the
// model has done, how the pick is made, and a few common questions.
import { SITE } from './free-picks.mjs';

const esc = s => String(s ?? '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;');

// Set to false to show only a teaser (sport, game and time) and keep the pick
// itself for signed-in accounts.
export const SHOW_PICK_PUBLICLY = true;

export const PUBLIC_PAGES = {
  'free-nba-picks': {
    sport: 'NBA', record: 'NBA', og: 'nba', board: '/nba.html',
    title: 'Free NBA Pick Today: Player Points Projection',
    h1: 'Free NBA pick today',
    description: "Today's free NBA pick from The Slip Lab: the top player points projection for tonight's games, with the sportsbook line and season average, plus every projection graded in public.",
    lead: "The top points projection on tonight's NBA slate, for games that haven't tipped off yet. Free, every day there are games.",
    method: [
      "Each player's projection starts from their minutes and usage this season, then adjusts for the opponent, pace, rest and who's in or out tonight.",
      "The free pick is the highest points projection among players in games that haven't started. The sportsbook line is shown next to it so you can compare.",
      "Every projection is graded against the final box score the next morning, and the typical miss is published on the track record page."
    ],
    faq: [
      ['When is the free NBA pick posted?', "Projections update through the day as injury news and starting lineups come in. The free pick always comes from games that haven't tipped off yet."],
      ['Is this betting advice?', "No. It's a model projection for research, not a recommendation to bet. Projections miss, and every miss is published."],
      ['Where are the rebounds, assists and threes projections?', 'Members see the full board: every player, every stat, with the chance of going over each line.']
    ]
  },
  'nhl-anytime-goal-scorer-picks': {
    sport: 'NHL', record: 'NHL', og: 'nhl', board: '/nhl.html',
    title: 'NHL Anytime Goal Scorer Pick Today',
    h1: 'NHL anytime goal scorer pick today',
    description: "Today's free NHL anytime goal scorer pick from The Slip Lab: the skater with the highest chance to score tonight, and how past goal picks have actually done.",
    lead: "The skater most likely to score tonight, as a percentage chance, for games that haven't started. Free, every day there are games.",
    method: [
      "Each skater's goal chance comes from their shots and expected goals, ice time, power-play role, the opposing goalie and defense, and whether they're playing at home.",
      'The chances are checked against what actually happened each night and corrected when they run high or low.',
      'The free pick is the highest goal chance among skaters in games that haven\'t started.'
    ],
    faq: [
      ['What does a 40% chance mean?', "It's the model's estimate that he scores at least once tonight. The table above shows how often skaters at each chance actually scored, so you can judge it yourself. Even the top pick doesn't score most nights; that's normal for goals."],
      ['Is this betting advice?', "No. It's a model estimate for research, not a recommendation to bet."],
      ['Where are the other skaters?', 'Members see every skater on every team with their goal chance, shots projection and line role.']
    ]
  },
  'nfl-anytime-touchdown-picks': {
    sport: 'NFL', record: 'NFL', og: 'nfl-touchdown-ai', board: '/nfl-touchdown-ai.html',
    title: 'NFL Anytime Touchdown Pick Today',
    h1: 'NFL anytime touchdown pick today',
    description: "Today's free NFL anytime touchdown pick from The Slip Lab: the player with the highest touchdown chance in today's games, and how past touchdown picks have actually done.",
    lead: "The player with the highest chance to score a touchdown in today's NFL games, before kickoff. Free on every game day.",
    method: [
      "Each player's touchdown chance comes from their share of red-zone carries and targets, the team's projected points, the opposing defense, and the weather.",
      'The chances are compared with what actually happened every week and corrected when they run high or low.',
      "The free pick is the highest chance among players in today's games that haven't kicked off."
    ],
    faq: [
      ['Is there a pick every day?', 'Only on days with NFL games, which is usually Thursday, Sunday and Monday.'],
      ['Is this betting advice?', "No. It's a model estimate for research, not a recommendation to bet."],
      ['Where are the other players?', 'Members see the full touchdown board for every game, with yardage projections.']
    ]
  },
  'free-college-basketball-picks': {
    sport: 'College basketball', record: 'NCAAM', og: 'ncaam', board: '/ncaam.html',
    title: 'Free College Basketball Pick Today',
    h1: 'Free college basketball pick today',
    description: "Today's free college basketball pick from The Slip Lab: the team with the highest win chance in today's games, and the full graded record of past winner picks.",
    lead: "The team most likely to win in today's college basketball games, as a percentage chance, before tip-off. Free, every day there are games.",
    method: [
      "Each game gets a win chance from the two teams' strength this season, adjusted for the quality of who they've played and where the game is.",
      'Win chances are checked against what actually happened and corrected when they run high or low.',
      "The free pick is the team with the highest win chance among games that haven't tipped off."
    ],
    faq: [
      ['Are these against the spread?', 'No. The free pick is the straight-up winner. Members also see projected scores and spreads.'],
      ['Is this betting advice?', "No. It's a model estimate for research, not a recommendation to bet."],
      ['How have the picks done?', 'The record above counts every winner pick this season, right and wrong.']
    ]
  }
};

export const publicPath = slug => `/${slug}`;
const longDate = date => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', weekday: 'long', month: 'long', day: 'numeric', year: 'numeric' }).format(new Date(`${date}T12:00:00Z`));
const shortDate = date => new Intl.DateTimeFormat('en-US', { timeZone: 'UTC', month: 'short', day: 'numeric' }).format(new Date(`${date}T12:00:00Z`));

function pickCard(pick, page) {
  if (!pick) {
    return `<section class="tsl-card tsl-card--lg">
        <p class="tsl-label">${esc(page.sport)}</p>
        <h2 class="tsl-h2 tsl-mt-1">No pick right now</h2>
        <p class="tsl-text tsl-mt-1">Either there are no games today or they've already started. A new pick goes up every morning there are games. Create a free account and it comes to your inbox.</p>
      </section>`;
  }
  if (!SHOW_PICK_PUBLICLY) {
    return `<section class="tsl-card tsl-card--lg">
        <p class="tsl-label">${esc(pick.sport)} · ${esc(pick.startLabel)}</p>
        <h2 class="tsl-h2 tsl-mt-1">Today's pick is up</h2>
        <p class="tsl-meta">${esc(pick.matchup)}</p>
        <p class="tsl-text tsl-mt-1">See it free with an account.</p>
      </section>`;
  }
  return `<article class="tsl-card tsl-card--lg">
        <p class="tsl-label">${esc(pick.sport)} · ${esc(pick.startLabel)}${pick.started ? ' · game under way' : ''}</p>
        <h2 class="tsl-h2 tsl-mt-1">${esc(pick.headline)}</h2>
        <p class="tsl-meta">${esc(pick.matchup)}</p>
        <p class="tsl-stat__value tsl-stat__value--md tsl-mt-2">${esc(pick.stat)}</p>
        <p class="tsl-fine">${esc(pick.statLabel)}</p>
        ${pick.detail ? `<p class="tsl-text tsl-mt-1">${esc(pick.detail)}</p>` : ''}
      </article>`;
}

function recordCard(record) {
  if (!record) return '';
  const table = record.table?.rows?.length ? `
        <h3 class="tsl-h3 tsl-mt-2">${esc(record.table.title)}</h3>
        <p class="tsl-fine">${esc(record.table.caption)}</p>
        <div class="tsl-table-wrap tsl-mt-1"><table class="tsl-table">
          <thead><tr>${record.table.columns.map(c => `<th scope="col">${esc(c)}</th>`).join('')}</tr></thead>
          <tbody>${record.table.rows.map(r => `<tr>${r.map(c => `<td>${esc(c)}</td>`).join('')}</tr>`).join('')}</tbody>
        </table></div>` : '';
  return `<section class="tsl-card tsl-card--lg" aria-labelledby="recordTitle">
        <p class="tsl-label">Graded in public</p>
        <h2 class="tsl-h2 tsl-mt-1" id="recordTitle">How the ${esc(record.name)} picks have done</h2>
        <p class="tsl-stat__value tsl-stat__value--md tsl-mt-2">${esc(record.headline?.value)}</p>
        <p class="tsl-fine">${esc(record.headline?.label)}</p>
        ${record.detail ? `<p class="tsl-text tsl-mt-1">${esc(record.detail)}</p>` : ''}
        ${record.note ? `<p class="tsl-text tsl-mt-1">${esc(record.note)}</p>` : ''}${table}
        <p class="tsl-text tsl-mt-2"><a href="/results.html">See every graded pick, misses included</a></p>
      </section>`;
}

export function renderPublicPage(slug, { free, track }) {
  const page = PUBLIC_PAGES[slug];
  if (!page) return null;
  const pick = (free?.picks || []).find(p => p.sport === page.sport) || null;
  const record = (track?.sports || []).find(s => s.sport === page.record) || null;
  const url = `${SITE}${publicPath(slug)}`;
  const date = free?.date;
  const title = `${page.title}${date ? ` (${shortDate(date)})` : ''} · The Slip Lab`;
  const image = `${SITE}/og/${page.og}.jpg`;
  const others = Object.entries(PUBLIC_PAGES).filter(([s]) => s !== slug);
  const faqLd = { '@context': 'https://schema.org', '@type': 'FAQPage', mainEntity: page.faq.map(([q, a]) => ({ '@type': 'Question', name: q, acceptedAnswer: { '@type': 'Answer', text: a } })) };
  const signup = `/account.html?mode=signup&amp;redirect=/free-picks.html`;
  return `<!doctype html>
<html lang="en">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>${esc(title)}</title>
<meta name="description" content="${esc(page.description)}">
<meta name="theme-color" content="#2348C7">
<link rel="canonical" href="${url}">
<meta property="og:type" content="website">
<meta property="og:site_name" content="The Slip Lab">
<meta property="og:title" content="${esc(title)}">
<meta property="og:description" content="${esc(page.description)}">
<meta property="og:url" content="${url}">
<meta property="og:image" content="${image}">
<meta property="og:image:width" content="1200">
<meta property="og:image:height" content="630">
<meta name="twitter:card" content="summary_large_image">
<meta name="twitter:site" content="@TheSlip_Lab">
<meta name="twitter:image" content="${image}">
<link rel="icon" href="/favicon.ico">
<link rel="manifest" href="/manifest.webmanifest">
<link rel="apple-touch-icon" href="/icons/apple-touch-icon.png">
<link rel="preconnect" href="https://fonts.googleapis.com">
<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Space+Grotesk:wght@500;600;700&family=Inter:wght@400;500;600;700&display=swap">
<link rel="stylesheet" href="/assets/tsl/tsl.css">
<script type="module" src="/assets/tsl/shell.js"></script>
<script type="module" src="/assets/account-client.js"></script>
<script defer src="/_vercel/insights/script.js"></script>
<script type="application/ld+json">${JSON.stringify(faqLd).replace(/</g, '\\u003c')}</script>
</head>
<body data-page="${esc(slug)}">
<a class="tsl-skip" href="#main">Skip to content</a>
<div class="tsl-app">
  <tsl-sidebar active="free"></tsl-sidebar>
  <main id="main" class="tsl-app__main">
    <section class="tsl-card tsl-card--lg">
      <p class="tsl-meta">${date ? esc(longDate(date)) : 'Today'}</p>
      <h1 class="tsl-h1">${esc(page.h1)}</h1>
      <p class="tsl-lead tsl-mt-1">${esc(page.lead)}</p>
    </section>

    <div class="tsl-split">
      <div class="tsl-split__main tsl-stack">
      ${pickCard(pick, page)}
      ${recordCard(record)}
      <section class="tsl-card tsl-card--lg tsl-stack" aria-labelledby="methodTitle">
        <h2 class="tsl-h2" id="methodTitle">How this pick is made</h2>
        ${page.method.map(p => `<p class="tsl-text">${esc(p)}</p>`).join('\n        ')}
        <p class="tsl-fine">Picks are model forecasts, not guarantees, and not advice to bet. 21+.</p>
      </section>
      <section class="tsl-card tsl-card--lg tsl-stack" aria-labelledby="faqTitle">
        <h2 class="tsl-h2" id="faqTitle">Questions</h2>
        ${page.faq.map(([q, a]) => `<h3 class="tsl-h3">${esc(q)}</h3>\n        <p class="tsl-text">${esc(a)}</p>`).join('\n        ')}
      </section>
      </div>

      <aside class="tsl-split__side tsl-stack">
        <section class="tsl-card" aria-labelledby="emailTitle">
          <h2 class="tsl-h3" id="emailTitle">Get it free every day</h2>
          <p class="tsl-text tsl-mt-1">A free account gets the top pick in every sport, by email or phone alert, each afternoon.</p>
          <a class="tsl-btn tsl-btn--primary tsl-mt-2" href="${signup}">Create a free account</a>
        </section>
        <section class="tsl-card tsl-card--dark">
          <p class="tsl-label">Members</p>
          <h2 class="tsl-h3 tsl-mt-1">The full ${esc(page.sport)} board</h2>
          <p class="tsl-text tsl-mt-1">Every player and every game, updated through the day, with the complete graded history.</p>
          <a class="tsl-btn tsl-btn--lime tsl-mt-2" href="/account.html?plan=weekly">Unlock everything from $5 a week</a>
        </section>
        <section class="tsl-card" aria-labelledby="moreTitle">
          <h2 class="tsl-h3" id="moreTitle">More free picks</h2>
          <ul class="tsl-list tsl-mt-1">
            ${others.map(([s, p]) => `<li><a href="${publicPath(s)}">${esc(p.h1.replace(/^Free /, '').replace(/^./, c => c.toUpperCase()))}</a></li>`).join('\n            ')}
          </ul>
        </section>
        <section class="tsl-card" aria-labelledby="followTitle">
          <h2 class="tsl-h3" id="followTitle">Follow along</h2>
          <p class="tsl-text tsl-mt-1">Picks post before the games and get graded the next morning.</p>
          <div class="tsl-row tsl-mt-2">
            <a class="tsl-btn" href="https://x.com/TheSlip_Lab" target="_blank" rel="noopener">Follow on X</a>
            <a class="tsl-btn" href="https://discord.gg/kyQcRMq9AZ" target="_blank" rel="noopener">Join the Discord</a>
          </div>
        </section>
      </aside>
    </div>

    <tsl-footer></tsl-footer>
  </main>
</div>
</body>
</html>
`;
}
