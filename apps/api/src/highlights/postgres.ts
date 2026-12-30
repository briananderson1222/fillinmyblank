import type { Pool, PoolClient } from 'pg';
import type { HighlightViewer, Verdict } from '@fimb/engine';
import type { GameEvent } from '../events.ts';
import {
  type HighlightRow,
  type HighlightStore,
  historyLimit,
  resolveHighlights,
} from './index.ts';

// Call once in the same transaction as the crown, under the existing circle
// lock. A duplicate insert must not evict another verdict.
export async function recordHighlight(tx: PoolClient, circleId: string, verdict: Verdict) {
  await tx.query('SELECT highlight_append($1, $2)', [circleId, verdict]);
}

export async function revokeHighlights(tx: PoolClient, circleId: string, playerId: string) {
  await tx.query('SELECT highlight_leave($1, $2)', [circleId, playerId]);
}

// authorize must resolve the session, current membership, blocks in both
// directions and current group consent on tx. Lock membership on edits.
// enqueue writes to the transactional outbox, never to a delivery service.
export function postgresHighlights(
  pool: Pool,
  authorize: (
    tx: PoolClient,
    token: string,
    circleId: string,
    edit: boolean,
  ) => Promise<HighlightViewer | undefined>,
  enqueue: (tx: PoolClient, event: GameEvent) => Promise<void>,
  clock = Date.now,
): HighlightStore {
  return async (token, circleId, selection) => {
    const tx = await pool.connect();
    try {
      const edit = selection && selection.action.kind !== 'preview';
      await tx.query(edit ? 'BEGIN' : 'BEGIN ISOLATION LEVEL REPEATABLE READ READ ONLY');
      const viewer = await authorize(tx, token, circleId, !!edit);
      if (!viewer) {
        await tx.query('ROLLBACK');
        return;
      }
      const { rows } = selection
        ? await tx.query<HighlightRow>(
            `SELECT verdict, feedback FROM highlights WHERE circle_id=$1 AND round_id=$2${edit ? ' FOR UPDATE' : ''}`,
            [circleId, selection.roundId],
          )
        : await tx.query<HighlightRow>(
            'SELECT verdict, feedback FROM highlights WHERE circle_id=$1 ORDER BY position DESC LIMIT $2',
            [circleId, historyLimit],
          );
      const result = resolveHighlights(circleId, viewer, rows, selection, clock());
      if (result?.feedback && selection) {
        await tx.query('UPDATE highlights SET feedback=$3 WHERE circle_id=$1 AND round_id=$2', [
          circleId,
          selection.roundId,
          result.feedback,
        ]);
        if (result.event) await enqueue(tx, result.event);
      }
      await tx.query('COMMIT');
      return result?.response;
    } catch (error) {
      await tx.query('ROLLBACK');
      throw error;
    } finally {
      tx.release();
    }
  };
}
