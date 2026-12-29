import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildHealth, badgeStatus, dataTime, ageText } from '../website/lib/admin-health.mjs';
import { buildMoney, memberLookup, monthlyCents } from '../website/lib/admin-money.mjs';
import { createAdminReportHandler } from '../website/api/admin-report.mjs';
import { buildBot } from '../website/lib/admin-bot.mjs';
import { buildModels } from '../website/lib/admin-models.mjs';
import { buildGrowth } from '../website/lib/admin-growth.mjs';
import { noteProblem } from '../scripts/x/run.mjs';

const NOW = Date.parse('2026-12-29T20:00:00Z');
const ago = min => new Date(NOW - min * 60_000).toISOString();

test('health: fresh, behind, stale and off-season feeds; failing jobs; PropLine and X', () => {
  const h = buildHealth({
    targets: [['nba', 'nba-refresh.yml', 'a.json', 30], ['nfl', 'nfl-refresh.yml', 'b.json', 45], ['nhl', 'nhl-refresh.yml', 'c.json', 30], ['mlb', 'mlb-refresh.yml', 'd.json', 30], ['odds', 'sports-odds-refresh.yml', 'e.json', 15]],
    files: { nba: { 'a.json': { generatedAt: ago(10) } }, nfl: { 'b.json': { generatedAt: ago(80) } }, nhl: { 'c.json': null }, mlb: { 'd.json': { generatedAt: ago(600) } }, odds: { 'e.json': { retrievedAt: ago(5), quota: { limit: '1000', used: '850', remaining: '150' } } } },
    badges: { 'nba-refresh.yml': 'passing', 'nfl-refresh.yml': 'passing', 'x-posts.yml': 'failing' },
    ledger: { posts: [{ id: 'a', postedAt: ago(30) }, { id: 'b', postedAt: '2026-12-28T15:00:00Z' }] },
    odds: { retrievedAt: ago(5), quota: { limit: '1000', used: '850', remaining: '150' } }, now: NOW });
  const by = Object.fromEntries(h.sports.map(s => [s.sport, s]));
  assert.equal(by.nba.status, 'ok');
  assert.equal(by.nba.age, '10 min ago');
  assert.equal(by.nfl.status, 'warn', 'over 1.5x the 45 minutes, under 3x');
  assert.equal(by.nhl.status, 'bad', 'missing file');
  assert.equal(by.mlb.status, 'off', 'December');
  assert.equal(h.x.today, 1);
  assert.equal(h.x.lastAge, '30 min ago');
  assert.deepEqual(h.propline, { limit: 1000, used: 850, remaining: 150, at: ago(5) });
  assert.ok(h.problems.some(p => /NHL/.test(p)));
  assert.ok(h.problems.some(p => /X and Discord posts: last run failed/.test(p)));
  assert.ok(h.problems.some(p => /PropLine: 850 of 1000/.test(p)));
  assert.ok(!h.problems.some(p => /MLB/.test(p)), 'off-season is not a problem');
});

test('health helpers', () => {
  assert.equal(badgeStatus('<svg><title>NBA - passing</title><text>passing</text></svg>'), 'passing');
  assert.equal(badgeStatus('<svg><text>failing</text></svg>'), 'failing');
  assert.equal(badgeStatus('<svg><text>no status</text></svg>'), 'unknown');
  assert.equal(dataTime({ generatedAt: ago(5), sourceFetchedAt: ago(20) }, NOW), NOW - 20 * 60_000, 'oldest stamp wins');
  assert.equal(ageText(3 * 3600_000), '3 hr ago');
});

const sub = (o) => ({ id: o.id, status: o.status || 'active', created: Math.floor((NOW - (o.days || 100) * 86400_000) / 1000), cancel_at_period_end: !!o.ending, canceled_at: o.canceledDays ? Math.floor((NOW - o.canceledDays * 86400_000) / 1000) : null,
  current_period_end: Math.floor((NOW + 5 * 86400_000) / 1000), customer: { email: o.email || `${o.id}@x.com` }, metadata: o.userId ? { user_id: o.userId } : {},
  items: { data: [{ quantity: 1, price: { unit_amount: o.cents, recurring: { interval: o.interval, interval_count: 1 } } }] } });
