import type { Hono } from 'hono';
import { ratings } from './ratings.ts';
import { identifier } from '@fimb/contracts';
import type { Pool } from 'pg';
import { activityBatch, recordActivity, type Observation } from './activity/events.ts';
import type { PushSettings } from './activity/push.ts';
import { activityRouter } from './activity/router.ts';
import { socialViewer } from './activity/social.ts';
import { dispatchEvents } from './activity/worker.ts';
import { dailyPostgres, dailyRouter } from './daily/index.ts';
import { friendsAccess } from './highlights/friends.ts';
import { highlightsRouter } from './highlights/index.ts';
import { postgresHighlights } from './highlights/postgres.ts';
import { gameServices } from './game-services/index.ts';
import type { GameSettings } from './game-services/providers.ts';
import { identityRouter } from './identity/index.ts';
import { httpsOrigin, type IdentitySettings } from './identity/providers.ts';
import { api } from './http.ts';
import { matchingRouter, postgresMatching } from './matching/index.ts';
import { productionMatches, rollout } from './matching/production.ts';
import { postgres } from './postgres.ts';
import { progression, rewardsApi } from './progression/index.ts';
import { postgresShop, shopRouter, shopService } from './shop/index.ts';
import { hash, sessionDigest } from './social/router.ts';

export type PilotSettings = GameSettings &
  IdentitySettings &
  PushSettings & {
    MATCHING_PLAYERS?: string;
    MATCHING_QUEUE?: string;
  };

export function pilotServices(pool: Pool, clock = Date.now) {
  async function members(player: string, circle: string) {
    if (!identifier.safeParse(circle).success) return [];
    const { rows } = await pool.query<{ id: string; name: string }>(
      `
      SELECT m.player AS id,seat->>'name' AS name FROM memberships own
      JOIN circles c ON c.id=own.circle AND c.mode='friends'
      CROSS JOIN LATERAL jsonb_array_elements(c.state->'players') seat
      JOIN memberships m ON m.circle=c.id AND m.player=(seat->>'id')::uuid
      JOIN players p ON p.id=m.player AND NOT p.practice
      WHERE own.player=$1 AND own.circle=$2 AND NOT EXISTS (
        SELECT FROM friendships f WHERE f.low_id=least(own.player,m.player)
        AND f.high_id=greatest(own.player,m.player) AND f.status IN ('blocked','mutual')
      ) LIMIT 8`,
      [player, circle],
    );
    return rows;
  }
  const shop = shopService(
    postgresShop(pool),
    {
      isPlayer: async (player) =>
        !!(await pool.query('SELECT FROM players WHERE id=$1 AND NOT practice', [player])).rowCount,
      members: async (player, circle) => (await members(player, circle)).map((m) => m.id),
    },
    clock,
  );
  const rewards = progression(pool);
  function consume(player?: string) {
    return dispatchEvents(
      pool,
      async (event) => {
        for (const grant of await rewards.consume(event))
          await shop.award(grant.playerId, grant.amount, grant.idempotencyKey);
      },
      clock,
      8,
      player,
    );
  }
  return { members, shop, rewards, consume };
}

