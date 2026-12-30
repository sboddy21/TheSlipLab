import fs from 'node:fs/promises';
import {fileURLToPath} from 'node:url';
import {proplineRequest,proplineSettings,normalizePropLineBooks} from '../providers/propline.mjs';
import {decimal,fresh} from './core.mjs';
const SPORTS={MLB:'baseball_mlb',WNBA:'basketball_wnba',NBA:'basketball_nba',NFL:'americanfootball_nfl',NCAAF:'americanfootball_ncaaf',NCAAM:'basketball_ncaab'};
const MARKETS={MLB:'batter_home_runs,batter_hits,batter_total_bases,batter_rbis,pitcher_strikeouts',WNBA:'player_points,player_rebounds,player_assists,player_threes',NBA:'player_points,player_rebounds,player_assists,player_threes,player_first_basket',NFL:'player_pass_yds,player_rush_yds,player_reception_yds,player_anytime_td,player_receptions,player_pass_tds',NCAAF:'player_pass_yds,player_rush_yds,player_reception_yds,player_anytime_td'};
// Player-prop reference prices from PropLine (free plan: 1,000 requests a UTC
// day). Game lines come from each sport's own scoreboard feed.
// Request budget (Dec 27 2026, after PropLine's 80% warning):
//  - no calls for a sport out of season;
//  - one bulk /odds call per sport lists the events (and carries the props when
//    PropLine includes them, so no per-game calls are needed);
//  - per-game calls only when the bulk call has no props, and paced so the day's
//    quota lasts until the late games instead of running out in the afternoon.
export const SEASON_MONTHS={MLB:[3,4,5,6,7,8,9,10,11],WNBA:[5,6,7,8,9,10],NBA:[10,11,12,1,2,3,4,5,6],NFL:[8,9,10,11,12,1,2],NCAAF:[8,9,10,11,12,1],NCAAM:[11,12,1,2,3,4]};
export const inSeason=(sport,now)=>(SEASON_MONTHS[sport]||[]).includes(new Date(now).getUTCMonth()+1);
const RESERVE=50,PACE_SLACK=120;
// Calls allowed by this point of the UTC day if the quota is spread evenly.
export function paceAllows(quota,now){
 const limit=Number(quota?.limit),used=Number(quota?.used);if(!Number.isFinite(limit)||!Number.isFinite(used)||limit<=0)return true;
 const d=new Date(now),dayStart=Date.UTC(d.getUTCFullYear(),d.getUTCMonth(),d.getUTCDate()),elapsed=(now-dayStart)/864e5;
 return used<limit*elapsed+PACE_SLACK;
}
const hasPlayerProps=(events,keys)=>events.some(e=>(e.bookmakers||[]).some(b=>(b.markets||[]).some(m=>keys.includes(m.key)&&(m.outcomes||[]).some(o=>o.description))));
function addQuotes(out,sport,e,now){
 for(const b of normalizePropLineBooks(e))for(const m of b.markets){if(!MARKETS[sport].split(',').includes(m.key)||!fresh(m.last_update,now))continue;
  for(const o of m.outcomes){
   // First basket (Dec 30 2026): FanDuel and DraftKings name the player as the
   // outcome; Hard Rock uses Yes/No. Only the "scores first" side is kept.
   if(m.key==='player_first_basket'){const who=o.description||o.name,d=decimal(o.price);if(!d||!who||o.name==='No')continue;
    out.quotes.push({provider:'PropLine',providerEventId:String(e.id),quoteId:`${e.id}|${b.key}|${m.key}|${who}|yes`,market:m.key,side:'yes',line:0.5,decimalOdds:d,price:Number(o.price),book:b.title||b.key,bookKey:b.key,quotedAt:m.last_update,kickoff:e.commence_time,home:e.home_team,away:e.away_team,player:who,providerPlayerId:o.player_id||null,timestampKind:'provider-observation'});continue;}
   const d=decimal(o.price);if(!d||!o.description||!['Over','Under','Yes','No'].includes(o.name))continue;
   const binary=['player_anytime_td'].includes(m.key)&&o.point==null&&['Yes','No'].includes(o.name);
   if(!binary&&(o.point==null||o.point===''||!Number.isFinite(Number(o.point))))continue;
   out.quotes.push({provider:'PropLine',providerEventId:String(e.id),quoteId:`${e.id}|${b.key}|${m.key}|${o.description}|${o.point}|${o.name}`,market:m.key,side:o.name.toLowerCase(),line:binary?0.5:Number(o.point),decimalOdds:d,price:Number(o.price),book:b.title||b.key,bookKey:b.key,quotedAt:m.last_update,kickoff:e.commence_time,home:e.home_team,away:e.away_team,player:o.description,providerPlayerId:o.player_id||null,timestampKind:'provider-observation'});
  }
 }
}
export async function refreshSport(sport,{props=proplineRequest,now=Date.now(),includeProps=true,pace=paceAllows}={}){
 if(!SPORTS[sport])throw new Error('Unsupported sport');
 const out={schemaVersion:1,sport,retrievedAt:new Date(now).toISOString(),events:[],quotes:[],errors:[],coverage:{},maxQuoteAgeMinutes:20};
 if(!inSeason(sport,now)){out.coverage={events:0,gameQuotes:0,propQuotes:0};out.status='out_of_season';return out;}
 let previous;
 if(includeProps && MARKETS[sport]){try{
  try{previous=JSON.parse(await fs.readFile(new URL(`../../website/data/odds_${sport.toLowerCase()}.json`,import.meta.url),'utf8'));}catch{}
  const keep=(q,ms)=>q.provider==='PropLine'&&fresh(q.quotedAt,now)&&now-Date.parse(previous.retrievedAt||0)<ms&&Date.parse(q.kickoff)>now;
  if(!proplineSettings().key)throw new Error('PropLine key is not configured');
  const keys=MARKETS[sport].split(',');
  // If PropLine refuses player markets on the bulk call, list the events the old way.
  let r;try{r=await props(`/sports/${SPORTS[sport]}/odds?markets=${MARKETS[sport]}`);}catch(error){if(!/HTTP (400|404|422)/.test(error.message))throw error;r=await props(`/sports/${SPORTS[sport]}/events`);}
  out.quota=r.quota;if(!Array.isArray(r.data))throw new Error('Invalid prop event list');
  // Only near-term props; a seven-day scan per player would exhaust the free quota.
  const soon=r.data.filter(e=>Date.parse(e.commence_time)>now&&Date.parse(e.commence_time)<now+12*3600000);
  if(hasPlayerProps(soon,keys)){out.propSource='bulk';for(const e of soon)addQuotes(out,sport,e,now);}
  else{
   out.propSource='per-event';
   const existing=(previous?.quotes||[]).filter(q=>keep(q,25*60_000));out.quotes.push(...existing);
   for(const e of soon){
    if(existing.some(q=>q.providerEventId===String(e.id)))continue;
    if(out.quota?.remaining!=null&&Number(out.quota.remaining)<RESERVE){out.errors.push({provider:'PropLine',message:'Daily request reserve reached'});break;}
    if(!pace(out.quota,now)){out.paced=true;out.quotes.push(...(previous?.quotes||[]).filter(q=>q.providerEventId===String(e.id)&&q.provider==='PropLine'&&fresh(q.quotedAt,now)&&Date.parse(q.kickoff)>now&&!existing.includes(q)));continue;}
    let one;try{one=await props(`/sports/${SPORTS[sport]}/events/${encodeURIComponent(e.id)}/odds?markets=${MARKETS[sport]}`);}catch(error){out.errors.push({provider:'PropLine',message:error.message});if(/401|403|429/.test(error.message))break;continue;}out.quota=one.quota;
    if(String(one.data.id)!==String(e.id))continue;
    addQuotes(out,sport,one.data,now);
   }
  }
 }catch(error){out.errors.push({provider:'PropLine',message:error.message});
  // A failed PropLine call keeps the last prices that are still fresh, so one bad
  // request doesn't blank the board until the next run (Dec 29 2026).
  if(!out.quotes.length){const kept=(previous?.quotes||[]).filter(q=>q.provider==='PropLine'&&fresh(q.quotedAt,now)&&Date.parse(q.kickoff)>now);if(kept.length){out.quotes.push(...kept);out.kept=kept.length;}}
 }}
 out.coverage={events:out.events.length,gameQuotes:out.quotes.filter(q=>!q.player).length,propQuotes:out.quotes.filter(q=>q.player).length};
 out.status=out.quotes.length?'available':out.errors.length?'unavailable':'no_upcoming_markets';return out;
}
if(process.argv[1]===fileURLToPath(import.meta.url)){
 const sports=process.argv.slice(2).filter(s=>SPORTS[s]);
 for(const sport of sports.length?sports:Object.keys(SPORTS)){
  const data=await refreshSport(sport);const path=new URL(`../../website/data/odds_${sport.toLowerCase()}.json`,import.meta.url);await fs.writeFile(new URL(path.href+'.tmp'),JSON.stringify(data)+'\n');await fs.rename(new URL(path.href+'.tmp'),path);console.log(sport,JSON.stringify({status:data.status,...data.coverage,errors:data.errors.length,...(data.errors.length?{why:[...new Set(data.errors.map(e=>e.message))].slice(0,3)}:{}),...(data.kept?{keptFromLastRun:data.kept}:{}),quota:data.quota}));
 }
}
