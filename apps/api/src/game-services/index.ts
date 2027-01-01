import { profileRewards, type RewardTotals } from '@fimb/engine';
import {
  gameProof,
  type GameAchievements,
  type GameProvider,
  type GameServices,
} from '@fimb/contracts';
import { Hono } from 'hono';
import type { Pool, PoolClient } from 'pg';
import type { Transport } from '../identity/providers.ts';
import { human, SocialError } from '../social/model.ts';
import { json, sessionDigest } from '../social/router.ts';
import { denied, games, type GameSettings } from './providers.ts';

async function account(db: Pool | PoolClient, digest: string, lock = false) {
  const { rows } = await db.query<{
    id: string;
    practice: boolean;
    verified: boolean;
    linked: GameProvider[];
  }>(
    `SELECT p.id,p.practice,EXISTS(SELECT FROM identities WHERE player=p.id AND provider=s.provider) AS verified,
       ARRAY(SELECT provider FROM game_identities WHERE player=p.id ORDER BY provider) AS linked
       FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1
       ${lock ? 'FOR NO KEY UPDATE OF s' : ''}`,
    [digest],
  );
  const actor = human(rows[0]);
  if (!actor.verified) throw new SocialError(403, 'Sign in before connecting a gaming profile.');
  return actor;
}

export function gameServices(
  pool: Pool,
  settings: GameSettings,
  clock: () => number,
  transport?: Transport,
) {
  const app = new Hono();
  const providers = games(settings, clock, transport);
  app.use('*', async (c, next) => {
    if (!providers.enabled().length) return c.notFound();
    await next();
  });
  app.get('/', async (c) => {
    const { linked } = await account(pool, await sessionDigest(c));
    return c.json({ enabled: providers.enabled(), linked } satisfies GameServices);
  });
  for (const action of ['link', 'unlink', 'achievements']) {
    app.post(`/${action}`, async (c) => {
      const digest = await sessionDigest(c);
      const input = gameProof.safeParse(await json(c));
      if (!input.success) throw new SocialError(400, 'Invalid gaming profile proof.');
      const { provider } = input.data;
      const { id } = await account(pool, digest);
      // No database locks while waiting on Google. Check the session again after
      // serializing with sign-in changes, deletion and other gaming connections.
      const { subject, replay, playerId } = await providers.check(input.data);
      const tx = await pool.connect();
      let changed = false;
      let earned: string[] | undefined;
      try {
        await tx.query('BEGIN');
        await tx.query('SELECT FROM players WHERE id=$1 FOR NO KEY UPDATE', [id]);
        const actor = await account(tx, digest, true);
        const now = clock();
        if (
          actor.id !== id ||
          Number(c.req.header('Authorization')?.match(/^Bearer id1\.(\d+)\./)?.[1]) <= now
        )
          throw denied();
        if (replay) {
          if (replay.expires <= now) throw denied();
          const result = await tx.query(
            `WITH prune AS (DELETE FROM game_proofs WHERE digest IN
              (SELECT digest FROM game_proofs WHERE expires<=$1 ORDER BY expires LIMIT 32))
             INSERT INTO game_proofs(digest,expires) VALUES ($2,$3) ON CONFLICT DO NOTHING`,
            [now, replay.digest, replay.expires],
          );
          if (!result.rowCount) throw denied();
        }
        if (action === 'achievements') {
          // Read only this linked identity's settled rewards. Never accept
          // progress, platform IDs or an unlock request from the client.
          const { rows } = await tx.query<{ totals: RewardTotals | null }>(
            `SELECT p.totals FROM game_identities g
             LEFT JOIN progression_profiles p ON p.player_id=g.player::text
             WHERE g.player=$1 AND g.provider=$2 AND g.subject=$3`,
            [id, provider, subject],
          );
          if (rows.length) {
            changed = true;
            earned = profileRewards(now, rows[0].totals ?? undefined).achievements.map((r) => r.id);
          }
        } else {
          const result = await tx.query(
            action === 'link'
              ? 'INSERT INTO game_identities(player,provider,subject) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING'
              : 'DELETE FROM game_identities WHERE player=$1 AND provider=$2 AND subject=$3',
            [id, provider, subject],
          );
          changed = !!result.rowCount;
        }
        // Consume valid signatures even if another account already owns the link.
        await tx.query('COMMIT');
      } catch (error) {
        await tx.query('ROLLBACK');
        throw error;
      } finally {
        tx.release();
      }
      if (!changed)
        throw new SocialError(
          403,
          action === 'link'
            ? 'Already connected. Disconnect the existing link first.'
            : 'Verify with the gaming profile you originally connected.',
        );
      if (earned) return c.json({ provider, playerId, earned } satisfies GameAchievements);
      return c.body(null, 204);
    });
  }
  return app;
}
