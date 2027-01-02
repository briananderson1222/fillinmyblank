import * as z from 'zod';

import { botCount, nickname as name, identifier, groupCreate } from './social.ts';
export * from './social.ts';
export * from './bots.ts';
export const enter = z
  .strictObject({
    name,
    invite: identifier.optional(),
    practice: z.literal(true).optional(),
    botCount: botCount.optional(),
    title: groupCreate.shape.title.optional(),
  })
  .refine((input) => input.botCount === undefined || input.practice === true)
  .refine((input) => [input.practice, input.invite, input.title].filter(Boolean).length <= 1);
export const move = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('post'), seat: z.uuid(), index: z.int().min(0).max(2) }),
  z.strictObject({ kind: z.literal('play'), seat: z.uuid(), index: z.int().min(0).max(3) }),
  z.strictObject({ kind: z.literal('pass'), seat: z.uuid() }),
  z.strictObject({ kind: z.literal('openBallot'), seat: z.uuid() }),
  z.strictObject({ kind: z.literal('renew'), seat: z.uuid() }),
  z.strictObject({ kind: z.literal('crown'), seat: z.uuid(), answer: z.uuid() }),
]);
export type Move = z.infer<typeof move>;
export type TableStyle = Pick<import('./home.ts').HomeFeed['profile'], 'companion' | 'frame'>;
export type Result = {
  look?: TableStyle;

  winner: string;
  prompt: string;
  card: string;
};
export type Turn =
  | { kind: 'choose'; prompts: string[] }
  | { kind: 'collect'; count: number; total: number; canJudge?: true }
  | { kind: 'judge'; closesAt?: number; answers: { id: string; card: string }[] }
  | { kind: 'answer'; cards: string[] }
  | { kind: 'sent'; card: string }
  | { kind: 'passed' }
  | { kind: 'expired' }
  | { kind: 'idle' };

export interface Inbox {
  practice?: { scores: { name: string; stars: number; bot: boolean }[] };
  invite: string;
  name: string;
  stars: number;
  sharingStyle?: true;
  seats: {
    look?: TableStyle;
    id: string;
    owner: string;
    mine: boolean;
    prompt?: string;
    turn: Turn;
    wonLast?: true;
    last?: Result;
  }[];
}
export interface Session {
  token: string;
}
export { homeDigest, type GameMode, type HomeFeed, type HomeGame } from './home.ts';

export {
  rewardDisplay,
  type RewardDisplay,
  type ProfileRewards,
  type RewardChallenge,
  type SeasonRankings,
} from './progression/index.ts';
export {
  shopCommand,
  shopCircle,
  type ShopCommand,
  type ShopBadge,
  type ShopProducts,
  type ShopView,
  type GroupPacks,
} from './shop.ts';
export * from './highlights/index.ts';
export {
  dailyCalendar,
  type DailyPack,
  dailyMove,
  type DailyMove,
  type DailyFeed,
  type DailyRound,
  type DailyTurn,
  type DailyCard,
} from './daily/index.ts';
export {
  matchingCommand,
  type MatchingCommand,
  type MatchingView,
  type MatchGame,
} from './matching/index.ts';
export {
  notificationPreferences,
  pushDevice,
  removePushDevice,
  type PushDevice,
  type PushRegistration,
  type NotificationPreferences,
  type ActivityItem,
  type ActivityFeed,
} from './activity.ts';
export * from './billing.ts';
export * from './diagnostics.ts';

export * from './identity.ts';
export type { RewardedClaim, RewardedStatus } from './ads.ts';
export * from './game-services.ts';
export * from './review.ts';
