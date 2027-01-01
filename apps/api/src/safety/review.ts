import { pathToFileURL } from 'node:url';
import { identifier } from '@fimb/contracts';
import type { Pool, PoolClient } from 'pg';
import { authorize, operatorPool } from './operator.ts';
import { gate, lifetime, metrics } from './gate.ts';
import type { Group } from '../social/model.ts';
import type { Report } from './model.ts';
import { ban, shared, splitGroups } from './postgres.ts';

const staffReference = /^[0-9a-f]{24}$/;
const pending = 'NOT EXISTS (SELECT FROM safety_reviews v WHERE v.report=r.id)';
const decisions = ['dismiss', 'reset-profile', 'reset-title', 'remove', 'exclude-match'];
const stale = () => new Error('Unavailable, already reviewed or no longer applicable.');

async function act(tx: PoolClient, id: string, decision: string, now: number) {
  // The report is immutable. Claim with a unique insert after the change.
  // A race with erasure or another reviewer rolls the whole transaction back.
  const {
    rows: [report],
  } = await tx.query<
    Pick<Report, 'subject' | 'circle' | 'evidence'> & { kind: Report['kind'] | 'match' }
  >(
    `SELECT subject,circle,kind,CASE WHEN kind IN ('profile','title','member') THEN evidence END AS evidence
     FROM safety_reports r WHERE r.id=$1 AND ${pending} AND filed > $2 AND filed <= $3`,
    [id, now - lifetime, now],
  );
  if (!report) throw stale();
  const { subject, circle, kind, evidence } = report;
  if (decision === 'exclude-match') {
    // Only migration 130 supplies both the table and matching audit decision.
    if (
      kind !== 'match' ||
      !(
        await tx.query(
          'INSERT INTO matching_exclusions(player) VALUES ($1) ON CONFLICT DO NOTHING',
          [subject],
        )
      ).rowCount
    )
      throw stale();
  }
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
    await ban(tx, group, subject, now);
  }
  await tx.query('INSERT INTO safety_reviews(report,decision) VALUES ($1,$2)', [id, decision]);
  return { decision };
}

// Run with old writers stopped before accepting traffic on an upgraded pilot.
async function reconcile(tx: PoolClient, now: number) {
  const { rows } = await tx.query<{
    actor: string;
    other: string;
  }>(`SELECT actor,CASE WHEN actor=low_id THEN high_id ELSE low_id END AS other
    FROM friendships f WHERE status IN ('blocked','mutual') AND EXISTS (
    SELECT FROM memberships a JOIN memberships b USING(circle) JOIN circles c ON a.circle=c.id
    WHERE a.player=f.low_id AND b.player=f.high_id AND c.mode='friends') ORDER BY low_id,high_id LIMIT 20`);
  for (const { actor, other } of rows) {
    await splitGroups(tx, await shared(tx, actor, other), actor, other, now);
  }
  return { pairs: rows.length };
}

async function inspect(tx: PoolClient, id: string, now: number, appeal: boolean) {
  // Only this case's label leaves the DB. Multiple filings from the same
  // account count once, and dismissed or expired reports contribute nothing.
  const { rows } = await tx.query(
    `SELECT r.id,r.kind,r.reason,r.filed,
      CASE WHEN r.kind IN ('profile','member','title') THEN r.evidence END AS evidence,
      context.reporters,context.remedies
    FROM safety_reports r CROSS JOIN LATERAL (
      SELECT count(DISTINCT h.reporter)::int AS reporters,
             count(v.report)::int AS remedies
      FROM safety_reports h LEFT JOIN safety_reviews v ON v.report=h.id
      WHERE h.subject=r.subject AND h.filed > $2 AND h.filed <= $3
        AND v.decision IS DISTINCT FROM 'dismiss'
    ) context
    WHERE r.id=$1 AND r.filed > $2 AND r.filed <= $3 AND
      CASE WHEN $4 THEN EXISTS (SELECT FROM safety_reviews a WHERE a.report=r.id
        AND a.reviewer<>session_user AND a.decision<>'dismiss') ELSE ${pending} END`,
    [id, now - lifetime, now, appeal],
  );
  for (const row of rows) {
    // A legacy label may contain terminal controls or bidi overrides.
    if (row.evidence !== null) row.evidence = row.evidence.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '�');
  }
  return rows;
}

