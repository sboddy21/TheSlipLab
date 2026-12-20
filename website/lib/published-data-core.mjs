import { ENCRYPTED_SUFFIX, decryptDataFile, isProtectedDataFile, readDataKey } from './data-vault.mjs';

const ORIGIN = 'https://raw.githubusercontent.com/sboddy21/TheSlipLab/main/website/data/';
const cache = new Map();
// Where each served file last came from (encrypted, plain or public), for the response header.
const sources = new Map();
const releaseCache = new Map();
// Rebuilding an output must not make older source evidence outrank a newer feed.
const observed = (payload, now) => {
  const times = ['dataAsOf','sourceFetchedAt','fetchedAt','retrievedAt','updatedAt','updated_at','generatedAt'].map(key=>Date.parse(payload?.[key] || '')).filter(Number.isFinite);
  if (!times.length || times.some(time => time > now)) return 0;
  return Math.min(...times);
};

// Member data is published as <file>.enc. Read the encrypted copy whenever the
// key is configured; fall back to a plain file only while one still exists (before
// the cut-over). After the cut-over a missing key fails closed: nothing is served.
export async function fetchPublishedDataset(base, file, {fetcher=fetch, env=process.env, init={}, onSource}={}) {
  const key = isProtectedDataFile(file) ? readDataKey(env) : null;
  if (key) {
    const response = await fetcher(`${base}${file}${ENCRYPTED_SUFFIX}${init.query||''}`, init.options);
    if (response.ok) {
      const payload = JSON.parse(decryptDataFile(file, await response.text(), key).toString('utf8'));
      onSource?.('encrypted');
      return {ok:true, payload};
    }
    if (response.status !== 404) return {ok:false};
  }
  const response = await fetcher(`${base}${file}${init.query||''}`, init.options);
  if (!response.ok) return {ok:false};
  const payload = await response.json();
  onSource?.(isProtectedDataFile(file) ? 'plain' : 'public');
  return {ok:true, payload};
}

// Read current published data independently of the last website build. Keep
// original source timestamps; the caller still enforces source freshness.
export function createPublishedDataReaderWithLocalLoader({fetcher=fetch, now=Date.now, loadLocal, remote=true, env=process.env}={}) {
  const request = new Map();
  async function read(file) {
    if (!/^[A-Za-z0-9_./-]+\.json$/.test(file) || file.split('/').includes('..') || file.startsWith('/')) throw Error('Invalid dataset');
    if (request.has(file)) return request.get(file);
    const pending = (async()=>{
      const localPromise = Promise.resolve().then(() => loadLocal?.(file));
      // Archives are intentionally served from the release; a request for a live
      // dataset must not download a multi-year archive to find current data.
      if(!remote || /(?:^|_)(backtest|calibration|results|projection_history)(?:_|\.)|^hr_ai_(history|hof)\./.test(file)) {
        const local = await localPromise;
        if(local===undefined)throw Error('Data file not found');return local;
      }
      const key=file, time=now();
      let entry=cache.get(key);
      if(!entry || time-entry.at>=30000 || time<entry.at) {
        const promise=(async()=>{
          const result=await fetchPublishedDataset(ORIGIN,file,{fetcher,env,onSource:source=>sources.set(file,source),init:{query:`?current=${Math.floor(time/30000)}`,options:{headers:{Accept:'application/json'},cache:'no-store',signal:AbortSignal.timeout(8000),redirect:'error'}}});
          if(!result.ok)throw Error('Published source unavailable');
          return result.payload;
        })();
        entry={at:time,promise};cache.set(key,entry);
        if(cache.size>256)cache.delete(cache.keys().next().value);
        promise.catch(()=>{if(cache.get(key)===entry)cache.delete(key);});
      }
      const [local, published] = await Promise.all([localPromise, entry.promise.catch(() => undefined)]);
      if (published !== undefined) {
        return local !== undefined && observed(local,time) > observed(published,time) ? local : published;
      }
      if (local !== undefined) return local;
      throw Error('Current published data unavailable');
    })();
    request.set(file,pending);return pending;
  }
  read.sourceOf = file => sources.get(file) || null;
  return read;
}

// Read the same immutable release files the member function used to bundle.
// Keep archives tied to the deployed commit and compare live data by source time.
export function createReleaseBackedPublishedDataReader({
  releaseSha = process.env.VERCEL_GIT_COMMIT_SHA, fetcher = fetch, now = Date.now
} = {}) {
  const base = /^[a-f0-9]{40}$/i.test(releaseSha ?? '')
    ? ORIGIN.replace('/main/', '/'+releaseSha+'/')
    : null;

  return createPublishedDataReaderWithLocalLoader({fetcher, now, async loadLocal(file) {
    if (!base) return undefined;
    const url = base + file;
    if (releaseCache.has(url)) return releaseCache.get(url);
    try {
      const result = await fetchPublishedDataset(base, file, {fetcher, onSource:source=>sources.set(file,source), init:{options:{
        headers: { Accept: 'application/json' }, signal: AbortSignal.timeout(8000), redirect: 'error'
      }}});
      if (!result.ok) return undefined;
      const payload = result.payload;
      const body = JSON.stringify(payload);
      // Cache only small immutable JSON documents; large archives stay request-scoped.
      if (body.length <= 256_000) {
        releaseCache.set(url, payload);
        if (releaseCache.size > 32) releaseCache.delete(releaseCache.keys().next().value);
      }
      return payload;
    } catch {
      // A release read failure must not mask an available newer published feed.
      return undefined;
    }
  }});
}
