import type { ContactReport, GroupSafety } from '@fimb/contracts';
import { removeMember } from '@fimb/engine';
import {
  blocked,
  missing,
  SocialError,
  type Actor,
  type Group,
  type Membership,
  type Relation,
} from '../social/model.ts';

export const quotas = {
  reports: 10,
  requests: 20,
  names: 10,
  groups: 24,
  invites: 12,
  removals: 12,
};
export type Category = keyof typeof quotas;
export const bucket = (now: number) => Math.floor(now / 3600000);
export function limited(): never {
  throw new SocialError(429, 'Too many tries. Try again in an hour.');
}
export type Safety = ContactReport | (GroupSafety & { circleId: string });
export type Moderation = Extract<Safety, { action: 'block' | 'remove' }>;
export type Report = {
  reporter: string;
  subject: string;
  circle: string | null;
  kind: 'member' | 'profile' | 'title';
  reason: ContactReport['reason'];
  evidence: string;
  filed: number;
};

export function contactCase(
  reporter: string,
  target: Actor | undefined,
  pair: Relation | undefined,
  reason: Report['reason'],
  filed: number,
): Report {
  if (!pair || blocked(pair) || !target || target.practice || target.id === reporter)
    return missing();
  return {
    reporter,
    subject: target.id,
    circle: null,
    kind: 'profile',
    reason,
    evidence: target.name,
    filed,
  };
}

// Reuse the public judging seat as a short-lived reference. An answer ID
// or a stale seat must never resolve to a player.
export function memberTarget(row: Membership, command: Extract<GroupSafety, { seat: string }>) {
  const { player: reporter, circle } = row;
  if (row.mode !== 'friends' || circle.bots) return missing();
  const subject = circle.seats.find((s) => s.id === command.seat)?.owner;
  const member = circle.players.find((p) => p.id === subject);
  if (!member || member.id === reporter) return missing();
  if (command.action === 'remove' && circle.players[0].id !== reporter)
    throw new SocialError(403, 'Only the group host can do that.');
  return member;
}

export function groupCase(
  row: Membership,
  command: Extract<GroupSafety, { action: 'report' | 'reportTitle' }>,
  filed: number,
): Report {
  const { player: reporter, circle, id } = row;
  if (row.mode !== 'friends' || circle.bots) return missing();
  if (command.action === 'reportTitle') {
    const subject = circle.titleAuthor ?? circle.players[0].id;
    if (subject === reporter || row.title === 'Friends') return missing();
    return {
      reporter,
      subject,
      circle: id,
      kind: 'title',
      reason: 'name',
      evidence: row.title,
      filed,
    };
  }
  const member = memberTarget(row, command);
  return {
    reporter,
    subject: member.id,
    circle: id,
    kind: 'member',
    reason: command.reason,
    evidence: member.name,
    filed,
  };
}

export function separate(group: Group, player: string, revoke: boolean, now: number) {
  if ((group.circle.titleAuthor ?? group.circle.players[0]?.id) === player) {
    group.title = 'Friends';
    delete group.circle.titleAuthor;
  }
  if (revoke) {
    group.invite = null;
    group.expires = null;
  }
  removeMember(group.circle, player, now);
}
