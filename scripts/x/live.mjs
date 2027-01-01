// Live and weekly posts for X and Discord (owner, Dec 31 2026: "make new posts
// that matter", picked from the Dec 25-31 X export):
//   - live first baskets: the hand-posted ones did 152-359 views, even the
//     long shots, so the bot now posts each game's first basket right after it
//     happens, with the chance our morning sheet gave the scorer;
//   - a weekly betting-math tool card on Fridays: the copy-paste prompt post
//     was the most saved post of the week.
import { scoreboardGames, firstBasket, buildFirstBasketFeed, onBoard, longShot, xPostText } from '../../website/lib/nba-first-basket-live.mjs';
import { easternDate, easternParts } from './posts.mjs';

const ESPN = 'https://site.api.espn.com/apis/site/v2/sports/basketball/nba';
const MIN = 60_000;
export const LIVE_WINDOW = 45 * MIN;   // post only while the game is young
export const LIVE_LIMIT = 5;           // live posts a day on X, on top of the daily limit

const slateDay = now => easternDate(Number(now) - 6 * 60 * MIN);

// ESPN's scoreboard and the play-by-play of games that tipped off in the last
// 45 minutes. Never throws: no live data just means no live post this run.
export async function loadLiveFirstBaskets(now, { sheet = null, fetcher = fetch } = {}) {
  try {
    const get = async url => { const r = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(15_000) }); if (!r.ok) throw new Error(`ESPN ${r.status}`); return r.json(); };
    const games = scoreboardGames(await get(`${ESPN}/scoreboard?dates=${slateDay(now).replaceAll('-', '')}`));
    const young = games.filter(g => g.state !== 'pre' && now - Date.parse(g.start) <= LIVE_WINDOW && now >= Date.parse(g.start));
    if (!young.length) return { games, baskets: [] };
    const summaries = new Map();
    for (const g of young) { try { summaries.set(g.gameId, await get(`${ESPN}/summary?event=${g.gameId}`)); } catch { /* next run */ } }
    const today = sheet?.date === slateDay(now) ? sheet : null;
    return buildFirstBasketFeed({ games: young, summaries, sheet: today, now });
  } catch (error) {
    console.log(`Live first baskets: ${error.message}`);
    return null;
  }
}

// One post per first basket of a game that tipped off in the last 45 minutes.
// Hits on our sheet first. Ids are per game, so a game never posts twice.
const lastName = n => String(n).trim().split(/\s+/).slice(1).join(' ') || String(n);

export function liveFirstBasketPosts(feed, now) {
  if (!feed?.baskets?.length) return [];
  const start = id => Date.parse((feed.games || []).find(g => g.gameId === id)?.start || '');
  return feed.baskets
    .filter(b => Number.isFinite(start(b.gameId)) && now - start(b.gameId) <= LIVE_WINDOW)
    .sort((a, b) => Number(onBoard(b)) - Number(onBoard(a)))
    .map(b => {
      const verdict = b.board?.chance != null
        ? { text: `${longShot(b) ? 'Long shot' : 'Our chance'} · No. ${b.board.rank} of ${b.board.of} on our sheet`, right: `${b.board.chance}%` }
        // Not on the sheet: the % belongs to our top pick, so his name sits beside it.
        : b.board?.top ? { text: `Our top pick was ${b.board.top.name} · ${lastName(b.scorer.name)} was not on our sheet`, right: `${b.board.top.chance}%` } : null;
      return {
        id: `nba-fb-live:${b.gameId}`, sport: 'NBA', kind: 'live', date: slateDay(now),
        text: xPostText(b),
        image: { kind: 'sheet', sport: 'NBA', title: 'First Basket', subtitle: `${b.score.away} @ ${b.score.home} · ${b.when}`,
          sections: [{ heading: `${b.scorer.name} · ${b.team}`, lines: [
            { text: b.shot, right: `${b.score.away} ${b.score.awayScore}, ${b.score.home} ${b.score.homeScore}` },
            ...(verdict ? [verdict] : [])] }],
          minHeight: 640, footer: 'Chances from our first-basket sheet, saved before tip-off.' }
      };
    });
}

