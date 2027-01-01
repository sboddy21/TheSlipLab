// The owner's admin page (website/admin.html), Dec 29 2026. Owner only: the
// signed-in email must be in ADMIN_EMAILS (Vercel). Sections:
//   ?section=health  data age per sport, GitHub job status, X bot, PropLine
//   ?section=money   members, monthly revenue, signups, cancels, failed payments
//   ?section=bot     X and Discord posts today, the week, skipped or failed posts
//   ?section=models  track record and daily accuracy checks per sport
//   ?section=growth  referrals, alerts and daily emails
//   ?section=lines   price at post vs price at close for every posted pick
//   POST ?section=member {email}  one member's account and billing (email in the body, not the URL)
import { authenticatedUser, supabaseConfig } from './member-data.mjs';
import { allUsers, isAdmin, supabase } from './funnel-report.mjs';
import { json } from '../lib/account-server.mjs';
import { createPublishedDataReaderWithLocalLoader } from '../lib/published-data-core.mjs';
import { buildHealth, badgeStatus, OTHER_JOBS } from '../lib/admin-health.mjs';
import { buildMoney, memberLookup } from '../lib/admin-money.mjs';
import { buildBot } from '../lib/admin-bot.mjs';
import { buildModels } from '../lib/admin-models.mjs';
import { buildGrowth } from '../lib/admin-growth.mjs';
import { buildClosing } from '../lib/closing-lines.mjs';
import { targets, recoveryFiles } from '../../scripts/refresh-watchdog.mjs';

const REPO = 'sboddy21/TheSlipLab';
const cache = new Map();
async function cached(key, ms, load) {
  const hit = cache.get(key), now = Date.now();
  if (hit && now - hit.at < ms) return hit.value;
  const value = await load();
  cache.set(key, { at: now, value });
  return value;
}

async function badge(workflow, fetcher) {
  return cached(`badge:${workflow}`, 120_000, async () => {
    const r = await fetcher(`https://github.com/${REPO}/actions/workflows/${workflow}/badge.svg?branch=main`, { signal: AbortSignal.timeout(6000) });
    return r.ok ? badgeStatus(await r.text()) : 'unknown';
  }).catch(() => 'unknown');
}

export async function healthInputs({ fetcher = fetch, now = Date.now() } = {}) {
  const read = createPublishedDataReaderWithLocalLoader({ fetcher, loadLocal: async () => undefined });
  const files = {};
  await Promise.all(Object.entries(recoveryFiles).map(async ([sport, names]) => {
    files[sport] = Object.fromEntries(await Promise.all(names.map(async n => [n, await read(n).catch(() => null)])));
  }));
  const workflows = [...new Set([...targets.map(t => t[1]), ...OTHER_JOBS.map(j => j[0])])];
  const badges = Object.fromEntries(await Promise.all(workflows.map(async w => [w, await badge(w, fetcher)])));
  const ledger = await cached('ledger', 60_000, async () => {
    const r = await fetcher(`https://raw.githubusercontent.com/${REPO}/main/data/x/ledger.json?t=${Math.floor(now / 60000)}`, { signal: AbortSignal.timeout(6000) });
    return r.ok ? r.json() : null;
  }).catch(() => null);
  return { targets, files, badges, ledger, odds: files.odds?.['odds_nba.json'] || null, now };
}

async function stripeSubscriptions(secret, fetcher) {
  if (!secret) throw new Error('STRIPE_SECRET_KEY is not set in Vercel.');
  return cached('subs', 60_000, async () => {
    const out = []; let after = '';
    for (let page = 0; page < 20; page++) {
      const r = await fetcher(`https://api.stripe.com/v1/subscriptions?status=all&limit=100&expand[]=data.customer&expand[]=data.discounts${after ? `&starting_after=${after}` : ''}`, { headers: { Authorization: `Bearer ${secret}` } });
      if (!r.ok) throw new Error(`Stripe answered ${r.status}`);
      const body = await r.json();
      out.push(...body.data);
      if (!body.has_more || !body.data.length) break;
      after = body.data.at(-1).id;
    }
    return out;
  });
}

const raw = (path, fetcher, now) => cached(`raw:${path}`, 60_000, async () => {
  const r = await fetcher(`https://raw.githubusercontent.com/${REPO}/main/${path}?t=${Math.floor(now / 60000)}`, { signal: AbortSignal.timeout(8000) });
  return r.ok ? r.json() : null;
}).catch(() => null);

const tables = { referrals: '/rest/v1/referrals?select=referrer_user_id,status,created_at', preferences: '/rest/v1/member_preferences?select=email_frequency' };

export function createAdminReportHandler({ fetcher = fetch, user = authenticatedUser, users = () => allUsers(supabaseConfig()), table = path => supabase(path, supabaseConfig()), env = process.env, now = Date.now } = {}) {
  return async function handler(request, response) {
    if (!['GET', 'POST'].includes(request.method)) { response.setHeader('Allow', 'GET, POST'); return json(response, 405, { error: 'Method not allowed' }); }
    const who = await user(request).catch(() => null);
    if (!who?.id) return json(response, 401, { error: 'Sign in first.' });
    if (!isAdmin(who.email, env.ADMIN_EMAILS || '')) return json(response, 403, { error: 'This page is only for the site owner.' });
    const url = new URL(request.url || '/', 'https://www.thesliplab.com');
    const section = url.searchParams.get('section') || 'health';
    try {
      if (section === 'health') return json(response, 200, buildHealth(await healthInputs({ fetcher, now: now() })));
      if (section === 'bot') {
        const [x, discord] = await Promise.all([raw('data/x/ledger.json', fetcher, now()), raw('data/x/discord-ledger.json', fetcher, now())]);
        return json(response, 200, buildBot({ x: x || undefined, discord: discord || undefined, now: now() }));
      }
      if (section === 'models') {
        const read = createPublishedDataReaderWithLocalLoader({ fetcher, loadLocal: async () => undefined });
        const [record, quality] = await Promise.all([read('track_record.json').catch(() => null), read('quality_report.json').catch(() => null)]);
        return json(response, 200, buildModels({ record, quality, now: now() }));
      }
      if (section === 'lines') return json(response, 200, buildClosing({ ledger: await raw('data/x/markets-ledger.json', fetcher, now()), now: now() }));
      if (section === 'growth') {
        const [accounts, referrals, preferences] = await Promise.all([cached('users', 60_000, users), table(tables.referrals).catch(() => []), table(tables.preferences).catch(() => [])]);
        return json(response, 200, buildGrowth({ referrals, users: accounts, preferences, now: now() }));
      }
      if (section === 'money' || section === 'member') {
        const [subs, accounts] = await Promise.all([stripeSubscriptions(env.STRIPE_SECRET_KEY, fetcher), cached('users', 60_000, users)]);
        if (section === 'money') return json(response, 200, buildMoney({ subscriptions: subs, users: accounts, now: now(), skip: String(env.ADMIN_EMAILS || '').split(',') }));
        const body = typeof request.body === 'string' ? JSON.parse(request.body || '{}') : (request.body || {});
        return json(response, 200, memberLookup(body.email, { users: accounts, subscriptions: subs }) || { found: false });
      }
      return json(response, 400, { error: 'Unknown section' });
    } catch (error) {
      console.error('admin-report', section, error);
      return json(response, 503, { error: `This section is unavailable right now (${String(error?.message || error).slice(0, 120)}).` });
    }
  };
}

export default createAdminReportHandler();
