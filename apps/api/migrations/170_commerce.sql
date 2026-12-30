-- Cosmetic slots belong to the viewer. Existing badge equipment is unchanged.
ALTER TABLE shop_wallet ADD COLUMN avatar text, ADD COLUMN card_back text;

-- Retry the same hosted checkout until it expires. Never retain a checkout URL.
CREATE TABLE billing_attempt (
  binding uuid NOT NULL REFERENCES billing_binding(binding) ON DELETE CASCADE,
  product text NOT NULL,
  digest text,
  nonce uuid NOT NULL DEFAULT gen_random_uuid(),
  started_at timestamptz NOT NULL DEFAULT now(),
  PRIMARY KEY (binding, product)
);
