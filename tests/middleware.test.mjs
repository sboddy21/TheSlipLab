import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import middleware, { PAGES, config } from '../website/middleware.js';

test('data files still go to member-data', () => {
  const r = middleware(new Request('https://www.thesliplab.com/data/nba_cards.json'));
  assert.equal(r.status, 307);
  assert.equal(r.headers.get('location'), 'https://www.thesliplab.com/api/member-data?file=nba_cards.json');
});

test('SEO pages and /connect are rewritten, keeping the short address', () => {
  const r = middleware(new Request('https://www.thesliplab.com/free-nba-picks?utm_source=x'));
  assert.equal(r.headers.get('x-middleware-rewrite'), 'https://www.thesliplab.com/api/public-page?page=free-nba-picks&utm_source=x');
  assert.equal(middleware(new Request('https://www.thesliplab.com/connect/')).headers.get('x-middleware-rewrite'), 'https://www.thesliplab.com/connect.html');
  assert.equal(middleware(new Request('https://www.thesliplab.com/nba.html')), undefined);
});

test('every page is in the matcher, and every sitemap short page is handled', () => {
  for (const path of Object.keys(PAGES)) assert.ok(config.matcher.includes(path), path);
  const sitemap = fs.readFileSync('website/sitemap.xml', 'utf8');
  for (const [, path] of sitemap.matchAll(/thesliplab\.com(\/[a-z-]+)<\/loc>/g)) assert.ok(PAGES[path], path);
});