// ----------------------------------------------------------- weekly tool card

const pct = v => `${(Math.round(v * 1000) / 10).toFixed(1)}%`;
export const breakEven = price => (price < 0 ? -price / (-price + 100) : 100 / (price + 100));

export const TOOLS = [
  { key: 'break-even', title: 'What Does the Price Need?', subtitle: 'Break-even win rate for any price',
    text: 'Save this one 🧪\n\nEvery price is a percentage in disguise. -110 needs to win 52.4% of the time just to break even. +500 needs 16.7%.\n\nIf you think it happens more often than that, it\'s worth a look. If not, it\'s a pass.\n\n#SportsBetting',
    sections: [{ heading: 'The price → how often it has to win', lines: [-200, -150, -110, 100, 150, 300, 500].map(p => ({ text: p > 0 ? `+${p}` : String(p), right: pct(breakEven(p)) })) },
      { heading: 'Do it yourself', lines: [{ dim: true, text: 'Minus price, like -150: 150 divided by 250 = 60%' }, { dim: true, text: 'Plus price, like +300: 100 divided by 400 = 25%' }] }],
    footer: 'No price is good or bad by itself. It depends on how often it really happens.' },
  { key: 'parlay-math', title: 'Parlay Math', subtitle: 'How often every leg hits',
    text: 'Save this before your next parlay 🧪\n\nFour legs that each hit 80% of the time all hit together just 41% of the time.\n\nEvery leg you add multiplies, so check that the payout grows faster than the chance shrinks.\n\n#SportsBetting',
    sections: [{ heading: 'Each leg 80% likely', lines: [2, 3, 4, 5, 6].map(n => ({ text: `${n} legs`, right: pct(0.8 ** n) })) },
      { heading: 'Each leg 60% likely', lines: [2, 3, 4].map(n => ({ text: `${n} legs`, right: pct(0.6 ** n) })) }],
    footer: 'Multiply each leg\'s chance. Legs from the same game move together, so these are a rough guide.' },
  { key: 'ai-check', title: 'Make Your AI Check First', subtitle: 'Paste this before you ask about a bet',
    text: 'Copy-paste prompt for Claude, ChatGPT or Grok 🧪\n\nIt makes your AI look up injuries and prices instead of guessing, show the break-even math, and say "pass" when the numbers don\'t support the bet.\n\nPrompt is in the image.\n\n#SportsBetting',
    sections: [{ heading: 'The prompt', lines: [
      { text: '1. Look up today\'s injury report. Don\'t guess.' }, { text: '2. Find the current price at two or more books.' },
      { text: '3. Turn the best price into a break-even %.' }, { text: '4. Give your honest chance, with reasons for and against.' },
      { text: '5. If your chance isn\'t above break-even, say pass.' }] }],
    footer: 'An AI that can\'t look things up will guess. Make it show its sources.', minHeight: 700 },
  { key: 'line-shop', title: 'Shop the Price', subtitle: 'The same bet at two books',
    text: 'The easiest win in betting is free 🧪\n\nWin 53% of bets at -110 and you\'re up 1.2 units per 100. Win the same 53% at -105 and you\'re up 3.5.\n\nSame picks, about three times the profit. Check two or three books before you bet.\n\n#SportsBetting',
    sections: [{ heading: 'Needs to win', lines: [{ text: '-110', right: pct(breakEven(-110)) }, { text: '-105', right: pct(breakEven(-105)) }, { text: '+450', right: pct(breakEven(450)) }, { text: '+500', right: pct(breakEven(500)) }] },
      { heading: '100 bets, 53 wins, 1 unit each', lines: [{ text: 'At -110', right: '+1.2 units' }, { text: 'At -105', right: '+3.5 units' }] }],
    footer: 'Small price differences add up over a season.' }
];

