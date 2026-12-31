import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";

// Vercel's "ignored build step": exit 0 skips the build, exit 1 builds.
//
// Dec 31 2026: builds were ~$3.50 a day (186 build hours in a month) because
// every sports-data commit, about 280 a day, rebuilt the whole site. The site
// doesn't need that: /data/* goes through /api/member-data, which reads the
// live files from GitHub main (30-second cache). Only the long archives
// (results, backtests) are read from the deployed commit. So a commit that only
// changes data files builds once an hour, which keeps those archives at most an
// hour behind, and anything else (code, pages, config) builds right away.

// Social-post bookkeeping never needs a build.
export const SKIPPED = new Set([
  "Automated X posting update",
  "Build Called It X dry-run queue",
  "Build daily edge X post outputs",
  "Build daily slate X thread preview",
  // The accuracy report is read from GitHub directly; it needs no rebuild.
  "Update accuracy report",
  // The X post ledger is bookkeeping, not site data.
  "Record X post",
  // Sample sports feeds for building new models; not site data.
  "Record data samples"
]);

export const dataOnly = files => files.length > 0 && files.every(f => f.startsWith("data/") || f.startsWith("website/data/"));

// changed: files in this commit, or null if git couldn't say (then build).
// time / previousTime: this commit's and its parent's times, in seconds.
export function decide({ subject, changed, time, previousTime }) {
  if (SKIPPED.has(subject)) return { build: false, why: "Skipping social bookkeeping build" };
  if (!changed || !dataOnly(changed)) return { build: true, why: "Publishing site changes" };
  if (!Number.isFinite(time) || !Number.isFinite(previousTime)) return { build: true, why: "Publishing data (no commit times)" };
  const hour = t => Math.floor(t / 3600);
  return hour(time) !== hour(previousTime)
    ? { build: true, why: "Publishing data: first data commit this hour" }
    : { build: false, why: "Data only: already live through /api/member-data; the hourly build will include it" };
}

function git(args) {
  try { return execFileSync("git", args, { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] }).trim(); }
  catch { return null; }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const subject = process.env.VERCEL_GIT_COMMIT_MESSAGE?.split("\n", 1)[0]?.trim() || git(["log", "-1", "--pretty=%s"]);
  if (subject == null) process.exit(1);
  const diff = git(["diff", "--name-only", "HEAD^", "HEAD"]);
  const times = (git(["log", "-2", "--format=%ct"]) || "").split("\n").map(Number);
  const result = decide({ subject, changed: diff == null ? null : diff.split("\n").filter(Boolean), time: times[0], previousTime: times[1] });
  console.log(result.why);
  process.exit(result.build ? 1 : 0);
}
