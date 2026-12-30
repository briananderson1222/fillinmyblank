import type { Category, Safety } from './safety/model.ts';
import type {
  Contacts,
  FriendEdit,
  GroupInfo,
  HomeFeed,
  Page,
  Profile,
  ProfileEdit,
} from '@fimb/contracts';
import type { turn } from './social/turn.ts';
import type { Clock, Entry, GroupAction, Membership } from './social/model.ts';

// Synchronous game work sees only the locked snapshot. Adapters persist its facts
// with the mutation, never send notifications or call remote services here.
export type Edit = (row: Membership, eligible?: readonly string[]) => ReturnType<typeof turn>;
export type FriendCommand =
  Exclude<FriendEdit, { action: 'request' }> | { action: 'request'; codeHash: string };
export interface Store {
  enter(entry: Entry, clock: Clock): Promise<GroupInfo>;
  get(digest: string, edit?: Edit, circleId?: string, dealAt?: number): Promise<Membership>;
  home(digest: string, page: Page, clock: Clock): Promise<HomeFeed>;
  group(digest: string, id: string, action: GroupAction, clock: Clock): Promise<GroupInfo>;
  profile(digest: string, patch?: ProfileEdit): Promise<Profile>;
  friendCode(digest: string, code?: { hash: string; expiresAt: number }): Promise<void>;
  friends(digest: string, page: Page, now: number): Promise<Contacts>;
  friend(digest: string, edit: FriendCommand, clock: Clock): Promise<void>;
  throttle(digest: string, category: Category, now: number): Promise<void>;
  safety(digest: string, command: Safety, clock: Clock): Promise<void>;
  deleteProfile(digest: string, practice: boolean, clock: Clock): Promise<void>;
  recovery(digest: string, codeHash: string): Promise<void>;
  recover(codeHash: string, digest: string): Promise<void>;
}
export { Memory } from './social/memory.ts';
