// Runs the Discord market posts (scripts/x/markets.mjs) every 15 minutes from
// .github/workflows/x-posts.yml:
//   1. grades open picks (ESPN finals; NHL API finals; NBA box scores from the
//      projection history) and stores each result in data/x/markets-ledger.json;
//   2. posts the graded recap for each finished day (08:00-22:00 ET);
//   3. posts each sport's lines and model picks once a day, inside its window.
// Discord only: DISCORD_WEBHOOK_LINES and DISCORD_WEBHOOK_PICKS, each falling
// back to DISCORD_WEBHOOK_URL. With none set, it does nothing.
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as M from './markets.mjs';
import { easternDate, easternParts } from './posts.mjs';
import { NHL_API, normalizeGame } from '../nhl/core.mjs';
import { saveCloses, CLOSE_WINDOW_MIN } from '../../website/lib/closing-lines.mjs';

const root = new URL('../../', import.meta.url);
const LEDGER = 'data/x/markets-ledger.json';
const HOUR = 3600e3;
const readJson = async (path, fallback = null) => { try { return JSON.parse(await fs.readFile(new URL(path, root), 'utf8')); } catch { return fallback; } };
const nextDate = d => new Date(Date.parse(`${d}T12:00:00Z`) + 86_400_000).toISOString().slice(0, 10);

async function getJson(url, fetcher) {
  const response = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20_000) });
  if (!response.ok) throw new Error(`${new URL(url).host} answered ${response.status}`);
  return response.json();
}
export const espnEvents = (fetcher = fetch) => async (sport, date) => (await getJson(M.scoreboardUrl(sport, date), fetcher)).events || [];
export const nhlFinals = (fetcher = fetch) => async date => {
  const data = await getJson(`${NHL_API}/schedule/${date}`, fetcher);
  const games = ((data.gameWeek || []).find(d => d.date === date)?.games || []).map(normalizeGame);
  return new Map(games.map(g => [String(g.gameId), { completed: ['OFF', 'FINAL'].includes(g.state), canceled: false, homeScore: g.home.score, awayScore: g.away.score }]));
};

// Best snapshot per player for a slate date (settled beats pending), as in the X recap.
function nbaSnapshot(history, date, playerId) {
  const rank = { graded: 3, dnp: 2, pending: 1 };
  let best = null;
  for (const s of history?.snapshots || []) if (s.date === date && String(s.playerId) === playerId && (!best || (rank[s.status] || 0) > (rank[best.status] || 0))) best = s;
  return best;
}

