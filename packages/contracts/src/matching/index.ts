import { z } from 'zod';
import type { HomeGame } from '../home.ts';
import { move, type Result } from '../index.ts';

export const matchingCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('optIn'), botFill: z.boolean() }),
  z.strictObject({ kind: z.literal('createParty') }),
  z.strictObject({
    kind: z.literal('joinParty'),
    code: z
      .string()
      .trim()
      .toUpperCase()
      .regex(/^[A-F0-9]{12}$/),
  }),
  z.strictObject({ kind: z.literal('leave'), circleId: z.uuid() }),
  z.strictObject({ kind: z.literal('move'), circleId: z.uuid(), move: z.lazy(() => move) }),
  z.strictObject({ kind: z.literal('block'), circleId: z.uuid(), member: z.uuid() }),
  z.strictObject({
    kind: z.literal('report'),
    circleId: z.uuid(),
    member: z.uuid(),
    reason: z.enum(['harassment', 'cheating', 'unsafe']),
  }),
]);
export type MatchingCommand = z.infer<typeof matchingCommand>;
export interface MatchGame extends HomeGame {
  mode: 'quick' | 'party';
  people: number;
  bots: string[];
  others: { member: string; name: string }[];
  waiting?: boolean;
}
export interface MatchingView {
  queue: 'closed' | 'paused' | 'available';
  quick?: { circleId: string; expiresAt: number; botFill: boolean; latest?: Result };
  party?: { circleId: string; expiresAt: number; code?: string };
  games: MatchGame[];
  nextCursor?: string;
}
