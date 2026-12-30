-- Private cosmetics and the last recap the player explicitly dismissed.
-- Keep them separate from totals so outbox delivery never overwrites either.
ALTER TABLE progression_profiles
  ADD COLUMN featured text,
  ADD COLUMN seen jsonb;

-- Friend standings only count scored rounds, never anonymous Daily entries.
CREATE INDEX progression_friend_rounds ON progression_scores(player_id, season)
  INCLUDE (score) WHERE scope <> '';
