export type RewardedStatus = {
  eligible: boolean;
  claimed: boolean;
  coins: number;
  mode: 'test' | 'live';
  resetsAt: number;
};

export type RewardedClaim = { claim: string; adUnit: string; expiresAt: number };
