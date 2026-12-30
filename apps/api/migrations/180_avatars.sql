-- Existing guests have no preference. Only the signed-in player sees this value.
ALTER TABLE players ADD COLUMN avatar text
  CHECK (avatar IS NULL OR (avatar IN ('sprout', 'miso', 'sunny', 'pipkin') AND NOT practice));
