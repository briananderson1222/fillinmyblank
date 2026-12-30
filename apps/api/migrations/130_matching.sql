-- Lock one small bucket in slot order. Never move a live ticket to fill a gap.
CREATE TABLE matching_queue (
  bucket smallint NOT NULL CHECK (bucket BETWEEN 0 AND 31),
  slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 23),
  player uuid UNIQUE REFERENCES players,
  expires bigint,
  ticket jsonb,
  PRIMARY KEY(bucket,slot),
  CHECK ((player IS NULL AND expires IS NULL AND ticket IS NULL)
      OR (player IS NOT NULL AND expires IS NOT NULL AND ticket IS NOT NULL
          AND player=(ticket->'circle'->'players'->0->>'id')::uuid))
);
INSERT INTO matching_queue(bucket,slot)
SELECT b,s FROM generate_series(0,31) b CROSS JOIN generate_series(0,23) s;
CREATE INDEX matching_free ON matching_queue(bucket,slot) WHERE player IS NULL;
CREATE INDEX matching_deadline ON matching_queue(expires) WHERE player IS NOT NULL;
CREATE UNIQUE INDEX matching_game ON matching_queue((ticket->>'id')) WHERE ticket IS NOT NULL;

CREATE TABLE matching_parties (
  id uuid PRIMARY KEY,
  code text UNIQUE NOT NULL,
  expires bigint NOT NULL,
  party jsonb NOT NULL
);
CREATE INDEX matching_members ON matching_parties USING gin((party->'refs'));
CREATE INDEX matching_party_expiry ON matching_parties(expires,id);

CREATE TABLE matching_bots (
  player uuid PRIMARY KEY REFERENCES players ON DELETE CASCADE,
  career jsonb NOT NULL
);

-- One counter per category, even for unsuccessful code guesses.
CREATE TABLE matching_limits (
  player uuid REFERENCES players ON DELETE CASCADE,
  category text CHECK (category IN ('admit','guess','move')),
  bucket bigint NOT NULL,
  attempts integer NOT NULL,
  PRIMARY KEY(player,category)
);

-- Anonymous blocks use the same relationship and safety checks as friends.
-- Never disclose a stranger's stable identifier via the contacts list.
ALTER TABLE friendships ADD COLUMN anonymous_block uuid CHECK(anonymous_block IN (low_id,high_id)),
  ADD COLUMN block_ref uuid;
CREATE UNIQUE INDEX matching_block_ref ON friendships(block_ref) WHERE anonymous_block IS NOT NULL;
CREATE INDEX matching_private_blocks ON friendships(anonymous_block,block_ref) WHERE anonymous_block IS NOT NULL;

ALTER TABLE safety_reports DROP CONSTRAINT safety_reports_check,
  DROP CONSTRAINT safety_reports_kind_check, DROP CONSTRAINT safety_reports_reason_check,
  ADD CHECK (kind IN ('member','title','profile','match')),
  ADD CHECK (reason IN ('name','harassment','spam','unsafe') OR (kind='match' AND reason='cheating')),
  ADD CHECK ((kind IN ('profile','match')) = (circle IS NULL));

-- A reviewer may withdraw a profile's eligibility without exposing identity
-- in a case listing or granting the API any moderation write access.
CREATE TABLE matching_exclusions (
  player uuid PRIMARY KEY REFERENCES players ON DELETE CASCADE
);
ALTER TABLE safety_reviews DROP CONSTRAINT safety_reviews_decision_check,
  ADD CHECK (decision IN ('dismiss','remove','reset-profile','reset-title','exclude-match'));