export async function runMarkets({ now, ledger, data, events, finalsNhl, send, log = console.log, maxPosts = 8 }) {
  ledger.posts ||= []; ledger.picks ||= [];
  const done = new Set(ledger.posts.map(p => p.id));
  const failures = [];

  // 1) Grade picks whose games should be over (3+ hours after start).
  const cache = new Map();
  const finals = async (sport, date) => {
    const key = `${sport}:${date}`;
    if (!cache.has(key)) {
      cache.set(key, (async () => {
        if (sport === 'NHL') return finalsNhl(date);
        const evs = [...await events(sport, date), ...await events(sport, nextDate(date)).catch(() => [])];
        return new Map(evs.map(M.parseEvent).filter(Boolean).map(g => [g.id, { completed: g.completed, canceled: g.canceled, homeScore: g.home.score, awayScore: g.away.score }]));
      })().catch(error => { log(`finals ${key}: ${error.message}`); return new Map(); }));
    }
    return cache.get(key);
  };
  let graded = 0;
  for (const p of ledger.picks.filter(p => !p.result && Date.parse(p.kickoff) < now - 3 * HOUR)) {
    let result = p.sport === 'NFL' && p.market.startsWith('player_') ? M.gradeNflProp(p, data.nflProps)
      : p.market.startsWith('player_') ? M.gradeProp(p, nbaSnapshot(data.nbaHistory, p.date, p.playerId)) : M.gradeGame(p, (await finals(p.sport, p.date)).get(p.gameId));
    if (!result && now - Date.parse(p.kickoff) > 48 * HOUR) result = 'void'; // never settled: doesn't count either way
    if (result) { p.result = result; p.gradedAt = new Date(now).toISOString(); graded++; }
  }
  // NFL props voided before the game roster was checked: if the props archive
  // now says the player played, the pick counts (Dec 24 2026: Schultz, 0 catches).
  for (const p of ledger.picks.filter(p => p.result === 'void' && p.sport === 'NFL' && p.market.startsWith('player_') && now - Date.parse(p.kickoff) < 5 * 24 * HOUR)) {
    const result = M.gradeNflProp(p, data.nflProps);
    if (result && result !== 'void') { p.result = result; p.regradedAt = new Date(now).toISOString(); graded++; }
  }

  // 1b) Price at close: save the market again for picks starting within the
  // hour, every run, so the last save is the close (website/lib/closing-lines.mjs).
  let closes = 0;
  const soon = ledger.picks.filter(p => !p.result && Date.parse(p.kickoff) > now && Date.parse(p.kickoff) - now <= CLOSE_WINDOW_MIN * 60e3);
  if (soon.length) {
    const parsed = new Map();
    for (const key of new Set(soon.filter(p => !p.market.startsWith('player_') && p.sport !== 'NHL').map(p => `${p.sport}|${p.date}`))) {
      const [sport, date] = key.split('|');
      try { for (const g of (await events(sport, date)).map(M.parseEvent).filter(Boolean)) parsed.set(g.id, g); }
      catch (error) { log(`close ${sport} ${date}: ${error.message}`); }
    }
    closes = saveCloses(soon, { events: parsed, nbaPage: data.nbaPage, nflProps: data.nflProps, nhlBoard: data.nhlBoard }, now);
  }

  // 2) Recaps, 08:00-22:00 ET.
  const out = [];
  const { minutes } = easternParts(now);
  if (minutes >= 8 * 60 && minutes <= 22 * 60) {
    for (const post of ledger.posts.filter(p => p.kind === 'picks' && !done.has(`recap:${p.sport}:${p.date}`))) {
      const recap = M.recapPost(post, ledger.picks);
      if (recap && !out.some(o => o.id === recap.id)) out.push(recap);
    }
  }

  // 3) Today's lines and picks, per sport, inside each sport's window.
  let shadowed = 0;
  const today = easternDate(now);
  for (const slot of M.nflPropSlots(data.nflProps, now)) {
    const id = `picks:NFL:${today}:${slot}`;
    if (done.has(id)) continue;
    const post = M.picksPost('NFL', M.nflProps(data.nflProps, now, 10, { kickoff: slot }), now, slot);
    if (post) out.push(post);
  }
  for (const sport of Object.keys(M.SPORTS)) {
    const needLines = !done.has(`lines:${sport}:${today}`), needPicks = !done.has(`picks:${sport}:${today}`);
    if (!needLines && !needPicks) continue;
    let games;
    try { games = M.todaysOpenGames(await events(sport, today), now); } catch (error) { log(`${sport} lines: ${error.message}`); continue; }
    if (!M.inMarketWindow(games, now)) continue;
    if (needLines) { const post = M.linesPost(sport, games, now); if (post) out.push(post); }
    if (needPicks) {
      const picks = sport === 'NBA' ? M.nbaProps(data.nbaPage, now)
        : sport === 'NHL' ? M.nhlTotals(data.nhlBoard, now)
        : sport === 'NCAAM' ? M.ncaamPicks(data.ncaamBoard, games, now)
        : sport === 'CFB' ? M.cfbPicks(data.cfbBoard, games, now)
        : []; // NFL props post per kickoff time, above.
      const post = M.picksPost(sport, picks.filter(M.notPaused), now);
      if (post) out.push(post);
      // Paused markets are still picked and graded, privately (Jan 1 2027): a
      // "shadow" record on the admin page decides when they come back.
      const shadow = picks.filter(p => !M.notPaused(p)), shadowId = `shadow:${sport}:${today}`;
      if (shadow.length && !done.has(shadowId)) {
        ledger.posts.push({ id: shadowId, sport, kind: 'shadow', date: today, postedAt: new Date(now).toISOString() });
        ledger.picks.push(...shadow.map(({ strength, ...p }) => ({ ...p, postId: shadowId, shadow: true })));
        done.add(shadowId); shadowed += shadow.length;
      }
    }
  }

  // Send. A post counts as done only when all its messages went out.
  const sent = [];
  for (const post of out.slice(0, maxPosts)) {
    try { for (const message of post.messages) await send(post.channel, message); }
    catch (error) { failures.push(`${post.id}: ${error.message}`); continue; }
    ledger.posts.push({ id: post.id, sport: post.sport, kind: post.kind, date: post.date, postedAt: new Date(now).toISOString() });
    if (post.picks) ledger.picks.push(...post.picks.map(p => ({ ...p, postId: post.id })));
    sent.push(post.id);
  }
  return { sent, graded, closes, shadowed, failures };
}

export function discordSender(env = process.env, fetcher = fetch) {
  return async (channel, content) => {
    const url = (channel === 'lines' ? env.DISCORD_WEBHOOK_LINES : env.DISCORD_WEBHOOK_PICKS) || env.DISCORD_WEBHOOK_URL;
    if (!/^https:\/\/(discord|discordapp)\.com\/api\/webhooks\//.test(String(url))) throw new Error('No Discord webhook for this channel');
    const body = JSON.stringify({ content, allowed_mentions: { parse: [] }, flags: 4 }); // 4: no link previews
    for (let attempt = 0; attempt < 2; attempt++) {
      const response = await fetcher(url, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body });
      if (response.status === 429 && attempt === 0) { await new Promise(r => setTimeout(r, Math.min(5000, 1000 * Number(response.headers?.get?.('retry-after') || 1)))); continue; }
      if (!response.ok) throw new Error(`Discord answered ${response.status}`);
      return;
    }
  };
}

async function main() {
  const env = process.env;
  if (!env.DISCORD_WEBHOOK_URL && !env.DISCORD_WEBHOOK_LINES && !env.DISCORD_WEBHOOK_PICKS) { console.log('Markets: no Discord webhook set'); return; }
  const now = Date.now();
  const ledger = await readJson(LEDGER, { schemaVersion: 1, posts: [], picks: [] });
  const data = {
    nbaPage: await readJson('website/data/nba_page.json'), nbaHistory: await readJson('website/data/nba_projection_history.json'),
    nhlBoard: await readJson('website/data/nhl_board.json'), ncaamBoard: await readJson('website/data/ncaam_board.json'), cfbBoard: await readJson('website/data/cfb_board.json'),
    nflProps: await readJson('website/data/nfl_props.json')
  };
  const before = JSON.stringify(ledger);
  const result = await runMarkets({ now, ledger, data, events: espnEvents(), finalsNhl: nhlFinals(), send: discordSender(env) });
  console.log(`Markets: sent ${result.sent.join(', ') || 'nothing'}; graded ${result.graded}; closing prices saved ${result.closes}; paused picks tracked privately ${result.shadowed}`);
  if (JSON.stringify(ledger) !== before) {
    await fs.mkdir(new URL('data/x/', root), { recursive: true });
    await fs.writeFile(new URL(LEDGER, root), `${JSON.stringify(ledger, null, 1)}\n`);
  }
  if (result.failures.length) { console.error(result.failures.join('\n')); process.exitCode = 1; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await main();
