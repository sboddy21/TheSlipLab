// Builds website/data/tennis_board.json: today's ATP and WTA singles matches
// with each player's win chance (scripts/tennis/model.mjs), and an archive of
// every chance shown before a match started, graded once it finished.
import { SITE, easternDate, getJson, readJson, record, r3, writeJson } from '../world/common.mjs';
import { fitK, parseMatches, rankingMap, winChance, DEFAULT_K } from './model.mjs';
import { pathToFileURL } from 'node:url';

const FILE = new URL('../../website/data/tennis_board.json', import.meta.url);
const HOUR = 3600e3, DAY = 24 * HOUR;
// Finished tournaments used to fit the model until its own archive is big enough.
const SEED_DATES = ['20260201', '20260607', '20260712', '20260913', '20261115'];
const KEEP_DAYS = 120;

export function buildBoard({ now = Date.now(), previous = {}, scoreboards, ranks, seed = [] }) {
  const k = fitModel({ previous, ranks, seed, now });
  const byId = new Map();
  for (const m of scoreboards.flatMap(({ tour, payload }) => parseMatches(payload, tour))) {
    const seen = byId.get(m.id);
    if (!seen || (m.completed && !seen.completed) || (m.state !== 'pre' && seen.state === 'pre')) byId.set(m.id, m);
  }
  const all = [...byId.values()];
  const rankOf = (tour, id) => ranks[tour]?.get(id) || null;
  const matches = all.filter(m => Math.abs(Date.parse(m.start) - now) < 1.5 * DAY)
    .map(m => {
      const [a, b] = m.players.map(p => ({ ...p, ...(rankOf(m.tour, p.id) || { rank: null, points: null }) }));
      const chance = winChance(a.points, b.points, m.sets, k);
      return { ...m, players: [{ ...a, chance: r3(chance) }, { ...b, chance: r3(1 - chance) }] };
    })
    .sort((x, y) => Date.parse(x.start) - Date.parse(y.start));

  // Archive: lock each match's chances before it starts; grade when finished.
  const archive = new Map((previous.archive || []).map(p => [p.id, p]));
  for (const m of matches) {
    const fav = m.players[0].chance >= 0.5 ? 0 : 1;
    if (m.state === 'pre' && Date.parse(m.start) > now && !archive.has(m.id)) {
      archive.set(m.id, { id: m.id, tour: m.tour, event: m.event, round: m.round, start: m.start, sets: m.sets, date: easternDate(Date.parse(m.start)),
        pick: m.players[fav].name, pickId: m.players[fav].id, against: m.players[1 - fav].name, chance: m.players[fav].chance,
        points: [m.players[0].points, m.players[1].points], ids: [m.players[0].id, m.players[1].id], hit: null });
    }
  }
  for (const m of all) {
    const row = archive.get(m.id);
    if (!row || row.hit !== null || !m.completed) continue;
    const winner = m.players.find(p => p.winner);
    if (winner) { row.hit = winner.id === row.pickId; row.settledAt = new Date(now).toISOString(); }
  }
  for (const row of archive.values()) if (row.hit === null && now - Date.parse(row.start) > 4 * DAY) row.hit = 'void';
  const kept = [...archive.values()].filter(r => now - Date.parse(r.start) < KEEP_DAYS * DAY).sort((a, b) => Date.parse(b.start) - Date.parse(a.start));
  const last30 = kept.filter(r => now - Date.parse(r.start) < 30 * DAY);
  return {
    schemaVersion: 1, sport: 'TENNIS', generatedAt: new Date(now).toISOString(), date: easternDate(now),
    model: { version: 'tennis-points-1', k: { 3: k[3], 5: k[5] }, fittedOn: k.source, samples: k.samples },
    matches, record: { season: record(kept), last30: record(last30) }, archive: kept
  };
}

// Prefer chances fitted on our own archive (points as they were before each
// match); until it has enough, fit on recent finished tournaments, shrunk a
// little because those use today's points.
function fitModel({ previous, ranks, seed, now }) {
  const own = (previous.archive || []).filter(r => r.hit === true || r.hit === false);
  if (own.length >= 160) {
    const fake = new Map(), rows = [];
    own.forEach((r, i) => {
      const w = r.hit ? r.ids?.indexOf(r.pickId) : 1 - (r.ids?.indexOf(r.pickId) ?? 0);
      if (!r.ids || !r.points || w < 0) return;
      fake.set(`a${i}`, { points: r.points[w] }); fake.set(`b${i}`, { points: r.points[1 - w] });
      rows.push({ completed: true, sets: r.sets, players: [{ id: `a${i}`, winner: true }, { id: `b${i}`, winner: false }] });
    });
    return { ...fitK(rows, fake), source: 'archive' };
  }
  if (previous.model?.k && previous.model.fittedAt && now - Date.parse(previous.model.fittedAt) < 7 * DAY && previous.model.fittedOn === 'seed') {
    return { ...previous.model.k, samples: previous.model.samples, source: 'seed' };
  }
  if (!seed.length) return { ...DEFAULT_K, samples: {}, source: 'default' };
  const merged = new Map([...ranks.atp, ...ranks.wta]);
  const fitted = fitK(seed, merged);
  return { 3: r3(0.85 * fitted[3]), 5: r3(0.85 * fitted[5]), samples: fitted.samples, source: 'seed' };
}

async function main() {
  const now = Date.now();
  const previous = readJson(FILE, {});
  const [atpRanks, wtaRanks, atp, wta] = await Promise.all([
    getJson(`${SITE}/tennis/atp/rankings`), getJson(`${SITE}/tennis/wta/rankings`),
    getJson(`${SITE}/tennis/atp/scoreboard`), getJson(`${SITE}/tennis/wta/scoreboard`)
  ]);
  const ranks = { atp: rankingMap(atpRanks), wta: rankingMap(wtaRanks) };
  // Yesterday's scoreboards too, so matches that finished overnight get graded.
  const yesterday = await Promise.all(['atp', 'wta'].map(async tour => ({ tour, payload: await getJson(`${SITE}/tennis/${tour}/scoreboard?dates=${easternDate(now - DAY).replaceAll('-', '')}`).catch(() => null) })));
  let seed = [];
  const needSeed = !(previous.model?.fittedOn === 'seed' && now - Date.parse(previous.model.fittedAt || 0) < 7 * DAY) && (previous.archive || []).filter(r => typeof r.hit === 'boolean').length < 160;
  if (needSeed) {
    for (const d of SEED_DATES) for (const tour of ['atp', 'wta']) {
      const p = await getJson(`${SITE}/tennis/${tour}/scoreboard?dates=${d}`).catch(() => null);
      if (p) seed.push(...parseMatches(p, tour));
    }
  }
  const board = buildBoard({ now, previous, ranks, seed, scoreboards: [{ tour: 'atp', payload: atp }, { tour: 'wta', payload: wta }, ...yesterday.filter(y => y.payload)] });
  board.model.fittedAt = board.model.fittedOn === 'seed' && !needSeed ? previous.model.fittedAt : new Date(now).toISOString();
  writeJson(FILE, board);
  console.log(`TENNIS: ${board.matches.length} matches near today, model ${board.model.fittedOn} k3=${board.model.k[3]} k5=${board.model.k[5]}, record ${board.record.season.hits}/${board.record.season.graded}`);
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) main().catch(error => { console.error(error); process.exitCode = 1; });
