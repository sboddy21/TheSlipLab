import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import { PUBLIC_PAGES, renderPublicPage } from '../website/lib/public-pages.mjs';
import { createPublicPageHandler } from '../website/api/public-page.mjs';

const site = new URL('../website/', import.meta.url);
const css = await fs.readFile(new URL('assets/tsl/tsl.css', site), 'utf8');
const free = { date: '2026-12-24', picks: [
  { sport: 'NBA', headline: 'Jalen Brunson', matchup: 'NYK vs SAS', stat: '29.4 points', statLabel: 'Projected', detail: 'Sportsbook line 27.5', startLabel: '12:00 PM ET' },
  { sport: 'College basketball', headline: 'Duke to win', matchup: 'Duke at Army', stat: '96%', statLabel: 'Win chance', detail: '', startLabel: '7:00 PM ET' }
] };
const track = { sports: [{ sport: 'NBA', name: 'NBA', headline: { value: '4.42', label: 'points: typical miss' }, detail: '3,041 graded.', note: null,
  table: { title: 'Typical miss', caption: 'Average miss.', columns: ['Stat', 'Projection'], rows: [['Points', '4.42']] } }] };

test('every public sport page meets the shared design rules', () => {
  for (const slug of Object.keys(PUBLIC_PAGES)) {
    const html = renderPublicPage(slug, { free, track });
    assert.doesNotMatch(html, /\sstyle\s*=/i, slug);
    assert.doesNotMatch(html, /<style[\s>]/i, slug);
    assert.match(html, /<title>[^<]+ · The Slip Lab<\/title>/, slug);
    assert.match(html, /<tsl-sidebar[\s>]/, slug);
    assert.match(html, /<tsl-footer><\/tsl-footer>/, slug);
    assert.match(html, new RegExp(`<link rel="canonical" href="https://www.thesliplab.com/${slug}">`), slug);
    for (const name of new Set([...html.matchAll(/class="([^"]+)"/g)].flatMap(m => m[1].split(/\s+/)))) assert.ok(css.includes(`.${name}`), `${slug}: class ${name}`);
    const text = html.replace(/<[^>]+>/g, ' ');
    assert.doesNotMatch(text, /\b(edge|edges|\+EV|positive EV|value bet|best value|lock of the day|guaranteed)\b/i, slug);
  }
});

test('each page shows its own sport pick and record, or says there is none', () => {
  const nba = renderPublicPage('free-nba-picks', { free, track });
  assert.match(nba, /Jalen Brunson/);
  assert.doesNotMatch(nba, /Duke to win/);
  assert.match(nba, /How the NBA picks have done/);
  assert.match(nba, /\(Dec 24\) · The Slip Lab/);
  const nhl = renderPublicPage('nhl-anytime-goal-scorer-picks', { free, track });
  assert.match(nhl, /No pick right now/);
  assert.match(renderPublicPage('nfl-anytime-touchdown-picks', { free: null, track: null }), /No pick right now/);
  assert.equal(renderPublicPage('nope', { free, track }), null);
});

test('handler serves pages, caches them at the edge, and 404s anything else', async () => {
  const handler = createPublicPageHandler({ freePicks: async () => free, readerFactory: () => async () => track });
  const res = () => { const r = { headers: {}, setHeader(k, v) { r.headers[k] = v; }, end(body) { r.body = body; return r; } }; return r; };
  const ok = await handler({ query: { page: 'free-college-basketball-picks' }, url: '/' }, res());
  assert.equal(ok.statusCode, 200);
  assert.match(ok.body, /Duke to win/);
  assert.match(ok.headers['Cache-Control'], /s-maxage=300/);
  const failing = createPublicPageHandler({ freePicks: async () => { throw new Error('down'); }, readerFactory: () => async () => { throw new Error('down'); } });
  assert.equal((await failing({ query: { page: 'free-nba-picks' }, url: '/' }, res())).statusCode, 200);
  assert.equal((await handler({ query: { page: '../etc' }, url: '/' }, res())).statusCode, 404);
});

test('every public page has a route and is in the sitemap', async () => {
  const vercel = JSON.parse(await fs.readFile(new URL('../vercel.json', import.meta.url), 'utf8'));
  const sitemap = await fs.readFile(new URL('sitemap.xml', site), 'utf8');
  for (const slug of Object.keys(PUBLIC_PAGES)) {
    assert.ok(vercel.rewrites.some(r => r.source === `/${slug}` && r.destination === `/api/public-page?page=${slug}`), slug);
    assert.match(sitemap, new RegExp(`/${slug}</loc>`), slug);
  }
});
