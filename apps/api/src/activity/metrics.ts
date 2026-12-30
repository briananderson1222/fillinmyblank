import type { Pool } from 'pg';

const day = 86400000;

// Internal pilot report only. Day zero is the UTC launch date, not the date
// someone happened to receive a reminder. Nothing per-player leaves Postgres.
export async function retentionReport(db: Pool, start: number) {
  if (!Number.isSafeInteger(start) || start % day) throw new RangeError('Expected UTC midnight');
  const { rows } = await db.query<{
    posted: number;
    completed: number;
    meanSecondReplyMs: number | null;
    missed: number;
    empty: number;
    inboxes: number;
    groups: number;
    returningGroups: number;
  }>(
    `WITH facts AS (
      SELECT circle, round_key, kind, happened FROM activity_events
      WHERE happened >= $1 AND happened < $2 AND mode <> 'daily'
    ), rounds AS (
      SELECT circle, round_key,
        min(happened) FILTER (WHERE kind='posted') AS posted,
        (array_agg(happened ORDER BY happened) FILTER (WHERE kind='answered'))[2] AS second,
        min(happened) FILTER (WHERE kind='judged') AS judged
      FROM facts WHERE circle IS NOT NULL AND kind IN ('posted','answered','judged')
      GROUP BY circle, round_key
    ), groups AS (
      SELECT circle, count(*) FILTER (WHERE judged >= $3) AS games,
        count(DISTINCT judged / 86400000) FILTER (WHERE judged >= $3) AS days
      FROM rounds GROUP BY circle HAVING min(posted) < $3
    )
    SELECT count(posted)::int AS posted,
      count(judged) FILTER (WHERE posted IS NOT NULL)::int AS completed,
      avg(second - posted)::float8 AS "meanSecondReplyMs",
      (SELECT count(*)::int FROM facts WHERE kind='missed') AS missed,
      (SELECT count(*)::int FROM facts WHERE kind='inbox_empty') AS empty,
      (SELECT count(*)::int FROM facts WHERE kind IN ('inbox_empty','inbox_busy')) AS inboxes,
      (SELECT count(*)::int FROM groups) AS groups,
      (SELECT count(*)::int FROM groups WHERE games>=3 AND days>=2) AS "returningGroups"
    FROM rounds`,
    [start, start + 14 * day, start + 7 * day],
  );
  return rows[0];
}

export async function pruneActivity(db: Pool, now: number) {
  const result = await db.query(
    `DELETE FROM activity_events WHERE event_key IN (
       SELECT event_key FROM activity_events WHERE happened < $1
       ORDER BY happened LIMIT 500 FOR UPDATE SKIP LOCKED
     )`,
    [now - 28 * day],
  );
  return result.rowCount;
}
