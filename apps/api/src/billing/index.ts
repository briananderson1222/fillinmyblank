// Node entry only. Do not import provider SDKs from pilot.ts or worker.ts.
import { billingAction, identifier, type BillingOptions, type Provider } from '@fimb/contracts';
import { enabled } from '../identity/providers.ts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import { pilotServices } from '../pilot.ts';
import { ShopError } from '../shop/index.ts';
import { hash } from '../social/router.ts';
import { configure } from './config.ts';
import { check, references, type Store, type Handle, type Evidence } from './store.ts';

export function billingRouter(pool: Pool, env: NodeJS.ProcessEnv) {
  return routes(pool, configure(env), enabled({ ...env }));
}

export function routes(
  pool: Pool,
  config: ReturnType<typeof configure>,
  providers: Provider[] = [],
) {
  const app = new Hono<{ Variables: { player: string; binding: string; store: Store } }>();
  if (!config) return app;
  const { players, stores, key } = config;
  const { shop } = pilotServices(pool);
  const refs = references(pool, key);
  app.onError((error, c) =>
    c.json(
      { error: 'Purchases aren’t available right now. Try again in a bit.' },
      error instanceof ShopError ? error.status : 503,
    ),
  );
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  async function reconcile(store: Store, data: Evidence, player: string) {
    check(
      (data.refunded || !players || players.includes(player)) &&
        store.offers.some((o) => o.product === data.product),
    );
    const active = await shop.reconcile(
      {
        id: store.id,
        environment: store.mode,
        expectedAppId: store.appId,
        expectedAccountId: store.accountId,
        async verify() {
          return {
            ...data,
            playerId: player,
            environment: store.mode ?? 'sandbox',
            appId: store.appId,
            accountId: store.accountId,
          };
        },
      },
      undefined,
      player,
    );
    if (active) await data.acknowledge?.();
    return active;
  }

  for (const store of stores) {
    if (!store.notification) continue;
    app.post(`/webhooks/${store.id}`, bodyLimit({ maxSize: 128 * 1024 }), async (c) => {
      const handle = await store.notification?.(await c.req.text(), c.req.header('authorization'));
      if (handle) {
        const data = await store.lookup(handle);
        if (data) {
          check(identifier.safeParse(data.binding).success);
          const player = await refs.player(store, data.binding);
          // Deleted accounts must never be recreated by provider deliveries.
          if (player) {
            await refs.save(data.binding, handle);
            await reconcile(store, data, player);
          }
        }
      }
      return c.body(null, 204);
    });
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
    const session =
      token &&
      (
        await pool.query<{ id: string; provider: Provider | null }>(
          `SELECT p.id,i.provider FROM sessions s JOIN players p ON p.id=s.player
           LEFT JOIN identities i ON i.player=p.id WHERE s.digest=$1 AND NOT p.practice`,
          [await hash(token)],
        )
      ).rows[0];
    if (!session) return c.json({ error: 'Session not found' }, 401);
    const player = session.id;
    if (players && !players.includes(player)) return c.notFound();
    if (store.mode === 'live' && (!session.provider || !providers.includes(session.provider)))
      return c.json(
        { error: 'Connect Apple or Google in Account & privacy to make purchases.' },
        403,
      );
    c.set('player', player);
    c.set('store', store);
    c.set('binding', await refs.bind(player, store));
    await next();
  });
  app.get('/v1/billing/:store', async (c) => {
    const store = c.get('store');
    const { appId, mode = 'sandbox', id } = store;
    const offers = store.pricedOffers ? await store.pricedOffers() : store.offers;
    const canManage = id === 'stripe' && (await refs.hasClub(c.get('binding')));
    return c.json({
      appId,
      mode,
      canManage,
      offers: offers.filter((o) => !o.endsAt || o.endsAt > Date.now() + 3600000),
      binding: c.get('binding'),
    } satisfies BillingOptions);
  });
  app.post('/v1/billing/:store', async (c) => {
    const parsed = billingAction.safeParse(await c.req.json().catch(() => null));
    check(parsed.success);
    const action = parsed.data;
    const { player, store, binding } = c.var;
    if (action.kind === 'manage') {
      check(store.id === 'stripe' && store.portal);
      const previous = await refs.previous(binding, 'club');
      check(previous);
      return c.json({ url: await store.portal(binding, previous.reference) });
    }
    if (action.kind === 'checkout') {
      const product = action.product;
      check(
        store.id === 'stripe' && store.checkout && store.offers.some((o) => o.product === product),
      );
      const attempt = await refs.attempt(binding, product);
      const previous = await refs.previous(binding, product);
      if (previous) {
        const prior = await store.lookup(previous);
        if (prior) {
          check(prior.binding === binding && prior.product === product);
          await reconcile(store, prior, player);
          check(!prior.recurring);
        }
      }
      check(!(await shop.shop(player)).products.includes(product));
      const { reference, url } = await store.checkout(binding, product, attempt);
      const handle = { reference, subscription: false };
      await refs.save(binding, handle);
      await refs.remember(binding, product, attempt, handle);
      return c.json({ url });
    }
    async function verify(handle: Handle, save: boolean) {
      const data = await store.lookup(handle);
      if (!data) return 0;
      check(data.binding === binding);
      if (save) await refs.save(binding, handle);
      const active = await reconcile(store, data, player);
      return save && !active ? 0 : 1;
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
