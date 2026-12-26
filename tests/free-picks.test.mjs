import test from 'node:test';
import { half } from '../website/lib/player-number.mjs';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { buildFreePicks, nbaPick, nhlPick, nflPick, ncaamPick } from '../website/lib/free-picks.mjs';
import { recipients, renderEmail, subject, unsubscribeToken, unsubscribeUrl, validToken } from '../website/lib/free-picks-email.mjs';
import sendHandler from '../website/api/send-free-picks.mjs';
import unsubscribeHandler, { unsubscribe } from '../website/api/email-unsubscribe.mjs';
import { optedIn } from '../website/assets/tsl/free-picks.js';

const fx = name => JSON.parse(fs.readFileSync(new URL(`./fixtures/x/${name}`, import.meta.url), 'utf8'));
const at = iso => Date.parse(iso);
const res = () => { const r = { headers: {}, setHeader(k, v) { r.headers[k] = v; }, status(c) { r.code = c; return r; }, json(b) { r.body = b; return r; }, send(b) { r.body = b; return r; }, end() { return r; } }; return r; };

test('NBA and NHL free picks are the top pick for games that have not started', () => {
  const nba = fx('nba_page.json');
  const pick = nbaPick(nba, at('2026-12-20T19:30:00Z'));
  const best = Math.max(...nba.players.filter(p => !p.injury).map(p => p.stats.points.projection));
  assert.equal(pick.stat, `${half(best)} points`);
  assert.equal(nbaPick(nba, at('2026-12-21T19:30:00Z')), null, "yesterday's board");
  const nhl = fx('nhl_board.json');
  const goal = nhlPick(nhl, at('2026-12-17T22:40:00Z'));
  assert.equal(goal.stat, `${Math.round(Math.max(...nhl.players.map(p => p.goalProbability)))}%`);
  assert.equal(nhlPick(nhl, at('2026-12-18T05:00:00Z')), null, 'all games started');
});

test('NFL and college basketball picks', () => {
  const tdai = { sport: 'NFL', generatedAt: '2026-12-20T15:00:00Z', players: [
    { name: 'A', team: 'SF', opponent: 'SEA', chance: 48.2, kickoff: '2026-12-20T21:25:00Z', headline: 'Goal-line back' },
    { name: 'B', team: 'KC', opponent: 'NE', chance: 52.8, kickoff: '2026-12-22T01:15:00Z', headline: 'Monday' }] };
  assert.equal(nflPick(tdai, at('2026-12-20T16:00:00Z')).headline, 'A', "only today's games");
  const board = { sport: 'NCAAM', date: '2026-12-20', generatedAt: '2026-12-20T15:00:00Z', games: [
    { state: 'pre', kickoff: '2026-12-20T23:00:00Z', home: { shortName: 'Duke' }, away: { shortName: 'Army' }, prediction: { eligible: true, side: 'home', probability: 0.93 } },
    { state: 'pre', kickoff: '2026-12-20T23:00:00Z', home: { shortName: 'X' }, away: { shortName: 'Y' }, prediction: { eligible: false, side: 'home', probability: 0.97 } }] };
  assert.equal(ncaamPick(board, at('2026-12-20T16:00:00Z')).headline, 'Duke to win');
});

test('buildFreePicks keeps going when one sport fails', async () => {
  const nba = fx('nba_page.json');
  const read = async file => { if (file === 'nba_page.json') return nba; if (file === 'track_record.json') return { sports: [{ sport: 'NBA', headline: { value: '4.6', label: 'points typical miss' } }] }; throw Error('missing'); };
  const out = await buildFreePicks({ read, readNhl: async () => { throw Error('down'); }, readNcaam: async () => null, now: at('2026-12-20T19:30:00Z') });
  assert.equal(out.picks.length, 1);
  assert.match(out.picks[0].startLabel, /ET$/);
  assert.equal(out.record[0].value, '4.6');
});