const subs = [sub({ id: 'w', cents: 500, interval: 'week', days: 3 }), sub({ id: 'm', cents: 1500, interval: 'month', ending: true, email: 'ann@x.com', userId: 'u1' }), sub({ id: 'y', cents: 9900, interval: 'year' }),
  sub({ id: 'c', cents: 1500, interval: 'month', status: 'canceled', canceledDays: 2 }), sub({ id: 'p', cents: 1500, interval: 'month', status: 'past_due', email: 'late@x.com' })];

test('money: members, revenue per month by plan, new, cancelled, problems', () => {
  assert.equal(Math.round(monthlyCents(subs[0])), 2167, '$5 a week is about $21.67 a month');
  assert.equal(monthlyCents(subs[2]), 825, '$99 a year is $8.25 a month');
  const m = buildMoney({ subscriptions: subs, users: [{ id: 'u1', email: 'ann@x.com', created_at: ago(60 * 24 * 2) }, { id: 'u2', created_at: ago(60 * 24 * 40) }], now: NOW });
  assert.equal(m.members, 3);
  assert.equal(m.monthlyCents, 2167 + 1500 + 825);
  assert.deepEqual(m.plans.map(p => [p.name, p.members]), [['Weekly', 1], ['Monthly', 1], ['Annual', 1]]);
  assert.equal(m.newWeek, 1);
  assert.equal(m.canceledWeek, 1);
  assert.deepEqual(m.problems.map(p => [p.email, p.status]), [['late@x.com', 'past due']]);
  assert.deepEqual(m.endingSoon.map(p => p.email), ['ann@x.com']);
  assert.equal(m.accounts, 2); assert.equal(m.accountsWeek, 1);
});

test('member lookup by email', () => {
  const users = [{ id: 'u1', email: 'Ann@x.com', created_at: ago(5000), last_sign_in_at: ago(60) }];
  const r = memberLookup(' ann@X.com ', { users, subscriptions: subs });
  assert.equal(r.found, true);
  assert.equal(r.subscription.plan, 'Monthly');
  assert.equal(r.subscription.cancels, true);
  assert.equal(memberLookup('nobody@x.com', { users, subscriptions: subs }).found, false);
});

