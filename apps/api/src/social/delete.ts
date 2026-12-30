import { eraseHighlight, eraseMatching, type MatchingState } from '@fimb/engine';
import type { PoolClient } from 'pg';
import { eraseRooms } from '../matching/rooms.ts';
import type { HighlightRow } from '../highlights/index.ts';
import {
  SocialError,
  authenticated,
  confirmScope,
  eraseGroup,
  random,
  type Clock,
  type Group,
} from './model.ts';

// Called inside one transaction. Lock the identity before group changes, but
// allow concurrent FK checks by moves until we hold their circle locks.
export async function deleteProfile(
  tx: PoolClient,
  digest: string,
  practice: boolean,
  clock: Clock,
) {
  const actor = authenticated(
    (
      await tx.query<{ id: string; practice: boolean }>(
        `SELECT p.id,p.practice FROM sessions s JOIN players p ON p.id=s.player
     WHERE s.digest=$1 FOR NO KEY UPDATE OF p`,
        [digest],
      )
    ).rows[0],
  );
  confirmScope(actor.practice, practice);
  const { id } = actor;
  if (!practice && (await tx.query('SELECT FROM identities WHERE player=$1', [id])).rowCount)
    throw new SocialError(403, 'Verify your linked sign-in to delete this account.');

  // Membership alone misses departed entries, old winners and titles. Legacy
  // verdicts with no remaining author have only a name, never an ID. Retire
  // those orphaned labels without guessing which profile used a nickname.
  const key = `%"${id}"%`;
  const affected = practice
    ? 'id IN (SELECT circle FROM memberships WHERE player=$1)'
    : `NOT state ? 'bots' AND (state::text LIKE $1 OR EXISTS (
       SELECT FROM jsonb_array_elements(state->'seats') seat
       WHERE seat ? 'last' AND NOT seat ? 'lastWinner'
       AND seat->'last'->>'winner' NOT IN ('Deleted player','Removed player')
       AND NOT EXISTS (SELECT FROM jsonb_array_elements(state->'players') p
         WHERE p->>'name'=seat->'last'->>'winner' AND seat->'lastAudience' ? (p->>'id'))
     ))`;
  const { rows: groups } = await tx.query<Group>(
    `SELECT id,title,mode,state AS circle,invite,expires FROM circles
     WHERE ${affected} ORDER BY id FOR UPDATE`,
    [practice ? id : key],
  );
  // Recovery rotates the bearer in-place. Recheck after waiting, taking the
  // session lock after the circle locks in the same order as highlight edits.
  authenticated(
    (
      await tx.query('SELECT player FROM sessions WHERE digest=$1 AND player=$2 FOR UPDATE', [
        digest,
        id,
      ])
    ).rows[0],
  );
  const now = clock();
  const empty: string[] = [];
  const changed = groups.filter((group) => {
    if (!eraseGroup(group, id, now)) return true;
    empty.push(group.id);
    return false;
  });
  if (changed.length)
    await tx.query(
      `UPDATE circles c SET state=g.circle,title=g.title,invite=g.invite,expires=g.expires
     FROM jsonb_to_recordset($1) AS g(id uuid,circle jsonb,title text,invite uuid,expires bigint)
     WHERE c.id=g.id`,
      [JSON.stringify(changed)],
    );
  if (empty.length)
    await tx.query(
      `WITH gone AS (DELETE FROM circles WHERE id=ANY($1::uuid[]))
     DELETE FROM highlights WHERE circle_id=ANY($1::uuid[])`,
      [empty],
    );

  if (!practice) {
    const { rows } = await tx.query<HighlightRow & { circle_id: string; round_id: string }>(
      `SELECT circle_id,round_id,verdict,feedback FROM highlights
       WHERE verdict::text LIKE $1 OR feedback::text LIKE $1
       ORDER BY circle_id,round_id FOR UPDATE`,
      [key],
    );
    if (rows.length) {
      const edits = rows.map((row) => ({
        ...row,
        keep: eraseHighlight(row.verdict, row.feedback, id),
      }));
      await tx.query(
        `WITH edits AS (
           SELECT * FROM jsonb_to_recordset($1) AS e(circle_id uuid,round_id uuid,verdict jsonb,feedback jsonb,keep boolean)
         ), removed AS (
           DELETE FROM highlights h USING edits e WHERE h.circle_id=e.circle_id AND h.round_id=e.round_id AND NOT e.keep
         )
         UPDATE highlights h SET verdict=e.verdict,feedback=e.feedback FROM edits e
         WHERE h.circle_id=e.circle_id AND h.round_id=e.round_id AND e.keep`,
        [JSON.stringify(edits)],
      );
    }
    await eraseRooms(tx, id, now);
    const {
      rows: [matching],
    } = await tx.query<{ state: MatchingState }>(
      'SELECT state FROM matching_pilot WHERE singleton FOR UPDATE',
    );
    if (JSON.stringify(matching.state).includes(id)) {
      eraseMatching(matching.state, id, random, now);
      await tx.query('UPDATE matching_pilot SET state=$1 WHERE singleton', [matching.state]);
    }
  }

  // Sessions (including recovery), memberships, relationships, preferences,
  // events/jobs, daily entries and wallet cascade. Keep the financial audit trail.
  await tx.query(
    `WITH receipts AS (DELETE FROM progression_receipts WHERE player_id=$1),
       weeks AS (DELETE FROM progression_weeks WHERE player_id=$1),
       runs AS (DELETE FROM progression_runs WHERE player_id=$1),
       scores AS (DELETE FROM progression_scores WHERE player_id=$1),
       profiles AS (DELETE FROM progression_profiles WHERE player_id=$1)
     DELETE FROM players WHERE id=$1::uuid`,
    [id],
  );
}
