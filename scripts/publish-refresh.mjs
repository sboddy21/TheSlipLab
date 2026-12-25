import {spawnSync} from 'node:child_process';
import {pathToFileURL} from 'node:url';

export async function publishRefresh({branch=process.env.GITHUB_REF_NAME,run=(args)=>spawnSync('git',args,{stdio:'inherit'}).status,wait=ms=>new Promise(resolve=>setTimeout(resolve,ms)),attempts=6}={}) {
 if(!branch || run(['check-ref-format','--branch',branch])!==0)throw Error('Invalid publication branch');
 for(let attempt=1;attempt<=attempts;attempt++) {
  // Never conceal a real rebase conflict or overwrite another writer's data.
  // Refresh commits hold only generated data. When another refresh published
  // the same encrypted file first (the NBA, NFL and odds refreshes all write
  // nba_page/nfl_page/nfl_props), keep the version already published (in a
  // rebase, "ours" is the remote side) and publish this run's other files;
  // the next scheduled run rebuilds the file that was kept. Anything git
  // still can't settle stops the run for review.
  if(run(['pull','origin',branch,'--rebase'])!==0){
   run(['rebase','--abort']);
   if(run(['pull','origin',branch,'--rebase','-X','ours'])!==0)throw Error('Cannot synchronize refresh commit; manual conflict review required');
  }
  if(run(['push','origin',`HEAD:${branch}`])===0)return;
  if(attempt<attempts)await wait(1000*attempt);
 }
 throw Error('Publication failed after six synchronization attempts');
}
if(process.argv[1]&&import.meta.url===pathToFileURL(process.argv[1]).href)publishRefresh().catch(error=>{console.error(error.message);process.exitCode=1;});
