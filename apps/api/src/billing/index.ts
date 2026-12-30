// Node entry only. Do not import provider SDKs from pilot.ts or worker.ts.
import { billingAction, identifier, type BillingOptions } from '@fimb/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import { pilotServices } from '../pilot.ts';
import { ShopError } from '../shop/index.ts';
import { hash } from '../social/router.ts';
import { sandbox } from './config.ts';
import { check, references, type Store, type Handle, type Evidence } from './store.ts';

export function billingRouter(pool: Pool, env: NodeJS.ProcessEnv) {
  return routes(pool, sandbox(env));
}

export function routes(pool: Pool, config: ReturnType<typeof sandbox>) {
  const app = new Hono<{ Variables: { player: string; binding: string; store: Store } }>();
  if (!config) return app;
  const { players, stores, key } = config;
  const { shop } = pilotServices(pool);
  const refs = references(pool, key);
  app.onError((error, c) =>
    c.json(
      { error: 'Sandbox purchase unavailable' },
      error instanceof ShopError ? error.status : 503,
    ),
  );
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  async function reconcile(store: Store, data: Evidence, player: string) {
    check(
      (data.refunded || players.includes(player)) &&
        store.offers.some((o) => o.product === data.product),
    );
    await shop.reconcile(
      {
        id: store.id,
        expectedAppId: store.appId,
        expectedAccountId: store.accountId,
        async verify() {
          return {
            ...data,
            playerId: player,
            environment: 'sandbox',
            appId: store.appId,
            accountId: store.accountId,
          };
        },
      },
      undefined,
      player,
    );
  }

  const stripe = stores.find((s) => s.id === 'stripe');
  if (stripe?.webhook)
    app.post('/webhooks/stripe', bodyLimit({ maxSize: 128 * 1024 }), async (c) => {
      const signature = c.req.header('stripe-signature');
      check(signature && stripe.webhook);
      const reference = await stripe.webhook(await c.req.text(), signature);
      if (reference) {
        const handle = { reference, subscription: false };
        const data = await stripe.lookup(handle);
        check(data && identifier.safeParse(data.binding).success);
        const player = await refs.owner(stripe, data.binding, handle);
        check(player);
        await reconcile(stripe, data, player);
      }
      return c.body(null, 204);
    });

  app.use('/v1/billing/:store', bodyLimit({ maxSize: 2048 }), async (c, next) => {
    const store = stores.find((s) => s.id === c.req.param('store'));
    if (!store) return c.notFound();
    const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const player =
      token &&
      (
        await pool.query<{ id: string }>(
          'SELECT p.id FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1 AND NOT p.practice',
          [await hash(token)],
        )
      ).rows[0]?.id;
    if (!player) return c.json({ error: 'Session not found' }, 401);
    if (!players.includes(player)) return c.notFound();
    c.set('player', player);
    c.set('store', store);
    c.set('binding', await refs.bind(player, store));
    await next();
  });
  app.get('/v1/billing/:store', (c) => {
    const { appId, offers } = c.get('store');
    return c.json({ appId, offers, binding: c.get('binding') } satisfies BillingOptions);
  });
  app.post('/v1/billing/:store', async (c) => {
    const parsed = billingAction.safeParse(await c.req.json().catch(() => null));
    check(parsed.success);
    const action = parsed.data;
    const { player, store, binding } = c.var;
    if (action.kind === 'checkout') {
      check(store.id === 'stripe' && store.checkout);
      const { reference, url } = await store.checkout(binding);
      await refs.save(binding, { reference, subscription: false });
      return c.json({ url });
    }
    async function verify(handle: Handle, save: boolean) {
      const data = await store.lookup(handle);
      if (!data) return 0;
      check(data.binding === binding);
      if (save) await refs.save(binding, handle);
      await reconcile(store, data, player);
      return save && (data.refunded || (data.expiresAt !== null && data.expiresAt <= Date.now()))
        ? 0
        : 1;
    }
    if (action.kind === 'verify') {
      check(store.id !== 'stripe');
      const checked = await verify(
        { reference: action.reference, subscription: action.subscription },
        true,
      );
      check(checked);
      return c.json({ checked });
    }
    const { handles, next } = await refs.list(binding, action.cursor);
    let checked = 0,
      failed = 0;
    for (const handle of handles) {
      try {
        checked += await verify(handle, false);
      } catch {
        failed++;
      }
    }
    return c.json({ checked, failed, next });
  });
  return app;
}
