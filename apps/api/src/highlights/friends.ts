import type { HighlightViewer } from '@fimb/engine';
import type { PoolClient } from 'pg';

// Adapter for social migration 010. Friends are real memberships. Matchmaking
// supplies its own roster and automation flags. Leave sharing off until the
// group has an explicit consent policy at capture AND read time.
export function friendsAccess(hash: (token: string) => Promise<string>) {
  return async (
    tx: PoolClient,
    token: string,
    circle: string,
    edit: boolean,
  ): Promise<HighlightViewer | undefined> => {
    const { rows } = await tx.query<{ actor: string; id: string; name: string }>(
      `SELECT s.player AS actor, m.player AS id, seat->>'name' AS name
       FROM sessions s
       JOIN memberships own ON own.player=s.player AND own.circle=$2
       JOIN circles c ON c.id=own.circle AND c.mode='friends'
       CROSS JOIN LATERAL jsonb_array_elements(c.state->'players') seat
       JOIN memberships m ON m.circle=c.id AND m.player=(seat->>'id')::uuid
       JOIN players p ON p.id=m.player AND NOT p.practice
       WHERE s.digest=$1 AND NOT (c.state ? 'bots') AND NOT EXISTS (
         SELECT FROM friendships f
         WHERE f.low_id=LEAST(s.player,m.player) AND f.high_id=GREATEST(s.player,m.player)
           AND f.status IN ('blocked','mutual')
       )
       LIMIT 8${edit ? ' FOR SHARE OF c, own, s' : ''}`,
      [await hash(token), circle],
    );
    const actor = rows[0]?.actor;
    if (!actor || !rows.some((r) => r.id === actor)) return;
    return {
      playerId: actor,
      visible: new Map(rows.map(({ id, name }) => [id, { name, automated: false }])),
    };
  };
}
