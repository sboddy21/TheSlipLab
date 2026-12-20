import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';
async function render({stale=false,view='full-board'}={}) {
 const now=Date.now(),mount={innerHTML:''},status={innerHTML:''};
 const row={gameId:'g1',playerId:'p1',player:'Test Player',team:'A',opponent:'B',gameTimeUTC:new Date(now+3600000).toISOString(),confidence:85,roleScore:80,expectedMinutes:32,role:'Starter',context:{},projections:Object.fromEntries(['points','rebounds','assists','threes'].map(k=>[k,{value:20,floor:15,ceiling:25}]))};
 const payloads={'wnba_live_snapshot.json':{date:'2026-09-04',generatedAt:new Date(now).toISOString(),dataAsOf:new Date(now-(stale?86400000:0)).toISOString(),stale,projections:[row]},'wnba_player_baselines.json':{players:[{playerId:'p1',season:{minutes:32,points:20}}]}};
 const context={document:{body:{dataset:{wnbaView:view}},getElementById:id=>id==='wnbaTool'?mount:status},Date,Map,Set,Promise,console,localStorage:{getItem:()=>null},window:{TSLAccount:{ready:Promise.resolve(),accessToken:async()=>null}},fetch:async url=>({ok:true,json:async()=>payloads[url.split('/').at(-1).split('?')[0]]||{}})};
 vm.runInNewContext(fs.readFileSync('website/assets/wnba-tools.js','utf8'),context);
 await new Promise(resolve=>setImmediate(resolve));
 return {html:mount.innerHTML,status:status.innerHTML};
}
test('public page suppresses fresh-looking projections with stale source inputs',async()=>{
 const result=await render({stale:true});assert.match(result.status,/unavailable/);assert.doesNotMatch(result.html,/Test Player/);
});
test('subscriber copy never calls unavailable WNBA projections live or missing injury data clear',()=>{
 const page=fs.readFileSync('website/wnba.html','utf8');
 assert.doesNotMatch(page,/Player projections live\.|<strong>Live<\/strong><small>Daily matchup projections/);
 assert.match(page,/Missing injury information does not mean a player is cleared/);
 assert.match(page,/Availability unknown:<\/strong> Current injury reports are unavailable/);
});
test('landing page does not advertise MLB or WNBA as live before current data is verified',()=>{
 const landing=fs.readFileSync('website/index.html','utf8');
 assert.doesNotMatch(landing,/<strong>WNBA<\/strong><span>Live now<\/span>/);
 assert.doesNotMatch(landing,/<strong>MLB<\/strong><span>Live now<\/span>/);
 // Season badges start empty and are filled from the season calendar, never hard-coded.
 for(const sport of ['mlb','wnba'])assert.match(landing,new RegExp(`data-season-sport="${sport}"><span class="tsl-h2">[^<]+</span><p class="tsl-meta">[^<]+</p><span class="tsl-badge tsl-mt-1"></span>`));
 const shell=fs.readFileSync('website/assets/tsl/shell.js','utf8');
 assert.match(shell,/isSportInSeason/);
 assert.match(shell,/Offseason/);
});
test('scheduled refreshes cannot be blocked by presentation tests or hide attachment failures',()=>{
 const wnbaWorkflow=fs.readFileSync('.github/workflows/wnba-refresh.yml','utf8');
 const oddsWorkflow=fs.readFileSync('.github/workflows/sports-odds-refresh.yml','utf8');
 assert.doesNotMatch(wnbaWorkflow,/wnba-public-evidence\.test\.mjs/);
 assert.match(wnbaWorkflow,/wnba-market-gate\.test\.mjs/);
 assert.doesNotMatch(oddsWorkflow,/continue-on-error:\s*true/);
});
test('WNBA Decision Center distinguishes a no-game day from filtered-out players',()=>{
 const center=fs.readFileSync('website/assets/wnba-decision-center.js','utf8');
 assert.match(center,/No WNBA games are scheduled for today\. No player rankings are published\./);
 assert.match(center,/There is no WNBA slate to rank today\./);
});
test('role heuristic is a score, not a win probability',async()=>{
 const result=await render();assert.match(result.html,/85\/100/);assert.doesNotMatch(result.html,/85%/);
});
test('AI fallback cannot create best-play betting advice from unpriced projections',async()=>{
 const result=await render({view:'ai-says'});assert.match(result.html,/Test Player/);assert.doesNotMatch(result.html,/Best play|Play at|High confidence/);
});
