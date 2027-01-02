// Builds The Slip Lab's X posts from the site's own published data. Every
// number in a post is a number on the site; nothing is added. Pure functions:
// scripts/x/run.mjs decides when each post is due and sends it.
//
// Posts: NBA top scoring projections, NHL most likely goal scorers and NFL
// Touchdown AI top 3 (before games), each graded the next morning, and a
// Monday scoreboard from the track record.

import { topScorers } from '../nfl/touchdown_ai_core.mjs';
import { half } from '../../website/lib/player-number.mjs';
import { farFromLine } from '../../website/lib/model-line.mjs';

// Post text never contains a link: X charges about 13x more for a post with a
// URL and shows it to fewer people. The site link lives in the bio and in the image.
export const SITE = 'thesliplab.com';
const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
const f1 = v => Number(v).toFixed(1);
const pct = v => `${Math.round(v)}%`;
const MIN = 60_000, HOUR = 60 * MIN;

// Calendar date in New York for a time.
// A recap can post days late (it waits until every pick is graded). Then
// "Last night's"/"Yesterday's" is wrong: name the day instead (Dec 29 2026).
export function recapDay(date, now) {
  if (!date || date === easternDate(now - 86_400_000)) return null;
  const d = new Date(`${date}T12:00:00Z`);
  const day = d.toLocaleDateString('en-US', { weekday: 'long', timeZone: 'UTC' });
  const short = d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });
  return now - d.getTime() < 6 * 86_400_000 ? day : short;
}
export function datedRecap(post, now) {
  if (post?.kind !== 'recap') return post;
  const day = recapDay(post.date, now);
  if (!day) return post;
  const fix = s => (typeof s === 'string' ? s.replace(/\b(Last night's|Yesterday's)/g, `${day}'s`).replace(/\b(Last night|Yesterday)\b/g, day) : s);
  const fixImage = img => img && ({ ...img, title: fix(img.title), sections: img.sections?.map(sec => ({ ...sec, heading: fix(sec.heading) })) });
  return { ...post, text: fix(post.text), image: Array.isArray(post.image) ? post.image.map(fixImage) : fixImage(post.image) };
}

export function easternDate(time) {
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(time));
}
export function easternParts(time) {
  const parts = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', weekday: 'short', hour: 'numeric', minute: 'numeric', hourCycle: 'h23' }).formatToParts(new Date(time)).map(p => [p.type, p.value]));
  return { weekday: parts.weekday, minutes: Number(parts.hour) * 60 + Number(parts.minute) };
}
export const previousDate = date => new Date(Date.parse(`${date}T12:00:00Z`) - 24 * HOUR).toISOString().slice(0, 10);
export const shortDate = date => new Date(`${date}T12:00:00Z`).toLocaleDateString('en-US', { month: 'short', day: 'numeric', timeZone: 'UTC' });

// Window for a pregame post: from 100 to 20 minutes before the first start.
export const PREGAME_OPEN = 100 * MIN, PREGAME_CLOSE = 20 * MIN;
// NFL goes out earlier: 5 1/4 hours before the day's first kickoff (3:00 PM for
// an 8:15 PM game, 7:45 AM for a 1:00 PM Sunday) so people have time to use it,
// and can still go out up to an hour before kickoff if an earlier run missed.
export const NFL_OPEN = 315 * MIN, NFL_CLOSE = 60 * MIN;
// Nothing goes out overnight: a window that opens before 7:30 AM ET (a 9:30 AM
// London kickoff, say) starts at 7:30 instead, if there's still time.
export const EARLIEST_POST = 7.5 * 60;
export const inPregameWindow = (firstStart, now, open = PREGAME_OPEN, close = PREGAME_CLOSE) =>
  firstStart - now <= open && firstStart - now >= close && easternParts(now).minutes >= EARLIEST_POST;

// Length as X counts it: a link is 23 characters, an emoji 2.
export function xLength(text) {
  const links = text.match(/\b(?:https?:\/\/)?(?:[a-z0-9-]+\.)+(?:com|net|org|io|co|ai|ly)\b(?:\/[^\s]*)?/gi) || [];
  let rest = text; for (const l of links) rest = rest.replace(l, '');
  return links.length * 23 + [...rest].reduce((n, ch) => n + (ch.codePointAt(0) > 0x2000 ? 2 : 1), 0);
}

// ------------------------------------------------------------------ NBA

