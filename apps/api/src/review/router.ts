import { timingSafeEqual } from 'node:crypto';
import { demoLogin, demoProof, enter } from '@fimb/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import { hash, json } from '../social/router.ts';
import { SocialError } from '../social/model.ts';
import { simulate, table } from './table.ts';

type Workspace = { pool: Pool; dispose: () => Promise<void> };
type Room = Workspace &
  Awaited<ReturnType<typeof table>> & {
    key: string;
    expires: number;
    active: number;
    closed: boolean;
    practice?: string;
    creating?: boolean;
  };
const lifetime = 90 * 60000;

// Never register on the production app. The server entry point owns a separate database.
export function review(keys: string[], create: () => Promise<Workspace>, clock = Date.now) {
  if (keys.length !== 2 || keys[0] === keys[1] || !keys.every((k) => /^[0-9a-f]{64}$/.test(k)))
    throw new Error('Two distinct review key digests required');
  const app = new Hono();
  const rooms = new Set<Room>();
  const opening = new Set<string>();
  let attempts = 0,
    reset = clock() + 60000;
  async function retire(room: Room) {
    if (room.active || !rooms.delete(room)) return;
    room.closed = true;
    await room.dispose();
  }
  async function sweep() {
    await Promise.all([...rooms].filter((r) => r.closed || r.expires <= clock()).map(retire));
  }
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 2048 }));
  app.onError((err, c) =>
    err instanceof SocialError
      ? c.json({ error: err.message }, err.status)
      : c.json({ error: 'The demo is unavailable.' }, 503),
  );
  app.post('/v1/review/start', async (c) => {
    if (clock() >= reset) {
      attempts = 0;
      reset = clock() + 60000;
    }
    if (++attempts > 30) return c.body(null, 429);
    const input = demoLogin.safeParse(await json(c));
    if (c.req.header('Authorization') || !input.success)
      return c.json({ error: 'Check your demo key.' }, 403);
    const digest = await hash(input.data.key);
    const key = keys.find((k) => timingSafeEqual(Buffer.from(k), Buffer.from(digest)));
    if (!key) return c.json({ error: 'Check your demo key.' }, 403);
    await sweep();
    if (opening.has(key) || [...rooms].filter((r) => r.key === key).length >= 3)
      return c.json({ error: 'Please close another demo or try again later.' }, 429);
    opening.add(key);
    try {
      const workspace = await create();
      try {
        const game = await table(workspace.pool);
        rooms.add({
          ...workspace,
          ...game,
          key,
          expires: clock() + lifetime,
          active: 0,
          closed: false,
        });
        return c.json({ token: game.token }, 201);
      } catch (error) {
        await workspace.dispose();
        throw error;
      }
    } finally {
      opening.delete(key);
    }
  });
  app.all('/v1/review/*', async (c) => {
    const auth = c.req.header('Authorization');
    const token = auth?.startsWith('Bearer ') ? auth.slice(7) : '';
    const room =
      token &&
      [...rooms].find(
        (r) => !r.closed && r.expires > clock() && (r.token === token || r.practice === token),
      );
    if (!room) return c.body(null, 401);
    const path = c.req.path.slice('/v1/review/'.length);
    const method = c.req.method;
    const main = token === room.token;
    // Only one creation can be in flight per workspace, even across two fast taps.
    if (path === 'sessions' && room.creating) return c.body(null, 409);
    if (path === 'sessions') room.creating = true;
    room.active++;
    try {
      if (path === 'exit' && method === 'POST') {
        room.closed = true;
        return c.body(null, 204);
      }
      if (path === 'account' && method === 'POST' && main) {
        const proof = demoProof.safeParse(await json(c));
        if (!proof.success) return c.body(null, 400);
        const { key, provider, intent } = proof.data;
        if (!timingSafeEqual(Buffer.from(room.key), Buffer.from(await hash(key))))
          return c.json({ error: 'Check your demo key.' }, 403);
        const result = await simulate(room.pool, provider, intent, token);
        if (!result) {
          room.closed = true;
          return c.body(null, 204);
        }
        room.token = result.token;
        return c.json(result);
      }
      if (path === 'sessions' && method === 'POST' && main) {
        const { data } = enter.safeParse(await json(c));
        if (data?.practice !== true || room.practice) return c.body(null, 400);
        const response = await room.api.request('/v1/sessions', {
          method,
          body: JSON.stringify(data),
        });
        if (response.ok)
          room.practice = ((await response.clone().json()) as { token: string }).token;
        return response;
      }
      // Only authenticated gameplay endpoints, never provider callbacks, delivery or commerce.
      if (
        !/^(?:home|inbox|groups|moves|games|profile|friends|daily|rewards|shop|activity|highlights|rankings|progression|ratings)(?:\/[\w-]+)*$/.test(
          path,
        ) ||
        path.startsWith('activity/device') ||
        path === 'profile/recovery'
      )
        return c.body(null, 404);
      const response = await room.api.request('/v1/' + path + new URL(c.req.url).search, {
        method,
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: method === 'GET' || method === 'HEAD' ? undefined : await c.req.text(),
      });
      if (response.ok && method === 'DELETE' && path === 'profile') {
        if (main) room.closed = true;
        else room.practice = undefined;
      }
      return response;
    } finally {
      if (path === 'sessions') room.creating = false;
      room.active--;
      if (room.closed) await retire(room);
    }
  });
  return {
    app,
    sweep,
    close: async () => {
      for (const room of rooms) room.closed = true;
      await sweep();
    },
  };
}
