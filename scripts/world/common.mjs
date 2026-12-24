// Shared helpers for the golf, soccer and tennis boards (public ESPN feeds).
import fs from 'node:fs';

export const SITE = 'https://site.api.espn.com/apis/site/v2/sports';
export const CORE = 'https://site.api.espn.com/apis/v2/sports';
export const num = v => (v === null || v === undefined || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
export const r3 = x => Math.round(x * 1000) / 1000;
export const ymd = d => new Date(d).toISOString().slice(0, 10).replaceAll('-', '');
export const easternDate = (t = Date.now()) => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));

export async function getJson(url, { fetcher = fetch, tries = 3 } = {}) {
  let last;
  for (let i = 0; i < tries; i++) {
    try {
      const r = await fetcher(url, { headers: { Accept: 'application/json', 'User-Agent': 'TheSlipLab/1.0' }, signal: AbortSignal.timeout(20000) });
      if (r.ok) return await r.json();
      last = new Error(`${url} answered ${r.status}`);
      if (r.status < 500) break;
    } catch (error) { last = error; }
    await new Promise(res => setTimeout(res, 800 * (i + 1)));
  }
  throw last;
}

export function readJson(file, fallback) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; }
}
export function writeJson(file, data) {
  fs.writeFileSync(file, `${JSON.stringify(data, null, 1)}\n`);
}

// A small seeded random generator, so simulations repeat exactly.
export function rng(seed = 1) {
  let s = seed >>> 0 || 1;
  return () => { s ^= s << 13; s >>>= 0; s ^= s >> 17; s ^= s << 5; s >>>= 0; return s / 4294967296; };
}
export function normal(rand) {
  let u = 0, v = 0;
  while (u === 0) u = rand();
  while (v === 0) v = rand();
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * v);
}

// Graded record from settled picks: [{hit: true|false}] plus the average chance shown.
export function record(picks) {
  const done = picks.filter(p => p.hit === true || p.hit === false);
  return { graded: done.length, hits: done.filter(p => p.hit).length, expected: Math.round(done.reduce((s, p) => s + (p.chance || 0), 0) * 10) / 10 };
}
