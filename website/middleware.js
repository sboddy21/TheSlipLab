// Edge middleware. Vercel runs this for the paths in config.matcher.
//  - /data/* -> /api/member-data (members-only data files).
//  - Short public addresses (Dec 29 2026): the rewrites in vercel.json were not
//    reaching the API (the four SEO pages returned 404), so the middleware
//    rewrites them itself. The x-middleware-rewrite header is what Vercel's
//    rewrite() helper sets; the address bar keeps the short URL.
export const PAGES = {
  '/free-nba-picks': '/api/public-page?page=free-nba-picks',
  '/nhl-anytime-goal-scorer-picks': '/api/public-page?page=nhl-anytime-goal-scorer-picks',
  '/nfl-anytime-touchdown-picks': '/api/public-page?page=nfl-anytime-touchdown-picks',
  '/free-college-basketball-picks': '/api/public-page?page=free-college-basketball-picks',
  '/connect': '/connect.html'
};

export default function middleware(request) {
  const incoming = new URL(request.url);
  if (incoming.pathname.startsWith('/data/')) {
    const file = decodeURIComponent(incoming.pathname.slice('/data/'.length));
    const destination = new URL('/api/member-data', incoming.origin);
    destination.searchParams.set('file', file);
    return Response.redirect(destination, 307);
  }
  const target = PAGES[incoming.pathname.replace(/\/+$/, '')];
  if (target) {
    const destination = new URL(target, incoming.origin);
    for (const [k, v] of incoming.searchParams) if (!destination.searchParams.has(k)) destination.searchParams.set(k, v);
    return new Response(null, { headers: { 'x-middleware-rewrite': destination.toString() } });
  }
  return undefined;
}

export const config = {
  matcher: ['/data/:path*', '/free-nba-picks', '/nhl-anytime-goal-scorer-picks', '/nfl-anytime-touchdown-picks', '/free-college-basketball-picks', '/connect']
};
