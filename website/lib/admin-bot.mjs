// The X and Discord bot for the owner's admin page (Dec 29 2026), from the
// bot's ledgers (data/x/ledger.json, data/x/discord-ledger.json).
export const LIMITS = { X: 16, Discord: 30 };
const DAY = 86_400_000;
const eastern = t => new Intl.DateTimeFormat('en-CA', { timeZone: 'America/New_York' }).format(new Date(t));
const firstLine = text => String(text || '').split('\n').find(l => l.trim())?.trim().slice(0, 90) || '';
const KIND = { tonight: 'Tonight', recap: 'Recap', sheet: 'Sheet', parlay: 'Parlay', standout: 'Standout', context: 'Context', weekly: 'Weekly' };

export function buildBot({ x = { posts: [] }, discord = { posts: [] }, now = Date.now() }) {
  const today = eastern(now);
  const days = Array.from({ length: 7 }, (_, i) => eastern(now - (6 - i) * DAY));
  const channel = (name, ledger) => {
    const posts = (ledger?.posts || []).filter(p => p.postedAt);
    const todays = posts.filter(p => eastern(Date.parse(p.postedAt)) === today).sort((a, b) => Date.parse(b.postedAt) - Date.parse(a.postedAt));
    const week = posts.filter(p => Date.parse(p.postedAt) > now - 7 * DAY);
    const kinds = {};
    for (const p of week) { const k = KIND[p.kind] || p.kind || 'Other'; kinds[k] = (kinds[k] || 0) + 1; }
    return {
      name, limit: LIMITS[name], today: todays.length,
      posts: todays.map(p => ({ id: p.id, sport: p.sport, kind: KIND[p.kind] || p.kind, at: p.postedAt, title: firstLine(p.text),
        url: name === 'X' && p.tweetId ? `https://x.com/TheSlip_Lab/status/${p.tweetId}` : null })),
      perDay: days.map(d => ({ day: d, posts: posts.filter(p => eastern(Date.parse(p.postedAt)) === d).length })),
      kinds: Object.entries(kinds).sort((a, b) => b[1] - a[1]).map(([kind, posts]) => ({ kind, posts })),
      problems: (ledger?.problems || []).filter(p => Date.parse(p.at) > now - 3 * DAY).sort((a, b) => Date.parse(b.at) - Date.parse(a.at)).slice(0, 10)
    };
  };
  return { generatedAt: new Date(now).toISOString(), channels: [channel('X', x), channel('Discord', discord)] };
}
