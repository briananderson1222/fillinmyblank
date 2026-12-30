import { adminHandoff, type AdminTicket } from '@fimb/contracts';
import { Hono } from 'hono';
import { SignJWT } from 'jose';
import type { Pool } from 'pg';
import { hash, json, sessionDigest } from '../social/router.ts';
import { account } from './links.ts';

// Node only. The existing API middleware enforces the body limit, no-store
// and session deadline. The recipient owns challenge consumption and access.
export function adminRouter(pool: Pool, encoded?: string, clock = Date.now) {
  const app = new Hono();
  if (!encoded || !/^[\w-]{43}$/.test(encoded)) return app;
  const key = Buffer.from(encoded, 'base64url');
  if (key.length !== 32 || key.toString('base64url') !== encoded) return app;

  app.post('/v1/admin/handoff', async (c) => {
    if (c.req.header('Origin') !== 'https://game.fillinmyblank.com')
      return c.json({ error: 'Open the game to continue.' }, 403);
    const input = adminHandoff.safeParse(await json(c));
    if (
      !input.success ||
      new URL(c.req.url).search ||
      c.req.header('Content-Type')?.split(';')[0].trim().toLowerCase() !== 'application/json'
    )
      return c.json({ error: 'Start again from admin.' }, 400);
    const bearer = /^Bearer id1\.([1-9]\d*)\.[\w-]+$/.exec(c.req.header('Authorization') ?? '');
    const until = Number(bearer?.[1]);
    if (!Number.isSafeInteger(until) || until <= clock())
      return c.json({ error: 'Sign in to continue.' }, 401);
    const digest = await sessionDigest(c);
    const actor = await account(pool, digest);
    if (!actor.provider) return c.json({ error: 'A linked account is required.' }, 403);

    const iat = Math.floor(clock() / 1000);
    const exp = Math.min(iat + 60, Math.floor(until / 1000));
    if (exp <= iat) return c.json({ error: 'Session expired' }, 401);
    const ticket = await new SignJWT({
      nonce: input.data.nonce,
      session: await hash(digest),
      until,
    })
      .setProtectedHeader({ alg: 'HS256', typ: 'JWT' })
      .setIssuer('https://api.fillinmyblank.com')
      .setAudience('https://admin.fillinmyblank.com')
      .setSubject(actor.id)
      .setIssuedAt(iat)
      .setExpirationTime(exp)
      .sign(key);
    return c.json({ ticket } satisfies AdminTicket);
  });
  return app;
}