// Only advertise capabilities backed by this runtime. The temporary memory
// server retains social groups and practice without pretending to persist rewards.
export function pilot(
  pool: Pool,
  settings: PilotSettings = {},
  local = false,
  clock = Date.now,
  App?: typeof Hono,
) {
  const ids = settings.MATCHING_PLAYERS?.split(',').map((s) => s.trim().toLowerCase()) ?? [];
  const invited =
    ['available', 'paused', 'closed', ''].includes(settings.MATCHING_QUEUE ?? '') &&
    ids.length <= 32 &&
    ids.every((id) => identifier.safeParse(id).success)
      ? [...new Set(ids)]
      : [];
  const queue =
    settings.MATCHING_QUEUE === 'available'
      ? 'available'
      : settings.MATCHING_QUEUE === 'paused'
        ? 'paused'
        : undefined;
  const store = postgres(pool);
  const gate = rollout(settings.MATCHING_PLAYERS, settings.MATCHING_QUEUE);
  const app = api(
    store,
    local,
    clock,
    gate ? [gate.owner ?? '*'] : invited,
    httpsOrigin(settings.IDENTITY_WEB_ORIGIN),
    gate?.access === 'bots',
    App,
  );
  ratings(app, pool, clock);
  app.route('/v1/game-services', gameServices(pool, settings, clock));
  app.route('/v1/identity', identityRouter(pool, settings, clock));
  // The client signals a genuine foreground visit. Recompute availability
  // from the authorized page. Ignore ambiguous empty pages and all client text.
  app.post('/v1/activity/visit', async (c) => {
    const now = clock();
    const { games, nextCursor, profile } = await store.home(
      await sessionDigest(c),
      { limit: 8 },
      () => now,
    );
    const busy = games.some(({ inbox }) =>
      inbox.seats.some(
        ({ turn }) =>
          turn.kind === 'judge' ||
          (turn.kind === 'collect' && turn.canJudge) ||
          turn.kind === 'answer' ||
          turn.kind === 'expired' ||
          (turn.kind === 'choose' && inbox.seats.length >= 3),
      ),
    );
    if (busy || !nextCursor) {
      const id = `visit/${profile.id}/${Math.floor(now / 900000)}`;
      const visit: Observation = {
        id,
        roundId: id,
        playerId: profile.id,
        kind: busy ? 'inbox_busy' : 'inbox_empty',
        occurredAt: now,
        mode: 'friends',
        automated: false,
      };
      await pool.query('SELECT activity_append($1::jsonb)', [activityBatch([visit])]);
    }
    return c.body(null, 204);
  });
  const { members, shop, rewards, consume } = pilotServices(pool, clock);
  async function authenticate(token: string) {
    const result = await pool.query<{ playerId: string }>(
      `SELECT p.id AS "playerId" FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1 AND NOT p.practice`,
      [await hash(token)],
    );
    const actor = result.rows[0];
    return actor && { ...actor, practice: false, automated: false };
  }
  app.route('/v1/activity', activityRouter(pool, socialViewer(pool, hash), clock, settings));
  app.route(
    '/v1/daily',
    dailyRouter({
      store: dailyPostgres(pool, recordActivity),
      authenticate,
      clock,
    }),
  );
  app.route(
    '/',
    highlightsRouter(postgresHighlights(pool, friendsAccess(hash), recordActivity, clock)),
  );
  app.route('/v1', shopRouter(shop, authenticate, consume));
  app.route(
    '/v1/rewards',
    rewardsApi({
      rewards: {
        rankings: rewards.rankings,
        display: rewards.display,
        async profile(player, now) {
          // Catch up only this player's committed rewards on a deliberate visit.
          await consume(player);
          return rewards.profile(player, now);
        },
      },
      authenticate: async (req) => {
        const token = req.headers.get('authorization')?.match(/^Bearer (\S+)$/)?.[1];
        return token ? (await authenticate(token))?.playerId : undefined;
      },
      members,
      clock,
    }),
  );
  if (gate) app.route('/v1/matching', productionMatches(pool, gate, clock));
  else if (invited.length)
    app.route(
      '/v1/matching',
      matchingRouter({
        store: postgresMatching(pool),
        clock,
        async access(token, tx) {
          if (!tx) throw new Error('Missing matching transaction');
          const { rows } = await tx.query<{
            actor: string;
            low_id: string | null;
            high_id: string | null;
          }>(
            `
        SELECT p.id AS actor,f.low_id,f.high_id FROM sessions s JOIN players p ON p.id=s.player
        LEFT JOIN friendships f ON f.low_id=ANY($2::uuid[]) AND f.high_id=ANY($2::uuid[])
          AND f.status IN ('blocked','mutual')
        WHERE s.digest=$1 AND NOT p.practice`,
            [await hash(token), invited],
          );
          if (!rows.length) return;
          const blocked = new Set(rows.map((r) => [r.low_id, r.high_id].join('/')));
          return {
            actor: rows[0].actor,
            invited,
            queue,
            blocked: (a, b) => blocked.has([a, b].sort().join('/')),
          };
        },
        async record(events, tx) {
          if (!tx) throw new Error('Missing matching transaction');
          await recordActivity(tx, events);
        },
      }),
    );
  return app;
}