// "He's out. Who gets the points?" from the NBA scouting cards: for each
// regular out tonight, the teammate whose scoring rose most in the games he
// missed. Goes out 4 1/2 to 1 3/4 hours before the first tip, ahead of the
// top-scorers post. Context, not picks: never graded, and the post says the
// samples are small.
export const WHOS_OUT_OPEN = 270 * MIN, WHOS_OUT_CLOSE = 105 * MIN;
export function nbaWhosOut(cards, page, now) {
  if (cards?.sport !== 'NBA' || cards.date !== easternDate(now) || page?.date !== cards.date) return null;
  if (!(now - Date.parse(cards.generatedAt) <= 3 * HOUR)) return null;
  if (cards.availabilityAt && !(now - Date.parse(cards.availabilityAt) <= 8 * HOUR)) return null;
  const upcoming = (page.games || []).filter(g => Date.parse(g.start) > now && Number(g.status) !== 2 && Number(g.status) !== 3);
  if (!upcoming.length) return null;
  const first = Math.min(...upcoming.map(g => Date.parse(g.start)));
  if (!inPregameWindow(first, now, WHOS_OUT_OPEN, WHOS_OUT_CLOSE)) return null;
  const playing = new Set((page.players || []).filter(p => upcoming.some(g => String(g.id) === String(p.gameId))).map(p => String(p.id)));
  const rows = (cards.outImpact?.points || []).filter(r => playing.has(String(r.player.id))).slice(0, 5);
  if (rows.length < 3) return null;
  const last = name => String(name).split(' ').slice(1).join(' ') || name;
  const lines = rows.slice(0, 3).map(r => `${last(r.out.name)} out: ${r.player.name} ${half(r.with)} → ${half(r.without)}`);
  return {
    id: `nba-whos-out:${cards.date}`, sport: 'NBA', kind: 'context', date: cards.date,
    text: `🏀 He's out. Who gets the points?\n\n${lines.join('\n')}\n\nPoints a game with him playing, then without him. Small samples, so it's context, not picks.\n\n#NBA`,
    image: { kind: 'arrows', title: "He's out. Who gets the points?", subtitle: `NBA · ${shortDate(cards.date)}`,
      rows: rows.map(r => ({ name: r.player.name, meta: `${r.out.name} out · ${r.out.team}`, from: r.with, to: r.without, values: [`${r.gamesWithout} games`, 'without'] })),
      footer: 'Points a game with him playing, then without him. Small samples: context, not picks.' }
  };
}


export function nbaTonight(page, now) {
  if (page?.sport !== 'NBA' || page.date !== easternDate(now)) return null;
  if (!(now - Date.parse(page.projectionsAt || page.generatedAt) <= 3 * HOUR)) return null;
  const upcoming = (page.games || []).filter(g => Date.parse(g.start) > now && Number(g.status) !== 2 && Number(g.status) !== 3);
  if (!upcoming.length) return null;
  const first = Math.min(...upcoming.map(g => Date.parse(g.start)));
  if (!inPregameWindow(first, now)) return null;
  const ids = new Set(upcoming.map(g => String(g.id)));
  const picks = (page.players || [])
    .filter(p => ids.has(String(p.gameId)) && !p.injury && num(p.stats?.points?.projection) !== null)
    .sort((a, b) => b.stats.points.projection - a.stats.points.projection).slice(0, 5)
    .map(p => ({ playerId: String(p.id), gameId: String(p.gameId), name: p.name, team: p.team, opponent: p.opponent, projection: p.stats.points.projection, line: num(p.stats.points.line), season: num(p.stats.points.season) }));
  if (picks.length < 3) return null;
  const anyLine = picks.some(p => p.line !== null);
  const lines = picks.slice(0, 3).map(p => `${p.name} (${p.team}) ${half(p.projection)}${p.line !== null ? ` · line ${p.line}` : ''}`);
  return {
    id: `nba-tonight:${page.date}`, sport: 'NBA', kind: 'tonight', date: page.date, picks,
    text: `🏀 Tonight's top NBA scoring projections\n\n${lines.join('\n')}\n\nTop 5 in the image. Every projection is saved before tip-off and graded tomorrow morning.\n\n#NBA`,
    image: { title: "Tonight's top scoring projections", subtitle: `NBA · ${shortDate(page.date)}`, columns: anyLine ? ['Projection', 'Line', 'Season avg'] : ['Projection', 'Season avg'],
      rows: picks.map(p => ({ name: p.name, meta: `${p.team} vs ${p.opponent}`, values: [half(p.projection), ...(anyLine ? [p.line ?? '—'] : []), p.season !== null ? half(p.season) : '—'] })),
      footer: 'Projections saved before tip-off, graded against the box score.' }
  };
}

