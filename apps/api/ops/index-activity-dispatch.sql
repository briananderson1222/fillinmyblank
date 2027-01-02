-- Optional after the preparation batches and before migration 240. Run once
-- in autocommit. Do not skip a name collision, which may be an invalid build.
CREATE INDEX CONCURRENTLY activity_player_dispatch ON activity_outbox (event_player, due, job_key)
  WHERE due IS NOT NULL AND channel='event';
