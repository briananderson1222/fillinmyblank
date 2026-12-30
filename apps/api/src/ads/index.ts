// Node only. Keep ad settings and verification out of the Worker and client.
import { Hono, type Context } from 'hono';
import type { Pool } from 'pg';
import { SocialError } from '../social/model.ts';
import { hash, json, sessionDigest } from '../social/router.ts';
import { configure, issue } from './claim.ts';
import { verifier } from './ssv.ts';

const coins = 2;
const day = 86400000;
const source = (now: number) => `ad-bonus/${new Date(now).toISOString().slice(0, 10)}`;

const actor = `SELECT p.id,
    (i.player IS NOT NULL AND ($2::uuid[] IS NULL OR p.id=ANY($2))) AS allowed,
    EXISTS (SELECT FROM shop_ledger WHERE player_id=p.id AND kind='award' AND source_id=$3) AS claimed,
    EXISTS (SELECT FROM (
      SELECT expires_at FROM shop_receipt WHERE player_id=p.id AND product='supporter' AND NOT refunded
      ORDER BY expires_at DESC NULLS FIRST LIMIT 1
    ) latest WHERE expires_at IS NULL OR expires_at>$4) AS supporter
  FROM sessions s JOIN players p ON p.id=s.player LEFT JOIN identities i ON i.player=p.id
  WHERE s.digest=$1 AND NOT p.practice`;

// A provider transaction is unique globally. Both paths must also win the
// same player/day ledger insert before changing the wallet, all in one statement.
const grant = `WITH actor AS (${actor}), receipt AS (
    INSERT INTO shop_receipt(provider, transaction_id, player_id, product, expires_at, refunded)
    SELECT 'admob', $5, id, 'ad-bonus', 0, false FROM actor
    WHERE allowed AND NOT claimed AND $5::text IS NOT NULL
    ON CONFLICT DO NOTHING RETURNING player_id
  ), credit AS (
    INSERT INTO shop_ledger(player_id, kind, source_id, amount)
    SELECT id, 'award', $3, ${coins} FROM actor WHERE allowed AND NOT claimed AND (
      ($5::text IS NULL AND supporter) OR id IN (SELECT player_id FROM receipt)
    )
    ON CONFLICT DO NOTHING RETURNING player_id, amount
  ), wallet AS (
    INSERT INTO shop_wallet(player_id, balance) SELECT player_id, amount FROM credit
    ON CONFLICT (player_id) DO UPDATE SET balance=shop_wallet.balance + excluded.balance
  ) SELECT id, allowed, claimed, supporter FROM actor`;

type Actor = { id: string; allowed: boolean; claimed: boolean; supporter: boolean };

export function adsRouter(
  pool: Pool,
  env: NodeJS.ProcessEnv,
  clock = Date.now,
  transport: typeof fetch = fetch,
) {
  const app = new Hono();
  const config = configure(env);
  if (!config) return app;
  const verify = verifier(config, transport);

  app.onError((error, c) =>
    c.json({ error: 'Bonus unavailable.' }, error instanceof SocialError ? error.status : 503),
  );

  app.get('/v1/ads/ssv', async (c) => {
    if (c.req.method !== 'GET') return c.body(null, 405);
    const query = new URL(c.req.url).search.slice(1);
    const callback = await verify(query, clock());
    if (!callback) return c.body(null, 400);
    if (callback === 'verified') return c.body(null, 200);
    const { digest, issued, transaction } = callback;
    await pool.query(grant, [
      digest,
      [...config.reviewed.keys()],
      source(issued),
      clock(),
      await hash(transaction),
    ]);
    // Do not distinguish an accepted grant, a retry or a retired account.
    return c.body(null, 200);
  });

  const bonus = async (c: Context) => {
    const post = c.req.method === 'POST';
    const platform = c.req.query('platform');
    if (platform !== 'ios' && platform !== 'android' && platform !== 'web')
      return c.json({ error: 'Choose a platform.' }, 400);
    const digest = await sessionDigest(c);
    if (post) {
      const data = await json(c);
      if (!data || typeof data !== 'object' || Array.isArray(data) || Object.keys(data).length)
        return c.json({ error: 'Invalid claim.' }, 400);
    }
    const now = clock();
    const params = [digest, config.players, source(now), now];
    const {
      rows: [player],
    } = await pool.query<Actor>(post ? grant : actor, post ? [...params, null] : params);
    if (!player) return c.json({ error: 'Session not found' }, 401);

    const adUnit = platform === 'web' ? undefined : config.units[platform];
    const treatment =
      player.allowed && !player.supporter && adUnit && c.req.query('review') === '1'
        ? config.reviewed.get(player.id)
        : undefined;
    if (!post)
      return c.json({
        eligible: !!treatment && !player.claimed,
        treatment,
        claimed: player.claimed,
        coins,
        mode: config.mode,
        resetsAt: now - (now % day) + day,
      });
    if (!player.allowed) return c.json({ error: 'Bonus unavailable.' }, 403);
    if (player.supporter) return c.body(null, 204);
    if (!adUnit) return c.notFound();
    if (!treatment) return c.json({ error: 'Bonus unavailable.' }, 403);
    if (player.claimed) return c.json({ error: 'Bonus already claimed.' }, 409);
    return c.json({ ...issue(config, adUnit, digest, now), treatment });
  };
  app.get('/v1/ads/status', bonus);
  app.post('/v1/ads/claim', bonus);
  return app;
}
