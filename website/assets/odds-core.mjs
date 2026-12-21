export const MAX_AGE_MS = 20 * 60_000;
export const norm = s => String(s || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]/g, '');
export const fresh = (stamp, now = Date.now()) => Number.isFinite(Date.parse(stamp)) && now-Date.parse(stamp)>=-60_000 && now-Date.parse(stamp)<=MAX_AGE_MS;
export const decimal = p => p != null && p !== '' && Number.isFinite(Number(p)) && Math.abs(Number(p))>=100 ? (Number(p)>0?1+Number(p)/100:1+100/-Number(p)):null;
export const american = d => Number.isFinite(d)&&d>1 ? Math.round(d>=2?(d-1)*100:-100/(d-1)):null;
export function bestComparable(quotes){
 const best=new Map();for(const q of quotes){const key=[q.providerEventId,q.playerId||q.player||'',q.market,q.side,q.line].join('|');if(!best.has(key)||q.decimalOdds>best.get(key).decimalOdds)best.set(key,q);}return [...best.values()];
}
// Exact normalized names/known aliases and kickoff; never substring or fuzzy team matching.
export function matchEvent(game,events){
 const home=new Set((game.homeNames||[game.home]).filter(Boolean).map(norm)),away=new Set((game.awayNames||[game.away]).filter(Boolean).map(norm));
 const found=events.filter(e=>Math.abs(Date.parse(e.kickoff)-Date.parse(game.kickoff))<=5*60_000&&[e.home,e.homeShort].some(n=>n&&home.has(norm(n)))&&[e.away,e.awayShort].some(n=>n&&away.has(norm(n))));
 return found.length===1?found[0]:null;
}