const user = (id, extra = {}) => ({ id, email: `${id}@x.com`, email_confirmed_at: '2026-12-01', user_metadata: {}, ...extra });
test('only opted-in, confirmed, non-subscribing accounts get the email; a saved "off" always wins', () => {
  const users = [user('a'), user('b', { user_metadata: { free_picks_email: true } }), user('c'), user('d'), user('e', { email_confirmed_at: null, user_metadata: { free_picks_email: true } }), user('f', { user_metadata: { free_picks_email: true } }), user('g')];
  const preferences = [
    { user_id: 'c', communication_consent: true, email_frequency: 'daily' },
    { user_id: 'd', communication_consent: false, email_frequency: 'daily' },
    { user_id: 'f', communication_consent: false, email_frequency: 'off' },
    { user_id: 'g', communication_consent: true, email_frequency: 'daily' }];
  const list = recipients({ users, preferences, subscribers: [{ user_id: 'g' }] });
  assert.deepEqual(list.map(u => u.id), ['b', 'c']);
  assert.equal(optedIn({}, { user_metadata: { free_picks_email: true } }), true);
  assert.equal(optedIn({ communication_consent: false, email_frequency: 'off' }, { user_metadata: { free_picks_email: true } }), false);
});

test('email has the picks, an unsubscribe link, the mailing address and no injected HTML', () => {
  const free = { date: '2026-12-20', picks: [{ sport: 'NBA', startLabel: '7:00 PM ET', headline: 'Name <b>', matchup: 'A vs B', stat: '30.1 points', statLabel: 'Projected', detail: '', page: '/nba.html' }, { sport: 'NHL', startLabel: '7:00 PM ET', headline: 'Skater', matchup: 'C vs D', stat: '34%', statLabel: 'Chance to score', detail: '', page: '/nhl.html' }], record: [] };
  const { html, text } = renderEmail(free, { unsubscribe: 'https://u/x', address: '1 Main St, Town, ST 00000' });
  assert.match(html, /Name &lt;b&gt;/);
  assert.match(html, /https:\/\/u\/x/);
  assert.match(text, /1 Main St/);
  assert.match(text, /30\.1 points projected/);
  assert.equal(subject(free), "Today's free picks: Name <b> + 1 more");
  assert.doesNotMatch(html + text, /\b(lock|guaranteed|edge)\b/i);
});

test('unsubscribe links are signed per user', () => {
  const id = '6f1c2a9e-1111-4222-8333-944455556666';
  assert.ok(validToken(id, unsubscribeToken(id, 's'), 's'));
  assert.ok(!validToken(id, unsubscribeToken(id, 'other'), 's'));
  assert.ok(!validToken('6f1c2a9e-1111-4222-8333-944455556667', unsubscribeToken(id, 's'), 's'));
  assert.match(unsubscribeUrl(id, 's'), /^https:\/\/www\.thesliplab\.com\/api\/email-unsubscribe\?u=6f1c/);
});

test('the sender refuses calls without the cron secret', async () => {
  process.env.CRON_SECRET = 'cron';
  const r = res();
  await sendHandler({ headers: { authorization: 'Bearer nope' } }, r);
  assert.equal(r.code, 401);
  delete process.env.CRON_SECRET;
  const r2 = res();
  await sendHandler({ headers: { authorization: 'Bearer ' } }, r2);
  assert.equal(r2.code, 401, 'no secret configured: nobody can trigger it');
});

test('unsubscribe: GET only asks, POST turns emails off and clears the signup opt-in', async () => {
  process.env.SUPABASE_URL = 'https://sb.example'; process.env.SUPABASE_SERVICE_ROLE_KEY = 'svc';
  const id = '6f1c2a9e-1111-4222-8333-944455556666', t = unsubscribeToken(id, 'svc');
  const g = res(); await unsubscribeHandler({ method: 'GET', query: { u: id, t } }, g);
  assert.equal(g.code, 200); assert.match(g.body, /<form method="post">/);
  const bad = res(); await unsubscribeHandler({ method: 'POST', query: { u: id, t: 'x' } }, bad);
  assert.equal(bad.code, 400);
  const calls = [];
  await unsubscribe(id, { url: 'https://sb.example', serviceKey: 'svc' }, async (url, init) => { calls.push({ url, body: JSON.parse(init.body), method: init.method }); return { ok: true }; });
  assert.deepEqual(calls[0].body.email_frequency, 'off');
  assert.equal(calls[0].body.communication_consent, false);
  assert.match(calls[1].url, /admin\/users\/6f1c/);
  assert.deepEqual(calls[1].body, { user_metadata: { free_picks_email: false } });
});
