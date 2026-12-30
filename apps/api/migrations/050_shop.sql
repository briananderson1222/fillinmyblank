-- Social owns the player namespace. No reference to guest sessions or invitations.
CREATE TABLE shop_wallet (
  player_id uuid PRIMARY KEY,
  balance integer NOT NULL DEFAULT 0 CHECK (balance >= 0),
  equipped text
);

-- Each purchase row is also permanent inventory. Reward and item keys cannot collide.
CREATE TABLE shop_ledger (
  player_id uuid NOT NULL,
  kind text NOT NULL,
  source_id text NOT NULL CHECK (length(source_id) BETWEEN 1 AND 200),
  amount integer NOT NULL,
  recorded_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (player_id, kind, source_id),
  CHECK ((kind = 'award' AND amount > 0) OR (kind = 'purchase' AND amount < 0))
);

CREATE FUNCTION shop_immutable() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'Shop ledger is append-only';
END
$$;
CREATE TRIGGER shop_ledger_immutable BEFORE UPDATE OR DELETE OR TRUNCATE ON shop_ledger
  FOR EACH STATEMENT EXECUTE FUNCTION shop_immutable();

-- A renewal has its own transaction ID. A refund can arrive before its grant.
CREATE TABLE shop_receipt (
  provider text NOT NULL,
  transaction_id text NOT NULL,
  player_id uuid NOT NULL,
  product text NOT NULL,
  expires_at bigint,
  refunded boolean NOT NULL,
  PRIMARY KEY (provider, transaction_id)
);
CREATE INDEX shop_active_product ON shop_receipt (player_id, product, expires_at)
  WHERE NOT refunded;
