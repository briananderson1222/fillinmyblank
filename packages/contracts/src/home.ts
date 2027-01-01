import type { Profile } from './social.ts';
import type { Inbox } from './index.ts';

// The circle ID identifies a membership target. It never grants access.
export type GameMode = 'friends' | 'quick' | 'party';
export interface HomeGame {
  circleId: string;
  title: string;
  canReportTitle?: true;
  mode: GameMode;
  inbox: Inbox;
}
export interface HomeFeed {
  /** Private lookup hint for support. Never a login or recovery credential. */
  supportRef?: string;
  pilot?: { matching: boolean; bots?: true };
  quickPlayRequiresLink?: true;
  profile: Pick<Profile, 'id' | 'name' | 'avatar' | 'provider' | 'providers'> & {
    companion?: Profile['avatar'];
    frame?: 'ripple' | 'eclipse' | 'sundae';

    linkUntil?: number;
  };
  rewardsReady?: true;
  wallet?: { balance: number; giftDay?: string; burstDay?: string; pieces: string[] };
  games: HomeGame[];
  nextCursor?: string;
}