// history = nba_projection_history.json. Its game ids are ESPN's and the board's
// NBA.com's, so rows match on slate date + player. A player can have two
// snapshots (one per id source): a settled one wins.
export function nbaRecap(posted, history) {
  if (!posted) return null;
  const rank = { graded: 3, dnp: 2, pending: 1 };
  const best = new Map();
  for (const r of history?.snapshots || []) {
    if (r.date !== posted.date) continue;
    const key = String(r.playerId), had = best.get(key);
    if (!had || (rank[r.status] || 0) > (rank[had.status] || 0)) best.set(key, r);
  }
  const rows = posted.picks.map(p => { const r = best.get(p.playerId); return { ...p, status: r?.status || 'missing', actual: r?.status === 'graded' ? num(r.actual?.points) : null }; });
  if (rows.some(r => r.status === 'pending' || r.status === 'missing')) return null;
  const done = rows.filter(r => r.actual !== null);
  if (done.length < 3) return null;
  const miss = done.reduce((sum, r) => sum + Math.abs(r.projection - r.actual), 0) / done.length;
  const line = r => (r.actual === null ? `${r.name}: did not play` : `${r.name}: ${half(r.projection)} → ${r.actual}`);
  return {
    id: `nba-recap:${posted.date}`, sport: 'NBA', kind: 'recap', date: posted.date,
    text: `🏀 Last night's top projections, graded\n\n${rows.map(line).join('\n')}\n\nAverage miss: ${f1(miss)} points. Every projection is graded, misses included.\n\n#NBA`,
    image: { title: 'Last night, graded', subtitle: `NBA scoring projections · ${shortDate(posted.date)}`, columns: ['Projection', 'Actual', 'Miss'],
      rows: rows.map(r => ({ name: r.name, meta: `${r.team} vs ${r.opponent}`, values: r.actual === null ? [half(r.projection), 'DNP', '—'] : [half(r.projection), String(r.actual), half(Math.abs(r.projection - r.actual))] })),
      footer: `Average miss ${f1(miss)} points. Misses are posted too.` }
  };
}

// ------------------------------------------------------------------ NHL

export function nhlTonight(board, now) {
  if (board?.sport !== 'NHL' || board.date !== easternDate(now) || !(now - Date.parse(board.generatedAt) <= 3 * HOUR)) return null;
  const upcoming = (board.games || []).filter(g => g.state === 'FUT' && Date.parse(g.startTimeUTC) > now);
  if (!upcoming.length) return null;
  const first = Math.min(...upcoming.map(g => Date.parse(g.startTimeUTC)));
  if (!inPregameWindow(first, now)) return null;
  const ids = new Set(upcoming.map(g => String(g.gameId)));
  const picks = (board.players || []).filter(p => ids.has(String(p.gameId)) && num(p.goalProbability) !== null)
    .sort((a, b) => b.goalProbability - a.goalProbability).slice(0, 5)
    .map(p => ({ playerId: String(p.playerId), gameId: String(p.gameId), name: p.playerName, team: p.team, opponent: p.opponent, chance: num(p.goalProbability), goals: num(p.season?.goals), games: num(p.season?.games) }));
  if (picks.length < 5) return null;
  return {
    id: `nhl-tonight:${board.date}`, sport: 'NHL', kind: 'tonight', date: board.date, picks,
    text: `🏒 Most likely goal scorers tonight\n\n${picks.map(p => `${p.name} (${p.team}) ${pct(p.chance)}`).join('\n')}\n\nGraded tomorrow morning, hits and misses.\n\n#NHL`,
    image: { title: 'Most likely goal scorers tonight', subtitle: `NHL · ${shortDate(board.date)}`, columns: ['Goal chance', 'Season goals'],
      rows: picks.map(p => ({ name: p.name, meta: `${p.team} vs ${p.opponent}`, values: [pct(p.chance), p.goals !== null ? `${p.goals} in ${p.games} GP` : '—'] })),
      footer: 'Chances saved before puck drop, graded against the box score.' }
  };
}

export function nhlRecap(posted, results) {
  if (!posted) return null;
  const rows = new Map((results?.snapshots || []).map(r => [`${r.gameId}:${r.playerId}`, r]));
  const out = posted.picks.map(p => { const r = rows.get(`${p.gameId}:${p.playerId}`); return { ...p, status: r?.status, scored: r?.status === 'graded' ? r.actual.scored === 1 : null }; });
  if (out.some(r => r.status !== 'graded' && r.status !== 'void')) return null;
  const graded = out.filter(r => r.scored !== null);
  if (!graded.length) return null;
  const hits = graded.filter(r => r.scored).length;
  return {
    id: `nhl-recap:${posted.date}`, sport: 'NHL', kind: 'recap', date: posted.date,
    text: `🏒 Last night's top 5 goal picks: ${hits} of ${graded.length} scored\n\n${out.map(r => `${r.scored === null ? '➖' : r.scored ? '✅' : '❌'} ${r.name} (${pct(r.chance)})`).join('\n')}\n\nFull record in bio.\n\n#NHL`,
    image: { title: `${hits} of ${graded.length} scored`, subtitle: `NHL top 5 goal picks · ${shortDate(posted.date)}`, columns: ['Chance', 'Result'],
      rows: out.map(r => ({ name: r.name, meta: `${r.team} vs ${r.opponent}`, values: [pct(r.chance), r.scored === null ? 'Did not play' : r.scored ? 'Scored' : 'No goal'], mark: r.scored === null ? null : r.scored })),
      footer: 'Every pick is graded, including the misses.' }
  };
}

