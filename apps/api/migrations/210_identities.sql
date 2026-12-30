-- Each sign-in belongs to one player. Keep UNIQUE (provider, subject).
ALTER TABLE identities DROP CONSTRAINT identities_pkey,
  ADD PRIMARY KEY (player, provider);

-- Existing linked profiles have exactly one method. Require a new proof
-- before an older session can add another method.
ALTER TABLE sessions ADD COLUMN provider text,
  ADD COLUMN verified_until bigint,
  ADD FOREIGN KEY (player, provider) REFERENCES identities(player, provider)
    DEFERRABLE INITIALLY DEFERRED;
UPDATE sessions s SET provider=i.provider FROM identities i WHERE i.player=s.player;

ALTER TABLE identity_attempts DROP CONSTRAINT identity_attempts_intent_check,
  ADD CHECK (intent IN ('signIn','create','link','verify','disconnect','erase'));

-- Optional gaming profiles never participate in authentication or recovery.
CREATE TABLE game_identities (
  player uuid REFERENCES players(id) ON DELETE CASCADE,
  provider text CHECK (provider IN ('playGames','gameCenter')),
  subject text NOT NULL,
  PRIMARY KEY (player, provider),
  UNIQUE (provider, subject)
);

-- Short-lived replay protection survives unlink and account deletion.
CREATE TABLE game_proofs (
  digest text PRIMARY KEY,
  expires bigint NOT NULL
);
CREATE INDEX game_proofs_expiry ON game_proofs(expires);
