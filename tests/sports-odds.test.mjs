import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bestComparable} from '../scripts/odds/core.mjs';
import {attachCfbOdds,preserveLastCfbOdds} from '../scripts/odds/cfb.mjs';
import {valuePicks} from '../website/assets/cfb-edge.mjs';
import {grade} from '../scripts/cfb/core.mjs';
import {catalogPropEvents} from '../scripts/odds/catalog-to-props.mjs';
import {quoteSides} from '../scripts/mlb/build_market_odds.js';
import {bestPlayerPrice,canonicalRows,playerQuotes,table} from '../website/assets/sports-odds.js';
const now=Date.now(),stamp=new Date(now-1000).toISOString(),kickoff=new Date(now+3600000).toISOString();
// Paired DraftKings spread quotes (-3.5 / +3.5 at 1.925) for one event, as the
// odds feed stores them. kind 'quote' has a bookmaker timestamp; observations don't.
const spreadQuotes=({kind='quote',awayLine=3.5}={})=>[['home',-3.5],['away',awayLine]].map(([side,line])=>({provider:'Sportsbook feed',providerEventId:'event',quoteId:`event|market|DRAFT_KINGS|${side}|${line}`,market:'spread',side,line,decimalOdds:1.925,price:-108,book:'DraftKings',bookKey:'DRAFT_KINGS',quotedAt:stamp,timestampKind:kind,kickoff,home:'Home',away:'Away'}));
const e={key:'event'};
test('bulk observations may be displayed but cannot qualify a calibrated NCAAF pick',()=>{
 const quotes=spreadQuotes({kind:'market-observation'});
 const game={date:kickoff,timeValid:true,state:'pre',home:{name:'Home'},away:{name:'Away'}};
 const feed={events:[{id:e.key,home:'Home',away:'Away',kickoff}],quotes};
 const attached=attachCfbOdds(game,feed,now);
 assert.equal(attached.market.homeSpread,-3.5);
 assert.equal(valuePicks(attached,{margin:20,total:55},{spread:{intercept:3,slope:0}},now).length,0);
 feed.quotes=spreadQuotes();
 const picks=valuePicks(attachCfbOdds(game,feed,now),{margin:20,total:55},{spread:{intercept:3,slope:0}},now);
 assert.equal(picks.length,1);assert.equal(picks[0].decimalOdds,1.925);
 assert.equal(grade(picks[0],{completed:true,home:{score:30},away:{score:10}}).units,1.925-1);
});
test('NCAAF keeps paired spread and total lines and rejects mismatched kickoff/teams',()=>{
 const feed={events:[{id:'event',home:'Home',away:'Away',kickoff}],quotes:spreadQuotes()};
 const game={date:kickoff,state:'pre',home:{name:'Home'},away:{name:'Away'}};
 assert.equal(attachCfbOdds({...game,away:{name:'Other'}},feed,now).market,null);
 assert.equal(attachCfbOdds({...game,date:new Date(now+8*3600000).toISOString()},feed,now).market,null);
 assert.equal(attachCfbOdds(game,{...feed,quotes:spreadQuotes({awayLine:4.5})},now).market,null);
});
test('an independent CFB refresh cannot erase the last observed sportsbook market',()=>{
 const base={id:'game',date:kickoff,state:'pre',neutral:false,home:{id:'h',name:'Home'},away:{id:'a',name:'Away'}};
 const previous={...base,market:{homeSpread:-3.5,total:51,homeML:-150},sportsbookQuotes:[{quoteId:'saved'}],oddsRetrievedAt:stamp};
 const preserved=preserveLastCfbOdds({...base,market:null},previous);
 assert.equal(preserved.market.homeSpread,-3.5);assert.equal(preserved.sportsbookQuotes[0].quoteId,'saved');
 assert.equal(preserveLastCfbOdds({...base,home:{id:'other',name:'Other'},market:null},previous).market,null);
});
test('best price compares identical player, market, side, line and event only',()=>{
 const a={providerEventId:'1',player:'A',market:'hits',side:'over',line:0.5,decimalOdds:2,quoteId:'a'};
 const b={...a,decimalOdds:2.1,quoteId:'b'},c={...a,line:1.5,decimalOdds:4,quoteId:'c'};
 assert.deepEqual(bestComparable([a,b,c]).map(q=>q.quoteId),['b','c']);
});
const prop={provider:'PropLine',providerEventId:'p1',providerPlayerId:'mlb:42',player:'José Player',market:'batter_home_runs',side:'over',line:0.5,decimalOdds:4,price:300,book:'Book',bookKey:'book',quotedAt:stamp,kickoff,home:'Home',away:'Away',quoteId:'p1'};
test('player cards reject another doubleheader game, wrong player identity and stale quotes',()=>{
 const games=[{id:1,kickoff,homeNames:['Home'],awayNames:['Away']}];
 const identity={gameId:1,playerId:42,player:'Jose Player'};
 const data={quotes:[prop,{...prop,providerEventId:'p2',kickoff:new Date(now+5*3600000).toISOString()}]};
 assert.equal(playerQuotes(data,games,identity).length,1);
 assert.equal(playerQuotes(data,games,{...identity,gameId:2}).length,0);
 assert.equal(playerQuotes(data,games,{...identity,playerId:43}).length,0);
 assert.equal(playerQuotes({quotes:[{...prop,quotedAt:new Date(now-30*60_000).toISOString()}]},games,identity).length,0);
 // Game-line and PropLine event IDs coexist without causing a false ambiguous match.
 assert.equal(playerQuotes({quotes:[...data.quotes,{...prop,player:undefined,providerEventId:'game-feed'}]},games,identity).length,1);
});
test('MLB cards show only the best exact HR 0.5 over price',()=>{
 const better={...prop,quoteId:'better',book:'Better Book',decimalOdds:5,price:400};
 const wrongLine={...better,quoteId:'alternate',line:1.5,decimalOdds:12,price:1100};
 const wrongMarket={...better,quoteId:'hits',market:'batter_hits',decimalOdds:8,price:700};
 assert.equal(bestPlayerPrice([prop,better,wrongLine,wrongMarket],'MLB').quoteId,'better');
 assert.equal(bestPlayerPrice([wrongLine,wrongMarket],'MLB'),null);
});
test('canonical game matching accepts the MLB array publication shape',()=>{
 const rows=canonicalRows([{gamePk:1,gameDate:kickoff,homeTeam:'Home',awayTeam:'Away'}]);
 assert.deepEqual(rows,[{id:1,kickoff,homeNames:['Home',undefined],awayNames:['Away',undefined]}]);
 assert.equal(playerQuotes({quotes:[prop]},rows,{gameId:1,playerId:42,player:'Jose Player'}).length,1);
});
test('Decision Center does not turn a missing game ID into an asserted N/A identity',()=>{
 const html=fs.readFileSync(new URL('../website/hr-decision-center.html',import.meta.url),'utf8');
 assert.ok(html.includes('data-game-id="${row.gamePk || ""}"'));
 assert.ok(!html.includes('data-game-id="${clean(row.gamePk || "")}"'));
});
test('shared catalog preserves under prices in the HR pipeline and never uses alternate totals',()=>{
 const events=catalogPropEvents({quotes:[prop,{...prop,side:'under',price:-400},{...prop,line:2.5,price:8000}]});
 const quotes=quoteSides(events[0].bookmakers,now);
 assert.equal(quotes.length,1);assert.equal(quotes[0].underPriceAmerican,-400);assert.equal(quotes[0].point,.5);
});
test('price table escapes provider text and explains break-even without inventing a probability',()=>{
 const html=table([{...prop,book:'<img onerror=alert(1)>',timestampKind:'market-observation'}]);
 assert.ok(html.includes('&lt;img'));assert.ok(!html.includes('<img'));assert.ok(html.includes('25.0%'));assert.ok(html.includes('Break-even'));assert.ok(html.includes('Market observation'));assert.ok(!html.includes('confidence'));
});

