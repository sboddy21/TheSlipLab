// Builds website/data/track_record.json: one honest scoreboard per sport, from
// the same graded numbers each sport page shows. Written by the accuracy check
// (every 2 hours). Public: totals only, never individual picks.
const pct = (n, d = 0) => `${Number(n).toFixed(d)}%`;
const easternDay = value => new Intl.DateTimeFormat('en-US', { timeZone: 'America/New_York', month: 'short', day: 'numeric' }).format(new Date(value));

export function ncaamRecord(picks, now) {
  const graded = (picks?.picks || []).filter(p => p.result === 'win' || p.result === 'loss');
  if (graded.length < 30) return null;
  const wins = graded.filter(p => p.result === 'win').length;
  const recent = graded.filter(p => now - Date.parse(p.kickoff) <= 7 * 86400_000);
  const recentWins = recent.filter(p => p.result === 'win').length;
  const buckets = new Map();
  for (const p of graded) {
    if (!Number.isFinite(p.probability)) continue;
    const b = Math.min(Math.floor(p.probability * 10), 9);
    const e = buckets.get(b) || { n: 0, won: 0 };
    e.n++; e.won += p.result === 'win' ? 1 : 0; buckets.set(b, e);
  }
  const corrected = graded.filter(p => String(p.modelVersion || '').includes('+')).map(p => Date.parse(p.publishedAt)).filter(Number.isFinite);
  const mixed = corrected.length && corrected.length < graded.length;
  return {
    sport: 'NCAAM', name: 'College basketball', page: '/ncaam.html',
    headline: { value: pct(wins / graded.length * 100, 1), label: 'of winner picks were right' },
    detail: `${wins.toLocaleString()} right, ${(graded.length - wins).toLocaleString()} wrong this season${recent.length ? `. Last 7 days: ${recentWins}-${recent.length - recentWins}.` : '.'}`,
    table: { title: 'By the win chance shown', caption: 'The chance shown before the game, and how often it actually happened.', columns: ['Shown', 'Picks', 'Won'],
      rows: [...buckets].sort((a, b) => a[0] - b[0]).filter(([, e]) => e.n >= 30).map(([b, e]) => [`${b * 10}–${b * 10 + 10}%`, e.n.toLocaleString(), pct(e.won / e.n * 100)]) },
    note: mixed ? `Before ${easternDay(Math.min(...corrected))}, the chances shown ran low (favorites won more often than shown). They've been corrected since.` : null
  };
}

export function nhlRecord(record) {
  const top = record?.topPicks;
  if (!(top?.picks >= 10)) return null;
  return {
    sport: 'NHL', name: 'NHL', page: '/nhl.html',
    headline: { value: pct(top.scoredRate), label: `of each night's top ${top.perNight} goal picks scored` },
    detail: `${top.scored} of ${top.picks} over ${top.nights} nights. The model expected ${pct(top.expectedRate)}.`,
    table: { title: 'By the goal chance shown', caption: 'The chance shown before the game, and how often it actually happened.', columns: ['Shown', 'Skaters', 'Scored'], rows: (record.calibration || []).map(r => [r.range, r.count.toLocaleString(), pct(r.scored)]) },
    note: null
  };
}

export function nbaRecord(page) {
  const rows = page?.accuracy || [];
  const points = rows.find(r => r.stat === 'Points');
  if (!points) return null;
  return {
    sport: 'NBA', name: 'NBA', page: '/nba.html',
    headline: { value: `${points.typicalMiss}`, label: 'points: typical miss per projection' },
    detail: `${points.samples.toLocaleString()} player projections graded against final box scores.`,
    table: { title: 'Typical miss', caption: 'Average miss of the projection, and of simply using the player\'s season average instead.', columns: ['Stat', 'Projection', 'Season average'], rows: rows.map(r => [r.stat, String(r.typicalMiss), r.seasonAverageMiss == null ? '—' : String(r.seasonAverageMiss)]) },
    note: 'Simply using each player\'s season average does about as well so far. The projections don\'t beat it yet.',
    more: { href: '/nba-results.html', label: 'Every graded NBA projection' }
  };
}

export function nflRecord(page) {
  const td = page?.record?.touchdowns, rec = page?.record?.receiving;
  if (!(td?.graded >= 30)) return null;
  return {
    sport: 'NFL', name: 'NFL', page: '/nfl.html',
    headline: { value: pct(td.scoredRate), label: `of anytime TD picks scored (chances averaged ${pct(td.averageShown)})` },
    detail: `${td.graded.toLocaleString()} graded since week ${td.sinceWeek}.${rec?.graded ? ` Receiving projections miss by ${rec.typicalMiss} yards on average.` : ''}`,
    table: { title: 'By the TD chance shown', caption: 'The chance shown before the game, and how often it actually happened.', columns: ['Shown', 'Players', 'Scored'], rows: (td.calibration || []).map(r => [r.range, r.count.toLocaleString(), pct(r.scored)]) },
    note: td.note || null
  };
}

export function cfbRecord(page) {
  const r = page?.record;
  if (!(r?.graded >= 30)) return null;
  const t = page.test;
  return {
    sport: 'NCAAF', name: 'College football', page: '/cfb.html',
    headline: { value: pct(r.wins / r.graded * 100, 1), label: 'of winner picks were right' },
    detail: `${r.wins}-${r.losses} on picks saved before kickoff this postseason.`,
    table: null,
    note: t ? `In a ${t.season} test the model picked ${t.modelWinnerRate}% of winners; the betting line picked ${t.lineWinnerRate}%.` : null
  };
}

export function buildTrackRecord({ ncaamPicks, nhl, nbaPage, nflPage, cfbPage, now = Date.now() }) {
  return {
    schemaVersion: 1, generatedAt: new Date(now).toISOString(),
    sports: [ncaamRecord(ncaamPicks, now), nhlRecord(nhl), nbaRecord(nbaPage), nflRecord(nflPage), cfbRecord(cfbPage)].filter(Boolean),
    comingBack: ['MLB', 'WNBA']
  };
}
