// Keeps member data encrypted in the public repository.
//
//   node scripts/data-vault.mjs unlock        decrypt *.json.enc into plain files for this run
//   node scripts/data-vault.mjs lock          encrypt changed protected files into *.json.enc
//   node scripts/data-vault.mjs stage <paths> git add, swapping protected files for their .enc copy
//   node scripts/data-vault.mjs seal          stop tracking plain member data (one-time cut-over)
//   node scripts/data-vault.mjs status        show what is protected and whether the key is set
//
// Before the cut-over ("unsealed"), plain files are still committed beside the
// encrypted copies so the site can fall back to them. After `seal`, plain member
// data can no longer be committed and a missing key stops the workflow.
import fs from 'node:fs';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { pathToFileURL } from 'node:url';
import {
  ENCRYPTED_SUFFIX, decryptDataFile, encryptDataFile, gitignoreBlock, isProtectedDataFile, readDataKey
} from '../website/lib/data-vault.mjs';

const BEGIN = '# BEGIN member data protection';
const END = '# END member data protection';

export function createVault({ root = process.cwd(), env = process.env, git = args => execFileSync('git', args, { cwd: root, encoding: 'utf8' }), log = console.log, warn = console.warn } = {}) {
  const dataDir = path.join(root, 'website/data');
  const gitignorePath = path.join(root, '.gitignore');
  const rel = file => `website/data/${file}`;
  const list = () => (fs.existsSync(dataDir) ? fs.readdirSync(dataDir) : []);
  const protectedPlain = () => list().filter(name => isProtectedDataFile(name) && fs.statSync(path.join(dataDir, name)).isFile());
  const encrypted = () => list().filter(name => name.endsWith('.json' + ENCRYPTED_SUFFIX) && isProtectedDataFile(name.slice(0, -ENCRYPTED_SUFFIX.length)));
  const sealed = () => fs.existsSync(gitignorePath) && fs.readFileSync(gitignorePath, 'utf8').includes(BEGIN);

  function key(required) {
    const value = readDataKey(env);
    if (value || !required) return value;
    throw Error('TSL_DATA_KEY is not set. Member data is sealed, so the workflow cannot read or save it without the key.');
  }

  function unlock() {
    const files = encrypted();
    const k = key(sealed() && files.length > 0);
    if (!k) { warn('TSL_DATA_KEY not set; using the plain data files still in the repository.'); return 0; }
    let count = 0;
    for (const enc of files) {
      const name = enc.slice(0, -ENCRYPTED_SUFFIX.length);
      const target = path.join(dataDir, name);
      // Unsealed: the committed plain file is authoritative and `lock` re-syncs the copy.
      if (fs.existsSync(target)) continue;
      fs.writeFileSync(target, decryptDataFile(name, fs.readFileSync(path.join(dataDir, enc), 'utf8'), k));
      count++;
    }
    log(`Unlocked ${count} member data file(s).`);
    return count;
  }

  function lock() {
    const files = protectedPlain();
    const k = key(sealed() && files.length > 0);
    if (!k) { warn('TSL_DATA_KEY not set; member data was not encrypted on this run.'); return 0; }
    let count = 0;
    for (const name of files) {
      const plain = fs.readFileSync(path.join(dataDir, name));
      const encPath = path.join(dataDir, name + ENCRYPTED_SUFFIX);
      // Rewrite only on a real change; each encryption differs, so this avoids empty commits.
      if (fs.existsSync(encPath)) {
        try { if (decryptDataFile(name, fs.readFileSync(encPath, 'utf8'), k).equals(plain)) continue; }
        catch { /* Unreadable or made with another key: replace it. */ }
      }
      fs.writeFileSync(encPath, encryptDataFile(name, plain, k));
      count++;
    }
    log(`Encrypted ${count} changed member data file(s).`);
    return count;
  }

  // Map a workflow's `git add` arguments so protected files go in as .enc.
  function stageArgs(args) {
    const isSealed = sealed();
    const out = [];
    const globToRegex = glob => new RegExp('^' + glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '[^/]*').replace(/\?/g, '[^/]') + '$');
    const encMatches = pattern => {
      const dir = path.posix.dirname(pattern);
      if (dir !== 'website/data') return [];
      const regex = globToRegex(path.posix.basename(pattern) + ENCRYPTED_SUFFIX);
      return encrypted().filter(name => regex.test(name)).map(rel);
    };
    for (const arg of args) {
      const exclusion = arg.match(/^:(?:!|\(exclude\))(.*)$/);
      if (exclusion) {
        out.push(arg);
        if (/^website\/data\/[^/]+\.json$/.test(exclusion[1])) out.push(`:!${exclusion[1]}${ENCRYPTED_SUFFIX}`);
        continue;
      }
      const isDataJson = /^website\/data\/[^/]+\.json$/.test(arg);
      if (isDataJson && /[*?[]/.test(arg)) {
        // Unexpanded glob: git matches it, skipping ignored files after the seal.
        out.push(arg, ...encMatches(arg));
        continue;
      }
      if (isDataJson && isProtectedDataFile(path.posix.basename(arg))) {
        if (!isSealed && fs.existsSync(path.join(root, arg))) out.push(arg);
        const enc = arg + ENCRYPTED_SUFFIX;
        if (fs.existsSync(path.join(root, enc))) out.push(enc);
        continue;
      }
      out.push(arg);
    }
    return out;
  }

  function stage(args) {
    const mapped = stageArgs(args);
    if (!mapped.some(arg => !arg.startsWith(':'))) { log('Nothing to stage.'); return mapped; }
    git(['add', '--', ...mapped]);
    return mapped;
  }

  function seal() {
    const k = key(true);
    const before = protectedPlain();
    lock();
    for (const name of before) {
      const enc = path.join(dataDir, name + ENCRYPTED_SUFFIX);
      if (!decryptDataFile(name, fs.readFileSync(enc, 'utf8'), k).equals(fs.readFileSync(path.join(dataDir, name)))) {
        throw Error(`${name}: encrypted copy does not match; nothing was changed`);
      }
    }
    const current = fs.existsSync(gitignorePath) ? fs.readFileSync(gitignorePath, 'utf8') : '';
    const withoutBlock = current.replace(new RegExp(`\\n?${BEGIN}[\\s\\S]*?${END}\\n?`), '\n').replace(/\n*$/, '\n');
    fs.writeFileSync(gitignorePath, withoutBlock + '\n' + gitignoreBlock() + '\n');
    const tracked = git(['ls-files', '--', 'website/data']).split('\n').filter(file => /^website\/data\/[^/]+\.json$/.test(file) && isProtectedDataFile(path.posix.basename(file)));
    if (tracked.length) git(['rm', '--cached', '--quiet', '--', ...tracked]);
    git(['add', '--', '.gitignore', ...encrypted().map(rel)]);
    log(`Sealed: ${tracked.length} plain member data file(s) removed from Git (kept on disk), ${encrypted().length} encrypted file(s) staged.`);
    return tracked;
  }

  function status() {
    let keyState = 'not set';
    try { keyState = readDataKey(env) ? 'set' : 'not set'; } catch (error) { keyState = 'invalid: ' + error.message; }
    const info = { sealed: sealed(), key: keyState, protectedPlainFiles: protectedPlain().length, encryptedFiles: encrypted().length };
    log(JSON.stringify(info, null, 2));
    return info;
  }

  return { unlock, lock, stage, stageArgs, seal, status, sealed };
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const [command, ...args] = process.argv.slice(2);
  try {
    const vault = createVault();
    if (!['unlock', 'lock', 'stage', 'seal', 'status'].includes(command)) throw Error('Usage: data-vault.mjs unlock|lock|stage <paths>|seal|status');
    vault[command](args);
  } catch (error) {
    console.error(error.message);
    process.exitCode = 1;
  }
}
