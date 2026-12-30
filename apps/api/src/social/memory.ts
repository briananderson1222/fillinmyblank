import {
  bucket,
  contactCase,
  groupCase,
  limited,
  memberTarget,
  quotas,
  separate,
  type Category,
  type Report,
  type Safety,
} from '../safety/model.ts';
import type { Page, ProfileEdit } from '@fimb/contracts';
import type { GameEvent } from '../events.ts';
import type { Edit, FriendCommand, Store } from '../store.ts';
import {
  type Actor,
  type Clock,
  type Entry,
  type Group,
  type GroupAction,
  type Relation,
  admit,
  authenticated,
  blocked,
  changeGroup,
  contacts,
  confirmScope,
  eraseGroup,
  feed,
  human,
  info,
  missing,
  newGroup,
  random,
  transition,
} from './model.ts';

type Player = Actor & {
  friendCode?: { hash: string; expiresAt: number };
  home?: string;
  memberships: Set<string>;
  limits: Map<Category, { hour: number; attempts: number }>;
  recovery?: string;
  session: string;
};
function key(a: string, b: string) {
  return a < b ? a + b : b + a;
}
export class Memory implements Store {
  private circles = new Map<string, Group>();
  private sessions = new Map<string, Player>();
  private players = new Map<string, Player>();
  private invites = new Map<string, string>();
  private codes = new Map<string, Player>();
  private pairs = new Map<string, Relation>();
  private reports = new Map<string, Report>();
  private removals = new Map<string, Set<string>>();
  private readonly record?: (facts: GameEvent[]) => void;
  constructor(record?: (facts: GameEvent[]) => void) {
    this.record = record;
  }
  private actor(digest: string) {
    return human(this.sessions.get(digest));
  }
  async enter(entry: Entry, clock: Clock) {
    const { session, guest } = entry;
    const actor: Player = guest
      ? {
          id: random.id(),
          name: guest.name,
          requests: true,
          practice: !!guest.practice,
          session,
          memberships: new Set(),
          limits: new Map(),
        }
      : this.actor(session);
    const now = clock();
    const offered = entry.offer ? this.circles.get(entry.offer) : undefined;
    const sender = offered?.circle.players[0]?.id;
    const relationship = sender && this.pairs.get(key(actor.id, sender));
    if (
      entry.offer &&
      (!offered?.invite ||
        !relationship ||
        relationship.status !== 'friends' ||
        relationship.offers?.[actor.id] !== offered.invite)
    )
      return missing();
    const invite = entry.invite ?? offered?.invite ?? undefined;
    const recipients = entry.friends?.map((id) => {
      const pair = this.pairs.get(key(id, actor.id));
      if (pair?.status !== 'friends') return missing();
      return { id, pair };
    });
    const group = invite
      ? structuredClone(this.circles.get(this.invites.get(invite) ?? ''))
      : newGroup(entry, now);
    if (group && this.removals.get(group.id)?.has(actor.id)) return missing();
    if (group?.circle.players.some((p) => blocked(this.pairs.get(key(actor.id, p.id)))))
      return missing();
    const row = admit(group, { ...entry, invite }, actor, now);
    if (row.invite && recipients)
      for (const { id, pair } of recipients) {
        pair.offers ??= {};
        pair.offers[id] = row.invite;
      }
    const owner = row.circle.players[0].id;
    const offers = this.pairs.get(key(actor.id, owner))?.offers;
    if (offers && offers[actor.id] === invite) delete offers[actor.id];
    actor.memberships.add(row.id);
    actor.home ??= row.id;
    this.players.set(actor.id, actor);
    this.sessions.set(session, actor);
    this.circles.set(row.id, row);
    if (row.invite) this.invites.set(row.invite, row.id);
    return info(row, actor.id, now);
  }
  private lookup(digest: string, circleId?: string) {
    const actor = circleId ? this.actor(digest) : authenticated(this.sessions.get(digest));
    const id = circleId ?? actor.home;
    const group = id && actor.memberships.has(id) && this.circles.get(id);
    if (!group) return missing();
    return { ...structuredClone(group), player: actor.id };
  }
  async get(digest: string, edit?: Edit, circleId?: string) {
    const row = this.lookup(digest, circleId);
    if (edit) {
      const { facts } = edit(row);
      if (facts.length) this.record?.(facts);
      this.circles.set(row.id, row);
    }
    return row;
  }
  async home(digest: string, page: Page, clock: Clock) {
    const actor = this.actor(digest);
    const rows = [...actor.memberships]
      .filter((id) => !page.cursor || id > page.cursor)
      .sort()
      .slice(0, page.limit + 1)
      .map((id) => this.circles.get(id) ?? missing());
    return feed(actor, rows, page.limit, clock());
  }
  async group(digest: string, id: string, action: GroupAction, clock: Clock) {
    const row = this.lookup(digest, id);
    const actor = this.actor(digest);
    const previous = row.invite;
    const now = clock();
    if (action === 'read') return info(row, actor.id, now);
    changeGroup(row, action, now);
    if (action === 'leave') {
      actor.memberships.delete(id);
      if (actor.home === id) actor.home = [...actor.memberships].sort()[0];
    }
    if (previous) this.invites.delete(previous);
    if (row.circle.players.length) {
      this.circles.set(id, row);
      if (row.invite) this.invites.set(row.invite, id);
    } else this.drop(id);
    return info(row, actor.id, now);
  }
  async profile(digest: string, patch?: ProfileEdit) {
    const actor = this.actor(digest);
    actor.name = patch?.name ?? actor.name;
    actor.requests = patch?.requests ?? actor.requests;
    if (!actor.requests) delete actor.friendCode;
    if (patch?.avatar) actor.avatar = patch.avatar;
    const { id, name, requests, avatar } = actor;
    return { id, name, requests, ...(avatar && { avatar }) };
  }
  async friendCode(digest: string, code?: { hash: string; expiresAt: number }) {
    const actor = this.actor(digest);
    if (code && !actor.requests) return missing();
    actor.friendCode = code;
  }
  async friends(digest: string, page: Page, now: number) {
    const { id } = this.actor(digest);
    const rows = [...this.players.keys()]
      .filter((other) => !page.cursor || other > page.cursor)
      .sort()
      .flatMap((other) => {
        const pair = this.pairs.get(key(id, other));
        if (!pair || (pair.status === 'blocked' && pair.actor !== id)) return [];
        const invite = pair.offers?.[id];
        const group = invite ? this.circles.get(this.invites.get(invite) ?? '') : undefined;
        const invitation =
          group?.expires && group.expires > now && group.invite === invite
            ? { circleId: group.id, title: group.title }
            : undefined;
        return [{ ...pair, invitation, id: other, name: this.players.get(other)?.name ?? '' }];
      });
    return contacts(id, rows, page);
  }
  private drop(id: string) {
    this.circles.delete(id);
    this.removals.delete(id);
    for (const [key, report] of this.reports) if (report.circle === id) this.reports.delete(key);
  }
  async throttle(digest: string, category: Category, now: number) {
    const { limits } = this.actor(digest);
    const hour = bucket(now);
    const prior = limits.get(category);
    const attempts = prior?.hour === hour ? prior.attempts + 1 : 1;
    if (attempts > quotas[category]) return limited();
    limits.set(category, { hour, attempts });
  }
  private depart(group: Group, player: string, revoke: boolean, now: number) {
    const actor = this.players.get(player) ?? missing();
    if (revoke && group.invite) this.invites.delete(group.invite);
    separate(group, player, revoke, now);
    actor.memberships.delete(group.id);
    if (actor.home === group.id) actor.home = [...actor.memberships].sort()[0];
    this.circles.set(group.id, group);
  }
  async safety(digest: string, command: Safety, clock: Clock) {
    const actor = this.actor(digest);
    const now = clock();
    let report: Report;
    if ('circleId' in command) {
      const row = this.lookup(digest, command.circleId);
      if (command.action === 'block' || command.action === 'remove') {
        const target = memberTarget(row, command).id;
        if (command.action === 'block')
          return this.friend(digest, { action: 'block', playerId: target }, clock);
        this.depart(row, target, true, now);
        const bans = this.removals.get(row.id) ?? new Set<string>();
        this.removals.set(row.id, bans.add(target));
        return;
      }
      report = groupCase(row, command, now);
    } else {
      report = contactCase(
        actor.id,
        this.players.get(command.playerId),
        this.pairs.get(key(actor.id, command.playerId)),
        command.reason,
        now,
      );
    }
    const id = JSON.stringify([
      report.reporter,
      report.subject,
      report.circle,
      report.kind,
      bucket(now),
    ]);
    if (!this.reports.has(id)) this.reports.set(id, report);
  }
  async friend(digest: string, edit: FriendCommand, clock: Clock) {
    const actor = this.actor(digest);
    const playerId =
      edit.action === 'request'
        ? [...this.players.values()].find(
            (p) =>
              p.friendCode &&
              p.friendCode.hash === edit.codeHash &&
              p.friendCode.expiresAt > clock(),
          )?.id
        : edit.playerId;
    if (!playerId) return missing();
    const pair = key(actor.id, playerId);
    if (edit.action === 'decline') {
      const offers = this.pairs.get(pair)?.offers;
      if (!offers || this.invites.get(offers[actor.id]) !== edit.offer) return missing();
      delete offers[actor.id];
      return;
    }
    const next = transition(
      actor.id,
      this.players.get(playerId),
      edit.action,
      this.pairs.get(pair),
    );
    if (edit.action === 'block') {
      const now = clock();
      for (const id of actor.memberships) {
        const group = this.circles.get(id);
        if (!group?.circle.players.some((p) => p.id === playerId)) continue;
        const owner = group.circle.players[0].id === actor.id;
        this.depart(group, owner ? playerId : actor.id, owner, now);
      }
    }
    if (next) this.pairs.set(pair, next);
    else this.pairs.delete(pair);
  }
  async deleteProfile(digest: string, practice: boolean, clock: Clock) {
    const actor = authenticated(this.sessions.get(digest));
    confirmScope(actor.practice, practice);
    const now = clock();
    for (const group of this.circles.values()) {
      if (group.circle.bots && !actor.memberships.has(group.id)) continue;
      const invite = group.invite;
      if (eraseGroup(group, actor.id, now)) this.drop(group.id);
      if (invite && !group.invite) this.invites.delete(invite);
    }
    for (const bans of this.removals.values()) bans.delete(actor.id);
    for (const [id, report] of this.reports)
      if (report.reporter === actor.id || report.subject === actor.id) this.reports.delete(id);
    for (const other of this.players.keys()) this.pairs.delete(key(actor.id, other));
    if (actor.recovery) this.codes.delete(actor.recovery);
    this.players.delete(actor.id);
    this.sessions.delete(digest);
  }
  async recovery(digest: string, codeHash: string) {
    const actor = this.actor(digest);
    if (actor.recovery) this.codes.delete(actor.recovery);
    actor.recovery = codeHash;
    this.codes.set(codeHash, actor);
  }
  async recover(codeHash: string, digest: string) {
    const actor = authenticated(this.codes.get(codeHash));
    this.codes.delete(codeHash);
    this.sessions.delete(actor.session);
    actor.recovery = undefined;
    actor.session = digest;
    this.sessions.set(digest, actor);
  }
}
