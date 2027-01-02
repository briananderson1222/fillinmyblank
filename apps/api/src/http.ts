import { enter, identifier, move } from '@fimb/contracts';
import { RuleError } from '@fimb/engine';
import { Hono, type Context } from 'hono';
import { diagnostics } from './diagnostics.ts';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import type { Store } from './store.ts';
import { hash, json, secret, sessionDigest, social } from './social/router.ts';
import { SocialError, view } from './social/model.ts';
import { turn } from './social/turn.ts';

export function publicApi(local: boolean, webOrigin?: string, App = Hono) {
  const app = new App();
  // Let Chrome reuse the initial Authorization preflight for a later signed
  // Home check. Preserve the normal CORS policy for every other header set.
  app.options('/v1/home', async (c, next) => {
    await next();
    if (c.res.headers.get('Access-Control-Allow-Headers')?.toLowerCase() === 'authorization')
      c.header('Access-Control-Allow-Headers', 'authorization,x-home-digest');
  });
  app.use(
    '*',
    cors({
      maxAge: 600,
      origin: local
        ? ['http://localhost:8081', 'http://127.0.0.1:8081', ...(webOrigin ? [webOrigin] : [])]
        : [webOrigin ?? 'https://game.fillinmyblank.com'],
    }),
  );
  app.get('/health', (c) => c.json({ ok: true }));
  return app;
}

export function api(
  store?: Store,
  local = false,
  clock: () => number = Date.now,
  invited?: readonly string[],
  webOrigin?: string,
  botsOnly = false,
  App?: typeof Hono,
) {
  const app = publicApi(local, webOrigin, App);
  app.use('/v1/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!store)
      return c.json(
        { error: 'We’re having trouble connecting right now. Try again in a moment.' },
        503,
      );
    // Social bearers include an absolute deadline covered by the stored
    // digest. Enforce it for every service, including matching and billing.
    const expires = /^Bearer id1\.(\d+)\./i.exec(c.req.header('Authorization') ?? '')?.[1];
    if (expires && Number(expires) <= clock()) return c.json({ error: 'Session expired' }, 401);
    await next();
  });
  app.use('/v1/*', bodyLimit({ maxSize: 2048 }));
  app.onError((error, c) => {
    if (error instanceof SocialError) return c.json({ error: error.message }, error.status);
    if (error instanceof RuleError) return c.json({ error: error.message }, 409);
    console.error('Request failed', error.name);
    return c.json({ error: 'Something went wrong on our end. Try again in a moment.' }, 500);
  });
  if (!store) return app;
  if (!invited) app.get('/v1/identity', (c) => c.json({ providers: [] }));
  diagnostics(app, clock);
  app.route('/v1', social(store, clock, invited, botsOnly));
  app.post('/v1/sessions', async (c) => {
    const data = enter.safeParse(await json(c));
    if (!data.success) return c.json({ error: 'Double-check your nickname and invite code.' }, 400);
    const { name, invite, practice, botCount, title } = data.data;
    const token = secret();
    await store.enter(
      { session: await hash(token), guest: { name, practice, botCount }, invite, title },
      clock,
    );
    return c.json({ token }, 201);
  });
  app.get('/v1/inbox', async (c) => {
    const row = await store.get(await sessionDigest(c));
    return c.json(view(row, clock()));
  });
  const play = async (c: Context) => {
    const data = move.safeParse(await json(c));
    const id = identifier.optional().safeParse(c.req.param('circleId'));
    if (!data.success || !id.success)
      return c.json({ error: 'Couldn’t send that move. Refresh your games and try again.' }, 400);
    const row = await store.get(
      await sessionDigest(c),
      (row, eligible) => turn(row, data.data, clock(), eligible),
      id.data,
      data.data.kind === 'play' || data.data.kind === 'pass' || data.data.kind === 'openBallot'
        ? undefined
        : clock(),
    );
    return c.json(view(row, clock()));
  };
  app.post('/v1/moves', play);
  app.post('/v1/games/:circleId/moves', play);
  return app;
}
