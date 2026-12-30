import { pathToFileURL } from 'node:url';
import { identifier } from '@fimb/contracts';
import type { Pool, PoolClient } from 'pg';
import { connect } from '../pool.ts';
import type { Group } from '../social/model.ts';
import type { Report } from './model.ts';
import { ban, shared, splitGroups } from './postgres.ts';

const pending = 'NOT EXISTS (SELECT FROM safety_reviews v WHERE v.report=r.id)';
const decisions = ['dismiss', 'reset-profile', 'reset-title', 'remove'];
const stale = () => new Error('Unavailable, already reviewed or no longer applicable.');

async function act(tx: PoolClient, id: string, decision: string) {
  // The report is immutable. Claim with a unique insert after the change.
  // A race with erasure or another reviewer rolls the whole transaction back.
  const {
    rows: [report],
  } = await tx.query<Pick<Report, 'subject' | 'circle' | 'kind' | 'evidence'>>(
    `SELECT subject,circle,kind,evidence FROM safety_reports r WHERE r.id=$1 AND ${pending}`,
    [id],
  );
  if (!report) throw stale();
  const { subject, circle, kind, evidence } = report;
  if (decision === 'reset-profile') {
    if (
      kind !== 'profile' ||
      !(
        await tx.query(
          "UPDATE players SET name='Player' WHERE id=$1 AND name=$2 AND NOT practice",
          [subject, evidence],
        )
      ).rowCount
    )
      throw stale();
  }
  if (decision === 'reset-title') {
    if (
      kind !== 'title' ||
      !(
        await tx.query(
          `UPDATE circles SET title='Friends',invite=NULL,expires=NULL,state=state-'titleAuthor'
      WHERE id=$1 AND mode='friends' AND title=$2 AND coalesce(state->>'titleAuthor',state->'players'->0->>'id')=$3`,
          [circle, evidence, subject],
        )
      ).rowCount
    )
      throw stale();
  }
  if (decision === 'remove') {
    if (kind !== 'member') throw stale();
    await tx.query('SELECT id FROM players WHERE id=$1 FOR NO KEY UPDATE', [subject]);
    const {
      rows: [group],
    } = await tx.query<Group>(
      `SELECT id,title,mode,state AS circle,invite,expires FROM circles
      WHERE id=$1 AND mode='friends' AND NOT state ? 'bots' FOR UPDATE`,
      [circle],
    );
    if (
      !group ||
      group.circle.players.length < 2 ||
      !group.circle.players.some((p) => p.id === subject && p.name === evidence)
    )
      throw stale();
    await ban(tx, group, subject, Date.now());
  }
  await tx.query('INSERT INTO safety_reviews(report,decision) VALUES ($1,$2)', [id, decision]);
  return { decision };
}

// Run with old writers stopped before accepting traffic on an upgraded pilot.
async function reconcile(tx: PoolClient) {
  const { rows } = await tx.query<{
    actor: string;
    other: string;
  }>(`SELECT actor,CASE WHEN actor=low_id THEN high_id ELSE low_id END AS other
    FROM friendships f WHERE status IN ('blocked','mutual') AND EXISTS (
    SELECT FROM memberships a JOIN memberships b USING(circle) JOIN circles c ON a.circle=c.id
    WHERE a.player=f.low_id AND b.player=f.high_id AND c.mode='friends') ORDER BY low_id,high_id LIMIT 20`);
  for (const { actor, other } of rows) {
    await splitGroups(tx, await shared(tx, actor, other), actor, other, Date.now());
  }
  return { pairs: rows.length };
}

export async function review(pool: Pool, args: string[]) {
  const [command, key] = args;
  if (args.length === 1 && command === 'list')
    return (
      await pool.query(
        `SELECT id,kind,reason,filed FROM safety_reports r WHERE ${pending} ORDER BY filed,id LIMIT 25`,
      )
    ).rows;
  if (args.length === 1 && command === 'prune')
    return {
      deleted: (
        await pool.query(
          `DELETE FROM safety_reports WHERE id IN
      (SELECT id FROM safety_reports WHERE filed < $1 ORDER BY filed,id LIMIT 500)`,
          [Date.now() - 30 * 86400000],
        )
      ).rowCount,
    };
  const legacy = command === 'reconcile' && args.length === 1;
  if (
    !legacy &&
    (args.length !== 2 ||
      !identifier.safeParse(key).success ||
      !(decisions.includes(command) || command === 'show'))
  )
    throw stale();
  if (command === 'show')
    return (
      await pool.query(
        `SELECT id,kind,reason,filed,evidence FROM safety_reports r WHERE id=$1 AND ${pending}`,
        [key],
      )
    ).rows;
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    const result = legacy ? await reconcile(tx) : await act(tx, key, command);
    await tx.query('COMMIT');
    return result;
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally {
    tx.release();
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL)
    throw new Error('Set DATABASE_URL for an individual reviewer login.');
  const pool = connect(process.env.DATABASE_URL, 1);
  try {
    console.log(JSON.stringify(await review(pool, process.argv.slice(2))));
  } catch {
    console.error('Review failed. Check the command, privileges and pending cases.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
