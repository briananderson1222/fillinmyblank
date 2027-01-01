import {
  rewardDisplay,
  type RewardDisplay,
  type ProfileRewards,
  type SeasonRankings,
} from '@fimb/contracts';
import { Hono } from 'hono';

export { progression } from './postgres.ts';

export interface CoinReward {
  playerId: string;
  idempotencyKey: string;
  reason: 'daily' | 'weekly' | 'daily_blank';
  amount: number;
}

export type RankingMember = { id: string; name: string };
export interface RewardsReader {
  profile(playerId: string, now: number): Promise<ProfileRewards>;
  display(playerId: string, now: number, change: RewardDisplay): Promise<boolean>;
  rankings(
    playerId: string,
    now: number,
    group?: 'friends' | 'weekly' | { circleId: string; members: RankingMember[] },
  ): Promise<SeasonRankings>;
}

interface RewardsOptions {
  rewards: RewardsReader;
  // Resolve a human, non-practice session. Never read a player ID from query parameters.
  authenticate(request: Request): Promise<string | undefined>;
  // Return only visible, current human members, including the caller.
  members(playerId: string, circleId: string): Promise<RankingMember[] | undefined>;
  clock?: () => number;
}

// Mount at /v1/rewards. Only the private outbox consumer can change progression.
export function rewardsApi({ rewards, authenticate, members, clock = Date.now }: RewardsOptions) {
  const app = new Hono<{ Variables: { player: string } }>();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const player = await authenticate(c.req.raw);
    if (!player) return c.json({ error: 'Session not found' }, 401);
    c.set('player', player);
    await next();
  });
  app.get('/', async (c) => c.json(await rewards.profile(c.get('player'), clock())));
  app.post('/display', async (c) => {
    const input = rewardDisplay.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'Check your reward selection' }, 400);
    const saved = await rewards.display(c.get('player'), clock(), input.data);
    if (!saved) return c.json({ error: 'Rewards changed. Refresh and try again.' }, 409);
    return c.body(null, 204);
  });
  app.get('/rankings/weekly', async (c) =>
    c.json(await rewards.rankings(c.get('player'), clock(), 'weekly')),
  );
  app.get('/rankings/friends', async (c) =>
    c.json(await rewards.rankings(c.get('player'), clock(), 'friends')),
  );
  app.get('/rankings', async (c) => c.json(await rewards.rankings(c.get('player'), clock())));
  app.get('/rankings/:circleId', async (c) => {
    const player = c.get('player');
    const circleId = c.req.param('circleId');
    const roster = await members(player, circleId);
    if (!roster?.some((m) => m.id === player)) return c.json({ error: 'Group not found' }, 404);
    return c.json(await rewards.rankings(player, clock(), { circleId, members: roster }));
  });
  return app;
}
