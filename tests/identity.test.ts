import assert from 'node:assert/strict';
import { createHash, randomBytes } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { Challenge, IdentityStart, HomeFeed, Session, Provider } from '@fimb/contracts';
import { signOut, finish as finishVerified } from '../apps/api/src/identity/store.ts';
import { enabled, verifyCode } from '../apps/api/src/identity/providers.ts';
import { handoff } from '../apps/game/src/identity/flow.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { identityFixture, signedProviders } from './identity-fixture.ts';

test('pinned issuers, audience, authorized party, signature, age, subject and nonce are required', async () => {
  const { settings, transport, fixture } = await signedProviders();
  assert.deepEqual(enabled({}), []);
  assert.deepEqual(enabled({ ...settings, IDENTITY_WEB_ORIGIN: 'http://example.invalid' }), []);
  assert.deepEqual(enabled({ ...settings, APPLE_KEY_ID: '' }), ['google']);
  const action = { intent: 'signIn', provider: 'google', platform: 'android' } as const;
  fixture.nonce = 'expected';
  const run = () =>
    verifyCode(
      settings,
      action,
      { nonce: fixture.nonce, verifier: 'test' },
      'synthetic code',
      () => fixture.now,
      transport,
    );
  const verified = await run();
  assert.match(verified.subject, /^[0-9a-f]{64}$/);
  for (const claims of [
    { iss: 'https://example.invalid' },
    { aud: 'another' },
    { aud: [settings.GOOGLE_CLIENT_ID, 'another'] },
    { azp: 'other' },
    { nonce: 'other' },
    { exp: 0 },
    { iat: 0 },
    { sub: '' },
  ]) {
    fixture.claims = claims;
    await assert.rejects(run, { status: 403 });
  }
  fixture.claims = {};
  fixture.swapSignature = true;
  await assert.rejects(run, { status: 403 });
});

const db = { skip: !process.env.TEST_DATABASE_URL };
async function setup(t: TestContext, email = false) {
  const { app, pool, fixture, settings } = await identityFixture(t, email);
  async function call(
    path: string,
    token?: string,
    body?: unknown,
    method = body ? 'POST' : 'GET',
  ) {
    const result = await app.request(`/v1/${path}`, {
      method,
      headers: {
        'Content-Type': 'application/json',
        ...(token ? { Authorization: `Bearer ${token}` } : {}),
      },
      body: JSON.stringify(body),
    });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    return result;
  }
  async function read<T>(path: string, token?: string, body?: unknown) {
    const r = await call(path, token, body);
    assert.ok(r.ok, `${path} returned ${r.status}`);
    return (await r.json()) as T;
  }
  const guest = () => read<Session>('sessions', undefined, { name: 'Guest' });
  const home = (token: string) => read<HomeFeed>('home', token);
  const start = (
    intent: IdentityStart['intent'],
    provider: Provider,
    platform: IdentityStart['platform'],
    token?: string,
  ) =>
    read<Challenge>('identity/start', token, {
      intent,
      provider,
      platform,
      email: provider === 'email' ? 'player@example.invalid' : undefined,
    });
  async function callback(state: string, provider: Provider) {
    const params = new URLSearchParams({ state, code: 'synthetic code' });
    return provider === 'apple'
      ? app.request('/v1/identity/callback/apple', {
          method: 'POST',
          headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: params.toString(),
        })
      : call(`identity/callback/google?${params}`);
  }
  async function proof(
    intent: IdentityStart['intent'],
    provider: Provider,
    platform: IdentityStart['platform'],
    token?: string,
  ) {
    const flow = await start(intent, provider, platform, token);
    fixture.nonce = flow.nonce;
    const extra =
      intent === 'create' ? { name: 'Sky' } : intent === 'erase' ? { confirm: 'DELETE' } : {};
    if (provider === 'email') {
      fixture.now += 60000;
      return { state: flow.state, verifier: flow.verifier, code: fixture.code, ...extra };
    }
    if (platform === 'ios' && provider === 'apple') {
      assert.equal(flow.url, undefined);
      return { state: flow.state, verifier: flow.verifier, code: 'synthetic code', ...extra };
    }
    const params = new URL(flow.url ?? '').searchParams;
    assert.equal(
      params.get('redirect_uri'),
      `${settings.IDENTITY_API_ORIGIN}/v1/identity/callback/${provider}`,
    );
    assert.equal(params.get('state'), flow.state);
    assert.equal(params.get('nonce'), flow.nonce);
    if (provider === 'google') {
      assert.equal(params.get('scope'), 'openid');
      assert.equal(
        params.get('code_challenge'),
        createHash('sha256').update(flow.verifier).digest('base64url'),
      );
    } else assert.equal(params.get('response_mode'), 'form_post');
    const result = await callback(flow.state, provider);
    assert.equal(result.status, 303);
    const location = result.headers.get('location') ?? '';
    assert.equal(
      location.split('#')[0],
      platform === 'web'
        ? `${settings.IDENTITY_WEB_ORIGIN}/identity.html`
        : 'fillinmyblank://identity',
    );
    assert.ok(!location.includes('synthetic') && !location.includes(flow.verifier));
    assert.throws(() => handoff(flow, `wrong.${'a'.repeat(43)}`));
    return { ...handoff(flow, location.split('#')[1]), ...extra };
  }
  const finish = (body: unknown, token?: string) => read<Session>('identity/finish', token, body);
  return { pool, fixture, call, read, guest, home, start, proof, callback, finish };
}

