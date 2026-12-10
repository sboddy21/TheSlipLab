import { execFileSync } from 'node:child_process';
import { mkdtemp, readFile, readdir, rm, stat } from 'node:fs/promises';
import { createRequire } from 'node:module';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = fileURLToPath(new URL('../', import.meta.url));
const site = path.join(root, 'website');
const tracePackage = '@vercel/nft@1.11.22';
const mib = 1024 ** 2;
const bundleBudget = 64 * mib;
const dataBudget = 8 * mib;
const routeExt = /\.(?:[cm]?js|jsx|tsx?)$/;
const snapshotPath = /^(?:website\/)?data\//;
const snapshotFiles = new Map([
  ['website/api/cfb-live.mjs', new Set(['website/data/cfb_board.json', 'website/data/odds_ncaaf.json'])],
  ['website/api/ncaam-ai-analysis.mjs', new Set(['website/data/ncaam_board.json'])]
]);
const rootPath = relative => path.join(root, relative);
const isExactFile = p => typeof p === 'string' && /^[\w./-]+$/.test(p)
  && !p.startsWith('/') && !p.split('/').some(part => !part || part === '..');

async function routeFiles(directory) {
  let names;
  try { names = await readdir(rootPath(directory), { withFileTypes: true }); }
  catch (error) { if (error.code === 'ENOENT') return []; throw error; }
  return (await Promise.all(names.map(entry => {
    const file = path.posix.join(directory, entry.name);
    return entry.isDirectory() ? routeFiles(file) : entry.isFile() && routeExt.test(file) ? [file] : [];
  }))).flat();
}

async function main() {
  const config = JSON.parse(await readFile(rootPath('vercel.json'), 'utf8'));
  const entries = new Set([
    ...await routeFiles('website/api'),
    ...await routeFiles('api')
  ]);
  for (const directory of ['.', 'website']) {
    for (const entry of await readdir(rootPath(directory), { withFileTypes: true })) {
      if (entry.isFile() && /^middleware\.(?:[cm]?js|ts)$/.test(entry.name)) entries.add(path.posix.join(directory, entry.name));
    }
  }
  if (!entries.size) throw Error('Vercel bundle guard found no deployment entry points');

  const configuredFiles = new Map();
  for (const [selector, options] of Object.entries(config.functions ?? {})) {
    if (options.includeFiles === undefined) continue;
    const entry = entries.has(selector) ? selector : 'website/' + selector;
    if (!entries.has(entry) || !isExactFile(options.includeFiles)) {
      throw Error('Function includeFiles must name one exact file for a known entry: ' + selector);
    }
    const source = options.includeFiles;
    const eligible = [source, 'website/' + source];
    const actual = (await Promise.all(eligible.map(async file => {
      try { return (await stat(rootPath(file))).isFile() ? file : null; }
      catch (error) { if (error.code === 'ENOENT') return null; throw error; }
    }))).find(Boolean);
    if (!actual) throw Error(selector + ' explicitly includes a missing file: ' + source);
    configuredFiles.set(entry, actual);
  }

  const directory = await mkdtemp(path.join(tmpdir(), 'tsl-vercel-trace-'));
  try {
    // Keep build-only tooling outside the repository and all runtime bundles.
    execFileSync('npm', ['install', '--prefix', directory, '--no-save', '--ignore-scripts',
      '--no-audit', '--no-fund', '--fetch-retries=1', tracePackage], {cwd:root, stdio:'inherit', timeout:90000});
    const { nodeFileTrace } = createRequire(path.join(directory, 'trace.cjs'))('@vercel/nft');
    const warnings = new Set();
    const cacheByCwd = new Map([[site, Object.create(null)], [root, Object.create(null)]]);
    const problems = [];
    const audited = [];
    for (const entry of [...entries].sort()) {
      const files = new Set();
      // Trace both the website directory Vercel runs in and the enclosing checkout.
      for (const [processCwd, cache] of cacheByCwd) {
        const run = await nodeFileTrace([rootPath(entry)], {base:root, processCwd, cache, mixedModules:true});
        for (const file of run.fileList) files.add(file);
        for (const warning of run.warnings) warnings.add(entry + ': ' + warning.message);
      }
      if (configuredFiles.has(entry)) files.add(configuredFiles.get(entry));
      const assets = [];
      let bytes = 0, snapshotBytes = 0;
      for (const file of files) {
        const size = (await stat(rootPath(file))).size;
        bytes += size;
        assets.push({file, size});
        if (snapshotPath.test(file)) {
          snapshotBytes += size;
          if (!snapshotFiles.get(entry)?.has(file)) {
            if (!problems.some(problem => problem.entry === entry && problem.kind === 'snapshot')) {
              problems.push({ entry, kind:'snapshot', note:'unexpected sports snapshot ' + file });
            }
          }
        }
      }
      for (const [n, max, label] of [[bytes, bundleBudget, 'total'], [snapshotBytes, dataBudget, 'snapshot']]) {
        if (n > max) problems.push({entry, note:label + ' budget exceeded (' + (n/mib).toFixed(2) + ' MiB > ' + (max/mib) + ' MiB)'});
      }
      audited.push({entry, bytes, top:assets.sort((a,b)=>b.size-a.size).slice(0,3)});
      console.log(entry + ': ' + files.size + ' files, ' + Math.ceil(bytes/1024) + ' KiB traced');
    }
    for (const warning of warnings) console.error('Trace warning: ' + warning);
    for (const problem of problems) {
      const top = audited.find(row=>row.entry===problem.entry)?.top.map(x=>x.file).join(', ');
      console.error(problem.entry + ': ' + problem.note + '; largest inputs: ' + top);
    }
    if (warnings.size || problems.length) throw Error('Vercel bundle guard blocked this build before deployment');
    const largest = audited.sort((a,b)=>b.bytes-a.bytes)[0];
    console.log('Vercel bundle guard PASS: ' + audited.length + ' entry points; largest is ' + largest.entry + ' at ' + Math.ceil(largest.bytes/1024) + ' KiB traced');
  } finally {
    await rm(directory, {recursive:true, force:true});
  }
}

if (!process.argv.includes('--vercel-only') || process.env.VERCEL === '1' || process.env.VERCEL_ENV) main().catch(error => {
  console.error(error.message);
  process.exitCode = 1;
});