test('odds refresh asks PropLine only, even when no game events are known',async()=>{
 const {refreshSport}=await import('../scripts/odds/refresh.mjs');const calls=[];
 const props=async endpoint=>{calls.push(endpoint);return {data:[],quota:{remaining:900,limit:1000,used:100}};};
 const previous=process.env.PROPLINE_API_KEY;process.env.PROPLINE_API_KEY='test-key';
 try{const result=await refreshSport('NBA',{props,now});
  assert.deepEqual(calls,['/sports/basketball_nba/events']);assert.equal(result.errors.length,0);assert.equal(result.quota.remaining,900);}
 finally{if(previous===undefined)delete process.env.PROPLINE_API_KEY;else process.env.PROPLINE_API_KEY=previous;}
});

test('an observed better price cannot replace a verified price in a model receipt',()=>{
 const verified=spreadQuotes();const observed={...verified[0],book:'Other book',bookKey:'OTHER',decimalOdds:3,price:200,timestampKind:'market-observation',quoteId:'observed'};
 const game={date:kickoff,timeValid:true,state:'pre',home:{name:'Home'},away:{name:'Away'}};
 const attached=attachCfbOdds(game,{events:[{id:e.key,home:'Home',away:'Away',kickoff}],quotes:[...verified,observed]},now);
 assert.equal(attached.market.homePrice,200);
 const pick=valuePicks(attached,{margin:20,total:55},{spread:{intercept:3,slope:0}},now)[0];
 assert.equal(pick.decimalOdds,1.925);assert.equal(pick.price,verified[0].price);assert.equal(pick.book,'DraftKings');
});