test(
  'one sign-in creates only on request, then restores the edited profile and games',
  db,
  async (t) => {
    const { call, proof, read, finish, home, fixture, pool } = await setup(t);
    fixture.claims = { name: 'Provider Name' };
    const ids = new Set();
    for (const provider of ['apple', 'google'] as const) {
      const platform = provider === 'apple' ? 'ios' : 'android';
      const attempt = await proof('signIn', provider, platform);
      assert.equal((await call('identity/finish', undefined, attempt)).status, 403);
      assert.equal((await pool.query('SELECT FROM players')).rowCount, ids.size);
      const input = { ...(await proof('signIn', provider, platform)), createIfMissing: true };
      const result = await finish(input);
      assert.deepEqual(result, { token: result.token, created: true });
      assert.equal((await call('identity/finish', undefined, input)).status, 403);
      const { profile, games } = await home(result.token);
      assert.equal(profile.provider, provider);
      assert.match(profile.name, /^[A-Z][a-z]+ [A-Z][a-z]+ [0-9]{4}$/);
      assert.notEqual(profile.name, fixture.claims.name);
      assert.deepEqual(games, []);
      ids.add(profile.id);
      assert.equal((await call('profile', result.token, { name: 'Maple' }, 'PATCH')).status, 200);
      await read('groups', result.token, { title: 'Game night' });
      const before = await home(result.token);
      assert.equal(before.profile.name, 'Maple');
      assert.equal(before.games.length, 1);
      const returning = await finish({
        ...(await proof('signIn', provider, 'web')),
        createIfMissing: true,
      });
      assert.deepEqual(returning, { token: returning.token });
      assert.equal((await call('home', result.token)).status, 401);
      assert.deepEqual(await home(returning.token), before);
      const strict = await finish(await proof('signIn', provider, platform));
      assert.deepEqual(await home(strict.token), before);
    }
    assert.equal(ids.size, 2, 'the same subject at different providers must not merge');
  },
);