// The portal shows only a domain-separated, truncated digest. Resolve it
// after authorization, against retained reports, in the caller's transaction.
// Rows can disappear between statements. Commands still recheck their target.
async function resolveCase(tx: PoolClient, ref: string, now: number) {
  const { rows } = await tx.query<{ id: string }>(
    `SELECT id FROM safety_reports WHERE filed > $2 AND filed <= $3
       AND left(encode(sha256(convert_to('safety:'||id::text,'UTF8')),'hex'),24)=$1
       LIMIT 2`,
    [ref, now - lifetime, now],
  );
  if (rows.length !== 1) throw stale();
  return rows[0].id;
}

async function execute(
  tx: PoolClient,
  command: string,
  input: string | undefined,
  checks?: string,
) {
  const now = await authorize(tx, command);
  if (command === 'gate') return gate(await metrics(tx, now), now, checks);
  if (command === 'preview' || command === 'prune') {
    const cutoff = now - lifetime;
    if (command === 'preview')
      return (
        await tx.query(
          `SELECT count(*)::int AS expired, count(*) FILTER (WHERE ${pending})::int AS unresolved
       FROM safety_reports r WHERE filed <= $1`,
          [cutoff],
        )
      ).rows[0];
    return (
      await tx.query(
        `WITH removed AS (
        DELETE FROM safety_reports WHERE id IN
          (SELECT id FROM safety_reports WHERE filed <= $1 ORDER BY filed,id LIMIT 500)
        RETURNING id
      ) SELECT count(*)::int AS deleted, count(*) FILTER (WHERE ${pending})::int AS unresolved
        FROM removed r`,
        [cutoff],
      )
    ).rows[0];
  }
  if (command === 'reconcile') return reconcile(tx, now);
  const key = input && staffReference.test(input) ? await resolveCase(tx, input, now) : input;
  if (command === 'list' || command === 'urgent') {
    return (
      await tx.query(
        `SELECT id,kind,reason,filed FROM safety_reports r WHERE ${pending}
        AND ($1::uuid IS NULL OR (filed,id) > (SELECT filed,id FROM safety_reports WHERE id=$1))
        AND (NOT $2 OR reason='unsafe') ORDER BY filed,id LIMIT 25`,
        [key, command === 'urgent'],
      )
    ).rows;
  }
  if (!key) throw stale();
  if (command === 'show' || command === 'appeal') {
    const rows = await inspect(tx, key, now, command === 'appeal');
    if (input !== key) for (const row of rows) row.id = input;
    return rows;
  }
  if (command === 'receipt')
    return (
      await tx.query(
        'SELECT decision,decided,reviewer=session_user AS mine FROM safety_reviews WHERE report=$1',
        [key],
      )
    ).rows;
  if (!decisions.includes(command)) throw stale();
  return act(tx, key, command, now);
}

function parse(args: string[]) {
  const [command, key] = args;
  const single = ['gate', 'preview', 'prune', 'reconcile'].includes(command);
  const page = ['list', 'urgent'].includes(command);
  const write = decisions.includes(command) || command === 'prune' || command === 'reconcile';
  const length = args.length - Number(write);
  if (write && args.at(-1) !== '--apply') throw stale();
  if (length === 1 && (single || page)) return { command, write };
  if (length !== 2 || !(page || ['show', 'appeal', 'receipt', ...decisions].includes(command)))
    throw stale();
  return { command, write, key: staffReference.test(key) ? key : identifier.parse(key) };
}

export async function review(pool: Pool, args: string[], checks?: string) {
  const { command, key, write } = parse(args);
  const tx = await pool.connect();
  try {
    await tx.query(write ? 'BEGIN' : 'BEGIN READ ONLY');
    const result = await execute(tx, command, key, checks);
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
  let pool: Pool | undefined;
  try {
    if (
      ['show', 'appeal', ...decisions].includes(process.argv[2]) &&
      !(process.stdin.isTTY && process.stdout.isTTY)
    )
      throw new Error('Private terminal required');
    pool = operatorPool(process.env);
    const result = await review(pool, process.argv.slice(2), process.env.SAFETY_CHECKS);
    console.log(JSON.stringify(result));
    if (result.ready === false) process.exitCode = 2;
  } catch {
    console.error('Review failed. Check private configuration, grants, syntax and case status.');
    process.exitCode = 1;
  } finally {
    await pool?.end();
  }
}
