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

// A verdict or digest can share a target with a turn or reminder. Only fetch
// the snapshot if at least one job needs the engine's live hand projection.
export function socialCheck(db: Pool, clock = Date.now) {
  return activityCheck(async (targets) => {
    const { rows } = await db.query<{
      player: string;
      circle: string | null;
      state: Circle | null;
    }>(
      `WITH targets AS (
         SELECT player,circle,bool_or("needsHand") AS needs_hand
         FROM jsonb_to_recordset($1::jsonb) AS t(player uuid,circle uuid,"needsHand" boolean)
         GROUP BY player,circle
       )
       SELECT t.player,t.circle,CASE WHEN t.needs_hand THEN c.state END AS state
       FROM targets t JOIN players p ON p.id=t.player AND NOT p.practice
       LEFT JOIN memberships m ON m.player=t.player AND m.circle=t.circle
       LEFT JOIN circles c ON c.id=m.circle
       WHERE t.circle IS NULL OR (
         c.id IS NOT NULL AND (t.needs_hand OR NOT (c.state ? 'bots')) AND ${visible}
       )`,
      [JSON.stringify(targets)],
    );
    const now = clock();
    // SQL checks for bots only when the snapshot is omitted, avoiding a
    // second read of the same JSONB value for turns and reminders.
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
