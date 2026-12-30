-- One opaque store account token per player and sandbox scope. Never expose a social ID.
CREATE TABLE billing_binding (
  binding uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  player_id uuid NOT NULL REFERENCES players(id) ON DELETE CASCADE,
  scope text NOT NULL,
  UNIQUE (player_id, scope)
);

-- Provider lookup handles are encrypted by the Node process. No signed payloads.
CREATE TABLE billing_reference (
  binding uuid NOT NULL REFERENCES billing_binding(binding) ON DELETE CASCADE,
  digest text NOT NULL CHECK (length(digest) = 64),
  sealed bytea NOT NULL,
  PRIMARY KEY (binding, digest)
);
