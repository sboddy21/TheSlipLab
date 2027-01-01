import { buildBoard } from '../../scripts/nhl/live-board.mjs';
import { easternDate } from '../../scripts/nhl/core.mjs';
import { publishedGoalies } from '../../scripts/nhl/goalie-pick.mjs';
import { createPublishedDataReaderWithLocalLoader } from './published-data-core.mjs';
// Tonight's goalies come from the last published refresh (Jan 1 2027).
const storedGoalies = date => async () => publishedGoalies(await createPublishedDataReaderWithLocalLoader({ loadLocal: async () => undefined })('nhl_board.json').catch(() => null), date);
let cached;
export async function loadNhlLiveBoard({ now=Date.now(), build=buildBoard }={}) {
  const date=easternDate(new Date(now));
  if(cached && cached.date===date && now>=cached.at && now-cached.at<60000)return cached.promise;
  const entry={date,at:now,promise:build({date,goalies:storedGoalies(date)})};cached=entry;
  try{return await entry.promise;}catch(error){if(cached===entry)cached=null;throw error;}
}
