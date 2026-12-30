export type RewardedStatus = {
  treatment?: 'adult' | 'teen';
  eligible: boolean;
  claimed: boolean;
  coins: number;
  mode: 'test' | 'live';
  resetsAt: number;
};

export type RewardedClaim = {
  treatment: 'adult' | 'teen';
  claim: string;
  adUnit: string;
  expiresAt: number;
};
