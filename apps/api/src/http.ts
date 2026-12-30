import { enter, move } from '@fimb/contracts';
import { playTurn, startPractice, inbox, join, RuleError, type Random } from '@fimb/engine';
import { Hono } from 'hono';
import { cors } from 'hono/cors';
import { bodyLimit } from 'hono/body-limit';
import type { Store } from './store.ts';

const random: Random = {
  id: () => crypto.randomUUID(),
  index: (max) => Math.floor(Math.random() * max),
};
async function hash(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}
export function api(store?: Store, local = false, clock: () => number = Date.now) {
  const app = new Hono();
  app.use(
    '*',
    cors({
      origin: local
        ? ['http://localhost:8081', 'http://127.0.0.1:8081']
        : ['https://fillinmyblank.com'],
    }),
  );
  app.get('/health', (c) => c.json({ ok: true }));
  app.use('/v1/*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    if (!store) return c.json({ error: 'Game storage unavailable' }, 503);
    await next();
  });
  app.use('/v1/*', bodyLimit({ maxSize: 2048 }));
  app.onError((error, c) => {
    if (error instanceof RuleError) return c.json({ error: error.message }, 409);
    console.error('Request failed', error.name);
    return c.json({ error: 'Try again later' }, 500);
  });
  app.post('/v1/sessions', async (c) => {
    const data = enter.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.json({ error: 'Check your name and invite code' }, 400);
    const { name, invite, practice } = data.data;
    const token = random.id() + random.id();
    const key = { invite: invite ?? random.id(), player: random.id(), digest: await hash(token) };
    const ok = await store?.enter(key, !invite, (state) => {
      join(state, key.player, name, random);
      if (practice) startPractice(state, random);
    });
    if (!ok) return c.json({ error: 'Unknown invite' }, 404);
    return c.json({ token }, 201);
  });
  app.get('/v1/inbox', async (c) => {
    const auth = c.req.header('Authorization');
    const row = auth?.startsWith('Bearer ')
      ? await store?.get(await hash(auth.slice(7)))
      : undefined;
    if (!row) return c.json({ error: 'Session not found' }, 401);
    return c.json(inbox(row.circle, row.player, row.invite, clock()));
  });
  app.post('/v1/moves', async (c) => {
    const data = move.safeParse(await c.req.json().catch(() => null));
    if (!data.success) return c.json({ error: 'Invalid move' }, 400);
    const auth = c.req.header('Authorization');
    const row = auth?.startsWith('Bearer ')
      ? await store?.get(await hash(auth.slice(7)), (state, actor) =>
          playTurn(state, actor, data.data, random, clock()),
        )
      : undefined;
    if (!row) return c.json({ error: 'Session not found' }, 401);
    return c.json(inbox(row.circle, row.player, row.invite, clock()));
  });
  return app;
}
