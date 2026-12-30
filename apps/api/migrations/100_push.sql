-- A guest has one session and one explicitly authorized native device.
CREATE TABLE push_devices (
  player uuid PRIMARY KEY REFERENCES sessions(player) ON DELETE CASCADE,
  registration uuid NOT NULL UNIQUE,
  project uuid NOT NULL,
  app text NOT NULL,
  platform text NOT NULL CHECK (platform IN ('ios','android')),
  fingerprint text NOT NULL UNIQUE,
  encrypted bytea NOT NULL,
  consented bigint NOT NULL
);

-- Reserve before contacting Expo. An interrupted send has an unknown outcome
-- and must not be repeated. A ticket is never evidence of receipt.
CREATE TABLE push_deliveries (
  job_key text PRIMARY KEY REFERENCES activity_outbox(job_key) ON DELETE CASCADE,
  player uuid NOT NULL REFERENCES push_devices(player) ON DELETE CASCADE,
  registration uuid NOT NULL,
  sent bigint NOT NULL,
  status text NOT NULL CHECK (status IN ('unknown','pending','accepted','failed','expired')),
  ticket text,
  due bigint,
  checks smallint NOT NULL DEFAULT 0,
  CHECK ((status = 'pending') = (ticket IS NOT NULL)),
  CHECK ((status = 'pending') = (due IS NOT NULL))
);
CREATE INDEX push_player ON push_deliveries (player);
CREATE INDEX push_receipts ON push_deliveries (due, job_key) WHERE due IS NOT NULL;

CREATE FUNCTION push_revoke() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  DELETE FROM push_devices WHERE player=OLD.player;
  RETURN NULL;
END;
$$;
CREATE TRIGGER push_session_revoked AFTER UPDATE OF digest ON sessions
  FOR EACH ROW WHEN (NEW.digest IS DISTINCT FROM OLD.digest) EXECUTE FUNCTION push_revoke();
CREATE TRIGGER push_unsubscribed AFTER UPDATE ON activity_preferences
  FOR EACH ROW WHEN (NOT NEW.reminders AND NOT NEW.digest) EXECUTE FUNCTION push_revoke();