test('admin API: owner only; member email goes in the request body', async () => {
  const res = () => ({ headers: {}, setHeader(k, v) { this.headers[k] = v; }, status(c) { this.code = c; return this; }, json(b) { this.body = b; return this; } });
  const env = { ADMIN_EMAILS: 'owner@x.com', STRIPE_SECRET_KEY: 'sk_test' };
  const fetcher = async url => ({ ok: true, status: 200, json: async () => ({ data: subs, has_more: false }), text: async () => '' });
  let r = res();
  await createAdminReportHandler({ fetcher, env, user: async () => ({ id: '1', email: 'fan@x.com' }) })({ method: 'GET', url: '/api/admin-report?section=money' }, r);
  assert.equal(r.code, 403);
  r = res();
  await createAdminReportHandler({ fetcher, env, user: async () => ({ id: '1', email: 'owner@x.com' }), users: async () => [] })({ method: 'GET', url: '/api/admin-report?section=money' }, r);
  assert.equal(r.code, 200); assert.equal(r.body.members, 3);
  r = res();
  await createAdminReportHandler({ fetcher, env, user: async () => ({ id: '1', email: 'owner@x.com' }), users: async () => [] })({ method: 'POST', url: '/api/admin-report?section=member', body: { email: 'late@x.com' } }, r);
  assert.equal(r.code, 200); assert.equal(r.body.subscription.status, 'past due');
  assert.doesNotMatch(fs.readFileSync('website/assets/tsl/admin.js', 'utf8'), /email=\$\{/, 'no email in URLs');
});

test('Live TDs reads pregame snapshots from the published encrypted file', () => {
  const src = fs.readFileSync('website/api/nfl-live-tds.mjs', 'utf8');
  assert.match(src, /fetchPublishedDataset\([^)]*'nfl_results_tracking\.json'/s);
});

test('money: the owner account is left out; coupons lower the monthly amount', () => {
  const m = buildMoney({ subscriptions: [...subs, sub({ id: 'o', cents: 1500, interval: 'month', email: 'Owner@x.com' })], users: [], now: NOW, skip: ['owner@x.com'] });
  assert.equal(m.members, 3); assert.equal(m.excluded, 1);
  const half = { ...sub({ id: 'h', cents: 1500, interval: 'month' }), discounts: [{ coupon: { percent_off: 50, valid: true } }] };
  assert.equal(monthlyCents(half), 750);
  assert.equal(monthlyCents({ ...half, discounts: [], discount: { coupon: { amount_off: 500 } } }), 1000);
});

test('bot: today per channel, links, the week, recent problems', () => {
  const x = { posts: [{ id: 'nba-cheat:d', sport: 'NBA', kind: 'sheet', text: 'NBA Cheat Sheet\n\nrows', tweetId: '123', postedAt: ago(30) }, { id: 'old', kind: 'recap', postedAt: ago(60 * 24 * 3) }],
    problems: [{ id: 'cfb-recap:d', reason: 'Too long for X, even shortened', at: ago(90) }, { id: 'ancient', reason: 'x', at: ago(60 * 24 * 5) }] };
  const b = buildBot({ x, discord: { posts: [] }, now: NOW });
  const [X, D] = b.channels;
  assert.equal(X.today, 1); assert.equal(X.limit, 16); assert.equal(D.limit, 30);
  assert.equal(X.posts[0].url, 'https://x.com/TheSlip_Lab/status/123');
  assert.equal(X.posts[0].title, 'NBA Cheat Sheet');
  assert.equal(X.perDay.length, 7); assert.equal(X.perDay.at(-1).posts, 1);
  assert.deepEqual(X.problems.map(p => p.id), ['cfb-recap:d']);
});

test('bot ledger: a skipped post is noted once a day', () => {
  const ledger = { posts: [] };
  assert.equal(noteProblem(ledger, 'a', 'Too long', NOW), true);
  assert.equal(noteProblem(ledger, 'a', 'Too long', NOW + 60_000), false);
  assert.equal(ledger.problems.length, 1);
});

test('models: alerts first, checks grouped by sport', () => {
  const m = buildModels({ record: { generatedAt: ago(5), sports: [{ sport: 'NHL', name: 'NHL', headline: { value: '35%', label: 'scored' }, detail: 'd', table: { rows: [] } }], comingBack: ['MLB'] },
    quality: { generatedAt: ago(10), overall: 'warn', findings: [{ sport: 'NHL', check: 'Calibration', status: 'warn', summary: 'running low' }, { sport: 'NHL', check: 'Fresh', status: 'pass', summary: 'ok' }] }, now: NOW });
  assert.deepEqual(m.alerts.map(a => a.check), ['Calibration']);
  assert.equal(m.sports[0].checks.length, 2);
});

test('growth: referrals, top referrers, alerts and emails', () => {
  const g = buildGrowth({ referrals: [{ referrer_user_id: 'u1', status: 'subscribed', created_at: ago(60) }, { referrer_user_id: 'u1', status: 'joined', created_at: ago(60 * 24 * 40) }],
    users: [{ id: 'u1', email: 'a@x.com', user_metadata: { push_subscriptions: [{}, {}] } }, { id: 'u2' }], preferences: [{ email_frequency: 'daily' }, { email_frequency: 'off' }], now: NOW });
  assert.deepEqual(g.referrals.top, [{ email: 'a@x.com', joined: 2, subscribed: 1 }]);
  assert.equal(g.referrals.joined30, 1);
  assert.deepEqual(g.alerts, { members: 1, devices: 2 });
  assert.equal(g.emails.daily, 1);
});

test('growth: signups that came from X links, by post type', async () => {
  const { signupSources } = await import('../website/lib/admin-growth.mjs');
  const s = signupSources([{ created_at: ago(60), user_metadata: { signup_source: { source: 'x', campaign: 'nba-cheat' } } },
    { created_at: ago(60 * 24 * 60), user_metadata: { signup_source: { source: 'x', campaign: 'nba-cheat' } } }, { created_at: ago(5), user_metadata: {} }], NOW);
  assert.equal(s.fromX, 2); assert.equal(s.fromX30, 1);
  assert.deepEqual(s.byCampaign, [{ campaign: 'nba-cheat', signups: 2 }]);
});
