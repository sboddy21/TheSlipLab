// Builds website/data/golf_board.json: the current or next PGA Tour event's
// field with each player's chance to win, finish top 5 / 10 / 20 and make the
// cut (scripts/golf/model.mjs), locked at the first tee time and graded when
// the event ends. Past events' rounds are kept in data/golf/rounds.json.
import fs from 'node:fs';
import { SITE, easternDate, getJson, readJson, record, writeJson, ymd, r3 } from '../world/common.mjs';
import { eventRounds, finishPositions, simulate, skills } from './model.mjs';
import { pathToFileURL } from 'node:url';

const FILE = new URL('../../website/data/golf_board.json', import.meta.url);
const ROUNDS = new URL('../../data/golf/rounds.json', import.meta.url);
const DAY = 864e5;
const KEEP_EVENTS = 60, FETCH_PER_RUN = 12, NEW_PLAYER_SKILL = -0.6, MARKETS = ['win', 'top5', 'top10', 'top20', 'makeCut'];

// Picks shown for an event: the field's best win, top-10 and make-cut chances.
export function eventPicks(players, cut = true) {
  const by = key => [...players].sort((a, b) => b[key] - a[key]);
  return [
    ...by('win').slice(0, 3).map(p => ({ market: 'win', player: p.name, id: p.id, chance: p.win })),
    ...by('top10').slice(0, 5).map(p => ({ market: 'top10', player: p.name, id: p.id, chance: p.top10 })),
    ...(cut ? by('makeCut') : []).slice(0, 5).map(p => ({ market: 'makeCut', player: p.name, id: p.id, chance: p.makeCut }))
  ];
}

export function gradePick(pick, result) {
  const pos = result.positions.get(pick.id);
  if (pos === undefined) return 'void'; // not in the final field (withdrew before it started)
  if (pick.market === 'makeCut') return result.madeCut.has(pick.id);
  if (pos === null) return false;
  return pick.market === 'win' ? pos === 1 : pick.market === 'top5' ? pos <= 5 : pick.market === 'top10' ? pos <= 10 : pos <= 20;
}

export function buildBoard({ now = Date.now(), previous = {}, current, rounds, finished = new Map() }) {
  const skill = skills(rounds);
  let event = previous.event && previous.event.id === String(current?.id) ? previous.event : null;
  const comp = current?.competitions?.[0];
  const field = (comp?.competitors || []).filter(c => c?.athlete).map(c => ({ id: String(c.id), name: c.athlete.displayName, country: c.athlete.flag?.alt || '' }));
  const started = current && (current.status?.type?.state !== 'pre' || Date.parse(current.date) <= now);
  if (current && field.length >= 30 && !event?.lockedAt) {
    const rated = field.map(p => ({ ...p, skill: skill.get(p.id)?.skill ?? NEW_PLAYER_SKILL, rounds: skill.get(p.id)?.rounds || 0 }));
    const sim = simulate(rated, { cut: field.length > 80, seed: Number(String(current.id).slice(-6)) || 7 });
    event = { id: String(current.id), name: current.name, start: current.date, end: current.endDate, fieldSize: field.length, cut: field.length > 80,
      players: sim.sort((a, b) => b.win - a.win), lockedAt: started ? new Date(now).toISOString() : null };
    event.picks = eventPicks(event.players, event.cut);
  } else if (event && started && !event.lockedAt) event.lockedAt = new Date(now).toISOString();
  if (event) {
    event.state = current?.status?.type?.state || 'pre';
    event.status = current?.status?.type?.shortDetail || current?.status?.type?.detail || '';
  }

  // Archive: an event's picks are kept once it's locked, and graded when its final scoreboard is in.
  const archive = new Map((previous.archive || []).map(e => [e.id, e]));
  if (event?.lockedAt && !archive.has(event.id)) archive.set(event.id, { id: event.id, name: event.name, start: event.start, end: event.end, picks: event.picks.map(p => ({ ...p, hit: null })) });
  for (const row of archive.values()) {
    const fin = finished.get(row.id);
    if (!fin || row.gradedAt) continue;
    const result = finishPositions(fin);
    row.picks = row.picks.map(p => { const g = gradePick(p, result); return { ...p, hit: g === 'void' ? 'void' : g }; });
    row.gradedAt = new Date(now).toISOString();
  }
  const kept = [...archive.values()].sort((a, b) => Date.parse(b.start) - Date.parse(a.start)).slice(0, 40);
  const picks = kept.flatMap(e => e.picks);
  return {
    schemaVersion: 1, sport: 'GOLF', tour: 'PGA Tour', generatedAt: new Date(now).toISOString(), date: easternDate(now),
    model: { version: 'golf-sim-1', roundsOnFile: rounds.length, players: skill.size },
    event, record: Object.fromEntries(['all', ...MARKETS].map(m => [m, record(m === 'all' ? picks : picks.filter(p => p.market === m))])), archive: kept
  };
}

async function main() {
  const now = Date.now();
  const previous = readJson(FILE, {});
  const store = readJson(ROUNDS, { events: {} });
  const current = await getJson(`${SITE}/golf/pga/scoreboard`);
  const calendar = current?.leagues?.[0]?.calendar || [];
  const done = calendar.filter(c => Date.parse(c.endDate) + DAY < now);
  // Fill in finished events' rounds we don't have yet, newest first, a few per run.
  const missing = done.filter(c => !store.events[c.id]).sort((a, b) => Date.parse(b.startDate) - Date.parse(a.startDate)).slice(0, FETCH_PER_RUN);
  const finished = new Map();
  for (const c of missing) {
    const p = await getJson(`${SITE}/golf/pga/scoreboard?dates=${ymd(Date.parse(c.startDate) + DAY)}`).catch(() => null);
    const ev = (p?.events || []).find(e => String(e.id) === String(c.id)) || p?.events?.[0];
    if (!ev || !ev.status?.type?.completed) continue;
    store.events[String(ev.id)] = { name: ev.name, date: ev.date, rounds: eventRounds(ev) };
    finished.set(String(ev.id), ev);
  }
  // Grade archived events that have ended (re-fetch if we didn't just).
  for (const row of previous.archive || []) {
    if (row.gradedAt || finished.has(row.id) || Date.parse(row.end) + DAY > now) continue;
    const p = await getJson(`${SITE}/golf/pga/scoreboard?dates=${ymd(Date.parse(row.start) + DAY)}`).catch(() => null);
    const ev = (p?.events || []).find(e => String(e.id) === row.id);
    if (ev?.status?.type?.completed) finished.set(row.id, ev);
  }
  const ids = Object.keys(store.events).sort((a, b) => Date.parse(store.events[b].date) - Date.parse(store.events[a].date)).slice(0, KEEP_EVENTS);
  store.events = Object.fromEntries(ids.map(id => [id, store.events[id]]));
  fs.mkdirSync(new URL('.', ROUNDS), { recursive: true });
  writeJson(ROUNDS, store);
  const rounds = Object.values(store.events).flatMap(e => e.rounds);
  const ev = (current?.events || []).find(e => e.status?.type?.state !== 'post') || null;
  const board = buildBoard({ now, previous, current: ev, rounds, finished });
  writeJson(FILE, board);
  console.log(`GOLF: ${Object.keys(store.events).length} events / ${rounds.length} rounds on file; ${board.event ? `${board.event.name} (${board.event.fieldSize} players${board.event.lockedAt ? ', locked' : ''})` : 'no upcoming event'}; record ${board.record.all.hits}/${board.record.all.graded}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error); process.exitCode = 1; });
