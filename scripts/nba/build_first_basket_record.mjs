// Updates website/data/nba_first_basket_record.json after each NBA refresh:
// saves tonight's first-basket chances with the best price before tip-off,
// freezes them at tip-off and grades finished games. See website/lib/nba-first-basket-record.mjs.
import fs from 'node:fs';
import { updateRecord } from '../../website/lib/nba-first-basket-record.mjs';

const read = (url, fallback) => { try { return JSON.parse(fs.readFileSync(url, 'utf8')); } catch { return fallback; } };
const data = new URL('../../website/data/', import.meta.url);
const out = new URL('nba_first_basket_record.json', data);
const record = updateRecord(read(out, null), read(new URL('nba_first_basket.json', data), null), read(new URL('odds_nba.json', data), null),
  read(new URL('../../data/nba/first_basket_history.json', import.meta.url), { games: [] }).games, Date.now());
fs.writeFileSync(`${out.pathname}.tmp`, `${JSON.stringify(record)}\n`);
fs.renameSync(`${out.pathname}.tmp`, out);
const s = record.summary;
const b = s.before;
console.log(`NBA first-basket record since the Jan 1 fix: ${s.games} graded; top pick scored first ${s.topPickHits}/${s.games}; ${s.cleared} priced chances cleared break-even (${s.clearedHits} hit, ${s.units >= 0 ? '+' : ''}${s.units} units). Before the fix: ${b.games} graded, top pick ${b.topPickHits}/${b.games}, ${b.units >= 0 ? '+' : ''}${b.units} units. ${record.games.length} games saved.`);
