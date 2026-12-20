import test from 'node:test';
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { PUBLIC_FILES, decryptDataFile, encryptDataFile, isProtectedDataFile, readDataKey } from '../website/lib/data-vault.mjs';
import { createVault } from '../scripts/data-vault.mjs';
import { fetchPublishedDataset, createPublishedDataReaderWithLocalLoader } from '../website/lib/published-data-core.mjs';

const keyText = crypto.randomBytes(32).toString('base64');
const env = { TSL_DATA_KEY: keyText };
const key = readDataKey(env);
const quiet = { log() {}, warn() {} };

test('encrypted data decrypts only with the right key and file name', () => {
  const body = Buffer.from(JSON.stringify({ picks: [1, 2, 3] }));
  const sealed = encryptDataFile('ncaam_board.json', body, key);
  assert.ok(!sealed.includes('picks'), 'ciphertext must not contain plain text');
  assert.deepEqual(decryptDataFile('ncaam_board.json', sealed, key), body);
  assert.throws(() => decryptDataFile('nhl_board.json', sealed, key), 'renamed file must not decrypt');
  assert.throws(() => decryptDataFile('ncaam_board.json', sealed, crypto.randomBytes(32)));
  const tampered = sealed.slice(0, 40) + (sealed[40] === 'A' ? 'B' : 'A') + sealed.slice(41);
  assert.throws(() => decryptDataFile('ncaam_board.json', tampered, key));
});

test('a malformed key is rejected instead of silently ignored', () => {
  assert.equal(readDataKey({}), null);
  assert.throws(() => readDataKey({ TSL_DATA_KEY: 'too-short' }), /32 random bytes/);
});

test('only non-public top-level datasets are protected', () => {
  assert.equal(isProtectedDataFile('ncaam_board.json'), true);
  assert.equal(isProtectedDataFile('nhl_board.json'), true);
  for (const file of PUBLIC_FILES) assert.equal(isProtectedDataFile(file), false, file);
  assert.equal(isProtectedDataFile('content/x_daily_queue.json'), false);
  assert.equal(isProtectedDataFile('ncaam_board.json.enc'), false);
});

function makeRepo() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'vault-'));
  const git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  git(['init', '-q']); git(['config', 'user.email', 't@t']); git(['config', 'user.name', 't']);
  fs.mkdirSync(path.join(root, 'website/data/content'), { recursive: true });
  fs.writeFileSync(path.join(root, '.gitignore'), 'node_modules/\n');
  fs.writeFileSync(path.join(root, 'website/data/ncaam_board.json'), '{"board":"secret"}');
  fs.writeFileSync(path.join(root, 'website/data/nba_points.json'), '{"points":"secret"}');
  fs.writeFileSync(path.join(root, 'website/data/health_status.json'), '{"ok":true}');
  fs.writeFileSync(path.join(root, 'website/data/content/x_post_history.json'), '[]');
  git(['add', '-A']); git(['commit', '-qm', 'baseline']);
  return { root, git, file: name => path.join(root, 'website/data', name) };
}

test('without a key, an unsealed pipeline keeps running on plain files', () => {
  const { root } = makeRepo();
  const vault = createVault({ root, env: {}, ...quiet });
  assert.equal(vault.lock(), 0);
  assert.equal(vault.unlock(), 0);
});

