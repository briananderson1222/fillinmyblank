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
    visitors: number;
    playedFirstDay: number;
    returnedDay1: number;
    returnedDay7: number;
    playedDay7: number;
  }>(
    `WITH facts AS (
      SELECT circle, round_key, player, kind, happened FROM activity_events
      WHERE happened >= $1 AND happened < $2
    ), visits AS (
      SELECT player,min(happened) AS first_visit
      FROM facts WHERE kind IN ('inbox_empty','inbox_busy') AND happened < $3
      GROUP BY player
    ), days AS (
      SELECT player,kind,happened / 86400000 - first_visit / 86400000 AS elapsed
      FROM facts JOIN visits USING(player)
      WHERE happened >= first_visit AND kind IN
        ('inbox_empty','inbox_busy','posted','answered','judged','daily_completed')
    ), people AS (
      SELECT player,
        bool_or(elapsed=0 AND kind NOT IN ('inbox_empty','inbox_busy')) AS activated,
        bool_or(elapsed=1) AS next_day, bool_or(elapsed=7) AS next_week,
        bool_or(elapsed=7 AND kind NOT IN ('inbox_empty','inbox_busy')) AS replayed
      FROM days GROUP BY player
    ), totals AS (
      SELECT count(*)::int AS visitors, count(*) FILTER (WHERE activated)::int AS "playedFirstDay",
        count(*) FILTER (WHERE next_day)::int AS "returnedDay1",
        count(*) FILTER (WHERE next_week)::int AS "returnedDay7",
        count(*) FILTER (WHERE replayed)::int AS "playedDay7"
      FROM people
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
    SELECT * FROM (SELECT count(posted)::int AS posted,
      count(judged) FILTER (WHERE posted IS NOT NULL)::int AS completed,
      avg(second - posted)::float8 AS "meanSecondReplyMs",
      (SELECT count(*)::int FROM facts WHERE kind='missed') AS missed,
      (SELECT count(*)::int FROM facts WHERE kind='inbox_empty') AS empty,
      (SELECT count(*)::int FROM facts WHERE kind IN ('inbox_empty','inbox_busy')) AS inboxes,
      (SELECT count(*)::int FROM groups) AS groups,
      (SELECT count(*)::int FROM groups WHERE games>=3 AND days>=2) AS "returningGroups"
    FROM rounds) AS activity CROSS JOIN totals`,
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
