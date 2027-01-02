import { busyInbox, RuleError, type VisitSeat } from '@fimb/engine';
import type { Pool } from 'pg';
import { human } from '../social/model.ts';
import { activityBatch, type Observation } from './events.ts';

// Match the first home page. The ninth membership only signals more games.
// Unpack each snapshot once and leave cards, names and answer IDs in Postgres.
export async function recordVisit(pool: Pool, digest: string, now: number) {
  const limit = 8;
  const { rows } = await pool.query<{
    id: string;
    practice: boolean;
    member: boolean | null;
    bots: boolean;
    seats: VisitSeat[] | null;
  }>(
    `SELECT p.id,p.practice,g.players @> jsonb_build_array(jsonb_build_object('id',p.id)) AS member,
       g.bots IS NOT NULL AS bots, (
         SELECT json_agg(turn) FROM (
           SELECT seat->>'owner'=p.id::text AS mine,seat ? 'prompt' AS prompt,
             seat->'postedAt' AS "postedAt",seat->'ballotAt' AS "ballotAt",
             ARRAY(SELECT CASE
               WHEN entry ? 'answer' THEN '{"answer":true}'::json
               WHEN (entry->>'passed')::boolean THEN '{"passed":true}'::json
               WHEN entry->>'player'=p.id::text AND NOT entry ? 'departed' THEN '{"pending":true}'::json
               ELSE '{}'::json END FROM jsonb_array_elements(seat->'entries') entry) AS entries
           FROM jsonb_array_elements(g.seats) seat
         ) turn
       ) AS seats
     FROM sessions s JOIN players p ON p.id=s.player
     LEFT JOIN LATERAL (
       SELECT circle,row_number() OVER (ORDER BY circle) AS position FROM memberships
       WHERE player=p.id AND circle>'00000000-0000-0000-0000-000000000000'
       ORDER BY circle LIMIT $2+1
     ) m ON true LEFT JOIN circles c ON c.id=m.circle AND m.position<=$2
     LEFT JOIN LATERAL jsonb_to_record(c.state) AS g(players jsonb,seats jsonb,bots jsonb) ON true
     WHERE s.digest=$1`,
    [digest, limit],
  );
  const player = human(rows[0]);
  if (rows.some((row) => row.member === false)) throw new RuleError('Unknown player');
  const busy = rows.some(({ seats, bots }) => seats && busyInbox(seats, bots ? 0 : now));
  if (!busy && rows.length > limit) return;
  const id = `visit/${player.id}/${Math.floor(now / 900000)}`;
  const visit: Observation = {
    id,
    roundId: id,
    playerId: player.id,
    kind: busy ? 'inbox_busy' : 'inbox_empty',
    occurredAt: now,
    mode: 'friends',
    automated: false,
  };
  await pool.query('SELECT activity_append($1::jsonb)', [activityBatch([visit])]);
}
