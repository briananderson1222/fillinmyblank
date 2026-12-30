-- Stable social circle IDs, never invitation codes. The move already locks
-- the circle. Keep eight verdicts and their bounded feedback.
CREATE TABLE highlights (
  circle_id uuid NOT NULL,
  round_id uuid NOT NULL,
  position bigint GENERATED ALWAYS AS IDENTITY,
  verdict jsonb NOT NULL,
  feedback jsonb NOT NULL DEFAULT '{"reactions":[],"favorites":[]}',
  PRIMARY KEY (circle_id, round_id),
  CHECK (jsonb_array_length(feedback->'reactions') <= 8),
  CHECK (jsonb_array_length(feedback->'favorites') <= 8)
);
CREATE INDEX highlights_recent ON highlights(circle_id, position DESC);

-- Use in the locked move UPDATE's RETURNING clause. The CTE sees the old
-- snapshot, so keep seven existing rounds when adding a new one.
CREATE FUNCTION highlight_append(target uuid, result jsonb)
RETURNS void LANGUAGE sql STRICT AS $$
  WITH added AS (
    INSERT INTO highlights (circle_id, round_id, verdict)
    VALUES (target, (result->>'roundId')::uuid, result)
    ON CONFLICT DO NOTHING RETURNING circle_id
  )
  DELETE FROM highlights WHERE circle_id = target AND EXISTS (SELECT FROM added)
    AND round_id IN (SELECT round_id FROM highlights WHERE circle_id = target
                     ORDER BY position DESC OFFSET 7);
$$;

-- Leave is permanent for the purposes of existing rounds, even on rejoin.
CREATE FUNCTION highlight_leave(target uuid, actor uuid)
RETURNS void LANGUAGE sql STRICT AS $$
  UPDATE highlights
    SET verdict = jsonb_set(verdict, '{audience}', (verdict->'audience') - actor::text)
    WHERE circle_id = target AND verdict->'audience' ? actor::text;
$$;
