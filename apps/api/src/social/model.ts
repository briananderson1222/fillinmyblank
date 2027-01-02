import type {
  Contact,
  Contacts,
  FriendEdit,
  GameMode,
  GroupInfo,
  HomeFeed,
  Page,
  Profile,
} from '@fimb/contracts';
import {
  empty,
  erasePlayer,
  inbox,
  applyJoin,
  prepareJoin,
  leave,
  RuleError,
  safeLabel,
  startPractice,
  type Circle,
  type Random,
} from '@fimb/engine';

export class SocialError extends Error {
  readonly status: 400 | 401 | 403 | 404 | 429;
  constructor(status: 400 | 401 | 403 | 404 | 429, message: string) {
    super(message);
    this.status = status;
  }
}
export function checkLabel(value: string) {
  if (!safeLabel(value)) throw new SocialError(400, 'Try a different nickname or group name.');
}
export function missing(): never {
  throw new SocialError(404, 'Couldn’t find that invite or code. Double-check it and try again.');
}
export function authenticated<T>(row: T | undefined): T {
  if (!row) throw new SocialError(401, 'Session not found');
  return row;
}
export function human<T extends { practice: boolean }>(row: T | undefined): T {
  const actor = authenticated(row);
  if (actor.practice) throw new SocialError(403, 'Practice is solo');
  return actor;
}

export const random: Random = {
  id: () => crypto.randomUUID(),
  index: (max) => Math.floor(Math.random() * max),
};
export type Actor = Profile & { practice: boolean };
export type Group = {
  looks?: Record<string, import('@fimb/contracts').TableStyle>;
  id: string;
  title: string;
  mode: GameMode;
  circle: Circle;
  invite: string | null;
  expires: number | null;
};
export type Membership = Group & { player: string };
export type Entry = {
  session: string;
  guest?: { name: string; practice?: true; botCount?: number };
  invite?: string;
  offer?: string;
  friends?: string[];
  title?: string;
  name?: string;
};
export type GroupAction =
  'showStyle' | 'hideStyle' | 'allowLines' | 'hideLines' | 'read' | 'rotate' | 'revoke' | 'leave';
export type Clock = () => number;
// Builds before the picker promise Pip and Dot and send no count.
export const legacyBotCount = 2;
export const week = 604800000;
export function newGroup(entry: Entry, now: number): Group {
  return {
    id: random.id(),
    title: entry.title ?? 'Friends',
    mode: 'friends',
    circle: empty(),
    invite: entry.guest?.practice ? null : random.id(),
    expires: entry.guest?.practice ? null : now + week,
  };
}
export function prepareAdmission(
  group: GroupRoster,
  entry: Entry,
  actor: Actor,
  now: number,
  eligible: readonly string[] = [],
) {
  if (
    entry.invite &&
    (actor.practice ||
      group.invite !== entry.invite ||
      !group.expires ||
      group.expires <= now ||
      group.mode !== 'friends')
  )
    return missing();
  // An older profile may predate label checks. Check the resolved name too.
  const name = entry.name ?? actor.name;
  checkLabel(name);
  if (!entry.invite) checkLabel(group.title);
  return prepareJoin(group.circle, actor.id, name, random, eligible);
}
export function admit(
  group: Group | undefined,
  entry: Entry,
  actor: Actor,
  now: number,
  eligible: readonly string[] = [],
) {
  if (!group) return missing();
  applyJoin(group.circle, prepareAdmission(group, entry, actor, now, eligible));
  if (actor.practice) startPractice(group.circle, random, entry.guest?.botCount ?? legacyBotCount);
  return group;
}
export type GroupRoster = Pick<Group, 'id' | 'title' | 'mode' | 'invite' | 'expires'> & {
  circle: Pick<Circle, 'players' | 'bots'>;
};
export function info(group: GroupRoster, player: string, now: number): GroupInfo {
  const owner = group.circle.players[0]?.id === player;
  const expiresAt = owner && group.expires && group.expires > now ? group.expires : undefined;
  return {
    circleId: group.id,
    title: group.title,
    owner,
    invite: expiresAt ? (group.invite ?? '') : '',
    expiresAt,
  };
}
export function changeGroup(row: Membership, action: GroupAction, now: number) {
  if (action !== 'leave') return changeSettings(row, action, now);
  if (row.circle.players[0]?.id === row.player) {
    if (row.title !== 'Friends') row.circle.titleAuthor ??= row.player;
    row.invite = null;
    row.expires = null;
  }
  leave(row.circle, row.player, now);
}
export function changeSettings(
  row: GroupRoster & { player: string },
  action: Exclude<GroupAction, 'leave'>,
  now: number,
) {
  if (action === 'showStyle' || action === 'hideStyle') {
    const me = row.circle.players.find((p) => p.id === row.player);
    if (!me || row.mode !== 'friends' || row.circle.bots) return missing();
    if (action === 'showStyle') me.shareStyle = true;
    else delete me.shareStyle;
  }
  if (action === 'allowLines' || action === 'hideLines') {
    const me = row.circle.players.find((p) => p.id === row.player);
    if (!me || row.mode !== 'friends' || row.circle.bots) return missing();
    me.shareLines = action === 'allowLines';
  }
  if (action === 'rotate' || action === 'revoke') {
    if (row.mode !== 'friends' || !info(row, row.player, now).owner)
      throw new SocialError(403, 'Only the group host can do that.');
    row.invite = action === 'rotate' ? random.id() : null;
    row.expires = row.invite ? now + week : null;
  }
}
export function confirmScope(actual: boolean, practice: boolean) {
  if (actual !== practice) throw new SocialError(403, 'Check which profile you want to delete.');
}

