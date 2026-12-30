-- One active bearer and one optional sign-in method per profile.
CREATE TABLE identities (
  player uuid PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE,
  provider text NOT NULL CHECK (provider IN ('apple','google')),
  subject text NOT NULL,
  UNIQUE (provider, subject)
);

-- Only the initiating app holds the verifier. Only the returning browser
-- gets the random key that opens the short-lived authorization code.
CREATE TABLE identity_attempts (
  state text PRIMARY KEY,
  proof text NOT NULL,
  nonce text NOT NULL,
  provider text NOT NULL CHECK (provider IN ('apple','google')),
  platform text NOT NULL CHECK (platform IN ('ios','android','web')),
  intent text NOT NULL CHECK (intent IN ('signIn','create','link','disconnect','erase')),
  player uuid REFERENCES players(id) ON DELETE CASCADE,
  bearer text,
  expires bigint NOT NULL,
  sealed bytea,
  CHECK ((player IS NULL) = (intent IN ('signIn','create'))),
  CHECK ((player IS NULL) = (bearer IS NULL))
);
CREATE INDEX identity_expiry ON identity_attempts(expires);
CREATE INDEX identity_player ON identity_attempts(player);
