import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { review } from '../apps/api/src/review/router.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { pilotDatabase } from './pilot-fixture.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import type { HomeFeed, Session } from '@fimb/contracts';

test(
  'review workspaces isolate sessions, identities, moves, practice and deletion',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const keys = [randomBytes(24).toString('base64url'), randomBytes(24).toString('base64url')];
    let now = Date.now(),
      created = 0,
      disposed = 0;
    const sandbox = review(
      await Promise.all(keys.map(hash)),
      async () => {
        created++;
        return {
          pool: await pilotDatabase(t),
          dispose: async () => {
            disposed++;
          },
        };
      },
      () => now,
    );
    const send = (path: string, token?: string, body?: unknown, method = body ? 'POST' : 'GET') =>
      sandbox.app.request('/v1/review/' + path, {
        method,
        body: JSON.stringify(body),
        headers: token ? { Authorization: 'Bearer ' + token } : {},
      });
    const read = async <T>(path: string, token?: string, body?: unknown) => {
      const r = await send(path, token, body);
      assert.ok(r.ok, path + ' ' + r.status + ' ' + (!r.ok ? await r.text() : ''));
      assert.equal(r.headers.get('Cache-Control'), 'no-store');
      return (await r.json()) as T;
    };
    assert.equal((await send('start', undefined, { key: 'A'.repeat(32) })).status, 403);
    assert.equal(created, 0);
    const live = pilot(await pilotDatabase(t));
    assert.equal(
      (
        await live.request('/v1/review/start', {
          method: 'POST',
          body: JSON.stringify({ key: keys[0] }),
        })
      ).status,
      404,
    );
    const { token } = await read<Session>('start', undefined, { key: keys[0] });
    const second = await read<Session>('start', undefined, { key: keys[1] });
    assert.equal(
      (await live.request('/v1/home', { headers: { Authorization: 'Bearer ' + token } })).status,
      401,
    );
    assert.equal((await send('home', 'anything')).status, 401);
    for (const path of [
      'identity/start',
      'billing',
      'admin/handoff',
      'activity/device',
      'ads',
      'sessions/recover',
    ])
      assert.equal((await send(path, token, {})).status, 404);
    const a = await read<HomeFeed>('home', token),
      b = await read<HomeFeed>('home', second.token);
    assert.notEqual(a.profile.id, b.profile.id);
    assert.equal(a.profile.provider, 'email');
    const { circleId, inbox } = a.games[0];
    assert.equal(inbox.invite, '');
    const seat = inbox.seats.find((s) => s.mine);
    assert.ok(seat && seat.turn.kind === 'judge');
    assert.ok(inbox.seats.some((s) => s.turn.kind === 'answer'));
    const move = { kind: 'crown', seat: seat.id, answer: seat.turn.answers[0].id };
    assert.equal((await send('games/' + circleId + '/moves', second.token, move)).status, 404);
    await read('games/' + circleId + '/moves', token, move);
    const practice = await read<Session>('sessions', token, {
      name: 'Player',
      practice: true,
      botCount: 4,
    });
    await read('inbox', practice.token);
    assert.equal(
      (await send('profile', practice.token, { confirm: 'DELETE PRACTICE' }, 'DELETE')).status,
      204,
    );
    assert.equal((await send('inbox', practice.token)).status, 401);
    const link = { intent: 'link', provider: 'google', key: keys[0] };
    assert.equal((await send('account', token, { ...link, key: keys[1] })).status, 403);
    const next = await read<Session>('account', token, link);
    assert.equal((await send('home', token)).status, 401);
    assert.deepEqual((await read<HomeFeed>('home', next.token)).profile.providers, [
      'email',
      'google',
    ]);
    const removed = await read<Session>('account', next.token, { ...link, intent: 'disconnect' });
    const verified = await read<Session>('account', removed.token, {
      ...link,
      provider: 'email',
      intent: 'verify',
    });
    assert.deepEqual((await read<HomeFeed>('home', verified.token)).profile.providers, ['email']);
    for (const path of ['shop', 'rewards', 'daily?live=1', 'friends'])
      await read(path, verified.token);
    const erase = { intent: 'erase', provider: 'email', key: keys[0] };
    assert.equal((await send('account', verified.token, erase)).status, 400);
    assert.equal(
      (await send('account', verified.token, { ...erase, confirm: 'DELETE' })).status,
      204,
    );
    assert.equal((await send('home', verified.token)).status, 401);
    const fresh = await read<Session>('start', undefined, { key: keys[0] });
    assert.notEqual((await read<HomeFeed>('home', fresh.token)).profile.id, a.profile.id);
    assert.equal((await send('exit', fresh.token, {})).status, 204);
    assert.equal((await send('home', fresh.token)).status, 401);
    now += 91 * 60000;
    assert.equal((await send('home', second.token)).status, 401);
    await sandbox.sweep();
    assert.equal(disposed, 3);
  },
);

test('a late demo response can never send credentials to the player API', async () => {
  const { demoGuest, saveDemo, demoRoute } = await import('../apps/game/src/review.ts');
  const token = 'demo.' + randomBytes(32).toString('hex');
  saveDemo(token, false);
  saveDemo('demo.practice', true);
  assert.equal(demoGuest(false), token);
  assert.equal(demoGuest(true), 'demo.practice');
  assert.throws(() => saveDemo('regular', false));
  assert.throws(() => demoRoute('identity/start'));
  assert.throws(() => demoRoute('home', 'real-token'));
  saveDemo(null, false);
  assert.throws(() => demoRoute('review/start', 'real-token'));
  assert.equal(demoGuest(false), undefined);
  assert.equal(demoGuest(true), undefined);
  assert.deepEqual(demoRoute('daily?live=1', token), {
    path: 'review/daily?live=1',
    token: token.slice(5),
  });
  assert.throws(() => demoRoute('../home', token));
  assert.deepEqual(demoRoute('home', 'regular'), { path: 'home', token: 'regular' });
});
