import { inbox, type Circle } from '@fimb/engine';
import type { Pool } from 'pg';
import type { ActivityViewer } from './router.ts';
import { activityCheck } from './worker.ts';

// Migration 010. Existing games can outlive a block, but reminders and
// activity from a circle with either direction blocked stay private.
const visible = `NOT EXISTS (
  SELECT FROM memberships peer JOIN friendships f
    ON f.low_id=least(m.player,peer.player) AND f.high_id=greatest(m.player,peer.player)
  WHERE peer.circle=m.circle AND f.status IN ('blocked','mutual')
)`;

const visibleCircles = `ARRAY(
  SELECT m.circle FROM memberships m WHERE m.player=p.id AND ${visible}
  ORDER BY m.circle LIMIT 64
)`;

export function socialViewer(db: Pool, hash: (token: string) => Promise<string>) {
  return async (request: Request) => {
    const auth = request.headers.get('Authorization');
    if (!auth?.startsWith('Bearer ') || !auth.slice(7)) return;
    // Only the feed needs circle access. Device and preference requests are player-scoped.
    const feed = request.method === 'GET' || request.method === 'HEAD';
    const result = await db.query<ActivityViewer>(
      `SELECT p.id AS "playerId", ${feed ? visibleCircles : "'{}'::uuid[]"} AS "circleIds"
       FROM sessions s JOIN players p ON p.id=s.player
       WHERE s.digest=$1 AND NOT p.practice`,
      [await hash(auth.slice(7))],
    );
    return result.rows[0];
  };
}

// Match against the engine's current projection, including passed, expired
// and superseded hands. No raw game state leaves this adapter.
export function socialCheck(db: Pool, clock = Date.now) {
  return activityCheck(async (targets) => {
    const { rows } = await db.query<{
      player: string;
      circle: string | null;
      state: Circle | null;
    }>(
      `WITH targets AS (
         SELECT DISTINCT player,circle FROM jsonb_to_recordset($1::jsonb) AS t(player uuid,circle uuid)
       )
       SELECT t.player,t.circle,c.state
       FROM targets t JOIN players p ON p.id=t.player AND NOT p.practice
       LEFT JOIN memberships m ON m.player=t.player AND m.circle=t.circle
       LEFT JOIN circles c ON c.id=m.circle
       WHERE t.circle IS NULL OR (c.id IS NOT NULL AND ${visible})`,
      [JSON.stringify(targets)],
    );
    const now = clock();
    return rows
      .filter((r) => !r.state?.bots)
      .map(({ player, circle, state }) => ({
        player,
        circle,
        pendingRounds: state
          ? inbox(state, player, '', now)
              .seats.filter(
                (s) =>
                  s.turn.kind === 'judge' ||
                  s.turn.kind === 'answer' ||
                  (s.turn.kind === 'choose' && state.players.length >= 3),
              )
              .map((s) => (s.turn.kind === 'choose' ? 'prompt/' + s.id : s.id))
          : [],
      }));
  });
}
