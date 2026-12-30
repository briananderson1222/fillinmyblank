import type { FriendEdit, Page, ProfileEdit } from '@fimb/contracts';
import type { GameEvent } from '../events.ts';
import type { Edit, Store } from '../store.ts';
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
  home?: string;
  memberships: Set<string>;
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
  private readonly record?: (facts: GameEvent[]) => void;
  constructor(record?: (facts: GameEvent[]) => void) {
    this.record = record;
  }
  private actor(digest: string) {
    return human(this.sessions.get(digest));
  }
  async enter(entry: Entry, clock: Clock) {
    const { session, guest, invite } = entry;
    const actor: Player = guest
      ? {
          id: random.id(),
          name: guest.name,
          requests: true,
          practice: !!guest.practice,
          session,
          memberships: new Set(),
        }
      : this.actor(session);
    const now = clock();
    const group = invite
      ? structuredClone(this.circles.get(this.invites.get(invite) ?? ''))
      : newGroup(entry, now);
    if (group?.circle.players.some((p) => blocked(this.pairs.get(key(actor.id, p.id)))))
      return missing();
    const row = admit(group, entry, actor, now);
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
    } else this.circles.delete(id);
    return info(row, actor.id, now);
  }
  async profile(digest: string, patch?: ProfileEdit) {
    const actor = this.actor(digest);
    actor.name = patch?.name ?? actor.name;
    actor.requests = patch?.requests ?? actor.requests;
    const { id, name, requests } = actor;
    return { id, name, requests };
  }
  async friends(digest: string, page: Page) {
    const { id } = this.actor(digest);
    const rows = [...this.players.keys()]
      .filter((other) => !page.cursor || other > page.cursor)
      .sort()
      .flatMap((other) => {
        const pair = this.pairs.get(key(id, other));
        if (!pair || (pair.status === 'blocked' && pair.actor !== id)) return [];
        return [{ ...pair, id: other, name: this.players.get(other)?.name ?? '' }];
      });
    return contacts(id, rows, page);
  }
  async friend(digest: string, edit: FriendEdit) {
    const actor = this.actor(digest);
    const pair = key(actor.id, edit.playerId);
    const next = transition(
      actor.id,
      this.players.get(edit.playerId),
      edit.action,
      this.pairs.get(pair),
    );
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
      if (eraseGroup(group, actor.id, now)) this.circles.delete(group.id);
      if (invite && !group.invite) this.invites.delete(invite);
    }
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
