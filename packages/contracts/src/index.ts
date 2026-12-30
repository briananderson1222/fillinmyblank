import { z } from 'zod';

const name = z
  .string()
  .trim()
  .min(1)
  .max(20)
  .regex(/^[\p{L}\p{M}\p{N} .'-]+$/u);
export const enter = z
  .strictObject({ name, invite: z.uuid().optional(), practice: z.literal(true).optional() })
  .refine((input) => !(input.practice && input.invite));
export const move = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('post'), seat: z.uuid(), index: z.int().min(0).max(2) }),
  z.strictObject({ kind: z.literal('play'), seat: z.uuid(), index: z.int().min(0).max(3) }),
  z.strictObject({ kind: z.literal('pass'), seat: z.uuid() }),
  z.strictObject({ kind: z.literal('renew'), seat: z.uuid() }),
  z.strictObject({ kind: z.literal('crown'), seat: z.uuid(), answer: z.uuid() }),
]);
export type Move = z.infer<typeof move>;
export type Result = { winner: string; prompt: string; card: string };
export type Turn =
  | { kind: 'choose'; prompts: string[] }
  | { kind: 'collect'; count: number; total: number }
  | { kind: 'judge'; answers: { id: string; card: string }[] }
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
  seats: { id: string; owner: string; mine: boolean; prompt?: string; turn: Turn; last?: Result }[];
}
export interface Session {
  token: string;
}
export type { GameMode, HomeFeed, HomeGame } from './home.ts';
export {
  dailyCalendar,
  type DailyPack,
  dailyMove,
  type DailyMove,
  type DailyFeed,
  type DailyRound,
  type DailyTurn,
  type DailyCard,
} from './daily/index';
