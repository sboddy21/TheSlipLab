// Price at post vs price at close (Jan 1 2027). Owner-only for now.
//
// Every model pick posted to Discord (data/x/markets-ledger.json) saves the
// line, and for winner picks the price, at the moment it was posted. The
// markets runner (scripts/x/markets-run.mjs, every 15 minutes) saves the same
// market again in the hour before start, so the last save is the close to
// within about 15 minutes. Then: did the market move toward our side, away
// from it, or not at all?
//
// This is the quickest honest read on the model: the closing number is the
// market's best guess with all the news in, and it needs a few hundred picks,
// not thousands, to say something. It is not a claim about any single bet.

export const CLOSE_WINDOW_MIN = 60;

const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
// Chance a price implies (vig included), 0-1.
export const implied = american => { const a = num(american); return a === null || a === 0 ? null : a < 0 ? -a / (-a + 100) : 100 / (a + 100); };

// The market as it stands now, from our side of the pick. null when unknown.
// sources: { events: Map(gameId -> parsed ESPN event), nbaPage, nflProps, nhlBoard }
export function quoteFor(pick, { events = new Map(), nbaPage = null, nflProps = null, nhlBoard = null } = {}) {
  const m = pick.market || '';
  if (m.startsWith('player_')) {
    if (pick.sport === 'NBA') {
      const p = (nbaPage?.players || []).find(x => String(x.id) === String(pick.playerId) && String(x.gameId) === String(pick.gameId));
      const line = num(p?.stats?.[pick.stat]?.line);
      return line === null ? null : { line };
    }
    if (pick.sport === 'NFL') {
      const r = (nflProps?.rows || []).find(x => String(x.gameId) === String(pick.gameId) && String(x.playerId) === String(pick.playerId) && x.market === pick.field);
      const line = num(r?.line);
      return line === null ? null : { line };
    }
    return null;
  }
  if (pick.sport === 'NHL') {
    const g = (nhlBoard?.games || []).find(x => String(x.gameId) === String(pick.gameId));
    const line = m === 'total' ? num(g?.marketTotal) : null;
    return line === null ? null : { line };
  }
  const l = events.get(String(pick.gameId))?.line;
  if (!l) return null;
  if (m === 'spread') { const h = num(l.homeSpread); return h === null ? null : { line: pick.side === 'home' ? h : -h }; }
  if (m === 'total') { const t = num(l.total); return t === null ? null : { line: t }; }
  if (m === 'moneyline') { const price = num(pick.side === 'home' ? l.homeML : l.awayML); return price === null ? null : { price }; }
  return null;
}

// Saves the close on picks that start within the hour. Returns how many it saved.
export function saveCloses(picks, sources, now) {
  let saved = 0;
  for (const p of picks) {
    if (p.result) continue;
    const until = Date.parse(p.kickoff) - now;
    if (!(until > 0 && until <= CLOSE_WINDOW_MIN * 60_000)) continue;
    const q = quoteFor(p, sources);
    if (!q) continue;
    p.close = { ...q, at: new Date(now).toISOString() };
    saved++;
  }
  return saved;
}

// How far the market moved, from our side: positive = toward us.
// Points for spreads, totals and props; percentage points of implied chance for winner picks.
export function lineMove(pick) {
  const c = pick.close;
  if (!c) return null;
  const m = pick.market || '';
  let delta = null, unit = 'pts';
  if (m === 'moneyline') {
    const a = implied(pick.price), b = implied(c.price);
    if (a === null || b === null) return null;
    delta = Math.round((b - a) * 1000) / 10; unit = '% chance';
  } else {
    const a = num(pick.line), b = num(c.line);
    if (a === null || b === null) return null;
    // Spread (our side's number): it getting smaller means the market came to us.
    delta = m === 'spread' ? a - b : pick.side === 'over' ? b - a : a - b;
    delta = Math.round(delta * 10) / 10;
  }
  return { delta, unit, dir: delta > 0 ? 'toward' : delta < 0 ? 'away' : 'same' };
}

const marketName = p => (p.market.startsWith('player_') ? 'Props' : p.market === 'moneyline' ? 'Winner' : p.market === 'spread' ? 'Spread' : 'Total');
const rate = (n, d) => (d ? Math.round((n / d) * 100) : null);

function summarize(rows) {
  const n = rows.length, toward = rows.filter(r => r.move.dir === 'toward').length, away = rows.filter(r => r.move.dir === 'away').length;
  const moved = toward + away;
  const settled = dir => { const s = rows.filter(r => r.move.dir === dir && (r.p.result === 'win' || r.p.result === 'loss')); return { n: s.length, won: rate(s.filter(r => r.p.result === 'win').length, s.length) }; };
  return { picks: n, toward, away, same: n - moved, towardRate: rate(toward, moved), wonWhenToward: settled('toward'), wonWhenAway: settled('away') };
}

export function shadowRecord(picks) {
  const out = new Map();
  for (const p of picks) {
    const k = `${p.sport} ${marketName(p)}`, x = out.get(k) || out.set(k, { name: k, picks: 0, win: 0, loss: 0, push: 0, toward: 0, away: 0, since: p.date }).get(k);
    x.picks++; if (x[p.result] !== undefined) x[p.result]++;
    const m = lineMove(p); if (m?.dir === 'toward') x.toward++; if (m?.dir === 'away') x.away++;
    if (p.date < x.since) x.since = p.date;
  }
  return [...out.values()].map(x => ({ ...x, winRate: rate(x.win, x.win + x.loss), towardRate: rate(x.toward, x.toward + x.away) }));
}

// The admin page's section.
export function buildClosing({ ledger = null, now = Date.now() } = {}) {
  const all = ledger?.picks || [], picks = all.filter(p => !p.shadow);
  const rows = picks.filter(p => p.result !== 'void').map(p => ({ p, move: lineMove(p) })).filter(r => r.move);
  const group = key => {
    const out = new Map();
    for (const r of rows) { const k = key(r.p); if (!out.has(k)) out.set(k, []); out.get(k).push(r); }
    return [...out].map(([name, rs]) => ({ name, ...summarize(rs) })).sort((a, b) => b.picks - a.picks);
  };
  return {
    generatedAt: new Date(now).toISOString(),
    since: rows.length ? rows.map(r => r.p.kickoff).sort()[0] : null,
    waiting: picks.filter(p => !p.result && !p.close && Date.parse(p.kickoff) > now).length,
    overall: summarize(rows),
    bySport: group(p => p.sport),
    // Paused markets, picked and graded privately: wins and losses, and the line moves.
    shadow: shadowRecord(all.filter(p => p.shadow)),
    byMarket: group(p => `${p.sport} ${marketName(p)}`),
    biggest: [...rows].filter(r => r.move.dir !== 'same').sort((a, b) => Math.abs(b.move.delta) - Math.abs(a.move.delta)).slice(0, 8).map(({ p, move }) => ({
      sport: p.sport, date: p.date, pick: p.player ? `${p.player} ${p.side} ${p.stat}` : `${p.side === 'home' ? p.home : p.side === 'away' ? p.away : p.side} ${marketName(p).toLowerCase()} (${p.matchup})`,
      isPrice: p.market === 'moneyline', posted: p.market === 'moneyline' ? p.price : p.line, closed: p.market === 'moneyline' ? p.close.price : p.close.line, move, result: p.result || 'open' }))
  };
}
