import assert from 'node:assert/strict';
import { randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { Challenge, HomeFeed, IdentityStart, Session } from '@fimb/contracts';
import { api } from '../apps/api/src/http.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { identityRouter } from '../apps/api/src/identity/index.ts';
import { enabled } from '../apps/api/src/identity/providers.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const db = { skip: !process.env.TEST_DATABASE_URL };
const address = 'player@example.invalid';
const settings = {
  IDENTITY_API_ORIGIN: 'https://api.example.invalid',
  IDENTITY_WEB_ORIGIN: 'https://play.example.invalid',
  IDENTITY_EMAIL_KEY: randomBytes(32).toString('base64url'),
  IDENTITY_EMAIL_FROM: 'codes@example.invalid',
  RESEND_API_KEY: 're_synthetic_delivery_fixture',
};

test('email requires a sender, stable server key, delivery key and secure origins', () => {
  assert.deepEqual(enabled(settings), ['email']);
  for (const key of Object.keys(settings)) {
    assert.deepEqual(enabled({ ...settings, [key]: '' }), []);
    assert.deepEqual(enabled({ ...settings, [key]: 'invalid' }), []);
  }
});

async function setup(t: TestContext) {
  const pool = await pilotDatabase(t);
  const fixture = { now: Date.now(), failure: false, codes: [] as string[] };
  const clock = () => fixture.now;
  const app = api(postgres(pool), false, clock, []);
  app.route(
    '/v1/identity',
    identityRouter(pool, settings, clock, async (url, init) => {
      assert.equal(url, 'https://api.resend.com/emails');
      assert.equal(init.redirect, 'manual');
      assert.equal(init.method, 'POST');
      assert.equal(
        new Headers(init.headers).get('authorization'),
        `Bearer ${settings.RESEND_API_KEY}`,
      );
      const message = JSON.parse(String(init.body));
      assert.equal(message.from, 'Fill in my Blank <codes@example.invalid>');
      assert.equal(message.to.length, 1);
      assert.match(message.to[0], /^[a-z0-9]+@example\.invalid$/);
      const code = message.text.match(/\b[0-9]{8}\b/)?.[0];
      assert.ok(code);
      fixture.codes.push(code);
      if (fixture.failure) return new Response(message.to[0] + code, { status: 302 });
      return Response.json({ id: 'synthetic' });
    }),
  );
  async function call(path: string, body?: unknown, token?: string) {
    const result = await app.request(`/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: {
        'content-type': 'application/json',
        ...(token ? { authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return result;
  }
  async function read<T>(path: string, body?: unknown, token?: string) {
    const result = await call(path, body, token);
    assert.ok(result.ok, `${path} status ${result.status}`);
    return (await result.json()) as T;
  }
  const home = (token: string) => read<HomeFeed>('home', undefined, token);
  const guest = () => read<Session>('sessions', { name: 'Guest' });
  const start = (email = address, intent: IdentityStart['intent'] = 'signIn', token?: string) =>
    call('identity/start', { provider: 'email', email, intent, platform: 'web' }, token);
  async function proof(
    intent: IdentityStart['intent'] = 'signIn',
    token?: string,
    email = address,
  ) {
    const response = await start(email, intent, token);
    assert.equal(response.status, 200);
    const challenge = (await response.json()) as Challenge;
    assert.deepEqual(Object.keys(challenge).sort(), ['nonce', 'state', 'verifier']);
    fixture.now += 60000;
    return {
      state: challenge.state,
      verifier: challenge.verifier,
      code: fixture.codes.at(-1) as string,
    };
  }
  const finish = (body: unknown, token?: string) => read<Session>('identity/finish', body, token);
  return { call, read, start, proof, finish, home, guest, pool, fixture };
}

test(
  'email sign-in creates only after proof and keeps raw addresses and codes out of storage',
  db,
  async (t) => {
    const { call, read, proof, finish, home, pool, fixture } = await setup(t);
    assert.deepEqual(await read('identity'), { providers: ['email'] });
    assert.equal((await call('identity/finish', await proof())).status, 403);
    assert.equal((await pool.query('SELECT FROM players')).rowCount, 0);
    const attempt = await proof('signIn', undefined, ' Player@Example.INValid ');
    const stored = JSON.stringify((await pool.query('SELECT * FROM identity_attempts')).rows);
    for (const part of [
      address,
      attempt.state,
      attempt.verifier,
      settings.IDENTITY_EMAIL_KEY,
      settings.RESEND_API_KEY,
    ])
      assert.ok(!stored.includes(part));
    const sealed = (await pool.query('SELECT sealed FROM identity_attempts')).rows[0].sealed;
    assert.equal(sealed.length, 32);
    assert.ok(!sealed.includes(attempt.code));
    const body = { ...attempt, createIfMissing: true };
    const race = await Promise.all([call('identity/finish', body), call('identity/finish', body)]);
    assert.deepEqual(race.map((r) => r.status).sort(), [201, 403]);
    const result = (await race.find((r) => r.ok)?.json()) as Session;
    assert.deepEqual(result, { token: result.token, created: true });
    const player = await home(result.token);
    assert.equal(player.profile.provider, 'email');
    assert.deepEqual(player.games, []);
    const login = await finish(await proof());
    assert.equal((await call('home', undefined, result.token)).status, 401);
    assert.deepEqual(await home(login.token), {
      ...player,
      profile: { ...player.profile, linkUntil: fixture.now + 300000 },
    });
    const saved = JSON.stringify(
      (await pool.query('SELECT * FROM identities JOIN players ON players.id=identities.player'))
        .rows,
    );
    assert.ok(!saved.includes(address));
    assert.equal(
      (
        await call(
          'identity/finish',
          { ...(await proof('erase', login.token)), confirm: 'DELETE' },
          login.token,
        )
      ).status,
      204,
    );
    assert.equal((await pool.query('SELECT FROM players')).rowCount, 0);
    assert.equal((await pool.query('SELECT FROM identities')).rowCount, 0);
  },
);

test(
  'guest link, disconnect and erase require the initiating session and same mailbox',
  db,
  async (t) => {
    const { call, proof, finish, guest, home } = await setup(t);
    const user = await guest();
    const stranger = await guest();
    const before = await home(user.token);
    const link = await proof('link', user.token);
    assert.equal((await call('identity/finish', link, stranger.token)).status, 403);
    const linked = await finish(link, user.token);
    assert.deepEqual((await home(linked.token)).games, before.games);
    assert.equal((await call('home', undefined, user.token)).status, 401);
    const another = await proof('erase', linked.token, 'wrong@example.invalid');
    assert.equal(
      (await call('identity/finish', { ...another, confirm: 'DELETE' }, linked.token)).status,
      403,
    );
    assert.equal(
      (await call('identity/finish', await proof('erase', linked.token), linked.token)).status,
      400,
    );
    assert.equal((await home(linked.token)).profile.provider, 'email');
    const detached = await finish(await proof('disconnect', linked.token), linked.token);
    assert.deepEqual(await home(detached.token), before);
    assert.equal((await call('identity/finish', await proof())).status, 403);
  },
);

test(
  'email codes expire, allow five guesses and are bound to one initiating proof',
  db,
  async (t) => {
    const { call, proof, finish, fixture, pool } = await setup(t);
    const old = await proof();
    const current = await proof();
    const reject = async (body: unknown) =>
      assert.equal((await call('identity/finish', body)).status, 403);
    await reject(old);
    await reject({ ...current, verifier: old.verifier });
    const wrong = current.code === '00000000' ? '11111111' : '00000000';
    await Promise.all(Array.from({ length: 5 }, () => reject({ ...current, code: wrong })));
    await reject(current);
    assert.equal((await pool.query('SELECT guesses FROM identity_attempts')).rows[0].guesses, 0);
    const expired = await proof();
    fixture.now += 240000;
    await reject(expired);
    const last = await proof();
    await reject({ ...last, verifier: old.verifier });
    await reject({ ...last, ticket: old.verifier });
    const result = await finish({ ...last, createIfMissing: true });
    assert.ok(result.token);
  },
);

test(
  'email caps are atomic, global and independent of registration or delivery success',
  db,
  async (t) => {
    const { start, call, fixture, pool } = await setup(t);
    for (const provider of ['apple', 'google', 'email']) {
      const email = provider === 'email' ? 'invalid' : address;
      assert.equal(
        (await call('identity/start', { provider, platform: 'ios', intent: 'signIn', email }))
          .status,
        400,
      );
    }
    const simultaneous = await Promise.all([start(), start()]);
    assert.deepEqual(simultaneous.map((r) => r.status).sort(), [200, 429]);
    assert.equal(fixture.codes.length, 1);
    assert.equal((await start(' PLAYER@example.invalid')).status, 429);
    for (let i = 0; i < 4; i++) {
      fixture.now += 60000;
      assert.equal((await start()).status, 200);
    }
    fixture.now += 60000;
    assert.equal((await start()).status, 429);
    fixture.now += 3600000;
    fixture.failure = true;
    const failed = await start();
    assert.equal(failed.status, 403);
    const error = await failed.text();
    assert.ok(!error.includes(address) && !error.includes(fixture.codes[5]));
    assert.equal((await pool.query('SELECT FROM identity_attempts')).rowCount, 0);
    assert.equal((await start()).status, 429);
    fixture.failure = false;
    await pool.query("UPDATE identity_email_limits SET attempts=89 WHERE scope='global'");
    const final = await Promise.all([start('b@example.invalid'), start('c@example.invalid')]);
    assert.deepEqual(final.map((r) => r.status).sort(), [200, 429]);
    assert.equal(fixture.codes.length, 7);
    fixture.now += 86400000;
    assert.equal((await start()).status, 200);
    assert.equal((await pool.query('SELECT FROM identity_email_limits')).rowCount, 2);
  },
);
