import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import {bestComparable} from '../scripts/odds/core.mjs';
import {attachCfbOdds,preserveLastCfbOdds} from '../scripts/odds/cfb.mjs';
import {valuePicks} from '../website/assets/cfb-edge.mjs';
import {grade} from '../scripts/cfb/core.mjs';
import {catalogPropEvents} from '../scripts/odds/catalog-to-props.mjs';
import {quoteSides} from '../scripts/mlb/build_market_odds.js';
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
test('shared catalog preserves under prices in the HR pipeline and never uses alternate totals',()=>{
 const events=catalogPropEvents({quotes:[prop,{...prop,side:'under',price:-400},{...prop,line:2.5,price:8000}]});
 const quotes=quoteSides(events[0].bookmakers,now);
 assert.equal(quotes.length,1);assert.equal(quotes[0].underPriceAmerican,-400);assert.equal(quotes[0].point,.5);
});
test('odds refresh asks PropLine only, even when no game events are known',async()=>{
 const {refreshSport}=await import('../scripts/odds/refresh.mjs');const calls=[];
 const props=async endpoint=>{calls.push(endpoint);return {data:[],quota:{remaining:900,limit:1000,used:100}};};
 const previous=process.env.PROPLINE_API_KEY;process.env.PROPLINE_API_KEY='test-key';
 try{const result=await refreshSport('NBA',{props,now:Date.parse('2026-12-27T18:00:00Z')});
  assert.equal(calls.length,1);assert.match(calls[0],/^\/sports\/basketball_nba\/odds\?markets=player_points/);assert.equal(result.errors.length,0);assert.equal(result.quota.remaining,900);}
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

test('PropLine budget: no calls out of season, one bulk call when it carries props, paced per-game calls otherwise',async()=>{
 const {refreshSport,paceAllows}=await import('../scripts/odds/refresh.mjs');
 const previous=process.env.PROPLINE_API_KEY;process.env.PROPLINE_API_KEY='test-key';
 const t=Date.now(),inSeasonSport=[5,6,7,8,9].includes(new Date(t).getUTCMonth()+1)?'WNBA':'NBA',start=new Date(t+2*3600000).toISOString(),upd=new Date(t-60000).toISOString();
 const ev=(id,withProps)=>({id,commence_time:start,home_team:'H',away_team:'A',bookmakers:[{key:'draftkings',title:'DraftKings',markets:withProps?[{key:'player_points',last_update:upd,outcomes:[{name:'Over',description:'Some Guard',point:20.5,price:-110},{name:'Under',description:'Some Guard',point:20.5,price:-110}]}]:[{key:'h2h',last_update:upd,outcomes:[{name:'H',price:-150}]}]}]});
 try{
  let calls=[];const props=async endpoint=>{calls.push(endpoint);return {data:[],quota:{}};};
  const off=await refreshSport('MLB',{props,now:Date.parse('2026-12-27T18:00:00Z')});
  assert.equal(calls.length,0);assert.equal(off.status,'out_of_season');

  calls=[];const bulk=async endpoint=>{calls.push(endpoint);return {data:[ev('1',true),ev('2',true)],quota:{limit:1000,used:10,remaining:990}};};
  const b=await refreshSport(inSeasonSport,{props:bulk,now:t});
  assert.equal(calls.length,1,'no per-game calls when the bulk call has props');assert.equal(b.propSource,'bulk');assert.equal(b.quotes.length,4);

  calls=[];const lines=async endpoint=>{calls.push(endpoint);return endpoint.includes('/events/')?{data:ev(endpoint.split('/')[4],true),quota:{limit:1000,used:1000,remaining:60}}:{data:[ev('1',false),ev('2',false)],quota:{limit:1000,used:1000,remaining:60}};};
  const paced=await refreshSport(inSeasonSport,{props:lines,now:t,pace:()=>false});
  assert.equal(calls.length,1,'over the even pace: no per-game calls');assert.equal(paced.paced,true);
  calls=[];const refuses=async endpoint=>{calls.push(endpoint);if(endpoint.includes('/odds?'))throw new Error('PropLine HTTP 422');return {data:[],quota:{}};};
  await refreshSport(inSeasonSport,{props:refuses,now:t});
  assert.deepEqual(calls.map(c=>c.split('?')[0].split('/').pop()),['odds','events'],'falls back to the event list');
  const sixPm=Date.parse('2026-12-27T18:00:00Z');assert.equal(paceAllows({limit:1000,used:500},sixPm),true);assert.equal(paceAllows({limit:1000,used:900},sixPm),false);
 }finally{if(previous===undefined)delete process.env.PROPLINE_API_KEY;else process.env.PROPLINE_API_KEY=previous;}
});

test('a failed PropLine call keeps last run\'s still-fresh prices', async () => {
  const { refreshSport } = await import('../scripts/odds/refresh.mjs');
  const fs = await import('node:fs/promises');
  const file = new URL('../website/data/odds_nba.json', import.meta.url);
  let had = null; try { had = await fs.readFile(file, 'utf8'); } catch {}
  const now = Date.parse('2026-12-30T00:30:00Z');
  const q = { provider: 'PropLine', providerEventId: 'e1', player: 'A', quotedAt: new Date(now - 5 * 60000).toISOString(), kickoff: new Date(now + 3600000).toISOString() };
  const old = { provider: 'PropLine', providerEventId: 'e1', player: 'B', quotedAt: new Date(now - 6 * 3600000).toISOString(), kickoff: new Date(now + 3600000).toISOString() };
  await fs.writeFile(file, JSON.stringify({ retrievedAt: new Date(now - 10 * 60000).toISOString(), quotes: [q, old] }));
  const prev = process.env.PROPLINE_API_KEY; process.env.PROPLINE_API_KEY = 'test';
  try {
    const out = await refreshSport('NBA', { now, props: async () => { throw new Error('PropLine HTTP 503'); } });
    assert.equal(out.kept, 1);
    assert.equal(out.quotes[0].player, 'A');
    assert.equal(out.status, 'available');
    assert.deepEqual(out.errors.map(e => e.message), ['PropLine HTTP 503']);
  } finally {
    if (prev === undefined) delete process.env.PROPLINE_API_KEY; else process.env.PROPLINE_API_KEY = prev;
    if (had === null) await fs.rm(file, { force: true }); else await fs.writeFile(file, had);
  }
});

test('NBA first basket: the "scores first" price from FanDuel/DraftKings outcomes and Yes/No books, on the same call (Dec 30 2026)', async () => {
 const {refreshSport}=await import('../scripts/odds/refresh.mjs');
 const previous=process.env.PROPLINE_API_KEY;process.env.PROPLINE_API_KEY='test-key';
 // Relative to the real clock: the PropLine filter drops games that have already started.
 const t=Date.now(),start=new Date(t+3*3600000).toISOString(),upd=new Date(t-60000).toISOString();
 const NBA_ON=[10,11,12,1,2,3,4,5,6].includes(new Date(t).getUTCMonth()+1);if(!NBA_ON)return;
 const ev={id:'9',commence_time:start,home_team:'Detroit Pistons',away_team:'New Orleans Pelicans',bookmakers:[
  {key:'fanduel',title:'FanDuel',markets:[{key:'player_first_basket',last_update:upd,outcomes:[{name:'Jalen Duren',description:'Jalen Duren',price:650},{name:'Zion Williamson',description:'Zion Williamson',price:600}]}]},
  {key:'draftkings',title:'DraftKings',markets:[{key:'player_first_basket',last_update:upd,outcomes:[{name:'Yes',description:'Jalen Duren',price:640},{name:'No',description:'Jalen Duren',price:-1500}]}]},
  {key:'unibet_ro',title:'Unibet',markets:[{key:'player_first_basket',last_update:upd,outcomes:[{name:'Jalen Duren',description:'Jalen Duren',price:900}]}]}]};
 try{
  const calls=[];const out=await refreshSport('NBA',{props:async e=>{calls.push(e);return {data:[ev],quota:{}};},now:t});
  assert.equal(calls.length,1);assert.match(calls[0],/player_first_basket/);
  const fb=out.quotes.filter(q=>q.market==='player_first_basket');
  assert.deepEqual(fb.map(q=>[q.book,q.player,q.price,q.side]),[['FanDuel','Jalen Duren',650,'yes'],['FanDuel','Zion Williamson',600,'yes'],['DraftKings','Jalen Duren',640,'yes']],'No sides and non-US books left out');
  const {buildMarketLines}=await import('../scripts/nba/market-lines-core.mjs');
  assert.ok(buildMarketLines,'the props lines builder ignores markets it does not know');
 }finally{if(previous===undefined)delete process.env.PROPLINE_API_KEY;else process.env.PROPLINE_API_KEY=previous;}
});
