import {
  contactReport,
  groupSafety,
  deleteProfile,
  friendEdit,
  groupCreate,
  groupJoin,
  homeDigest,
  identifier,
  page,
  lineSharing,
  profileEdit,
  recover,
} from '@fimb/contracts';
import { Hono, type Context } from 'hono';
import type { Store } from '../store.ts';
import { checkLabel, type Clock, random, SocialError, week } from './model.ts';

export function secret() {
  return random.id() + random.id();
}
export async function hash(token: string) {
  const bytes = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(token));
  return Array.from(new Uint8Array(bytes), (n) => n.toString(16).padStart(2, '0')).join('');
}
function bearer(c: Context) {
  const auth = c.req.header('Authorization');
  if (!auth?.startsWith('Bearer ') || !auth.slice(7))
    throw new SocialError(401, 'Session not found');
  return auth.slice(7);
}
export function sessionDigest(c: Context) {
  return hash(bearer(c));
}
export const json = (c: Context) => c.req.json().catch(() => null);
const invalid = (c: Context) =>
  c.json({ error: 'Double-check what you entered and try again.' }, 400);

export function social(store: Store, clock: Clock, invited?: readonly string[], botsOnly = false) {
  const app = new Hono();
  app.get('/home', async (c) => {
    const input = page.safeParse(c.req.query());
    if (!input.success) return invalid(c);
    const token = bearer(c);
    const home = await store.home(await hash(token), input.data, clock);
    if (invited) {
      const wildcard = invited.includes('*');
      const matching = wildcard || invited.includes(home.profile.id);
      home.pilot = { matching, ...(matching && botsOnly && { bots: true as const }) };
      if (wildcard && !botsOnly && !home.profile.provider) home.quickPlayRequiresLink = true;
    }
    // Compare only the complete, authorized response, including time-dependent turns.
    const digest = c.req.header('X-Home-Digest');
    const nonce = digest?.match(/^([a-f0-9-]{36})\.[A-Za-z0-9+/]{43}=$/)?.[1];
    if (!nonce) return c.json(home);
    const body = JSON.stringify(home);
    if (digest === (await homeDigest(token, input.data.cursor, body, nonce))) {
      // Acknowledge only this request's random nonce. Never echo the signed digest.
      c.header('X-Home-Unchanged', nonce);
      c.header('Access-Control-Expose-Headers', 'X-Home-Unchanged');
      return c.body(null, 204);
    }
    return c.body(body, 200, { 'Content-Type': 'application/json' });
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
  app.post('/friends/code', async (c) => {
    const digest = await sessionDigest(c);
    const now = clock();
    await store.throttle(digest, 'invites', now);
    const code = Array.from(crypto.getRandomValues(new Uint8Array(10)), (x) =>
      x.toString(16).padStart(2, '0'),
    ).join('');
    const expiresAt = now + week;
    await store.friendCode(digest, { hash: await hash(code), expiresAt });
    return c.json({ code, expiresAt }, 201);
  });
  app.delete('/friends/code', async (c) => {
    await store.friendCode(await sessionDigest(c));
    return c.body(null, 204);
  });
  app.get('/friends', async (c) => {
    const input = page.safeParse(c.req.query());
    if (!input.success) return invalid(c);
    return c.json(await store.friends(await sessionDigest(c), input.data, clock()));
  });
  app.post('/friends', async (c) => {
    const input = friendEdit.safeParse(await json(c));
    if (!input.success) return invalid(c);
    const digest = await sessionDigest(c);
    if (input.data.action === 'request') await store.throttle(digest, 'requests', clock());
    const edit = input.data;
    await store.friend(
      digest,
      edit.action === 'request' ? { action: edit.action, codeHash: await hash(edit.code) } : edit,
      clock,
    );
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
  for (const kind of ['sharing', 'style'])
    app.post(`/groups/:id/${kind}`, async (c) => {
      const id = identifier.safeParse(c.req.param('id'));
      const input = lineSharing.safeParse(await json(c));
      if (!id.success || !input.success) return invalid(c);
      await store.group(
        await sessionDigest(c),
        id.data,
        kind === 'style'
          ? input.data.allow
            ? 'showStyle'
            : 'hideStyle'
          : input.data.allow
            ? 'allowLines'
            : 'hideLines',
        clock,
      );
      return c.body(null, 204);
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
