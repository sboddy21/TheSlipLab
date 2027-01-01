import { updateNhlResults, collectNhlFinals, summarizeNhlRecord } from './results.mjs';
import fs from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { easternDate } from './core.mjs';
import { buildBoard } from './live-board.mjs';
import { pickGoalies } from './goalies.mjs';
export { buildBoard };

const OUT = new URL('../../website/data/nhl_board.json', import.meta.url);

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  try {
    const date = process.argv.find(arg => /^\d{4}-\d{2}-\d{2}$/.test(arg)) || easternDate();
    const board = await buildBoard({ date, goalies: pickGoalies({ date }) });
    if (board.games.length && board.players.length < 20) throw new Error(`Roster/history join produced only ${board.players.length} players`);
    await fs.mkdir(new URL('../../website/data/', import.meta.url), { recursive: true });
    await fs.writeFile(new URL(`${OUT.href}.tmp`), `${JSON.stringify(board, null, 2)}\n`);
    await fs.rename(new URL(`${OUT.href}.tmp`), OUT);
    const resultsUrl = new URL('../../website/data/nhl_results.json', import.meta.url);
    let previous = { sport: 'NHL', schemaVersion: 1, snapshots: [] };
    try { previous = JSON.parse(await fs.readFile(resultsUrl, 'utf8')); } catch (error) { if (error.code !== 'ENOENT') throw error; }
    const { boxes, errors } = await collectNhlFinals(previous);
    const results = { ...updateNhlResults(previous, board, boxes), errors };
    await fs.writeFile(new URL(resultsUrl.href + '.tmp'), JSON.stringify(results, null, 2) + '\n');
    await fs.rename(new URL(resultsUrl.href + '.tmp'), resultsUrl);
    const recordUrl = new URL('../../website/data/nhl_record.json', import.meta.url);
    await fs.writeFile(new URL(recordUrl.href + '.tmp'), JSON.stringify(summarizeNhlRecord(results), null, 2) + '\n');
    await fs.rename(new URL(recordUrl.href + '.tmp'), recordUrl);
    console.log(JSON.stringify({ results: results.counts, settlementErrors: errors.length }));
    console.log(JSON.stringify({ date: board.date, status: board.status, ...board.counts }));
    const named = board.games.flatMap(g => g.goalies ? [g.goalies.away, g.goalies.home] : []).filter(Boolean);
    console.log(`NHL goalies: ${named.filter(g => g.status === 'confirmed').length} confirmed, ${named.filter(g => g.status === 'likely').length} likely, ${named.filter(g => !['confirmed', 'likely'].includes(g.status)).length} projected, ${named.filter(g => g.alert).length} backup alerts (${board.goalieSource || 'no source note'})`);
  } catch (error) {
    console.error(`NHL refresh failed: ${error.message}`);
    process.exitCode = 1;
  }
}
