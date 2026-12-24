// Serves the public, search-friendly sport pages (lib/public-pages.mjs) at
// plain addresses like /free-nba-picks (rewrites in vercel.json). Anyone can
// open them; they show only the daily free pick and the public track record.
// Cached briefly at Vercel's edge so search crawlers don't hit the data each time.
import { currentFreePicks } from './free-picks.mjs';
import { createReleaseBackedPublishedDataReader } from '../lib/published-data-core.mjs';
import { PUBLIC_PAGES, renderPublicPage } from '../lib/public-pages.mjs';

export function createPublicPageHandler({ freePicks = currentFreePicks, readerFactory = createReleaseBackedPublishedDataReader } = {}) {
  return async function handler(request, response) {
    const slug = String(request.query?.page || new URL(request.url, 'https://x').searchParams.get('page') || '');
    if (!PUBLIC_PAGES[slug]) { response.statusCode = 404; response.setHeader('Content-Type', 'text/plain; charset=utf-8'); return response.end('Not found'); }
    const safe = promise => Promise.resolve().then(() => promise()).catch(() => null);
    const [free, track] = await Promise.all([safe(() => freePicks()), safe(() => readerFactory()('track_record.json'))]);
    response.statusCode = 200;
    response.setHeader('Content-Type', 'text/html; charset=utf-8');
    response.setHeader('Cache-Control', 'public, max-age=0, s-maxage=300, stale-while-revalidate=600');
    return response.end(renderPublicPage(slug, { free, track }));
  };
}

export default createPublicPageHandler();
