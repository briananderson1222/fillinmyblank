import { rating } from '@fimb/contracts';
import type { Hono } from 'hono';
import type { Pool } from 'pg';

// Anonymous counts can include repeat submissions. Bound writes per process,
// independently of ingress protection. Never tie a rating to a game session.
export function ratings(app: Hono, pool: Pool, clock: () => number) {
  let minute = -1;
  let remaining = 0;
  app.post('/v1/feedback', async (c) => {
    const req = c.req;
    if (
      req.header('authorization') !== undefined ||
      req.header('cookie') !== undefined ||
      new URL(req.url).search ||
      req.header('content-type') !== 'application/json'
    )
      return c.body(null, 400);
    const data = rating.safeParse(await req.json().catch(() => null));
    if (!data.success) return c.body(null, 400);
    const now = clock();
    const window = Math.floor(now / 60000);
    if (minute !== window) {
      minute = window;
      remaining = 30;
    }
    if (!remaining) return c.body(null, 429);
    remaining--;
    const { platform, topic, score } = data.data;
    const result = await pool.query(
      `INSERT INTO feedback_totals AS counts (slot, day, platform, topic, score, responses)
       VALUES (($1::date - DATE '1970-01-01') % 29, $1, $2, $3, $4, 1)
       ON CONFLICT (slot, platform, topic, score) DO UPDATE
       SET day = excluded.day, responses = CASE WHEN counts.day = excluded.day
          THEN counts.responses + 1 ELSE 1 END
       WHERE counts.day <= excluded.day`,
      [new Date(now).toISOString().slice(0, 10), platform, topic, score],
    );
    return c.body(null, result.rowCount === 1 ? 204 : 503);
  });
}
