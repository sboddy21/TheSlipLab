// Model report card for the owner's admin page (Dec 29 2026): the public track
// record (website/data/track_record.json) next to the daily accuracy checks
// (quality_report.json, member data), with anything slipping listed first.
export function buildModels({ record = null, quality = null, now = Date.now() }) {
  const findings = (quality?.findings || []).map(f => ({ sport: f.sport, check: f.check, status: f.status, summary: f.summary }));
  const order = { fail: 0, warn: 1, unknown: 2, pass: 3 };
  return {
    generatedAt: new Date(now).toISOString(),
    recordAt: record?.generatedAt || null, checkedAt: quality?.generatedAt || null,
    overall: quality?.overall || 'unknown',
    alerts: findings.filter(f => f.status === 'fail' || f.status === 'warn').sort((a, b) => order[a.status] - order[b.status]),
    sports: (record?.sports || []).map(s => ({ sport: s.sport, name: s.name, headline: s.headline, detail: s.detail, note: s.note || null,
      rows: s.table?.rows || [], columns: s.table?.columns || [], checks: findings.filter(f => f.sport === s.sport) })),
    comingBack: record?.comingBack || []
  };
}
