-- One small, invite-only cohort. Admission, deals and safety changes commit together.
CREATE TABLE matching_pilot (
  singleton boolean PRIMARY KEY DEFAULT true CHECK (singleton),
  state jsonb NOT NULL CHECK (jsonb_array_length(state->'quick') <= 32
                          AND jsonb_array_length(state->'parties') <= 32)
);
INSERT INTO matching_pilot (state)
VALUES ('{"quick":[],"parties":[],"blocks":[],"reports":[]}');
