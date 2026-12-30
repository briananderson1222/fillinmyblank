-- Only aggregate vote counts survive. A player row records participation
-- without recording which other answer they voted for.
CREATE TABLE daily_rounds (
  id uuid PRIMARY KEY,
  start_ms bigint NOT NULL UNIQUE,
  state jsonb NOT NULL
);
CREATE TABLE daily_entries (
  round_id uuid NOT NULL REFERENCES daily_rounds(id) ON DELETE CASCADE,
  player_id uuid NOT NULL,
  card_id uuid NOT NULL,
  voted boolean NOT NULL DEFAULT false,
  PRIMARY KEY (round_id, player_id)
);
