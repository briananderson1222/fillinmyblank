import type { MatchingCommand } from '@fimb/contracts';
import { type MatchingState, RuleError } from '@fimb/engine';
import type { PoolClient } from 'pg';
import { bucket, limited, quotas } from '../safety/model.ts';
import { shared, splitGroups } from '../safety/postgres.ts';

// Count before BEGIN. Invalid guesses and stale admissions must consume quota
// even when the game transaction rolls back. Never throttle an exit or block.
export async function throttle(
  tx: PoolClient,
  actor: string,
  command: MatchingCommand,
  now: number,
) {
  if (
    command.kind === 'block' ||
    command.kind === 'moreBlocks' ||
    command.kind === 'leave' ||
    command.kind === 'unblock'
  )
    return;
  const category =
    command.kind === 'report'
      ? 'reports'
      : command.kind === 'joinParty'
        ? 'guess'
        : command.kind === 'move' || command.kind === 'rematch'
          ? 'move'
          : 'admit';
  const limit = { reports: quotas.reports, guess: 12, move: 240, admit: 24 }[category];
  const table = category === 'reports' ? 'safety_limits' : 'matching_limits';
  const result = await tx.query(
    `INSERT INTO ${table} AS l(player,category,bucket,attempts)
    VALUES ($1,$2,$3,1) ON CONFLICT(player,category) DO UPDATE SET bucket=$3,
    attempts=CASE WHEN l.bucket=$3 THEN l.attempts+1 ELSE 1 END
    WHERE l.bucket<>$3 OR l.attempts<$4 RETURNING 1`,
    [actor, category, bucket(now), limit],
  );
  if (!result.rowCount) limited();
}

export type Exclusion = { a: string; b: string | null };

// Use the same checks for a statement snapshot and a locked roster.
export function exclusionQuery(ids: '$1' | 'ARRAY(SELECT player FROM tickets)') {
  return `
    SELECT low_id::text AS a,high_id::text AS b FROM friendships
    WHERE low_id=ANY(${ids}::uuid[]) AND high_id=ANY(${ids}::uuid[]) AND status IN ('blocked','mutual')
    UNION ALL
    SELECT item->>'from',item->>'to' FROM matching_pilot,
      LATERAL jsonb_array_elements(state->'blocks') item
    WHERE item->>'from'=ANY(${ids}::text[]) AND item->>'to'=ANY(${ids}::text[])
    UNION ALL
    SELECT DISTINCT i.player::text,NULL FROM identities i WHERE i.player=ANY(${ids}::uuid[])
      AND NOT EXISTS (SELECT FROM matching_exclusions x WHERE x.player=i.player)`;
}

export async function exclusions(tx: PoolClient, ids: string[]) {
  const { rows } = await tx.query<Exclusion>(exclusionQuery('$1'), [ids]);
  return resolveExclusions(ids, rows);
}

export function resolveExclusions(ids: string[], rows: Exclusion[]) {
  // A ticket can outlive its owner's account link. Recheck the whole roster
  // under the room locks before the engine can fill a waiting blank.
  const eligible = new Set<string>();
  // Group search revisits the same pairs. Index both directions once per turn
  // so each check can use the player IDs directly.
  const pairs = new Map<string, Set<string>>();
  function add(a: string, b: string) {
    const peers = pairs.get(a);
    if (peers) peers.add(b);
    else pairs.set(a, new Set([b]));
  }
  for (const { a, b } of rows) {
    if (b === null) eligible.add(a);
    else {
      add(a, b);
      add(b, a);
    }
  }
  return {
    invited: ids.filter((id) => eligible.has(id)),
    blocked: (a: string, b: string) => pairs.get(a)?.has(b) ?? false,
  };
}

const unavailable = () => new RuleError('Game unavailable. Refresh your games.');

// Resolve a block's endpoints before locking either player, then verify the
// opaque reference again in the engine under the actual room locks.
export async function lockPlayers(tx: PoolClient, actor: string, command?: MatchingCommand) {
  let target: string | undefined;
  if (command?.kind === 'block') {
    const { rows } = await tx.query<{ id: string }>(
      `
      SELECT member.key AS id FROM (
        SELECT party AS room FROM matching_parties WHERE id=$1
        UNION ALL SELECT ticket FROM matching_queue WHERE ticket IS NOT NULL AND ticket->>'id'=$1::text
      ) r CROSS JOIN LATERAL jsonb_each_text(room->'refs') member
      WHERE room->'refs' ? $2 AND member.value=$3`,
      [command.circleId, actor, command.member],
    );
    target = rows[0]?.id;
    if (!target) throw unavailable();
  }
  const ids = target ? [actor, target] : [actor];
  const locked = await tx.query(
    'SELECT id FROM players WHERE id=ANY($1::uuid[]) AND NOT practice ORDER BY id FOR NO KEY UPDATE',
    [ids],
  );
  if (locked.rowCount !== ids.length) throw unavailable();
  return target ? { target, groups: await shared(tx, actor, target) } : undefined;
}

export async function safety(
  tx: PoolClient,
  state: MatchingState,
  actor: string,
  block: Awaited<ReturnType<typeof lockPlayers>>,
  now: number,
) {
  const report = state.reports[0];
  if (report) {
    await tx.query(
      `INSERT INTO safety_reports(reporter,subject,kind,reason,evidence,filed)
      VALUES($1,$2,'match',$3,$4,$5) ON CONFLICT DO NOTHING`,
      [actor, report.to, report.reason, report.circleId, now],
    );
  }
  if (block) {
    const { target, groups } = block;
    if (state.blocks[0]?.to !== target) throw unavailable();
    await splitGroups(tx, groups, actor, target, now);
    await tx.query(
      `INSERT INTO friendships(low_id,high_id,actor,status,anonymous_block,block_ref)
      VALUES($1,$2,$3,'blocked',$3,gen_random_uuid())
      ON CONFLICT(low_id,high_id) DO UPDATE SET actor=$3,status='blocked',
        to_low=NULL,to_high=NULL,anonymous_block=$3,block_ref=excluded.block_ref
      WHERE friendships.status IN ('pending','friends')`,
      [...[actor, target].sort(), actor],
    );
  }
}

export async function privateBlocks(tx: PoolClient, actor: string, command?: MatchingCommand) {
  if (command?.kind === 'unblock') {
    const result = await tx.query(
      `WITH mutual AS (
        UPDATE friendships SET status='blocked',actor=CASE WHEN low_id=$1 THEN high_id ELSE low_id END,
          anonymous_block=NULL,block_ref=NULL
        WHERE anonymous_block=$1 AND block_ref=$2 AND status='mutual' RETURNING 1
      ), single AS (
        DELETE FROM friendships WHERE anonymous_block=$1 AND block_ref=$2 AND status='blocked' RETURNING 1
      ) SELECT FROM mutual UNION ALL SELECT FROM single`,
      [actor, command.block],
    );
    if (!result.rowCount) throw unavailable();
  }
  const { rows } = await tx.query<{ block_ref: string }>(
    `SELECT block_ref FROM friendships
    WHERE anonymous_block=$1 AND block_ref>$2 ORDER BY block_ref LIMIT 5`,
    [
      actor,
      command?.kind === 'moreBlocks' ? command.after : '00000000-0000-0000-0000-000000000000',
    ],
  );
  return rows.map((x) => x.block_ref);
}
