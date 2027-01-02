-- Optional after 230 and before 240. Use psql autocommit to release the metadata lock
-- before the first batch. Later batches need only row locks on pending jobs.
DO $$
BEGIN
  IF NOT EXISTS (SELECT FROM pg_attribute WHERE attrelid='activity_outbox'::regclass
                 AND attname='event_player' AND NOT attisdropped) THEN
    LOCK TABLE activity_outbox IN ACCESS EXCLUSIVE MODE NOWAIT;
    ALTER TABLE activity_outbox ADD COLUMN event_player uuid;
  END IF;
END;
$$;

WITH batch AS (
  SELECT q.job_key, e.player
  FROM activity_outbox q JOIN activity_events e ON e.event_key=q.source
  WHERE q.channel='event' AND q.due IS NOT NULL AND q.event_player IS NULL
  LIMIT 5000 FOR UPDATE OF q SKIP LOCKED
)
UPDATE activity_outbox q SET event_player=batch.player
FROM batch WHERE q.job_key=batch.job_key;
