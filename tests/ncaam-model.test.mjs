import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { newState, enterSeason, forecast, update, evaluate, hash } from '../scripts/ncaam/model.mjs';
import { archivePicks } from '../scripts/ncaam/live-model.mjs';
const config=JSON.parse(await fs.readFile(new URL('../scripts/ncaam/model-config.json',import.meta.url),'utf8'));
const game={id:'1',season:2027,kickoff:'2026-11-06T23:00:00Z',home:{id:'a',name:'Home',score:80},away:{id:'b',name:'Away',score:70},completed:false,state:'pre',neutral:false};
test('forecast is pregame, rating updates conserve rating points and future scores cannot affect it',()=>{const state=newState();enterSeason(state,2027,config);const before=forecast(game,state,config);assert.deepEqual(forecast({...game,home:{...game.home,score:1}},state,config),before);update(game,state,config);assert.deepEqual(forecast(game,state,config),before);update({...game,completed:true},state,config);assert.equal(state.teams.a.rating+state.teams.b.rating,3000);assert.ok(forecast(game,state,config).homeProbability>before.homeProbability);});
test('neutral venue removes home advantage and preseason ratings regress',()=>{const state=newState();enterSeason(state,2026,config);update({...game,season:2026,completed:true},state,config);const rating=state.teams.a.rating;enterSeason(state,2027,config);assert.equal(state.teams.a.rating,1500+(rating-1500)*.5);assert.equal(state.teams.a.seasonGames,0);assert.ok(forecast({...game,neutral:true},state,config).homeProbability<forecast(game,state,config).homeProbability);assert.throws(()=>enterSeason(state,2025,config),/chronological/);});
test('no qualification without sample or confidence; validation fails weak forecasts',()=>{const state=newState();assert.equal(forecast(game,state,config).eligible,false);assert.equal(evaluate([],config).passed,false);const rows=Array.from({length:400},(_,i)=>({eligible:true,homeProbability:.9,probability:.9,outcome:i%2,correct:i%2,baseline:.5}));assert.equal(evaluate(rows,config).passed,false);});
test('first forward publication freezes selection and probability and cannot be created after tipoff',()=>{const now=Date.parse('2026-11-06T20:00:00Z'),g={...game,prediction:{eligible:true,side:'home',probability:.7,modelVersion:config.version}};const initial=archivePicks(null,[g],now);const next=archivePicks(initial,[{...g,prediction:{...g.prediction,side:'away',probability:.8}}],now+60000);assert.deepEqual(next.picks[0],initial.picks[0]);const final=archivePicks(next,[{...game,completed:true,state:'post'}],now+5*3600000);assert.equal(final.picks[0].result,'win');assert.equal(archivePicks(null,[g],Date.parse(game.kickoff)).picks.length,0);});
test('published validation and rating artifact match fixed configuration and pass declared thresholds',async()=>{const [report,artifact]=await Promise.all(['ncaam_validation.json','ncaam_model.json'].map(async n=>JSON.parse(await fs.readFile(new URL('../website/data/'+n,import.meta.url),'utf8'))));assert.equal(report.configHash,hash(config));assert.equal(artifact.datasetHash,report.datasetHash);assert.ok(report.passed);assert.ok(report.picks>=config.acceptance.minimumHoldoutPicks);assert.ok(report.brierImprovementLower95>0);assert.ok(report.calibrationError<=config.acceptance.maximumCalibrationError);});

test('versioned historical validation receipts do not expire like a live slate',async()=>{
 const {checkDataFreshness}=await import('../website/lib/data-freshness.mjs');
 assert.equal(checkDataFreshness('ncaam_validation.json',{generatedAt:'2026-11-06T12:00:00Z'},{now:Date.parse('2026-11-08T12:00:00Z')}).available,true);
 assert.equal(checkDataFreshness('ncaam_board.json',{generatedAt:'2026-11-06T12:00:00Z'},{now:Date.parse('2026-11-08T12:00:00Z')}).available,false);
});

test('postponed or never-finished games close as not counted instead of staying pending', () => {
  const now = Date.parse('2026-12-20T23:00:00Z');
  const pick = (id, kickoff) => ({ gameId: id, kickoff, side: 'home', selection: 'A', probability: 0.7, result: 'pending' });
  const postponed = { id: 'p', statusName: 'STATUS_POSTPONED', state: 'post', completed: false, kickoff: '2026-12-20T18:00:00Z', home: { name: 'A' }, away: { name: 'B' } };
  const out = archivePicks({ picks: [pick('p', postponed.kickoff), pick('old', '2026-11-15T23:00:00Z'), pick('tonight', '2026-12-21T01:00:00Z')] }, [postponed], now);
  const byId = Object.fromEntries(out.picks.map(p => [p.gameId, p]));
  assert.equal(byId.p.result, 'void'); assert.equal(byId.p.voidReason, 'postponed');
  assert.equal(byId.old.result, 'void'); assert.equal(byId.old.voidReason, 'no_final_score');
  assert.equal(byId.tonight.result, 'pending');
});