test('only sign-in may opt into creation, before any exchange or revocation', db, async (t) => {
  const { guest, call, proof, finish, fixture, home } = await setup(t);
  const user = await guest();
  const reject = async (intent: IdentityStart['intent'], token?: string) => {
    const attempt = await proof(intent, 'apple', 'ios', token);
    const body = { ...attempt, createIfMissing: intent !== 'signIn' };
    assert.equal((await call('identity/finish', token, body)).status, 400);
  };
  await reject('signIn');
  await reject('create');
  await reject('link', user.token);
  assert.equal(fixture.exchanges.length, 0);
  const linked = await finish(await proof('link', 'apple', 'ios', user.token), user.token);
  await reject('disconnect', linked.token);
  await reject('erase', linked.token);
  assert.equal(fixture.exchanges.length, 1);
  assert.deepEqual(fixture.revoked, []);
  assert.equal((await home(linked.token)).profile.provider, 'apple');
});

test(
  'concurrent verified first sign-ins share a profile and rotate one live bearer',
  db,
  async (t) => {
    const { pool, call } = await setup(t);
    const attempt = {
      intent: 'signIn',
      provider: 'google',
      platform: 'web',
      player: null,
      bearer: null,
      sealed: null,
      nonce: 'synthetic',
      expires: String(Date.now() + 60000),
    } as const;
    const signIn = () =>
      finishVerified(pool, attempt, 'verified subject', Date.now, { createIfMissing: true });
    const results = await Promise.all([signIn(), signIn()]);
    assert.equal(results.filter((r) => r?.created).length, 1);
    const statuses = await Promise.all(
      results.map(async (r) => (await call('home', r?.token)).status),
    );
    assert.deepEqual(statuses.sort(), [200, 401]);
    assert.equal((await pool.query('SELECT FROM players')).rowCount, 1);
    assert.equal((await pool.query('SELECT FROM identities')).rowCount, 1);
    assert.equal((await pool.query('SELECT FROM sessions')).rowCount, 1);
  },
);

test(
  'guest links, returns on another device and signs out, with no email merging or reusable proof',
  db,
  async (t) => {
    const { guest, home, read, proof, finish, call, callback, pool, fixture } = await setup(t);
    const a = await guest(),
      b = await guest();
    const original = await home(a.token);
    const recovery = await read<{ code: string }>('profile/recovery', a.token, {});
    assert.equal((await call('identity/sign-out', b.token, {})).status, 403);
    const link = await proof('link', 'google', 'web', a.token);
    const stored = JSON.stringify((await pool.query('SELECT * FROM identity_attempts')).rows);
    for (const value of [link.state, link.verifier, a.token, 'synthetic code'])
      assert.ok(!stored.includes(value));
    assert.equal((await callback(link.state, 'google')).status, 403);
    assert.equal((await call('identity/finish', b.token, link)).status, 403);
    assert.equal(
      (await call('identity/finish', a.token, { ...link, verifier: 'a'.repeat(43) })).status,
      403,
    );
    const races = await Promise.all([
      call('identity/finish', a.token, link),
      call('identity/finish', a.token, link),
    ]);
    assert.deepEqual(races.map((r) => r.status).sort(), [201, 403]);
    assert.equal(fixture.exchanges.length, 1);
    assert.equal(fixture.exchanges[0].get('code_verifier'), link.verifier);
    const linked = (await races.find((r) => r.ok)?.json()) as Session;
    const updated = await home(linked.token);
    assert.equal(updated.profile.provider, 'google');
    assert.equal(updated.profile.id, original.profile.id);
    assert.deepEqual(updated.games, original.games);
    assert.equal((await call('home', a.token)).status, 401);
    assert.equal((await call('sessions/recover', undefined, recovery)).status, 401);
    assert.equal((await call('profile/recovery', linked.token, {})).status, 403);
    assert.equal(
      (await call('profile', linked.token, { confirm: 'DELETE' }, 'DELETE')).status,
      403,
    );
    assert.equal(
      (await call('identity/finish', b.token, await proof('link', 'google', 'web', b.token)))
        .status,
      403,
    );
    const bProfile = (await home(b.token)).profile;
    assert.equal(bProfile.provider, undefined);
    const bCode = await read<{ code: string }>('profile/recovery', b.token, {});
    assert.equal((await call('identity/sign-out', b.token, {})).status, 204);
    assert.equal((await call('home', b.token)).status, 401);
    const recovered = await read<Session>('sessions/recover', undefined, bCode);
    assert.deepEqual((await home(recovered.token)).profile, bProfile);
    await pool.query(
      `INSERT INTO push_devices(player,registration,project,app,platform,fingerprint,encrypted,consented)
       VALUES ($1,gen_random_uuid(),gen_random_uuid(),'fixture','ios','fixture',decode('00','hex'),0)`,
      [original.profile.id],
    );
    const returned = await finish(await proof('signIn', 'google', 'ios'));
    assert.equal((await pool.query('SELECT FROM push_devices')).rowCount, 0);
    assert.equal((await call('home', linked.token)).status, 401);
    assert.deepEqual(await home(returned.token), updated);
    fixture.subject = 'someone else';
    const another = await finish(await proof('create', 'google', 'web'));
    assert.notEqual((await home(another.token)).profile.id, updated.profile.id);
    const saved = JSON.stringify(
      (await pool.query('SELECT * FROM identities JOIN sessions USING(player)')).rows,
    );
    for (const value of [
      returned.token,
      another.token,
      fixture.subject,
      'synthetic',
      'example.invalid',
    ])
      assert.ok(!saved.includes(value));
    assert.equal((await call('identity/sign-out', returned.token, {})).status, 204);
    assert.equal((await call('home', returned.token)).status, 401);
    fixture.now += 31 * 86400000;
    assert.equal((await call('home', another.token)).status, 401);
    assert.equal(
      (await call('home', another.token.replace(/\d{13}/, String(fixture.now + 10000)))).status,
      401,
    );
  },
);

