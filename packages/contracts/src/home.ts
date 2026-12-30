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
  pilot?: { matching: boolean };
  profile: { id: string; name: string };
  games: HomeGame[];
  nextCursor?: string;
}