// Fridays, 12:00-16:00 ET, one card, rotating through TOOLS.
export function weeklyTool(ledger, now) {
  const date = easternDate(now), { minutes } = easternParts(now);
  if (new Date(`${date}T12:00:00Z`).getUTCDay() !== 5 || minutes < 12 * 60 || minutes > 16 * 60) return null;
  const tool = TOOLS[(ledger?.posts || []).filter(p => p.kind === 'tool').length % TOOLS.length];
  return { id: `tool:${date}`, kind: 'tool', sport: 'ALL', date, closesAt: Date.parse(`${date}T21:00:00Z`), text: tool.text,
    image: { kind: 'sheet', sport: 'ALL', title: tool.title, subtitle: tool.subtitle, sections: tool.sections, footer: tool.footer, ...(tool.minHeight ? { minHeight: tool.minHeight } : {}) } };
}

// ---------------------------------------------------------------- goalie alerts
// Backup in net (Jan 1 2027): when a team's usual starter sits and the goalie
// in for him is confirmed (Daily Faceoff), from 4 hours to 10 minutes before
// puck drop, with what it does to the other team's scorers. At most
// GOALIE_ALERT_LIMIT a day on X. Ids are per game and team: never posted twice.
export const GOALIE_ALERT_LIMIT = 2;
const clock = iso => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', hour: 'numeric', minute: '2-digit' }).format(new Date(iso));
export function goalieAlerts(board, now) {
  if (board?.sport !== 'NHL') return [];
  const out = [];
  for (const game of board.games || []) {
    const start = Date.parse(game.startTimeUTC), until = start - now;
    if (!game.goalies || !(until <= 4 * 60 * MIN && until >= 10 * MIN)) continue;
    for (const [side, other] of [['away', 'home'], ['home', 'away']]) {
      const g = game.goalies[side];
      if (!g?.alert || g.status !== 'confirmed') continue;
      const team = game[side].abbreviation, opp = game[other].abbreviation;
      const shooters = (board.players || []).filter(p => String(p.gameId) === String(game.gameId) && p.team === opp && Number.isFinite(p.goalProbabilityVsUsual))
        .sort((a, b) => b.goalProbability - a.goalProbability).slice(0, 3);
      const effect = `+${g.effect.toFixed(1)}`;
      out.push({
        id: `nhl-goalie:${game.gameId}:${team}`, sport: 'NHL', kind: 'alert', date: easternDate(now), closesAt: start,
        text: [`🥅 BACKUP IN NET: ${team}`, '', `${g.name} starts for ${team} ${side === 'home' ? 'vs' : 'at'} ${opp} tonight (confirmed). ${g.usualName ? `${g.usualName} sits.` : ''}`.trim(), '',
          `With him in net, we add about ${g.effect.toFixed(1)} goals to ${opp}'s night.`,
          ...(shooters.length ? ['', `${opp} goal chances tonight (with ${g.usualName || 'the usual starter'} in net):`, ...shooters.map(p => `${p.playerName} ${Math.round(p.goalProbability)}% (${Math.round(p.goalProbabilityVsUsual)}%)`)] : []),
          '', `Puck drop ${clock(game.startTimeUTC)} ET`, '', `#NHL #${team} #${opp}`].join('\n'),
        image: { kind: 'sheet', sport: 'NHL', title: 'Backup In Net', subtitle: `${game.away.abbreviation} @ ${game.home.abbreviation} · ${clock(game.startTimeUTC)} ET`,
          sections: [{ heading: `${g.name} · ${team}`, lines: [
            { text: `In for ${g.usualName || 'the usual starter'} · confirmed`, right: `${effect} GA` },
            ...shooters.map(p => ({ text: `${p.playerName} · ${Math.round(p.goalProbabilityVsUsual)}% with ${g.usualName || 'the usual starter'} in net`, right: `${Math.round(p.goalProbability)}%` }))] }],
          minHeight: 640, footer: 'GA: goals against added on a normal night of shots. Goal chances: our model.' }
      });
    }
  }
  return out.sort((a, b) => a.closesAt - b.closesAt);
}