test(
  'Apple native and web share a subject, revocation requires a fresh matching grant, erase cascades',
  db,
  async (t) => {
    const { proof, finish, home, fixture, call, pool } = await setup(t);
    const native = await finish(await proof('create', 'apple', 'ios'));
    const id = (await home(native.token)).profile.id;
    assert.equal(fixture.exchanges[0].get('client_id'), 'com.fillinmyblank.game');
    assert.equal(fixture.exchanges[0].has('redirect_uri'), false);
    const web = await finish(await proof('signIn', 'apple', 'web'));
    assert.equal((await home(web.token)).profile.id, id);
    assert.equal(fixture.exchanges[1].get('client_id'), 'com.example.game');
    fixture.subject = 'different';
    assert.equal(
      (await call('identity/finish', web.token, await proof('erase', 'apple', 'web', web.token)))
        .status,
      403,
    );
    assert.deepEqual(fixture.revoked, []);
    fixture.subject = 'synthetic subject';
    fixture.failRevoke = true;
    assert.equal(
      (
        await call(
          'identity/finish',
          web.token,
          await proof('disconnect', 'apple', 'android', web.token),
        )
      ).status,
      403,
    );
    assert.equal((await home(web.token)).profile.provider, 'apple');
    fixture.failRevoke = false;
    const guest = await finish(await proof('disconnect', 'apple', 'android', web.token), web.token);
    assert.equal((await home(guest.token)).profile.provider, undefined);
    assert.equal(
      (await call('identity/finish', undefined, await proof('signIn', 'apple', 'ios'))).status,
      403,
    );
    const linked = await finish(await proof('link', 'google', 'android', guest.token), guest.token);
    await proof('disconnect', 'google', 'web', linked.token);
    const erase = await proof('erase', 'google', 'web', linked.token);
    assert.equal((await call('identity/finish', linked.token, erase)).status, 204);
    assert.deepEqual(fixture.revoked, [
      'https://appleid.apple.com/auth/revoke',
      'https://oauth2.googleapis.com/revoke',
    ]);
    assert.equal((await call('home', linked.token)).status, 401);
    assert.equal((await pool.query('SELECT FROM players')).rowCount, 0);
    assert.equal((await pool.query('SELECT FROM identities')).rowCount, 0);
    assert.equal(
      (await pool.query('SELECT FROM identity_attempts WHERE player=$1', [id])).rowCount,
      0,
    );
  },
);

