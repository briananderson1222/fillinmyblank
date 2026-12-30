-- One replaceable discovery capability per player, never a public directory.
ALTER TABLE players ADD COLUMN friend_hash text, ADD COLUMN friend_until bigint;
CREATE UNIQUE INDEX players_friend_code ON players(friend_hash) WHERE friend_hash IS NOT NULL;

-- One pending invitation in each direction per accepted pair. Rotation,
-- revocation and deletion invalidate offers without a sweep or a second token.
ALTER TABLE friendships
  ADD COLUMN to_low uuid REFERENCES circles(invite) ON UPDATE SET NULL ON DELETE SET NULL,
  ADD COLUMN to_high uuid REFERENCES circles(invite) ON UPDATE SET NULL ON DELETE SET NULL,
  ADD CHECK (status='friends' OR (to_low IS NULL AND to_high IS NULL));
CREATE INDEX offers_low ON friendships(to_low) WHERE to_low IS NOT NULL;
CREATE INDEX offers_high ON friendships(to_high) WHERE to_high IS NOT NULL;
