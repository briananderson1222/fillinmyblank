import * as z from 'zod';
import { botCount } from '../social.ts';
import type { HomeGame } from '../home.ts';
import { move, type Result } from '../index.ts';

export const matchingCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('startBots'), botCount: botCount.optional() }),
  z.strictObject({ kind: z.literal('rematchBots'), circleId: z.uuid() }),
  z.strictObject({ kind: z.literal('moreBlocks'), after: z.uuid() }),
  z.strictObject({ kind: z.literal('unblock'), block: z.uuid() }),
  z.strictObject({
    kind: z.literal('rematch'),
    circleId: z.uuid(),
    seat: z.uuid(),
    index: z.int().min(0).max(2),
  }),
  z.strictObject({ kind: z.literal('favorite'), member: z.uuid(), value: z.boolean() }),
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
  relief?: 'covering' | 'waiting';
  rematch?: true;
  solo?: true;
}
export interface MatchingView {
  access?: 'bots' | 'members';
  solo?: { circleId?: string; rounds: number; wins: number; level: number };
  blocked?: string[];
  moreBlocks?: boolean;
  queue: 'closed' | 'paused' | 'available';
  quick?: {
    circleId: string;
    expiresAt: number;
    botFill: boolean;
    latest?: Result;
    rivals?: { member: string; name: string; wins: number; losses: number; favorite: boolean }[];
  };
  party?: { circleId: string; expiresAt: number; code?: string };
  games: MatchGame[];
  nextCursor?: string;
  nextQuick?: string;
}