test(
  'rejects practice, client identity claims, callback mix-up, expired and stale-session attempts',
  db,
  async (t) => {
    const { guest, read, call, proof, start, callback, fixture, pool } = await setup(t);
    const solo = await read<Session>('sessions', undefined, { name: 'Test', practice: true });
    const action = { provider: 'apple', platform: 'web', intent: 'link' };
    assert.equal((await call('identity/start', solo.token, action)).status, 403);
    const user = await guest();
    assert.equal(
      (await call('identity/start', user.token, { ...action, client_id: 'another' })).status,
      400,
    );
    const flow = await start('link', 'apple', 'web', user.token);
    assert.equal((await callback(flow.state, 'google')).status, 403);
    fixture.now += 300001;
    assert.equal((await callback(flow.state, 'apple')).status, 403);
    const old = await proof('link', 'google', 'android', user.token);
    const recovery = await read<{ code: string }>('profile/recovery', user.token, {});
    await read('sessions/recover', undefined, recovery);
    assert.equal((await call('identity/finish', user.token, old)).status, 401);
    assert.equal((await pool.query('SELECT FROM identities')).rowCount, 0);
    const attempt = await proof('create', 'google', 'web');
    await pool.query("UPDATE identity_attempts SET sealed=decode($2,'hex') WHERE state=$1", [
      await hash(attempt.state),
      '00',
    ]);
    assert.equal((await call('identity/finish', undefined, attempt)).status, 403);
  },
);

