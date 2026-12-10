import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { writeFile, rm } from 'node:fs/promises';

assert.equal(process.env.VERCEL_ENV, 'preview');
const fixture = new URL('../website/api/bundle-guard-probe.mjs', import.meta.url);
await writeFile(fixture, "import {readFile} from 'node:fs/promises';\nexport default async function handler() { return readFile(new URL('../data/hr_ai_history.json', import.meta.url)); }\n", {flag:'wx'});
try {
  const checks = spawnSync(process.execPath, [new URL('./check-vercel-bundles.mjs', import.meta.url).pathname], {encoding:'utf8',timeout:120000});
  if (checks.error) throw checks.error;
  assert.equal(checks.status, 1);
  assert.match(checks.stderr, /bundle-guard-probe.*unexpected sports snapshot website\/data\/hr_ai_history\.json/);
  assert.match(checks.stderr, /bundle-guard-probe.*total budget exceeded/);
  console.log('REGRESSION GUARD PASS: an unrelated production archive was blocked before deployment');
} finally {
  await rm(fixture);
}
