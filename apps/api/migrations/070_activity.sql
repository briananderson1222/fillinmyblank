CREATE TABLE activity_preferences (
  player uuid PRIMARY KEY,
  revision integer NOT NULL,
  reminders boolean NOT NULL,
  digest boolean NOT NULL,
  muted boolean NOT NULL,
  zone text NOT NULL,
  quiet_start smallint NOT NULL CHECK (quiet_start BETWEEN 0 AND 23),
  quiet_end smallint NOT NULL CHECK (quiet_end BETWEEN 0 AND 23),
  reminder_epoch integer NOT NULL DEFAULT 0,
  digest_epoch integer NOT NULL DEFAULT 0
);

CREATE TABLE activity_events (
  event_key text PRIMARY KEY,
  round_key text NOT NULL,
  player uuid NOT NULL,
  circle uuid,
  mode text NOT NULL CHECK (mode IN ('friends','party','quick','daily')),
  kind text NOT NULL CHECK (kind IN ('answered','judged','won','reaction_received',
    'daily_completed','turn_ready','posted','missed','inbox_empty','inbox_busy')),
  happened bigint NOT NULL CHECK (happened >= 0),
  digest_day date,
  CHECK (circle IS NOT NULL OR mode = 'daily' OR kind IN ('inbox_empty','inbox_busy'))
);
CREATE INDEX activity_player_recent ON activity_events (player, happened DESC, event_key DESC);
CREATE INDEX activity_digest ON activity_events (player, digest_day, happened DESC, event_key DESC)
  WHERE digest_day IS NOT NULL;
CREATE INDEX activity_retention ON activity_events (happened);

CREATE TABLE activity_outbox (
  job_key text PRIMARY KEY,
  source text NOT NULL REFERENCES activity_events(event_key) ON DELETE CASCADE,
  channel text NOT NULL CHECK (channel IN ('reminder','digest','event')),
  epoch integer NOT NULL,
  due bigint,
  attempts smallint NOT NULL DEFAULT 0,
  failed boolean NOT NULL DEFAULT false,
  lease integer NOT NULL DEFAULT 0
);
CREATE INDEX activity_source ON activity_outbox (source);
CREATE INDEX activity_due ON activity_outbox (due, job_key) WHERE due IS NOT NULL AND channel <> 'event';
CREATE INDEX activity_dispatch ON activity_outbox (due, job_key) WHERE due IS NOT NULL AND channel = 'event';

-- One bounded call per mutation, including all beneficiaries. No network I/O.
CREATE FUNCTION activity_append(facts jsonb) RETURNS integer LANGUAGE sql AS $$
  WITH added AS (
    INSERT INTO activity_events (event_key, round_key, player, circle, mode, kind, happened, digest_day)
    SELECT event_key, round_key, player, circle, mode, kind, happened,
      CASE WHEN p.digest AND NOT p.muted AND kind IN ('won','reaction_received','daily_completed')
        THEN (to_timestamp(happened / 1000.0) AT TIME ZONE p.zone)::date + 1 END
    FROM jsonb_to_recordset(facts) AS f(event_key text, round_key text, player uuid,
      circle uuid, mode text, kind text, happened bigint)
    LEFT JOIN activity_preferences p USING(player)
    ON CONFLICT DO NOTHING RETURNING *
  ), opted AS (
    SELECT a.*, p.zone, p.reminder_epoch, p.digest_epoch
    FROM added a JOIN activity_preferences p USING(player)
    WHERE NOT p.muted AND ((p.reminders AND a.kind = 'turn_ready')
      OR a.digest_day IS NOT NULL)
  ), jobs AS (
    INSERT INTO activity_outbox (job_key, source, channel, epoch, due)
    SELECT encode(sha256(convert_to(player::text || ':' ||
        CASE WHEN kind = 'turn_ready' THEN 'r:' || coalesce(circle::text,'daily') || ':' || round_key
          ELSE 'd:' || (digest_day - DATE '1970-01-01')::text END, 'UTF8')), 'hex'),
      event_key, CASE WHEN kind = 'turn_ready' THEN 'reminder' ELSE 'digest' END,
      CASE WHEN kind = 'turn_ready' THEN reminder_epoch ELSE digest_epoch END,
      CASE WHEN kind = 'turn_ready' THEN happened + 7200000
        ELSE (extract(epoch FROM ((digest_day + TIME '09:00') AT TIME ZONE zone)) * 1000)::bigint END
    FROM opted
    UNION ALL
    SELECT 'event:' || event_key, event_key, 'event', 0, happened
    FROM added WHERE kind IN ('answered','judged','won','reaction_received','daily_completed','turn_ready')
    ON CONFLICT DO NOTHING
  )
  SELECT count(*)::integer FROM added;
$$;
