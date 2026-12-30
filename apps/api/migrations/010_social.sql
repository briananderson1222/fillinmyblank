-- Convert 001 in place. Preserve bearer digests and the original circle for /inbox.
ALTER TABLE circles
  ADD COLUMN id uuid NOT NULL DEFAULT gen_random_uuid(),
  ADD COLUMN title text NOT NULL DEFAULT 'Friends',
  ADD COLUMN mode text NOT NULL DEFAULT 'friends' CHECK (mode IN ('friends','quick','party')),
  ADD COLUMN expires bigint;
UPDATE circles SET expires = floor(extract(epoch FROM now()) * 1000) + 604800000
  WHERE NOT state ? 'bots';

CREATE TABLE players (
  id uuid PRIMARY KEY,
  name text NOT NULL,
  practice boolean NOT NULL DEFAULT false,
  requests boolean NOT NULL DEFAULT true
);
INSERT INTO players (id, name, practice)
SELECT s.player, p->>'name', c.state ? 'bots'
FROM sessions s JOIN circles c USING (invite)
CROSS JOIN LATERAL jsonb_array_elements(c.state->'players') p
WHERE (p->>'id')::uuid = s.player;

ALTER TABLE sessions ADD COLUMN home uuid, ADD COLUMN recovery text UNIQUE;
UPDATE sessions s SET home = c.id FROM circles c WHERE c.invite = s.invite;
ALTER TABLE sessions DROP COLUMN invite,
  ADD FOREIGN KEY (player) REFERENCES players(id) ON DELETE CASCADE;
ALTER TABLE circles DROP CONSTRAINT circles_pkey, ADD PRIMARY KEY (id), ADD UNIQUE (invite);
ALTER TABLE circles ALTER COLUMN invite DROP NOT NULL;
UPDATE circles SET invite = NULL WHERE state ? 'bots';
ALTER TABLE sessions ADD FOREIGN KEY (home) REFERENCES circles(id) ON DELETE SET NULL;
CREATE INDEX sessions_home ON sessions(home);

CREATE TABLE memberships (
  player uuid REFERENCES players(id) ON DELETE CASCADE,
  circle uuid REFERENCES circles(id) ON DELETE CASCADE,
  PRIMARY KEY (player, circle)
);
CREATE INDEX memberships_circle ON memberships(circle);
INSERT INTO memberships SELECT player, home FROM sessions;

-- A single row per unordered pair serializes requests and reciprocal blocks.
CREATE TABLE friendships (
  low_id uuid REFERENCES players(id) ON DELETE CASCADE,
  high_id uuid REFERENCES players(id) ON DELETE CASCADE,
  actor uuid NOT NULL CHECK (actor IN (low_id, high_id)),
  status text NOT NULL CHECK (status IN ('pending','friends','blocked','mutual')),
  CHECK (low_id < high_id),
  PRIMARY KEY (low_id, high_id)
);
CREATE INDEX friendships_reverse ON friendships(high_id, low_id);
