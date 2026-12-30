-- Preserve legacy rows from standalone pilots without a social identity.
-- NOT VALID still enforces new writes and cascades for existing players.
ALTER TABLE daily_entries ADD CONSTRAINT daily_player
  FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE NOT VALID;
CREATE INDEX daily_player_entries ON daily_entries(player_id);
ALTER TABLE activity_preferences ADD CONSTRAINT preferences_player
  FOREIGN KEY (player) REFERENCES players(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE activity_events ADD CONSTRAINT activity_player
  FOREIGN KEY (player) REFERENCES players(id) ON DELETE CASCADE NOT VALID;
ALTER TABLE shop_wallet ADD CONSTRAINT wallet_player
  FOREIGN KEY (player_id) REFERENCES players(id) ON DELETE CASCADE NOT VALID;

-- Progression uses text identifiers. Its consumer checks the player under lock.
CREATE INDEX progression_player_scores ON progression_scores(player_id);