test('full lifecycle: encrypt, stage, seal, then work from encrypted copies only', () => {
  const { root, git, file } = makeRepo();
  const vault = createVault({ root, env, git, ...quiet });

  assert.equal(vault.lock(), 2, 'both member boards encrypted');
  assert.ok(!fs.existsSync(file('health_status.json.enc')), 'public files stay plain');
  assert.equal(vault.lock(), 0, 'unchanged data is not re-encrypted (no empty commits)');
  fs.writeFileSync(file('nba_points.json'), '{"points":"new"}');
  assert.equal(vault.lock(), 1);

  // Before the seal both copies are committed, so the site can fall back.
  assert.deepEqual(vault.stageArgs(['website/data/ncaam_board.json']),
    ['website/data/ncaam_board.json', 'website/data/ncaam_board.json.enc']);
  assert.deepEqual(vault.stageArgs(["website/data/nba_*.json", ':!website/data/nba_points.json']),
    ['website/data/nba_*.json', 'website/data/nba_points.json.enc', ':!website/data/nba_points.json', ':!website/data/nba_points.json.enc']);

  vault.seal();
  git(['commit', '-qm', 'seal']);
  const tracked = git(['ls-files', 'website/data']).trim().split('\n').sort();
  assert.deepEqual(tracked, [
    'website/data/content/x_post_history.json',
    'website/data/health_status.json',
    'website/data/nba_points.json.enc',
    'website/data/ncaam_board.json.enc'
  ], 'no plain member data is tracked after the seal');
  assert.ok(fs.existsSync(file('ncaam_board.json')), 'seal keeps working files on disk');

  // A fresh checkout has only the encrypted copies; unlock restores them exactly.
  fs.unlinkSync(file('ncaam_board.json')); fs.unlinkSync(file('nba_points.json'));
  assert.equal(vault.unlock(), 2);
  assert.equal(fs.readFileSync(file('ncaam_board.json'), 'utf8'), '{"board":"secret"}');
  assert.equal(fs.readFileSync(file('nba_points.json'), 'utf8'), '{"points":"new"}');

  // A refresh changes a board; the workflow commands commit only the encrypted copy.
  fs.writeFileSync(file('ncaam_board.json'), '{"board":"refreshed"}');
  fs.writeFileSync(file('health_status.json'), '{"ok":false}');
  vault.lock();
  vault.stage(['website/data/ncaam_board.json', 'website/data/health_status.json']);
  const staged = git(['diff', '--cached', '--name-only']).trim().split('\n').sort();
  assert.deepEqual(staged, ['website/data/health_status.json', 'website/data/ncaam_board.json.enc']);
  git(['commit', '-qm', 'refresh']);
  assert.ok(!git(['show', 'HEAD:website/data/ncaam_board.json.enc']).includes('refreshed'));

  // Adding a whole folder, as the MLB workflow does, still cannot add plain member data.
  fs.writeFileSync(file('brand_new_board.json'), '{"new":"secret"}');
  vault.lock();
  vault.stage(['website/data']);
  const added = git(['diff', '--cached', '--name-only']).trim().split('\n');
  assert.deepEqual(added, ['website/data/brand_new_board.json.enc'], 'new datasets are protected by default');

  // Once sealed, a missing key stops the workflow instead of losing or leaking data.
  const noKey = createVault({ root, env: {}, git, ...quiet });
  assert.throws(() => noKey.lock(), /TSL_DATA_KEY/);
  assert.throws(() => noKey.unlock(), /TSL_DATA_KEY/);
});

test('website reader prefers the encrypted copy and falls back only while a plain file exists', async () => {
  const payload = { board: 'ncaam', generatedAt: '2026-12-20T18:54:50.614Z' };
  const enc = encryptDataFile('ncaam_board.json', Buffer.from(JSON.stringify(payload)), key);
  const responder = files => async url => {
    const name = url.split('/').pop().split('?')[0];
    if (!(name in files)) return { ok: false, status: 404 };
    return { ok: true, status: 200, text: async () => files[name], json: async () => JSON.parse(files[name]) };
  };
  const base = 'https://example.test/data/';
  let source;
  const onSource = value => { source = value; };

  let result = await fetchPublishedDataset(base, 'ncaam_board.json', { fetcher: responder({ 'ncaam_board.json.enc': enc }), env, onSource });
  assert.deepEqual(result.payload, payload); assert.equal(source, 'encrypted');

  result = await fetchPublishedDataset(base, 'ncaam_board.json', { fetcher: responder({ 'ncaam_board.json': JSON.stringify(payload) }), env, onSource });
  assert.deepEqual(result.payload, payload); assert.equal(source, 'plain');

  result = await fetchPublishedDataset(base, 'ncaam_board.json', { fetcher: responder({ 'ncaam_board.json.enc': enc }), env: {}, onSource });
  assert.equal(result.ok, false, 'without the key an encrypted-only board is not served');

  const requested = [];
  await fetchPublishedDataset(base, 'health_status.json', { fetcher: async url => { requested.push(url); return { ok: true, json: async () => ({}) }; }, env, onSource });
  assert.deepEqual(requested, [base + 'health_status.json'], 'public files are read directly');

  const read = createPublishedDataReaderWithLocalLoader({ fetcher: responder({ 'ncaam_board.json.enc': enc }), env, loadLocal: async () => undefined });
  assert.deepEqual(await read('ncaam_board.json'), payload);
  assert.equal(read.sourceOf('ncaam_board.json'), 'encrypted');
});

test('the paywall and the encryption step use the same public list', () => {
  const source = fs.readFileSync(new URL('../website/api/member-data.mjs', import.meta.url), 'utf8');
  assert.match(source, /import \{ PUBLIC_FILES \} from "\.\.\/lib\/data-vault\.mjs"/);
  assert.doesNotMatch(source, /new Set\(\[\s*"health_status\.json"/);
});

test('after the seal, no plain member data is tracked in this repository', t => {
  const root = new URL('..', import.meta.url).pathname;
  const vault = createVault({ root, env: {}, ...quiet });
  if (!vault.sealed()) return t.skip('not sealed yet');
  let tracked;
  try { tracked = execFileSync('git', ['ls-files', 'website/data'], { cwd: root, encoding: 'utf8' }); }
  catch { return t.skip('not a Git checkout'); }
  const leaked = tracked.split('\n').filter(file => /^website\/data\/[^/]+\.json$/.test(file) && isProtectedDataFile(path.posix.basename(file)));
  assert.deepEqual(leaked, []);
});
