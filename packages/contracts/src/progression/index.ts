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
  achievements: { id: string; name: string; title: string }[];
}

export interface SeasonRankings {
  season: string;
  endsAt: number;
  entries: { rank: number; score: number; mine: boolean; name?: string }[];
}