// ------------------------------------------------------------------ NFL

export function nflTouchdowns(td, now) {
  // Only calibrated chances are posted (raw scores run about 20 points high).
  if (!Array.isArray(td?.rows) || !td.probabilityModel || td.probabilityModel === 'raw' || !(now - Date.parse(td.generatedAt) <= 12 * HOUR)) return null;
  const today = easternDate(now);
  const board = topScorers(td, now, 200).filter(p => easternDate(Date.parse(p.kickoff)) === today);
  if (!board.length) return null;
  const first = Math.min(...board.map(p => Date.parse(p.kickoff)));
  if (!inPregameWindow(first, now, NFL_OPEN, NFL_CLOSE)) return null;
  const gameOf = new Map(td.rows.map(r => [String(r.playerId), String(r.gameId)]));
  const picks = board.slice(0, 3).map(p => ({ playerId: p.id, gameId: gameOf.get(p.id), name: p.name, team: p.team, opponent: p.opponent, chance: p.chance, kickoff: p.kickoff, reason: p.headline }));
  if (picks.length < 3) return null;
  return {
    id: `nfl-td:${today}`, sport: 'NFL', kind: 'tonight', date: today, picks,
    text: `🏈 Touchdown AI: today's 3 likeliest scorers\n\n${picks.map(p => `${p.name} (${p.team}) ${pct(p.chance)}`).join('\n')}\n\nWhy each one is in the image. Graded after the games.\n\n#NFL`,
    image: { title: "Touchdown AI: today's top 3", subtitle: `NFL · ${shortDate(today)}`, columns: ['TD chance'],
      rows: picks.map(p => ({ name: p.name, meta: `${p.team} vs ${p.opponent}`, note: p.reason, values: [pct(p.chance)] })),
      footer: 'A touchdown is never a sure thing. Full reasoning on the site.' }
  };
}

export function nflRecap(posted, history) {
  if (!posted) return null;
  const games = new Map((history?.games || []).map(g => [String(g.gameId), g]));
  const out = posted.picks.map(p => {
    const game = games.get(String(p.gameId));
    if (!game) return { ...p, scored: null };
    const row = (game.players || []).find(x => String(x.playerId) === String(p.playerId));
    return { ...p, scored: row ? (num(row.rushingTds) || 0) + (num(row.receivingTds) || 0) > 0 : false };
  });
  if (out.some(r => r.scored === null)) return null;
  const hits = out.filter(r => r.scored).length;
  return {
    id: `nfl-recap:${posted.date}`, sport: 'NFL', kind: 'recap', date: posted.date,
    text: `🏈 Touchdown AI top 3, graded: ${hits} of ${out.length} scored\n\n${out.map(r => `${r.scored ? '✅' : '❌'} ${r.name} (${pct(r.chance)})`).join('\n')}\n\nFull record in bio.\n\n#NFL`,
    image: { title: `${hits} of ${out.length} scored`, subtitle: `NFL Touchdown AI top 3 · ${shortDate(posted.date)}`, columns: ['Chance', 'Result'],
      rows: out.map(r => ({ name: r.name, meta: `${r.team} vs ${r.opponent}`, values: [pct(r.chance), r.scored ? 'Scored' : 'No TD'], mark: r.scored })),
      footer: 'Every pick is graded, including the misses.' }
  };
}

// ------------------------------------------------------------- college hoops

