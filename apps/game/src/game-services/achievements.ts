import type { GameAchievements, GameProvider } from '@fimb/contracts';

export type AchievementMap = { provider: GameProvider; ids: Record<string, string> };

// Only platform IDs from this build can reach the SDK. Repeat editions and
// re-syncs report the same standard achievement at 100%, never an increment.
export async function syncAchievements(
  config: AchievementMap,
  verified: GameAchievements,
  report: (playerId: string, ids: string[]) => Promise<boolean>,
) {
  if (verified.provider !== config.provider || !verified.playerId) throw new Error();
  const ids = Object.entries(config.ids)
    .filter(([ribbon]) => verified.earned.includes(ribbon))
    .map(([, id]) => id);
  if (ids.length && !(await report(verified.playerId, ids))) throw new Error();
  return ids.length;
}
