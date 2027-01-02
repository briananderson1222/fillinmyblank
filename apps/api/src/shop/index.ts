import { shopCircle, shopCommand } from '@fimb/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import { ShopError, type ShopService } from './service.ts';

export {
  shopService,
  ShopError,
  type ShopService,
  type ShopAccess,
  type EntitlementProvider,
  type VerifiedReceipt,
} from './service.ts';
export { MemoryShop, type Receipt, type ShopStore } from './store.ts';
export { postgresShop } from './postgres.ts';

type Session = { playerId: string; practice?: boolean; automated?: boolean };

// Mount under /v1. Resolve the bearer through Social on each request.
export function shopRouter(
  service: ShopService,
  resolve: (token: string) => Promise<Session | undefined>,
  consume?: (playerId: string) => Promise<number>,
) {
  const app = new Hono<{ Variables: { playerId: string } }>();
  app.use('/shop/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const session = token ? await resolve(token) : undefined;
    if (!session) return c.json({ error: 'Session not found' }, 401);
    if (session.practice || session.automated)
      return c.json({ error: 'Set up a profile to use the shop.' }, 403);
    c.set('playerId', session.playerId);
    await next();
  });
  app.onError((error, c) => {
    if (error instanceof ShopError) return c.json({ error: error.message }, error.status);
    return c.json({ error: 'Shop unavailable' }, 500);
  });
  app.get('/shop', async (c) => {
    const player = c.get('playerId');
    // Checking a frame doesn't open the wallet or claim pending rewards.
    if (c.req.query('view') === 'products') return c.json(await service.products(player));
    await consume?.(player);
    return c.json(await service.shop(player));
  });
  app.post('/shop', bodyLimit({ maxSize: 2048 }), async (c) => {
    const parsed = shopCommand.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid shop action' }, 400);
    return c.json(await service.shop(c.get('playerId'), parsed.data));
  });
  app.get('/shop/groups/:circleId', async (c) => {
    const id = shopCircle.safeParse(c.req.param('circleId'));
    if (!id.success) return c.json({ error: 'Invalid group' }, 400);
    return c.json(await service.groupPacks(c.get('playerId'), id.data));
  });
  return app;
}
