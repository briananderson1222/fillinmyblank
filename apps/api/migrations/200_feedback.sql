-- At most 29 UTC slots per combination. No individual response records.
CREATE TABLE feedback_totals (
  slot smallint NOT NULL CHECK (slot BETWEEN 0 AND 28),
  day date NOT NULL CHECK (slot = (day - DATE '1970-01-01') % 29),
  platform text NOT NULL CHECK (platform IN ('ios','android','web')),
  topic text NOT NULL CHECK (topic IN ('cards','onboarding','matching','daily','payments','stability','accessibility','other')),
  score smallint NOT NULL CHECK (score BETWEEN 1 AND 5),
  responses integer NOT NULL CHECK (responses > 0),
  PRIMARY KEY (slot, platform, topic, score)
);
