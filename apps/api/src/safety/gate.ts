import type { PoolClient } from 'pg';

const hour = 3600000;
export const lifetime = 30 * 24 * hour;

type Metrics = {
  retained: number;
  filed24h: number;
  pending: number;
  urgent: number;
  overdue: number;
  expired: number;
  expiredPending: number;
  future: number;
};

export async function metrics(tx: PoolClient, now: number) {
  const { rows } = await tx.query<Metrics>(
    `SELECT count(*)::int AS retained,
      count(*) FILTER (WHERE filed > $1)::int AS "filed24h",
      count(*) FILTER (WHERE v.report IS NULL)::int AS pending,
      count(*) FILTER (WHERE v.report IS NULL AND reason='unsafe')::int AS urgent,
      count(*) FILTER (WHERE v.report IS NULL AND
        (filed <= $1 OR (reason='unsafe' AND filed <= $2)))::int AS overdue,
      count(*) FILTER (WHERE filed <= $3)::int AS expired,
      count(*) FILTER (WHERE filed <= $3 AND v.report IS NULL)::int AS "expiredPending",
      count(*) FILTER (WHERE filed > $4)::int AS future
    FROM safety_reports r LEFT JOIN safety_reviews v ON v.report=r.id`,
    [now - 24 * hour, now - 4 * hour, now - lifetime, now],
  );
  return rows[0];
}

// The support desk is intentionally outside the game database. Require fresh,
// aggregate evidence. Missing or malformed attestations can never open the gate.
export function gate(stats: Metrics, now: number, input?: string) {
  const holds: string[] = [];
  if (stats.filed24h > 20 || stats.pending > 20) holds.push('capacity');
  if (stats.overdue) holds.push('overdue');
  if (stats.expired) holds.push('retention');
  if (stats.future) holds.push('clock');
  try {
    const checks = JSON.parse(input ?? '');
    const keys = [
      'checkedAt',
      'overdueAppeals',
      'failedRevocations',
      'failedDeletions',
      'lostCases',
    ];
    if (
      Object.keys(checks).length !== keys.length ||
      !keys.every((key) => Number.isSafeInteger(checks[key]) && checks[key] >= 0) ||
      checks.checkedAt > now ||
      checks.checkedAt <= now - 24 * hour
    )
      throw new Error();
    for (const key of keys.slice(1)) if (checks[key]) holds.push(key);
  } catch {
    holds.push('supportChecks');
  }
  return { ...stats, ready: holds.length === 0, holds };
}
