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
  pilot?: { matching: boolean; bots?: true };
  quickPlayRequiresLink?: true;
  profile: Pick<Profile, 'id' | 'name' | 'avatar'> & {
    companion?: Profile['avatar'];
    frame?: 'ripple' | 'eclipse' | 'sundae';
    provider?: import('./identity.ts').Provider;
  };
  games: HomeGame[];
  nextCursor?: string;
}
