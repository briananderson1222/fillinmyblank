import {
  contactReport,
  groupSafety,
  deleteProfile,
  friendEdit,
  groupCreate,
  groupJoin,
  identifier,
  page,
  profileEdit,
  recover,
} from '@fimb/contracts';
import { Hono, type Context } from 'hono';
import type { Store } from '../store.ts';
import { checkLabel, type Clock, random, SocialError } from './model.ts';

export function secret() {
  return random.id() + random.id();
}
export async function hash(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}
export function sessionDigest(c: Context) {
  const auth = c.req.header('Authorization');
  if (!auth?.startsWith('Bearer ') || !auth.slice(7))
    throw new SocialError(401, 'Session not found');
  return hash(auth.slice(7));
}
export const json = (c: Context) => c.req.json().catch(() => null);
const invalid = (c: Context) => c.json({ error: 'Check your input' }, 400);

export function social(store: Store, clock: Clock, invited?: readonly string[]) {
  const app = new Hono();
  app.get('/home', async (c) => {
    const input = page.safeParse(c.req.query());
    if (!input.success) return invalid(c);
    const home = await store.home(await sessionDigest(c), input.data, clock);
    if (invited)
      home.pilot = { matching: invited.includes('*') || invited.includes(home.profile.id) };
    return c.json(home);
  });
  app.get('/profile', async (c) => c.json(await store.profile(await sessionDigest(c))));
  app.patch('/profile', async (c) => {
    const input = profileEdit.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const digest = await sessionDigest(c);
    if (input.data.name) {
      await store.throttle(digest, 'names', clock());
      checkLabel(input.data.name);
    }
    return c.json(await store.profile(digest, input.data));
  });
  app.delete('/profile', async (c) => {
    const digest = await sessionDigest(c);
    const input = deleteProfile.safeParse(await json(c));
    if (!input.success) return invalid(c);
    await store.deleteProfile(digest, input.data.confirm === 'DELETE PRACTICE', clock);
    return c.body(null, 204);
  });
  app.post('/profile/recovery', async (c) => {
    const code = secret();
    await store.recovery(await sessionDigest(c), await hash(code));
    return c.json({ code }, 201);
  });
  app.post('/sessions/recover', async (c) => {
    const input = recover.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const token = secret();
    await store.recover(await hash(input.data.code), await hash(token));
    return c.json({ token }, 201);
  });
  app.get('/friends', async (c) => {
    const input = page.safeParse(c.req.query());
    if (!input.success) return invalid(c);
    return c.json(await store.friends(await sessionDigest(c), input.data));
  });
  app.post('/friends', async (c) => {
    const input = friendEdit.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const digest = await sessionDigest(c);
    if (input.data.action === 'request') await store.throttle(digest, 'requests', clock());
    await store.friend(digest, input.data, clock);
    return c.body(null, 204);
  });
  app.post('/friends/report', async (c) => {
    const input = contactReport.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const digest = await sessionDigest(c);
    await store.throttle(digest, 'reports', clock());
    await store.safety(digest, input.data, clock);
    return c.body(null, 204);
  });
  app.post('/groups/:id/safety', async (c) => {
    const id = identifier.safeParse(c.req.param('id'));
    const input = groupSafety.safeParse(await json(c));
    if (!id.success || !input.success) return invalid(c);
    const digest = await sessionDigest(c);
    if (input.data.action !== 'block')
      await store.throttle(
        digest,
        input.data.action === 'remove' ? 'removals' : 'reports',
        clock(),
      );
    await store.safety(digest, { ...input.data, circleId: id.data }, clock);
    return c.body(null, 204);
  });
  app.post('/groups', async (c) => {
    const input = groupCreate.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const session = await sessionDigest(c);
    await store.throttle(session, 'groups', clock());
    return c.json(await store.enter({ session, ...input.data }, clock), 201);
  });
  app.post('/groups/join', async (c) => {
    const input = groupJoin.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const session = await sessionDigest(c);
    await store.throttle(session, 'groups', clock());
    return c.json(await store.enter({ session, ...input.data }, clock), 201);
  });
  for (const [method, path, action] of [
    ['GET', '/groups/:id', 'read'],
    ['POST', '/groups/:id/invite', 'rotate'],
    ['DELETE', '/groups/:id/invite', 'revoke'],
    ['DELETE', '/groups/:id', 'leave'],
  ] as const) {
    app.on(method, path, async (c) => {
      const id = identifier.safeParse(c.req.param('id'));
      if (!id.success) return invalid(c);
      const digest = await sessionDigest(c);
      if (action === 'rotate') await store.throttle(digest, 'invites', clock());
      const result = await store.group(digest, id.data, action, clock);
      return action === 'leave' ? c.body(null, 204) : c.json(result);
    });
  }
  return app;
}
