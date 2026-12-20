import fs from 'node:fs/promises';
import path from 'node:path';
import { createPublishedDataReaderWithLocalLoader } from './published-data-core.mjs';

// Keep the general disk lookup for consumers that serve the full dataset catalog.
export function createPublishedDataReader({fetcher=fetch, now=Date.now, roots=[path.resolve(process.cwd(),'website/data'),path.resolve(process.cwd(),'data')], remote=true, env=process.env}={}) {
  return createPublishedDataReaderWithLocalLoader({fetcher, now, remote, env, async loadLocal(file) {
    for (const root of roots) {
      try { return JSON.parse(await fs.readFile(path.join(root,file),'utf8')); }
      catch (error) { if (error.code!=='ENOENT') throw error; }
    }
    return undefined;
  }});
}
