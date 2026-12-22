// The Slip Lab scheduler: a Cloudflare Worker that starts GitHub Actions
// workflows on time. GitHub's own `schedule:` triggers skip most runs (the
// NHL refresh ran 4 times on Dec 21 instead of every 15 minutes), while a
// workflow_dispatch from outside starts right away.
//
// Every 5 minutes Cloudflare calls scheduled(); jobsAt() decides what to start:
//   - the stale-data watchdog every 10 minutes (it refreshes whichever sports are out of date)
//   - the X poster every 15 minutes
//   - the accuracy check every 2 hours
// Needs one secret, GITHUB_TOKEN: a fine-grained token for sboddy21/TheSlipLab
// with "Actions: Read and write" and nothing else.

export const REPO = "sboddy21/TheSlipLab";

export function jobsAt(time) {
  const date = new Date(time);
  const minute = date.getUTCMinutes(), hour = date.getUTCHours();
  const jobs = [];
  if (minute % 10 < 5) jobs.push({ workflow: "refresh-watchdog.yml" });
  if (minute % 15 < 5) jobs.push({ workflow: "x-posts.yml", inputs: { dry_run: "false" } });
  if (hour % 2 === 0 && minute >= 40 && minute < 45) jobs.push({ workflow: "accuracy-check.yml" });
  return jobs;
}

export async function dispatch(env, { workflow, inputs }, fetcher = fetch) {
  const response = await fetcher(`https://api.github.com/repos/${REPO}/actions/workflows/${workflow}/dispatches`, {
    method: "POST",
    headers: {
      Authorization: `Bearer ${env.GITHUB_TOKEN}`,
      Accept: "application/vnd.github+json",
      "X-GitHub-Api-Version": "2022-11-28",
      "User-Agent": "the-slip-lab-scheduler"
    },
    body: JSON.stringify({ ref: "main", ...(inputs ? { inputs } : {}) })
  });
  if (response.status !== 204) throw new Error(`${workflow}: GitHub answered ${response.status} ${(await response.text()).slice(0, 200)}`);
  return workflow;
}

export async function run(env, time, fetcher = fetch) {
  if (!env.GITHUB_TOKEN) throw new Error("GITHUB_TOKEN secret is not set");
  const results = await Promise.allSettled(jobsAt(time).map(job => dispatch(env, job, fetcher)));
  const failed = results.filter(r => r.status === "rejected").map(r => r.reason.message);
  for (const r of results) if (r.status === "fulfilled") console.log(`started ${r.value}`);
  if (failed.length) throw new Error(failed.join("; "));
}

export default {
  async scheduled(event, env) {
    await run(env, event.scheduledTime);
  },
  async fetch() {
    return new Response("The Slip Lab scheduler is running.\n", { headers: { "content-type": "text/plain" } });
  }
};
