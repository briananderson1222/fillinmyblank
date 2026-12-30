-- Private projections of authoritative events. IDs are stable across sessions.
CREATE TABLE progression_receipts (
  event_id text PRIMARY KEY,
  player_id text NOT NULL,
  kind text NOT NULL,
  round_id text NOT NULL,
  coins jsonb NOT NULL,
  UNIQUE (player_id, kind, round_id)
);

CREATE TABLE progression_profiles (
  player_id text PRIMARY KEY,
  totals jsonb NOT NULL
);

-- At most seven daily counters per row, including for delayed deliveries.
CREATE TABLE progression_weeks (
  player_id text NOT NULL,
  week_start integer NOT NULL,
  days jsonb NOT NULL,
  PRIMARY KEY (player_id, week_start)
);

CREATE TABLE progression_runs (
  player_id text NOT NULL,
  first_day integer NOT NULL,
  last_day integer NOT NULL,
  days integer NOT NULL CHECK (days BETWEEN 1 AND last_day - first_day + 1),
  PRIMARY KEY (player_id, first_day)
);

-- The empty scope holds the anonymous season. Named boards are circle-local.
CREATE TABLE progression_scores (
  season text NOT NULL,
  scope text NOT NULL,
  player_id text COLLATE "C" NOT NULL,
  score integer NOT NULL CHECK (score > 0),
  PRIMARY KEY (season, scope, player_id)
);
CREATE INDEX progression_top ON progression_scores (season, scope, score DESC, player_id);
