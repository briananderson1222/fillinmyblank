import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import type { HomeFeed, Session } from '@fimb/contracts';
import { review } from '../apps/api/src/review/router.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const values = () => Array.from({ length: 4 }, () => randomBytes(24).toString('base64url'));
const unused = async (): Promise<never> => {
  throw new Error('unexpected database access');
};
test('password sign-in requires two distinct dedicated secrets and stays off by default', async () => {
  const [a, b, c, d] = await Promise.all(values().map(hash));
  for (const passwords of [[a, d], [b, d], [c, c], [c], [c, ''], [c, 'x'.repeat(64)]]) {
    assert.throws(() => review([a, b], unused, Date.now, { passwords, open: unused }));
  }
  const login = { username: 'apple-review', password: values()[0] };
  assert.equal(
    (
      await review([a, b], unused).app.request('/v1/review/start', {
        method: 'POST',
        body: JSON.stringify(login),
      })
    ).status,
    403,
  );
});

test(
  'reviewers keep their own profile through exit, expiry and rotation; only their own password erases it',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const secrets = values();
    const [a, b, c, d] = await Promise.all(secrets.map(hash));
    const apple = { username: 'apple-review', password: secrets[2] },
      play = { username: 'play-review', password: secrets[3] };
    let now = Date.now(),
      opens = 0;
    const pools = new Map<string, Awaited<ReturnType<typeof pilotDatabase>>>();
    const sandbox = review([a, b], unused, () => now, {
      passwords: [c, d],
      async open(name) {
        opens++;
        const pool = pools.get(name) ?? (await pilotDatabase(t));
        pools.set(name, pool);
        return {
          pool,
          dispose: async (erase) => {
            if (erase) pools.delete(name);
          },
        };
      },
    });
    const send = (path: string, token?: string, body?: unknown, method = body ? 'POST' : 'GET') =>
      sandbox.app.request('/v1/review/' + path, {
        method,
        headers: token ? { Authorization: 'Bearer ' + token } : {},
        body: JSON.stringify(body),
      });
    async function read<T>(response: Response | Promise<Response>) {
      const r = await response;
      assert.ok(r.ok, r.status + ' ' + (!r.ok ? await r.text() : ''));
      assert.equal(r.headers.get('Cache-Control'), 'no-store');
      return (await r.json()) as T;
    }
    const login = async (store: typeof apple) =>
      (await read<Session>(send('start', undefined, store))).token;
    const home = (token: string) => read<HomeFeed>(send('home', token));
    for (const body of [
      { ...play, password: apple.password },
      { ...apple, password: secrets[0] },
      { key: apple.password },
      { ...apple, username: 'other' },
      { ...apple, key: secrets[0] },
    ])
      assert.equal((await send('start', undefined, body)).status, 403);
    assert.equal(opens, 0);
    const [first, other] = await Promise.all([login(apple), login(play)]);
    const { profile, games } = await home(first);
    const otherId = (await home(other)).profile.id;
    assert.notEqual(profile.id, otherId);
    assert.equal((await send('profile', first, { name: 'Maple Finch' }, 'PATCH')).status, 200);
    const seat = games[0].inbox.seats.find((s) => s.mine);
    assert.ok(seat && seat.turn.kind === 'judge');
    await read(
      send('games/' + games[0].circleId + '/moves', first, {
        kind: 'crown',
        seat: seat.id,
        answer: seat.turn.answers[0].id,
      }),
    );
    const practice = await read<Session>(
      send('sessions', first, { name: 'Player', practice: true, botCount: 3 }),
    );
    assert.equal((await send('exit', first, {})).status, 204);
    for (const token of [first, practice.token])
      assert.equal((await send('home', token)).status, 401);
    const again = await login(apple);
    const restored = await home(again);
    assert.equal(restored.profile.id, profile.id);
    assert.equal(restored.profile.name, 'Maple Finch');
    assert.equal(restored.games[0].circleId, games[0].circleId);
    assert.notEqual(restored.games[0].inbox.seats.find((s) => s.mine)?.turn.kind, 'judge');
    assert.equal(
      (await pools.get(apple.username)?.query('SELECT FROM players WHERE practice'))?.rowCount,
      0,
    );
    const rotated = await login(apple);
    assert.notEqual(rotated, again);
    assert.equal((await send('home', again)).status, 401);
    assert.equal(
      (await send('account', rotated, { intent: 'link', provider: 'apple', key: secrets[0] }))
        .status,
      400,
    );
    assert.equal((await send('account', rotated, { password: apple.password })).status, 400);
    assert.equal(
      (await send('account', rotated, { password: play.password, confirm: 'DELETE' })).status,
      403,
    );
    assert.equal(
      (await send('account', rotated, { password: apple.password, confirm: 'DELETE' })).status,
      204,
    );
    assert.equal((await send('home', rotated)).status, 401);
    assert.notEqual((await home(await login(apple))).profile.id, profile.id);
    now += 91 * 60000;
    await sandbox.sweep();
    assert.equal((await send('home', other)).status, 401);
    assert.equal((await home(await login(play))).profile.id, otherId);
    await sandbox.close();
  },
);
