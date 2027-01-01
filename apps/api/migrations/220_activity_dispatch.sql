-- Keep the owner only while an event can be claimed (including future leases).
-- Leave settled history and notification jobs untouched during the upgrade.
ALTER TABLE activity_outbox ADD COLUMN event_player uuid;
UPDATE activity_outbox q SET event_player=e.player
FROM activity_events e
WHERE q.source=e.event_key AND q.channel='event' AND q.due IS NOT NULL;

-- The source event owns the player. Derive it on enqueue or manual replay,
-- and reuse it across lease changes and retries. The runtime can only update
-- happened on an existing event.
CREATE FUNCTION activity_dispatch_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  IF NEW.channel <> 'event' OR NEW.due IS NULL THEN
    NEW.event_player := NULL;
  ELSIF TG_OP = 'INSERT' OR OLD.source <> NEW.source OR OLD.event_player IS NULL THEN
    SELECT player INTO STRICT NEW.event_player FROM activity_events WHERE event_key=NEW.source;
  ELSE
    NEW.event_player := OLD.event_player;
  END IF;
  RETURN NEW;
END;
$$;
CREATE TRIGGER activity_dispatch_owner
  BEFORE INSERT OR UPDATE OF source, channel, due, event_player ON activity_outbox
  FOR EACH ROW WHEN (NEW.channel='event' OR NEW.event_player IS NOT NULL)
  EXECUTE FUNCTION activity_dispatch_owner();

CREATE INDEX activity_player_dispatch ON activity_outbox (event_player, due, job_key)
  WHERE due IS NOT NULL AND channel='event';
