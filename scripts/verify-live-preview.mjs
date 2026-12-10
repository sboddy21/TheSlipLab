import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import cfb from '../website/api/cfb-live.mjs';
import member from '../website/api/member-data.mjs';

assert.match(process.env.VERCEL_GIT_COMMIT_SHA ?? '', /^[a-f0-9]{40}$/i, 'Vercel Git commit must be available for the pinned release reader');
assert.equal(process.env.VERCEL_ENV, 'preview', 'Do not run this check in production');

async function invoke(handler, query) {
  const output = { headers: {}, code: null, body: null };
  const reply = {
    setHeader(name, value) { output.headers[name.toLowerCase()] = value; },
    status(code) { output.code = code; return this; },
    send(body) { output.body = JSON.parse(body); return this; },
    json(body) { output.body = body; return this; },
  };
  await handler({method:'GET', headers:{}, query}, reply);
  return output;
}

const [live,model,health,archive,privateFile] = await Promise.all([
  invoke(cfb, {}), invoke(cfb, {view:'model'}),
  invoke(member, {file:'health_status.json'}),
  invoke(member, {file:'nba_calibration.json'}),
  invoke(member, {file:'nba_workspace.json'})
]);
for (const [name, output] of Object.entries({live,model,health,archive})) {
  assert.equal(output.code, 200, name + ' status, response: ' + (output.body?.error ?? ''));
}
assert.equal(live.body.schemaVersion, 1);
assert.ok(Array.isArray(live.body.games));
assert.ok(Number.isFinite(Date.parse(live.body.retrievedAt)));
assert.equal(model.body.schemaVersion, 1);
assert.ok(Array.isArray(model.body.games));
assert.ok(Number.isFinite(Date.parse(model.body.generatedAt)));
assert.ok(health.body && Object.keys(health.body).length > 0);
const expectedArchive = await fetch('https://raw.githubusercontent.com/sboddy21/TheSlipLab/' + process.env.VERCEL_GIT_COMMIT_SHA + '/website/data/nba_calibration.json', {signal:AbortSignal.timeout(8000)});
assert.equal(expectedArchive.status, 200);
assert.deepEqual(archive.body, await expectedArchive.json(), 'Archive must read the validated release, not a newer main copy');
assert.equal(privateFile.code, 401);
assert.equal(privateFile.body.error, 'signed_out');
console.log('LIVE SMOKE PASS: ESPN scoreboard, CFB model, public member data, exact pinned archive, protected member data signed-out denial');

for (const page of ['index','mlb','wnba','nba','nfl','nhl','cfb','ncaam','account']) {
  const markup = await readFile(new URL('../website/' + page + '.html', import.meta.url), 'utf8');
  assert.match(markup, /<!doctype html>/i, page);
  assert.match(markup, /<title>[^<]+/i, page);
}
console.log('SITE ENTRYPOINTS PASS: homepage, all seven sports and account HTML');
