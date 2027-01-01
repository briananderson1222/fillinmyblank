import * as z from 'zod';

// A platform connection can never be used as a login or a recovery method.
export const gameProof = z.discriminatedUnion('provider', [
  z.strictObject({
    provider: z.literal('playGames'),
    code: z.string().min(1).max(1024),
  }),
  z.strictObject({
    provider: z.literal('gameCenter'),
    teamPlayerID: z.string().regex(/^[!-~]{1,256}$/),
    timestamp: z.int().positive(),
    salt: z.base64().min(4).max(256),
    signature: z.base64().min(344).max(1024),
  }),
]);
export type GameProof = z.infer<typeof gameProof>;
export type GameProvider = GameProof['provider'];
export type GameServices = { enabled: GameProvider[]; linked: GameProvider[] };

export type GameAchievements = {
  provider: GameProvider;
  playerId: string;
  earned: string[];
};
