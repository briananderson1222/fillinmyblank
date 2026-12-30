CREATE TABLE circles (
  invite uuid PRIMARY KEY,
  state jsonb NOT NULL CHECK (state->>'version' = '1')
);
CREATE TABLE sessions (
  digest text PRIMARY KEY,
  player uuid UNIQUE NOT NULL,
  invite uuid NOT NULL REFERENCES circles(invite) ON DELETE CASCADE
);
CREATE INDEX sessions_invite ON sessions(invite);