test('scheduled CFB refresh takes ESPN lines with an honest time, and old lines expire',async()=>{
 const {espnCfbQuotes}=await import('../scripts/odds/cfb.mjs');const {normalize}=await import('../scripts/cfb/core.mjs');
 const t=Date.parse('2026-12-20T15:00:00Z'),seen=new Date(t).toISOString();
 const side=(line,odds)=>({close:{line,odds}});
 const event={id:'9',date:'2026-12-20T20:00:00Z',status:{type:{state:'pre',name:'STATUS_SCHEDULED'}},competitions:[{competitors:[{homeAway:'home',team:{id:'h',displayName:'Home'}},{homeAway:'away',team:{id:'a',displayName:'Away'}}],
  odds:[{provider:{name:'DraftKings'},pointSpread:{home:side('-6.5','-110'),away:side('+6.5','-110')},total:{over:side('o52.5','-110'),under:side('u52.5','-110')}}]}]};
 const game=normalize(event);
 // The odds file is from an older run with no matching events: ESPN still supplies the line.
 const attached=attachCfbOdds(game,{events:[],quotes:[],retrievedAt:'2026-12-19T00:00:00Z'},t,espnCfbQuotes(game,event,seen,t));
 assert.equal(attached.market.homeSpread,-6.5);assert.equal(attached.market.total,52.5);
 assert.equal(attached.market.source,'ESPN scoreboard');assert.equal(attached.oddsRetrievedAt,seen);
 const noLine={...game,market:null};
 const previous={...game,market:{homeSpread:-3},oddsRetrievedAt:new Date(t-2*3600_000).toISOString()};
 assert.equal(preserveLastCfbOdds(noLine,previous,t).market.homeSpread,-3);
 assert.equal(preserveLastCfbOdds(noLine,{...previous,oddsRetrievedAt:new Date(t-7*3600_000).toISOString()},t).market,null);
 assert.equal(preserveLastCfbOdds(noLine,{...previous,oddsRetrievedAt:null},t).market,null);
});