// Include former groups. A player may leave, change names, then delete.
export function eraseGroup(group: Group, player: string, now: number) {
  const { circle } = group;
  if (circle.players[0]?.id === player) {
    group.invite = null;
    group.expires = null;
    circle.titleAuthor ??= player;
  }
  if (circle.titleAuthor === player) {
    delete circle.titleAuthor;
    group.title = 'Friends';
  }
  erasePlayer(circle, player, now);
  return !circle.players.length || !!circle.bots;
}

export function view(row: Membership, now: number) {
  const box = inbox(row.circle, row.player, info(row, row.player, now).invite, now);
  if (row.mode !== 'friends' || row.circle.bots) return box;
  const visible = new Set(row.circle.players.filter((p) => p.shareStyle).map((p) => p.id));
  if (visible.has(row.player)) box.sharingStyle = true;
  // Decorate the authorized view only. Never attach style to a submission or stored result.
  box.seats.forEach((seat, i) => {
    const { owner, lastWinner } = row.circle.seats[i];
    if (seat.turn.kind === 'judge') return;
    if (visible.has(owner) && row.looks?.[owner]) seat.look = row.looks[owner];
    if (seat.last && lastWinner) {
      if (lastWinner === row.player) seat.wonLast = true;
      if (visible.has(lastWinner) && row.looks?.[lastWinner])
        seat.last = { ...seat.last, look: row.looks[lastWinner] };
    }
  });
  return box;
}
export function feed(
  profile: HomeFeed['profile'],
  rows: Group[],
  limit: number,
  now: number,
): HomeFeed {
  const games = rows.slice(0, limit).map((group) => ({
    circleId: group.id,
    title: group.title,
    mode: group.mode,
    canReportTitle:
      group.title !== 'Friends' &&
      (group.circle.titleAuthor ?? group.circle.players[0]?.id) !== profile.id
        ? (true as const)
        : undefined,
    inbox: view({ ...group, player: profile.id }, now),
  }));
  return {
    profile: {
      id: profile.id,
      name: profile.name,
      ...(profile.avatar && { avatar: profile.avatar }),
      ...(profile.companion && { companion: profile.companion }),

      ...(profile.frame && { frame: profile.frame }),
      ...(profile.provider
        ? { provider: profile.provider, providers: profile.providers, linkUntil: profile.linkUntil }
        : {}),
    },
    games,
    nextCursor: rows.length > limit ? games.at(-1)?.circleId : undefined,
  };
}

export type Relation = {
  offers?: Record<string, string>;
  actor: string;
  status: 'pending' | 'friends' | 'blocked' | 'mutual';
};
export function blocked(pair?: Relation) {
  return pair?.status === 'blocked' || pair?.status === 'mutual';
}
export function transition(
  id: string,
  target: Actor | undefined,
  action: Exclude<FriendEdit['action'], 'decline'>,
  current?: Relation,
): Relation | undefined {
  if (!target || target.practice || id === target.id) return missing();
  const mine = current?.actor === id;
  if (action === 'block') {
    if (current?.status === 'mutual') return current;
    return { actor: id, status: blocked(current) && !mine ? 'mutual' : 'blocked' };
  }
  if (action === 'unblock') {
    if (current?.status === 'mutual') return { actor: target.id, status: 'blocked' };
    if (current?.status === 'blocked' && mine) return;
    return missing();
  }
  if (blocked(current)) return missing();
  if (action === 'request') {
    if (!target.requests) return missing();
    if (current) throw new RuleError('You’re already friends or have a request pending.');
    return { actor: id, status: 'pending' };
  }
  if (!current) return missing();
  if (action === 'remove') return;
  if (current.status !== 'pending' || mine)
    throw new RuleError('That friend request isn’t waiting anymore. Refresh your list.');
  return { actor: id, status: 'friends' };
}
export function contacts(
  id: string,
  rows: (Relation & { id: string; name: string; invitation?: Contact['invitation'] })[],
  page: Page,
): Contacts {
  const contacts = rows
    .slice(0, page.limit)
    .map(({ actor, status, id: other, name, invitation }): Contact => ({
      invitation: invitation ?? undefined,
      id: other,
      name: status === 'blocked' || status === 'mutual' ? '' : name,
      status:
        status === 'pending'
          ? actor === id
            ? 'outgoing'
            : 'incoming'
          : status === 'friends'
            ? 'friends'
            : 'blocked',
    }));
  return { contacts, nextCursor: rows.length > page.limit ? contacts.at(-1)?.id : undefined };
}
