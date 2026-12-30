import type { PoolClient } from 'pg';
import { authenticated, missing, type Group } from '../social/model.ts';
import { memberTarget, type Moderation, separate, type Report } from './model.ts';

export async function fileReport(tx: PoolClient, report: Report) {
  const { reporter, subject, circle, kind, reason, evidence, filed } = report;
  await tx.query(
    `INSERT INTO safety_reports(reporter,subject,circle,kind,reason,evidence,filed)
    VALUES ($1,$2,$3,$4,$5,$6,$7) ON CONFLICT DO NOTHING`,
    [reporter, subject, circle, kind, reason, evidence, filed],
  );
}

export async function recheck(tx: PoolClient, digest: string, player: string) {
  authenticated(
    (
      await tx.query('SELECT player FROM sessions WHERE digest=$1 AND player=$2 FOR SHARE', [
        digest,
        player,
      ])
    ).rows[0],
  );
}

// Both player locks precede circle locks, all in stable ID order. Joins take
// the joining player's lock and the same circle lock before checking blocks.
export async function shared(tx: PoolClient, actor: string, other: string, only?: string) {
  return (
    await tx.query<Group>(
      `SELECT c.id,c.title,c.mode,c.state AS circle,c.invite,c.expires FROM memberships a
    JOIN memberships b ON b.circle=a.circle JOIN circles c ON c.id=a.circle
    WHERE a.player=$1 AND b.player=$2 AND c.mode='friends' AND ($3::uuid IS NULL OR c.id=$3)
    ORDER BY c.id FOR UPDATE OF c`,
      [actor, other, only],
    )
  ).rows;
}

export function confirmSeat(groups: Group[], actor: string, command: Moderation, target: string) {
  const group = groups.find((g) => g.id === command.circleId);
  if (
    !group?.circle.players.some((p) => p.id === actor) ||
    memberTarget({ ...group, player: actor }, command).id !== target
  )
    return missing();
  return group;
}

export async function splitGroups(
  tx: PoolClient,
  groups: Group[],
  actor: string,
  other: string,
  now: number,
) {
  const edits = groups.map((group) => {
    const revoke = group.circle.players[0].id === actor;
    const player = revoke ? other : actor;
    separate(group, player, revoke, now);
    return { ...group, player };
  });
  if (edits.length) await saveDepartures(tx, edits);
}

export async function ban(tx: PoolClient, group: Group, player: string, now: number) {
  separate(group, player, true, now);
  await tx.query(
    'INSERT INTO safety_removals(circle,player) VALUES ($1,$2) ON CONFLICT DO NOTHING',
    [group.id, player],
  );
  await saveDepartures(tx, [{ ...group, player }]);
}

// One batch, even for players who share several groups. Repair legacy
// sessions.home in a subsequent statement so it sees every departure.
async function saveDepartures(tx: PoolClient, edits: (Group & { player: string })[]) {
  await tx.query(
    `WITH edits AS (
    SELECT * FROM jsonb_to_recordset($1) AS e(id uuid,player uuid,circle jsonb,title text,invite uuid,expires bigint)
  ), updated AS (
    UPDATE circles c SET state=e.circle,title=e.title,invite=e.invite,expires=e.expires
    FROM edits e WHERE c.id=e.id
  )
  DELETE FROM memberships m USING edits e WHERE m.player=e.player AND m.circle=e.id
  RETURNING highlight_leave(m.circle,m.player)`,
    [JSON.stringify(edits)],
  );
  await tx.query(
    `UPDATE sessions s SET home=(SELECT circle FROM memberships WHERE player=s.player ORDER BY circle LIMIT 1)
    WHERE s.player=ANY($1::uuid[]) AND s.home=ANY($2::uuid[]) AND NOT EXISTS
      (SELECT FROM memberships WHERE player=s.player AND circle=s.home)`,
    [edits.map((e) => e.player), edits.map((e) => e.id)],
  );
}