// The model's validated winner picks (prediction.eligible); the probabilities are
// the ones frozen into ncaam_picks.json, which grades them.
export function ncaamToday(board, now) {
  if (board?.sport !== 'NCAAM' || board.date !== easternDate(now) || !(now - Date.parse(board.generatedAt) <= 3 * HOUR)) return null;
  const upcoming = (board.games || []).filter(g => g.state === 'pre' && Date.parse(g.kickoff) > now);
  if (!upcoming.length) return null;
  if (!inPregameWindow(Math.min(...upcoming.map(g => Date.parse(g.kickoff))), now)) return null;
  const team = t => String(t?.shortName || t?.name || '');
  const picks = upcoming.filter(g => g.prediction?.eligible && num(g.prediction.probability) > 0.5 && g[g.prediction.side])
    .sort((a, b) => b.prediction.probability - a.prediction.probability).slice(0, 5)
    .map(g => { const side = g.prediction.side, other = side === 'home' ? 'away' : 'home';
      return { gameId: String(g.id), name: team(g[side]), opponent: team(g[other]), chance: g.prediction.probability * 100, kickoff: g.kickoff }; });
  if (picks.length < 3) return null;
  const date = board.date;
  return {
    id: `ncaam-today:${date}`, sport: 'NCAAM', kind: 'tonight', date, picks,
    text: `🏀 College hoops: today's ${picks.length} most confident picks\n\n${picks.map(p => `${p.name} over ${p.opponent} (${pct(p.chance)})`).join('\n')}\n\nGraded tomorrow morning, wins and losses.\n\n#CollegeBasketball`,
    image: { title: "Today's most confident picks", subtitle: `College basketball · ${shortDate(date)}`, columns: ['Win chance'],
      rows: picks.map(p => ({ name: p.name, meta: `vs ${p.opponent}`, values: [pct(p.chance)] })),
      footer: 'Winner picks saved before tip-off and graded from final scores.' }
  };
}

export function ncaamRecap(posted, picksFile) {
  if (!posted) return null;
  const byGame = new Map((picksFile?.picks || []).map(p => [String(p.gameId), p]));
  const out = posted.picks.map(p => ({ ...p, result: byGame.get(p.gameId)?.result ?? null }));
  if (out.some(r => r.result !== 'win' && r.result !== 'loss' && r.result !== 'void')) return null;
  const graded = out.filter(r => r.result !== 'void');
  if (!graded.length) return null;
  const hits = graded.filter(r => r.result === 'win').length;
  const mark = r => (r.result === 'void' ? '➖' : r.result === 'win' ? '✅' : '❌');
  return {
    id: `ncaam-recap:${posted.date}`, sport: 'NCAAM', kind: 'recap', date: posted.date,
    text: `🏀 Yesterday's college hoops picks: ${hits} of ${graded.length} right\n\n${out.map(r => `${mark(r)} ${r.name} over ${r.opponent} (${pct(r.chance)})`).join('\n')}\n\nFull record in bio.\n\n#CollegeBasketball`,
    image: { title: `${hits} of ${graded.length} right`, subtitle: `College basketball picks · ${shortDate(posted.date)}`, columns: ['Chance', 'Result'],
      rows: out.map(r => ({ name: r.name, meta: `vs ${r.opponent}`, values: [pct(r.chance), r.result === 'void' ? 'No result' : r.result === 'win' ? 'Won' : 'Lost'], mark: r.result === 'void' ? null : r.result === 'win' })),
      footer: 'Every pick is graded, including the misses.' }
  };
}

// ---------------------------------------------------------- college football

// Projected scores (the model has no win percentage, and its betting signals are
// not yet validated, so it posts scores only). Same early window as the NFL.
// Games where our number is far from the betting line are left out and named
// (Dec 30 2026, after Louisville 29-27 projected vs Auburn -14.5: Auburn won
// 61-17 with Louisville missing 8 starters). The recap reports them apart.
export function cfbToday(board, now) {
  if (!Array.isArray(board?.games) || !(now - Date.parse(board.generatedAt) <= 12 * HOUR)) return null;
  const today = easternDate(now);
  const games = board.games.filter(g => g.state === 'pre' && !g.canceled && g.timeValid !== false && g.projection && Date.parse(g.date) > now && easternDate(Date.parse(g.date)) === today)
    .sort((a, b) => Date.parse(a.date) - Date.parse(b.date));
  if (!games.length || !inPregameWindow(Date.parse(games[0].date), now, NFL_OPEN, NFL_CLOSE)) return null;
  const team = t => String(t?.location || t?.name || '');
  const row = g => {
    const home = Math.round(g.projection.homeScore), away = Math.round(g.projection.awayScore);
    return { gameId: String(g.id), kickoff: g.date, home: team(g.home), away: team(g.away), homeScore: home, awayScore: away, margin: g.projection.margin, winner: g.projection.margin > 0 ? 'home' : 'away',
      ...(Number.isFinite(g.market?.homeSpread) ? { homeSpread: g.market.homeSpread } : {}) };
  };
  const all = games.map(row);
  const flagged = all.filter(p => farFromLine(p.margin, p.homeSpread));
  const picks = all.filter(p => !flagged.includes(p)).slice(0, 5);
  if (!picks.length) return null;
  const line = p => (p.winner === 'home' ? `${p.home} ${p.homeScore}, ${p.away} ${p.awayScore}` : `${p.away} ${p.awayScore}, ${p.home} ${p.homeScore}`);
  const left = flagged.length ? `\n\nLeft out, too far from the betting line (likely opt-outs our model can't see): ${flagged.map(p => `${p.away} at ${p.home}`).join(', ')}` : '';
  return {
    id: `cfb-today:${today}`, sport: 'CFB', kind: 'tonight', date: today, picks, ...(flagged.length ? { flagged } : {}),
    text: `🏈 College football: today's projected scores\n\n${picks.map(line).join('\n')}${left}\n\nGraded tomorrow against the final scores.\n\n#CFB`,
    image: { title: "Today's projected scores", subtitle: `College football · ${shortDate(today)}`, columns: ['Projected'],
      rows: picks.map(p => ({ name: p.winner === 'home' ? p.home : p.away, meta: `${p.away} at ${p.home}`, values: [p.winner === 'home' ? `${p.homeScore}-${p.awayScore}` : `${p.awayScore}-${p.homeScore}`] })),
      footer: flagged.length ? `Projected from opponent-adjusted team ratings. Left out: ${flagged.length} game${flagged.length > 1 ? 's' : ''} far from the betting line (likely opt-outs).` : 'Projected from opponent-adjusted team ratings. Graded from final scores.' }
  };
}

