import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import type { GameEvent } from '../events.ts';

// Non-reward facts. Only verdict and prompt_ready are visible to their beneficiary.
export type Observation = Omit<GameEvent, 'kind'> & {
  kind: 'verdict' | 'prompt_ready' | 'posted' | 'missed' | 'inbox_empty' | 'inbox_busy';
};

export function activityKey(id: string) {
  return createHash('sha256').update(id).digest('hex');
}

// Bind as jsonb in UPDATE ... RETURNING activity_append($n::jsonb).
// Never serialize the caller's full object or use the legacy invite for circleId.
export function activityBatch(events: readonly (GameEvent | Observation)[]) {
  if (events.length > 64) throw new RangeError('Activity batch too large');
  return JSON.stringify(
    events
      .filter((e) => e.automated === false && e.mode !== 'practice')
      .map((e) => ({
        event_key: activityKey(e.id),
        round_key: activityKey(e.roundId),
        player: e.playerId,
        circle: e.mode === 'daily' ? undefined : e.circleId,
        mode: e.mode,
        kind: e.kind,
        happened: e.occurredAt,
      })),
  );
}

// Use only with the authoritative transaction's client. For the hot move path
// inline the function in RETURNING to avoid an additional round trip.
export async function appendActivity(tx: PoolClient, events: readonly (GameEvent | Observation)[]) {
  const result = await tx.query<{ count: number }>('SELECT activity_append($1::jsonb) AS count', [
    activityBatch(events),
  ]);
  return result.rows[0].count;
}

// Compatible with Social's RecordEvents hook and Daily's single-fact hook.
export async function recordActivity(tx: PoolClient, facts: GameEvent | GameEvent[]) {
  await appendActivity(tx, Array.isArray(facts) ? facts : [facts]);
}
