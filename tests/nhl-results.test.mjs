import test from 'node:test';
import assert from 'node:assert/strict';
import { updateNhlResults, collectNhlFinals } from '../scripts/nhl/results.mjs';
const now=Date.parse('2026-11-28T15:00Z');
const board={date:'2026-11-28',games:[{gameId:123,state:'FUT',startTimeUTC:'2026-11-28T22:00Z'}],players:[{gameId:123,playerId:1,playerName:'Player',team:'BOS',shotsProjection:3,pointsProjection:1,assistsProjection:.5,goalProbability:30}]};
const box={id:123,gameState:'OFF',playerByGameStats:{homeTeam:{forwards:[{playerId:1,goals:1,assists:2,sog:4}]}}};
test('NHL forecasts freeze before kickoff, survive date rollover, and grade exact final identities',()=>{
 const frozen=updateNhlResults(null,board,[],now);
 const changed=structuredClone(board);changed.players[0].shotsProjection=9;
 assert.equal(updateNhlResults(frozen,changed,[],now+1000).snapshots[0].projections.shots,3);
 const graded=updateNhlResults(frozen,{date:'2026-11-29',games:[],players:[]},[box],now+86400000);
 assert.equal(graded.counts.graded,1);assert.equal(graded.metrics.shots.mae,1);assert.equal(graded.metrics.points.mae,2);assert.ok(Math.abs(graded.metrics.goalProbability.brier-.49)<.00001);
 assert.equal(frozen.snapshots[0].status,'pending');
});
test('missing, incomplete, wrong-game and non-final NHL evidence stays pending',()=>{
 const frozen=updateNhlResults(null,board,[],now);
 for(const value of [{...box,id:124},{...box,gameState:'LIVE'},{...box,playerByGameStats:{}},{...box,playerByGameStats:{homeTeam:{forwards:[{playerId:1,goals:1,assists:null,sog:4}]}}}]) assert.equal(updateNhlResults(frozen,board,[value],now+86400000).counts.graded,0);
 assert.equal(updateNhlResults(null,board,[],now+86400000).counts.captured,0);
 const invalid=structuredClone(board);invalid.games[0].startTimeUTC='bad';assert.equal(updateNhlResults(null,invalid,[],now).counts.captured,0);
});
test('NHL final collector retains failed identities and reports provider errors',async()=>{
 const history=updateNhlResults(null,board,[],now);
 const wrong=await collectNhlFinals(history,{now:now+86400000,fetcher:async()=>({ok:true,json:async()=>({...box,id:999})})});
 assert.equal(wrong.boxes.length,0);assert.equal(wrong.errors.length,1);
 const right=await collectNhlFinals(history,{now:now+86400000,fetcher:async()=>({ok:true,json:async()=>box})});assert.equal(right.boxes.length,1);
});
test('a player missing from a complete final box score is closed as void, never graded as zeros',()=>{
 const frozen=updateNhlResults(null,board,[],now);
 const skaters=(start,n)=>Array.from({length:n},(_,i)=>({playerId:start+i,goals:0,assists:0,sog:1}));
 const complete={id:123,gameState:'OFF',playerByGameStats:{homeTeam:{forwards:skaters(100,12),defense:skaters(200,6)},awayTeam:{forwards:skaters(300,12),defense:skaters(400,6)}}};
 const result=updateNhlResults(frozen,board,[complete],now+86400000);
 assert.equal(result.snapshots[0].status,'void');assert.equal(result.counts.void,1);assert.equal(result.counts.graded,0);assert.equal(result.counts.pending,0);
 assert.equal(result.metrics.shots.samples,0,'void rows stay out of accuracy metrics');
 const partial={...complete,playerByGameStats:{homeTeam:{forwards:skaters(100,3)}}};
 assert.equal(updateNhlResults(frozen,board,[partial],now+86400000).snapshots[0].status,'pending','an incomplete box score proves nothing');
 assert.equal(updateNhlResults(frozen,board,[{...complete,gameState:'LIVE'}],now+86400000).snapshots[0].status,'pending');
});
test('stuck games no longer block grading of newer games',async()=>{
 const history={sport:'NHL',schemaVersion:1,snapshots:[]};
 for(let g=0;g<45;g++)history.snapshots.push({gameId:1000+g,playerId:1,status:'pending',kickoff:'2026-12-01T00:00:00Z',capturedAt:'2026-11-30T12:00:00Z'});
 history.snapshots.push({gameId:2000,playerId:1,status:'pending',kickoff:'2026-12-10T00:00:00Z',capturedAt:'2026-12-09T12:00:00Z'});
 const skaters=(n)=>Array.from({length:n},(_,i)=>({playerId:500+i,goals:0,assists:0,sog:1}));
 const boxFor=id=>({id,gameState:'OFF',playerByGameStats:{homeTeam:{forwards:skaters(12),defense:skaters(6)},awayTeam:{forwards:skaters(12),defense:skaters(6)}}});
 let state=history;
 for(let run=0;run<3;run++){
  const {boxes}=await collectNhlFinals(state,{now:Date.parse('2026-12-20T00:00:00Z'),fetcher:async url=>{const id=Number(url.match(/gamecenter\/(\d+)/)[1]);return{ok:true,json:async()=>boxFor(id)}}});
  state=updateNhlResults(state,{date:'2026-12-20',games:[],players:[]},boxes,Date.parse('2026-12-20T00:00:00Z'));
 }
 assert.equal(state.counts.pending,0,'the backlog clears within a few runs');
});