// finals: Map gameId -> { completed, homeScore, awayScore } from ESPN's scoreboard.
// Fits a post into X's 280 characters (Dec 27 2026: a 289-character recap
// failed every run and blocked every other post). In order: drop the closing
// hashtag, then drop rows from the longest list block from the bottom and
// say how many more are in the image. Returns the text unchanged if it fits.
// Posts with picks get a line pointing to Playbook (Dec 27 2026): followers
// reply "@Playbook FanDuel" (or their book) and Playbook's bot replies with a
// pre-filled slip. X only; the tip goes before the hashtags.
export const PLAYBOOK_TIP = 'Put it on your slip: reply @Playbook + your sportsbook';
const PLAYBOOK_POSTS = /^(nba-players|nhl-players|nba-parlay|nba-cheat|nba-first-basket|nhl-top-goals|nhl-tonight|nfl-td|vulnerable|ncaam-today):/;
// Posts with picks or a full board also link to that sport's page (Dec 29 2026),
// tagged so signups that came from X can be counted (utm_source=x; the account
// client saves it with the new account).
const SPORT_PAGE = { NBA: 'nba', NHL: 'nhl', NFL: 'nfl', NCAAM: 'ncaam', CFB: 'cfb', WNBA: 'wnba' };
const LINK_POSTS = /^(nba-players|nhl-players|nba-parlay|nba-cheat|nba-first-basket|nba-tonight|nhl-top-goals|nhl-tonight|nfl-td|vulnerable|ncaam-today|cfb-today):/;
export function postLink(post) {
  const page = SPORT_PAGE[post?.sport];
  if (!page || !LINK_POSTS.test(String(post?.id || ''))) return null;
  return `https://www.thesliplab.com/${page}.html?utm_source=x&utm_campaign=${String(post.id).split(':')[0]}`;
}

