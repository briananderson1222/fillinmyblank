-- Acquire the backfill source first so a concurrent schema change cannot
-- leave us waiting for it while blocking outbox writers.
LOCK TABLE activity_events IN ACCESS SHARE MODE NOWAIT;

-- Block writers and locking reads, but let plain SELECTs continue after
-- preparation. Only an unprepared table needs the stronger metadata lock.
LOCK TABLE activity_outbox IN EXCLUSIVE MODE NOWAIT;
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='activity_outbox'::regclass
                 AND attname='event_player' AND NOT attisdropped) THEN
    LOCK TABLE activity_outbox IN ACCESS EXCLUSIVE MODE NOWAIT;
    ALTER TABLE activity_outbox ADD COLUMN event_player uuid;
  END IF;
END;
$$;

-- A concurrent build can leave an invalid index behind. Verify a prebuilt
-- index against PostgreSQL 17's canonical definition before trusting it.
DO $$
DECLARE
  target regnamespace := (SELECT relnamespace FROM pg_class WHERE oid='activity_outbox'::regclass);
  staged regclass := to_regclass(format('%s.activity_player_dispatch',target));
BEGIN
  IF staged IS NOT NULL AND NOT EXISTS (
    SELECT FROM pg_index WHERE indexrelid=staged AND indrelid='activity_outbox'::regclass
      AND indisvalid AND indisready AND indislive
      AND pg_get_indexdef(indexrelid)=format(
        'CREATE INDEX activity_player_dispatch ON %s.activity_outbox USING btree (event_player, due, job_key) WHERE ((due IS NOT NULL) AND (channel = ''event''::text))',target)
  ) THEN
    RAISE EXCEPTION 'Invalid or unexpected activity_player_dispatch in schema %. Inspect before retrying migration 240.',target;
  END IF;

  -- Reject bad staging before rewriting any rows. Keep reconciliation and
  -- the fallback build in one statement so statement_timeout covers both.
  UPDATE activity_outbox q SET event_player=e.player
  FROM activity_events e
  WHERE q.source=e.event_key AND q.channel='event' AND q.due IS NOT NULL
    AND q.event_player IS DISTINCT FROM e.player;
  UPDATE activity_outbox SET event_player=NULL
  WHERE event_player IS NOT NULL AND (channel<>'event' OR due IS NULL);

  IF staged IS NULL THEN
    CREATE INDEX activity_player_dispatch ON activity_outbox (event_player, due, job_key)
      WHERE due IS NOT NULL AND channel='event';
  END IF;
END;
$$;

-- The normal writer passes the owner from the inserted fact. Resolve
-- missing owners on direct insert and replay. Clear them on settlement.
CREATE FUNCTION activity_dispatch_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel <> 'event' OR NEW.due IS NULL THEN
    NEW.event_player := NULL;
  ELSE
    SELECT player INTO STRICT NEW.event_player FROM activity_events WHERE event_key=NEW.source;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER activity_dispatch_insert
  BEFORE INSERT ON activity_outbox FOR EACH ROW
  WHEN (NEW.channel='event' AND NEW.due IS NOT NULL AND NEW.event_player IS NULL)
  EXECUTE FUNCTION activity_dispatch_owner();
CREATE TRIGGER activity_dispatch_update
  BEFORE UPDATE OF source, channel, due, event_player ON activity_outbox FOR EACH ROW
  WHEN (NEW.source<>OLD.source OR NEW.channel<>OLD.channel
    OR NEW.event_player IS DISTINCT FROM OLD.event_player
    OR (NEW.channel='event' AND (NEW.due IS NULL)<>(OLD.due IS NULL)))
  EXECUTE FUNCTION activity_dispatch_owner();

-- Same enqueue policy as 230, carrying the authoritative player through added.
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
    INSERT INTO activity_outbox AS old (job_key, source, channel, epoch, due, event_player)
    SELECT DISTINCT ON (key) key, source, channel, epoch, due, event_player FROM (
      SELECT encode(sha256(convert_to(player::text || ':' || channel || ':' ||
        CASE WHEN channel='digest' THEN (day-DATE '1970-01-01')::text || ':' || epoch
          ELSE coalesce(circle::text,'daily') || ':' || round_key || ':' || kind END, 'UTF8')), 'hex') AS key,
        event_key AS source, channel, epoch, due, NULL::uuid AS event_player FROM notices
      UNION ALL
      SELECT 'event:' || event_key, event_key, 'event', 0, happened, player
      FROM added WHERE kind IN ('answered','judged','won','reaction_received','daily_completed')
    ) proposed ORDER BY key,due,source
    ON CONFLICT (job_key) DO UPDATE SET due=excluded.due
      WHERE old.source=excluded.source AND old.lease=0 AND old.due>excluded.due
  )
  SELECT count(*)::integer FROM added;
$$;
