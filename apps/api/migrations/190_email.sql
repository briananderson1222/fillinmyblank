-- Email subjects and codes are keyed digests. Never store an address or code.
ALTER TABLE identities DROP CONSTRAINT identities_provider_check,
  ADD CHECK (provider IN ('apple','google','email'));
ALTER TABLE identity_attempts DROP CONSTRAINT identity_attempts_provider_check,
  ADD CHECK (provider IN ('apple','google','email')),
  ADD COLUMN email_subject text,
  ADD COLUMN guesses smallint,
  ADD CHECK (CASE WHEN provider='email' THEN
    email_subject IS NOT NULL AND sealed IS NOT NULL AND guesses IS NOT NULL AND guesses BETWEEN 0 AND 5
    ELSE email_subject IS NULL AND guesses IS NULL END);
CREATE UNIQUE INDEX identity_email_pending ON identity_attempts(email_subject)
  WHERE email_subject IS NOT NULL;

-- One global budget and one short-lived, separately keyed bucket per recipient.
CREATE TABLE identity_email_limits (
  scope text PRIMARY KEY,
  expires bigint NOT NULL,
  sent bigint NOT NULL,
  attempts integer NOT NULL
);
CREATE INDEX identity_email_expiry ON identity_email_limits(expires);