function addLines(text, lines) {
  if (!lines.length) return text;
  const tags = text.match(/\n\n(#[^\n]+)$/);
  const extra = lines.map(l => `\n\n${l}`).join('');
  return tags ? `${text.slice(0, tags.index)}${extra}${tags[0]}` : `${text}${extra}`;
}

export function withPlaybook(post, { link = true } = {}) {
  const text = String(post?.text || '');
  const url = link && !text.includes('thesliplab.com/') ? postLink(post) : null;
  const tip = PLAYBOOK_POSTS.test(String(post?.id || '')) && !text.includes('@Playbook') ? PLAYBOOK_TIP : null;
  return addLines(text, [url && `Full board: ${url}`, tip].filter(Boolean));
}
// The text that goes to X: with the Playbook line when it fits, else as written.
// Dec 30 2026: no "Full board" link on X any more. Posts of the same type got
// about half the views with a link, and 28 days of links brought 5 clicks. The
// link lives in the bio; postLink stays for replies and Discord.
export function xText(post) {
  for (const t of [withPlaybook(post, { link: false })]) {
    const fit = fitForX(t);
    if (xLength(fit) <= 280) return fit;
  }
  return fitForX(post.text);
}

export function fitForX(text) {
  let out = String(text);
  if (xLength(out) <= 280) return out;
  out = out.replace(/\n\n#\w+$/, '');
  if (xLength(out) <= 280) return out;
  const blocks = out.split('\n\n');
  const i = blocks.reduce((best, b, k) => (b.split('\n').length > blocks[best].split('\n').length ? k : best), 0);
  const rows = blocks[i].split('\n');
  for (let keep = rows.length - 1; keep >= 1; keep--) {
    const shorter = [...blocks.slice(0, i), [...rows.slice(0, keep), `+${rows.length - keep} more in the image`].join('\n'), ...blocks.slice(i + 1)].join('\n\n');
    if (xLength(shorter) <= 280) return shorter;
  }
  return out;
}

export function cfbRecap(posted, finals) {
  if (!posted || !finals) return null;
  const out = posted.picks.map(p => ({ ...p, final: finals.get(p.gameId) }));
  if (out.some(r => !r.final?.completed)) return null;
  const rows = out.map(r => ({ ...r, right: (r.final.homeScore > r.final.awayScore ? 'home' : 'away') === r.winner, miss: Math.abs(r.margin - (r.final.homeScore - r.final.awayScore)) }));
  const hits = rows.filter(r => r.right).length;
  const name = r => (r.winner === 'home' ? r.home : r.away);
  // Flagged games weren't posted as picks, but their results are shown apart.
  const done = (posted.flagged || []).map(p => ({ ...p, final: finals.get(p.gameId) })).filter(p => p.final?.completed);
  const winnerLine = p => (p.final.homeScore > p.final.awayScore ? `${p.home} ${p.final.homeScore}-${p.final.awayScore}` : `${p.away} ${p.final.awayScore}-${p.final.homeScore}`);
  const flagText = done.length ? `\n\nLeft out yesterday (far from the line): ${done.map(p => `${winnerLine(p)}, we had ${name(p)}`).join('; ')}` : '';
  const proj = r => (r.winner === 'home' ? `${r.homeScore}-${r.awayScore}` : `${r.awayScore}-${r.homeScore}`);
  const final = r => (r.winner === 'home' ? `${r.final.homeScore}-${r.final.awayScore}` : `${r.final.awayScore}-${r.final.homeScore}`);
  return {
    id: `cfb-recap:${posted.date}`, sport: 'CFB', kind: 'recap', date: posted.date,
    text: `🏈 Yesterday's college football projections: ${hits} of ${rows.length} winners right\n\n${rows.map(r => `${r.right ? '✅' : '❌'} ${name(r)}: proj ${proj(r)}, final ${final(r)}`).join('\n')}${flagText}\n\n#CFB`,
    image: { title: `${hits} of ${rows.length} winners right`, subtitle: `College football projections · ${shortDate(posted.date)}`, columns: ['Projected', 'Final'],
      rows: rows.map(r => ({ name: name(r), meta: `${r.away} at ${r.home}`, values: [proj(r), final(r)], mark: r.right })),
      footer: done.length ? `Scores shown for the team we projected to win. Not counted: ${done.map(p => `${winnerLine(p)} (left out, far from the line)`).join('; ')}.` : 'Scores shown for the team we projected to win. Misses are posted too.' }
  };
}

// ------------------------------------------------------------------ weekly

export function weeklyScoreboard(track, now) {
  const { weekday, minutes } = easternParts(now);
  if (weekday !== 'Mon' || minutes < 12 * 60 || minutes > 15 * 60) return null;
  const sports = (track?.sports || []).filter(s => s.headline?.value);
  if (sports.length < 2) return null;
  const date = easternDate(now);
  return {
    id: `weekly:${date}`, sport: 'ALL', kind: 'weekly', date,
    text: `📊 The Slip Lab scoreboard\n\n${sports.map(s => `${s.sport}: ${s.headline.value} ${s.headline.label.replace(/\s*\(.*\)$/, '').replace(/^(\w+):/, '$1')}`).join('\n')}\n\nSaved before every game, graded after, misses included. Full record in bio.`,
    image: { title: 'How our picks are doing', subtitle: `Season to date · ${shortDate(date)}`, columns: ['Result'],
      rows: sports.map(s => ({ name: s.sport, meta: s.headline.label.replace(/^(\w+):/, '$1'), values: [s.headline.value] })),
      footer: 'Saved before the game, graded after. Nothing deleted.' }
  };
}

// ------------------------------------------------------------- receipts

// One post a day on X with every recap that is graded (Dec 30 2026): a line
// per sport, then up to 4 of the recap images.
const RECEIPT_ORDER = ['NBA', 'NHL', 'NFL', 'NCAAM', 'CFB'];
export function receiptLine(recap, today) {
  const t = recap.image && !Array.isArray(recap.image) ? recap.image.title : '';
  const when = recap.date && recap.date !== previousDate(today) ? ` (${shortDate(recap.date)})` : '';
  const id = String(recap.id);
  if (id.startsWith('nba-parlay-recap:')) return `🎟️ Lotto tickets${when}: ${[...String(recap.text).matchAll(/(\d+ of \d+) hit/g)].map(m => m[1]).join(', ') || 'graded'}`;
  if (id.startsWith('nba-recap:')) { const miss = String(recap.text).match(/Average miss: ([\d.]+)/); return `🏀 NBA scoring projections${when}: ${miss ? `average miss ${miss[1]} pts` : 'graded'}`; }
  if (id.startsWith('nhl-recap:')) return `🏒 NHL top 5 goal picks${when}: ${t}`;
  if (id.startsWith('nfl-recap:')) return `🏈 NFL Touchdown AI top 3${when}: ${t}`;
  if (id.startsWith('ncaam-recap:')) return `🏀 College hoops top 5${when}: ${t}`;
  if (id.startsWith('cfb-recap:')) return `🏈 College football${when}: ${t}`;
  return null;
}

// One sheet section per recap, every pick with its result: hits and misses.
function receiptSection(r, today) {
  const img = Array.isArray(r.image) ? null : r.image;
  const mark = m => (m === true ? '✅ ' : m === false ? '❌ ' : '➖ ');
  const label = { nba: 'NBA points', nhl: 'NHL goals', nfl: 'NFL TDs', ncaam: 'College hoops', cfb: 'College football' }[String(r.id).split('-recap:')[0]] || r.sport;
  const late = r.date && r.date !== previousDate(today) ? ` (${shortDate(r.date)})` : '';
  if (img?.rows?.length) return { heading: `${label}${late} · ${String(img.title).replace(' winners right', ' right')}`, lines: img.rows.map(row => ({ text: `${'mark' in row ? mark(row.mark) : ''}${row.name}${row.meta ? ` (${row.meta})` : ''}`, right: (row.values || []).join(' → '), tone: row.mark === false ? 'bad' : undefined })) };
  const lines = String(r.text).split('\n').filter(l => /^(✅|❌|➖|Ticket #)/.test(l)).map(l => ({ text: l }));
  return lines.length ? { heading: receiptLine(r, today) ?? r.sport, lines } : null;
}

export function dailyReceipts(recaps, now) {
  const today = easternDate(now);
  const rank = r => (String(r.id).startsWith('nba-parlay-recap:') ? 9 : RECEIPT_ORDER.indexOf(r.sport) + 1 || 8);
  const list = (recaps || []).map(r => ({ r, line: receiptLine(r, today) })).filter(x => x.line).sort((a, b) => rank(a.r) - rank(b.r));
  if (!list.length) return null;
  // Images: each recap's own card while they fit in X's four; past that, the
  // rest share one combined sheet, so no sport's results are left out (Jan 1 2027).
  const own = list.map(x => (Array.isArray(x.r.image) ? x.r.image : [x.r.image]).filter(Boolean));
  let images = own.flat();
  if (images.length > 4) {
    const keep = [];
    let i = 0;
    while (i < list.length && keep.length + own[i].length <= 3) keep.push(...own[i++]);
    const sections = list.slice(i).map(x => receiptSection(x.r, today)).filter(Boolean);
    images = [...keep, { kind: 'sheet', sport: 'ALL', title: 'Graded', subtitle: `Every pick, hits and misses · ${shortDate(previousDate(today))}`, sections, footer: 'Every pick graded the next morning, misses included.' }];
  }
  // Text: one line per sport, never dropped. Too long for X: shorter lines, then a shorter close.
  const head = `🧾 Last night's receipts`;
  const build = (ls, tail) => `${head}\n\n${ls.join('\n')}\n\n${tail}`;
  const short = l => l.replace('NBA scoring projections', 'NBA points').replace('NHL top 5 goal picks', 'NHL goal picks').replace('NFL Touchdown AI top 3', 'NFL TD picks').replace('College hoops top 5', 'College hoops').replace('average miss ', 'miss ').replace(' winners right', ' right');
  const lines = list.map(x => x.line);
  let text = build(lines, 'Misses included. Full record in bio.');
  if (xLength(text) > 280) text = build(lines.map(short), 'Misses included. Full record in bio.');
  if (xLength(text) > 280) text = build(lines.map(short), 'Misses included.');
  return { id: `receipts:${today}`, sport: 'ALL', kind: 'receipts', date: today, covers: list.map(x => x.r.id), text, image: images };
}
