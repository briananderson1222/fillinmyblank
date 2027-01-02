-- Keep turn facts and opted-in notices. Only rewardable facts need event jobs.
-- Existing jobs can finish through the usual claim and settlement path.
CREATE OR REPLACE FUNCTION activity_append(facts jsonb) RETURNS integer LANGUAGE sql AS $$
  WITH added AS (
    INSERT INTO activity_events AS old
      (event_key, round_key, player, circle, mode, kind, happened, digest_day, digest_generation)
    SELECT DISTINCT ON (event_key) event_key, round_key, player, circle, mode, kind, happened,
      CASE WHEN p.digest AND NOT p.muted AND kind IN ('won','reaction_received','daily_completed')
        THEN (to_timestamp(happened / 1000.0) AT TIME ZONE p.zone)::date + 1 END,
      coalesce(p.digest_epoch,0)
    FROM jsonb_to_recordset(facts) AS f(event_key text, round_key text, player uuid,
      circle uuid, mode text, kind text, happened bigint)
    LEFT JOIN activity_preferences p USING(player)
    ORDER BY event_key,happened
    ON CONFLICT (event_key) DO UPDATE SET happened=excluded.happened
      WHERE old.kind='turn_ready' AND old.happened>excluded.happened
    RETURNING *
  ), notices AS (
    SELECT a.event_key, a.player, a.circle, a.round_key, a.kind, n.*
    FROM added a JOIN activity_preferences p USING(player)
    CROSS JOIN LATERAL (VALUES
      ('turn',p.turn_epoch,happened,NULL::date,p.turns AND kind='turn_ready'),
      ('verdict',p.verdict_epoch,happened,NULL,p.verdicts AND kind IN ('verdict','won')),
      ('reminder',p.reminder_epoch,happened+7200000,NULL,p.reminders AND kind IN ('turn_ready','prompt_ready')),
      ('digest',p.digest_epoch,(extract(epoch FROM ((digest_day+TIME '09:00') AT TIME ZONE p.zone))*1000)::bigint,
       digest_day,digest_day IS NOT NULL)
    ) n(channel,epoch,due,day,enabled)
    WHERE NOT p.muted AND enabled
  ), jobs AS (
    INSERT INTO activity_outbox AS old (job_key, source, channel, epoch, due)
    SELECT DISTINCT ON (key) key, source, channel, epoch, due FROM (
      SELECT encode(sha256(convert_to(player::text || ':' || channel || ':' ||
        CASE WHEN channel='digest' THEN (day-DATE '1970-01-01')::text || ':' || epoch
          ELSE coalesce(circle::text,'daily') || ':' || round_key || ':' || kind END, 'UTF8')), 'hex') AS key,
        event_key AS source, channel, epoch, due FROM notices
      UNION ALL
      SELECT 'event:' || event_key, event_key, 'event', 0, happened
      FROM added WHERE kind IN ('answered','judged','won','reaction_received','daily_completed')
    ) proposed ORDER BY key,due,source
    ON CONFLICT (job_key) DO UPDATE SET due=excluded.due
      WHERE old.source=excluded.source AND old.lease=0 AND old.due>excluded.due
  )
  SELECT count(*)::integer FROM added;
$$;