test(
  'bundled Worker handles native Apple and email with provider HTTP intercepted',
  db,
  async (t) => {
    const { fixture, settings, transport } = await signedProviders();
    fixture.subject = crypto.randomUUID();
    const email = `${fixture.subject}@example.invalid`;
    let emailCode: string | undefined;
    const bindings = {
      ...settings,
      IDENTITY_EMAIL_KEY: randomBytes(32).toString('base64url'),
      IDENTITY_EMAIL_FROM: 'codes@example.invalid',
      RESEND_API_KEY: 're_synthetic_delivery_fixture',
    };
    const { Miniflare, Response: LocalResponse } = await import('miniflare');
    const { readFileSync } = await import('node:fs');
    const { connect } = await import('../apps/api/src/pool.ts');
    const { migrate } = await import('../apps/api/src/migrate.ts');
    const connectionString = process.env.TEST_DATABASE_URL;
    assert.ok(connectionString);
    const pool = connect(connectionString, 1);
    t.after(() => pool.end());
    await migrate(pool);
    const worker = new Miniflare({
      workers: [
        {
          config: {
            name: 'fimb-identity',
            compatibilityDate: '2026-06-01',
            compatibilityFlags: ['nodejs_compat'],
            manifest: {
              mainModule: 'worker.js',
              modules: {
                'worker.js': {
                  type: 'esm',
                  contents: readFileSync('apps/api/dist/worker.js', 'utf8'),
                },
              },
            },
            env: {
              ...Object.fromEntries(
                Object.entries(bindings).map(([name, value]) => [
                  name,
                  { type: 'text' as const, value },
                ]),
              ),
              HYPERDRIVE: { type: 'hyperdrive', id: 'HYPERDRIVE', dev: { connectionString } },
            },
          },
          dev: {
            outboundService: {
              type: 'fetcher',
              handler: async (req) => {
                if (req.url === 'https://api.resend.com/emails') {
                  const message = (await req.json()) as { to: string[]; text: string };
                  assert.deepEqual(message.to, [email]);
                  emailCode = message.text.match(/\b[0-9]{8}\b/)?.[0];
                  return new LocalResponse('{}');
                }
                const result = await transport(req.url, {
                  body: await req.text(),
                  redirect: 'manual',
                });
                return new LocalResponse(await result.text(), { status: result.status });
              },
            },
          },
        },
      ],
    });
    t.after(() => worker.dispose());
    async function post(path: string, body: unknown, token?: string) {
      return worker.dispatchFetch(`https://api.example.invalid/v1/identity/${path}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      });
    }
    async function apple(intent: 'signIn' | 'erase', token?: string) {
      const start = await post('start', { intent, provider: 'apple', platform: 'ios' }, token);
      assert.equal(start.status, 200);
      const { nonce, state, verifier } = (await start.json()) as Challenge;
      fixture.nonce = nonce;
      return post(
        'finish',
        {
          state,
          verifier,
          code: 'synthetic code',
          ...(token ? { confirm: 'DELETE' } : { createIfMissing: true }),
        },
        token,
      );
    }
    const login = await apple('signIn');
    assert.equal(login.status, 201);
    const { token, created } = (await login.json()) as Session & { created?: true };
    assert.equal(created, true);
    assert.equal((await apple('erase', token)).status, 204);
    assert.deepEqual(fixture.revoked, ['https://appleid.apple.com/auth/revoke']);
    const challenge = await post('start', {
      provider: 'email',
      email,
      platform: 'android',
      intent: 'signIn',
    });
    assert.equal(challenge.status, 200);
    assert.ok(emailCode);
    const { state, verifier } = (await challenge.json()) as Challenge;
    const proof = { state, verifier, code: emailCode, createIfMissing: true };
    const account = await post('finish', proof);
    assert.equal(account.status, 201);
    const session = (await account.json()) as Session & { created?: true };
    assert.equal(session.created, true);
    assert.equal((await post('finish', proof)).status, 403);
    await pool.query('DELETE FROM players WHERE id=(SELECT player FROM sessions WHERE digest=$1)', [
      await hash(session.token),
    ]);
  },
);

test(
  'three verified sign-ins restore one wallet and game, and disconnect only the selected method',
  db,
  async (t) => {
    const { guest, home, pool, call, read, proof, finish, fixture } = await setup(t, true);
    let { token } = await guest();
    const id = (await home(token)).profile.id;
    await pool.query('INSERT INTO shop_wallet(player_id,balance) VALUES ($1,73)', [id]);
    const original = await home(token);
    assert.equal(original.wallet?.balance, 73);
    async function change(intent: 'link' | 'verify' | 'disconnect', provider: Provider) {
      const previous = token;
      token = (await finish(await proof(intent, provider, 'web', previous), previous)).token;
      assert.equal((await call('home', previous)).status, 401);
    }
    await change('link', 'google');
    await change('link', 'apple');
    await change('link', 'email');
    await assert.rejects(signOut(pool, await hash(token), []), { status: 403 });
    const methods = ['apple', 'email', 'google'];
    const profile = (await home(token)).profile;
    assert.deepEqual(profile, {
      ...original.profile,
      provider: 'google',
      providers: methods,
      linkUntil: fixture.now + 240000,
    });
    assert.deepEqual(await read('profile', token), {
      ...original.profile,
      requests: true,
      provider: 'google',
      providers: methods,
    });
    for (const provider of ['email', 'apple', 'google'] as const) {
      assert.equal((await call('identity/sign-out', token, {})).status, 204);
      assert.equal(
        (await pool.query('SELECT provider FROM sessions WHERE player=$1', [id])).rows[0].provider,
        null,
      );
      token = (await finish(await proof('signIn', provider, 'web'))).token;
      const returned = await home(token);
      assert.equal(returned.profile.id, id);
      assert.equal(returned.profile.provider, provider);
      assert.deepEqual(returned.profile.providers, methods);
      assert.deepEqual(returned.games, original.games);
      assert.equal(JSON.stringify(returned.games).includes('provider'), false);
    }
    await pool.query(
      "INSERT INTO game_identities VALUES ($1,'gameCenter','synthetic'),($1,'playGames','synthetic')",
      [id],
    );
    for (const intent of ['link', 'disconnect', 'erase']) {
      assert.equal(
        (await call('identity/start', token, { provider: 'google', platform: 'web', intent }))
          .status,
        403,
      );
    }
    assert.deepEqual(fixture.revoked, []);
    await change('verify', 'apple');
    await change('disconnect', 'google');
    assert.match(token, /^id1\./);
    assert.deepEqual((await home(token)).profile.providers, ['apple', 'email']);
    assert.equal(
      (await call('identity/finish', undefined, await proof('signIn', 'google', 'web'))).status,
      403,
    );
    await change('disconnect', 'email');
    assert.equal((await pool.query('SELECT FROM game_identities')).rowCount, 2);
    await change('disconnect', 'apple');
    assert.doesNotMatch(token, /^id1\./);
    assert.deepEqual(await home(token), original);
    assert.equal((await pool.query('SELECT FROM game_identities')).rowCount, 0);
    assert.equal(
      (await pool.query('SELECT balance FROM shop_wallet WHERE player_id=$1', [id])).rows[0]
        .balance,
      73,
    );
    assert.equal((await call('identity/sign-out', token, {})).status, 403);
    for (const provider of ['playGames', 'gameCenter']) {
      assert.equal(
        (await call('identity/start', token, { intent: 'link', provider, platform: 'ios' })).status,
        400,
      );
    }
    const recovery = await read<{ code: string }>('profile/recovery', token, {});
    assert.equal((await call('identity/sign-out', token, {})).status, 204);
    const recovered = await read<Session>('sessions/recover', undefined, recovery);
    assert.deepEqual(await home(recovered.token), original);
  },
);

test(
  'additional links require a recent owner proof and cannot take over another profile',
  db,
  async (t) => {
    const { home, pool, call, proof, finish, fixture } = await setup(t);
    const google = await finish(await proof('create', 'google', 'web'));
    const apple = await finish(await proof('create', 'apple', 'ios'));
    const before = await home(google.token);
    const conflict = await proof('link', 'apple', 'ios', google.token);
    assert.equal((await call('identity/finish', google.token, conflict)).status, 403);
    assert.deepEqual(await home(google.token), before);
    assert.notEqual((await home(apple.token)).profile.id, before.profile.id);
    fixture.now += 290000;
    const stale = await proof('link', 'apple', 'ios', google.token);
    fixture.subject = 'new apple';
    fixture.now += 11000;
    assert.equal((await call('identity/finish', google.token, stale)).status, 403);
    assert.equal(
      (
        await call('identity/start', google.token, {
          intent: 'link',
          provider: 'apple',
          platform: 'ios',
        })
      ).status,
      403,
    );
    const verify = () => proof('verify', 'google', 'web', google.token);
    assert.equal((await call('identity/finish', google.token, await verify())).status, 403);
    fixture.subject = 'synthetic subject';
    const verified = await finish(await verify(), google.token);
    fixture.subject = 'new apple';
    const pending = await proof('link', 'apple', 'ios', verified.token);
    const pendingNonce = fixture.nonce;
    const linked = await finish(
      await proof('link', 'apple', 'ios', verified.token),
      verified.token,
    );
    fixture.nonce = pendingNonce;
    assert.equal((await call('identity/finish', verified.token, pending)).status, 401);
    assert.deepEqual((await home(linked.token)).profile.providers, ['apple', 'google']);
    fixture.failRevoke = true;
    const erase = () => proof('erase', 'apple', 'ios', linked.token);
    assert.equal((await call('identity/finish', linked.token, await erase())).status, 403);
    assert.deepEqual((await home(linked.token)).profile.providers, ['apple', 'google']);
    fixture.failRevoke = false;
    assert.equal((await call('identity/finish', linked.token, await erase())).status, 204);
    assert.deepEqual(fixture.revoked, ['https://appleid.apple.com/auth/revoke']);
    assert.equal((await pool.query('SELECT FROM identities')).rowCount, 1);
    assert.equal((await home(apple.token)).profile.provider, 'apple');
  },
);
