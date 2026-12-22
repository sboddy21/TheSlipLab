import test from 'node:test';
import assert from 'node:assert/strict';
import { jobsAt, run } from '../workers/tsl-scheduler/src/index.js';

const names = iso => jobsAt(Date.parse(iso)).map(j => j.workflow);

test('watchdog every 10 minutes, X poster every 15, accuracy check every 2 hours', () => {
  const day = Array.from({ length: 288 }, (_, i) => names(new Date(Date.UTC(2026, 11, 22, 0, i * 5)).toISOString()));
  const count = w => day.filter(jobs => jobs.includes(w)).length;
  assert.equal(count('refresh-watchdog.yml'), 144);
  assert.equal(count('x-posts.yml'), 96);
  assert.equal(count('accuracy-check.yml'), 12);
  // Cloudflare can fire a minute or two late; the slot still counts.
  assert.deepEqual(names('2026-12-22T02:41:30Z'), ['refresh-watchdog.yml', 'accuracy-check.yml']);
  assert.deepEqual(names('2026-12-22T02:47:00Z'), ['x-posts.yml']);
  assert.deepEqual(jobsAt(Date.parse('2026-12-22T03:00:00Z')).find(j => j.workflow === 'x-posts.yml').inputs, { dry_run: 'false' });
});

test('dispatches with the token, posts real (not dry-run) X runs, and reports failures', async () => {
  const calls = [];
  const ok = async (url, init) => { calls.push({ url, body: JSON.parse(init.body), auth: init.headers.Authorization }); return { status: 204, text: async () => '' }; };
  await run({ GITHUB_TOKEN: 't' }, Date.parse('2026-12-22T03:00:00Z'), ok);
  assert.deepEqual(calls.map(c => c.url.split('/').at(-2)), ['refresh-watchdog.yml', 'x-posts.yml']);
  assert.ok(calls.every(c => c.auth === 'Bearer t' && c.body.ref === 'main'));
  assert.equal(calls[1].body.inputs.dry_run, 'false');
  const bad = async () => ({ status: 403, text: async () => 'Resource not accessible' });
  await assert.rejects(run({ GITHUB_TOKEN: 't' }, Date.parse('2026-12-22T03:00:00Z'), bad), /403/);
  await assert.rejects(run({}, Date.now(), ok), /GITHUB_TOKEN/);
});
