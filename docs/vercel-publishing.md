# Vercel publication and bundle limits

A data refresh updates the same canonical JSON files on `main`. The member endpoint reads those current files and uses the matching release commit for its archival fallback. The publishing workflow and data freshness rules are unchanged.

During the Vercel install step, the project’s `postinstall` hook traces every API entry point and middleware from both relevant working directories. It rejects broad explicit inclusions, any unexpected sports data inside functions, unresolved trace warnings, bundles over a 64 MiB source budget, or explicitly allowed snapshots over 8 MiB per function. The conservative source budget leaves headroom under Vercel's separate deployed-function limit. Vercel still applies its own build checks.

When a route needs data, prefer the shared published reader. Use an exact local file only when the route needs a bundled fallback. Do not import disk-based publishing scripts into request handlers or allow the whole data directory. Approved bundled snapshots are listed in the guard, not copied into new JSON outputs.

The Vercel ignore command resolves the package root before running. It still skips only social bookkeeping; ordinary sports refreshes and code changes build.
