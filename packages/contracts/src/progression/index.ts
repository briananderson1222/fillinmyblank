import * as z from 'zod';

export interface RewardChallenge {
  period: 'daily' | 'weekly';
  goal: string;
  progress: number;
  target: number;
  resetsAt: number;
  coins: number;
}

export interface ProfileRewards {
  xp: number;
  level: number;
  nextLevelXp: number;
  streak: { days: number; inGrace: boolean };
  challenges: RewardChallenge[];
  // Additive so cached clients can still read the original challenge pair.
  dailyBlank?: { completed: boolean; xp: number; coins: number; resetsAt: number };
  cup?: { title: string; criterion: string; score: number; endsAt: number };
  levelTitle: string;
  recent?: { wins: number; results: number };
  stats: { answers: number; wins: number; verdicts: number; reactions: number; dailies: number };
  achievements: Ribbon[];
  upcoming: Ribbon[];
  featured: string | null;
  recap?: { xp: number; levels: number; titles: string[] };
}

export interface SeasonRankings {
  race?: { title: string; criterion: string };
  season: string;
  endsAt: number;
  entries: { rank: number; score: number; mine: boolean; name?: string }[];
}

export interface Ribbon {
  id: string;
  // Only repeatable ribbons have an edition. The stable ID remains wearable.
  edition?: { number: number; progress: number; target: number };
  title: string;
  name: string;
  progress: number;
  target: number;
}

export const rewardDisplay = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('dismiss'), xp: z.int().positive() }),
  z.strictObject({
    kind: z.literal('wear'),
    id: z.string().min(1).max(32).nullable(),
    previous: z.string().max(32).nullable(),
  }),
]);
export type RewardDisplay = z.infer<typeof rewardDisplay>;
