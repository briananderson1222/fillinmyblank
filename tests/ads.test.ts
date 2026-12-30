import assert from 'node:assert/strict';
import { generateKeyPairSync, randomBytes, randomUUID, sign } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { configure, issue } from '../apps/api/src/ads/claim.ts';
import { adsRouter } from '../apps/api/src/ads/index.ts';
import { verifier } from '../apps/api/src/ads/ssv.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { postgresShop } from '../apps/api/src/shop/postgres.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const live = {
  ADS_MODE: 'live',
  ADS_KEY: randomBytes(32).toString('base64'),
  ADS_PLAYERS: 'all',
  ADS_ANDROID_UNIT: 'ca-app-pub-1111111111111111/1111111111',
  ADS_IOS_UNIT: 'ca-app-pub-1111111111111111/2222222222',
};
const sample = {
  ...live,
  ADS_MODE: 'test',
  ADS_PLAYERS: randomUUID(),
  ADS_IOS_UNIT: 'ca-app-pub-3940256099942544/1712485313',
  ADS_ANDROID_UNIT: 'ca-app-pub-3940256099942544/5224354917',
};
const start = Date.UTC(2026, 11, 31, 23, 59);
const keyId = 3335741209;
const { publicKey, privateKey } = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
const keys = (id = keyId) =>
  Response.json({ keys: [{ keyId: id, pem: publicKey.export({ format: 'pem', type: 'spki' }) }] });
const transactionId = () => randomBytes(16).toString('hex');
function signed(claim: string, options: Record<string, string> = {}, extra = '') {
  const data =
    new URLSearchParams({
      ad_network: '1953547073528090325',
      ad_unit: '1111111111',
      custom_data: claim,
      reward_amount: '2',
      reward_item: 'coins',
      timestamp: String(start),
      transaction_id: transactionId(),
      ...options,
    }).toString() + extra;
  const signature = sign('sha256', Buffer.from(data), privateKey).toString('base64url');
  return `${data}&signature=${signature}&key_id=${keyId}`;
}

test('rewarded ads fail closed and separate demo units from live units', () => {
  assert.equal(configure({}), undefined);
  assert.equal(configure({ ...live, ADS_MODE: 'off' }), undefined);
  assert.equal(configure(sample)?.mode, 'test');
  assert.equal(configure({ ...live, ADS_IOS_UNIT: undefined })?.mode, 'live');
  for (const env of [
    { ...sample, ADS_PLAYERS: 'all' },
    { ...live, ADS_VIDEO_REVIEW: 'all' },
    { ...live, ADS_VIDEO_REVIEW: randomUUID() + ':unknown' },
    { ...live, ADS_VIDEO_REVIEW: sample.ADS_PLAYERS + ':teen,' + sample.ADS_PLAYERS + ':adult' },
    { ...sample, ADS_VIDEO_REVIEW: randomUUID() + ':teen' },
    { ...sample, ADS_ANDROID_UNIT: live.ADS_ANDROID_UNIT },
    { ...live, ADS_IOS_UNIT: sample.ADS_IOS_UNIT },
    { ...live, ADS_ANDROID_UNIT: live.ADS_IOS_UNIT },
    { ...live, ADS_KEY: 'wrong' },
    { ...live, ADS_PLAYERS: '*' },
    { ...live, ADS_PLAYERS: Array(33).fill(randomUUID()).join(',') },
    { ...live, ADS_ANDROID_UNIT: undefined, ADS_IOS_UNIT: undefined },
  ])
    assert.throws(() => configure(env));
});

test('SSV verifies exact bytes, unit, scope, reward, time and key rotation with bounded refreshes', async () => {
  const config = configure(live);
  assert.ok(config);
  const digest = await hash(randomUUID());
  const { claim, expiresAt } = issue(config, live.ADS_ANDROID_UNIT, digest, start);
  let requests = 0;
  const verify = verifier(config, async (url, options) => {
    assert.equal(url, 'https://www.gstatic.com/admob/reward/verifier-keys.json');
    assert.equal(options?.redirect, 'error');
    assert.ok(options?.signal);
    requests++;
    return keys(requests === 1 ? keyId : 99);
  });
  const valid = signed(claim);
  for (const bad of [
    signed(claim, {}, '&user_id=unexpected'),
    signed(claim, {}, '&ad_unit=1111111111'),
    signed(claim, { ad_unit: '2222222222' }),
    signed(claim, { ad_unit: '9999999999' }),
    signed(claim, { transaction_id: '' }),
    signed(claim, { reward_amount: '10' }),
    signed(claim, { reward_item: 'other' }),
    signed(claim, { timestamp: String(start - 31000) }),
    signed(claim, { timestamp: String(start + 31000) }),
    signed(claim.slice(2)),
    `${valid}extra`,
    'x'.repeat(2050),
    `${valid}&key_id=3`,
    signed(issue({ ...config, mode: 'test' }, live.ADS_ANDROID_UNIT, digest, start).claim),
  ])
    assert.equal(await verify(bad, start), undefined);
  assert.equal(await verify(valid, expiresAt), undefined);
  assert.equal(requests, 0);
  const rotated = valid.replace(`key_id=${keyId}`, 'key_id=99');
  const responses = await Promise.all([valid, valid, rotated].map((q) => verify(q, start)));
  for (const result of responses.slice(0, 2)) {
    assert.ok(result && result !== 'verified');
    assert.equal(result.digest, digest);
  }
  assert.equal(responses[2], undefined);
  assert.equal(await verify(valid.replace('coins', '%63oins'), start), undefined);
  assert.equal(await verify(valid.replace('ad_network=1', 'ad_network=2'), start), undefined);
  assert.equal(requests, 1);
  assert.deepEqual(await verify(rotated, start + 61000), responses[0]);
  assert.equal(requests, 2);
  const failed = verifier(config, async () => new Response('x'.repeat(16385)));
  await assert.rejects(failed(valid, start));
  await assert.rejects(failed(valid, start + 1000));
});

const db = { skip: !process.env.TEST_DATABASE_URL };
async function setup(t: TestContext) {
  const pool = await pilotDatabase(t);
  let now = start;
  const clock = () => now;
  function router(env: NodeJS.ProcessEnv = live) {
    const app = pilot(pool, {}, false, clock);
    app.route(
      '/',
      adsRouter(pool, env, clock, async () => keys()),
    );
    return app;
  }
  const ids = [randomUUID(), randomUUID(), randomUUID(), randomUUID()];
  const app = router({ ...live, ADS_VIDEO_REVIEW: ids.map((id) => id + ':adult').join(',') });
  async function player(linked = true, practice = false) {
    const id = ids.shift() ?? assert.fail('Missing test player'),
      token = randomUUID(),
      digest = await hash(token);
    await pool.query('INSERT INTO players(id,name,practice) VALUES ($1, $2, $3)', [
      id,
      'Tester',
      practice,
    ]);
    await pool.query('INSERT INTO sessions(player,digest) VALUES ($1,$2)', [id, digest]);
    if (linked) {
      await pool.query("INSERT INTO identities VALUES ($1,'email',$2),($1,'apple',$2)", [
        id,
        randomUUID(),
      ]);
      await pool.query("UPDATE sessions SET provider='email' WHERE player=$1", [id]);
    }
    const headers = { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' };
    const status = (platform = 'android') =>
      app.request(`/v1/ads/status?platform=${platform}&review=1`, { headers });
    const post = (platform = 'android', body: unknown = {}) =>
      app.request(`/v1/ads/claim?platform=${platform}&review=1`, {
        headers,
        method: 'POST',
        body: JSON.stringify(body),
      });
    async function claim() {
      const response = await post();
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      const data = (await response.json()) as { claim: string; adUnit: string; expiresAt: number };
      assert.equal(data.adUnit, live.ADS_ANDROID_UNIT);
      assert.equal(data.expiresAt, now + 900000);
      assert.match(data.claim, /^[\w-]+$/);
      for (const value of [id, token, digest]) assert.ok(!data.claim.includes(value));
      return data.claim;
    }
    const balance = async () =>
      (await pool.query('SELECT balance FROM shop_wallet WHERE player_id=$1', [id])).rows[0]
        ?.balance ?? 0;
    const supporter = () =>
      pool.query("INSERT INTO shop_receipt VALUES ('play',$1,$2,'supporter',NULL,false)", [
        randomUUID(),
        id,
      ]);
    return { id, headers, claim, status, post, balance, supporter };
  }
  const deliver = (query: string, method = 'GET') =>
    app.request(`/v1/ads/ssv?${query}`, { method });
  return {
    pool,
    player,
    router,
    deliver,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test(
  'only reviewed accounts on updated clients can watch, independent of supporter credit',
  db,
  async (t) => {
    const { player, router } = await setup(t);
    const a = await player();
    const status = '/v1/ads/status?platform=android';
    const claim = '/v1/ads/claim?platform=android';
    const read = async (app: ReturnType<typeof router>, route: string) =>
      (await app.request(route, { headers: a.headers })).json();
    const post = (app: ReturnType<typeof router>, route: string) =>
      app.request(route, { headers: a.headers, method: 'POST', body: '{}' });
    const closed = router();
    const teen = router({ ...live, ADS_VIDEO_REVIEW: a.id + ':teen' });
    for (const [api, query] of [
      [closed, '&review=1'],
      [teen, ''],
    ] as const) {
      const result = await read(api, status + query);
      assert.equal(result.eligible, false);
      assert.equal(result.treatment, undefined);
      assert.equal((await post(api, claim + query)).status, 403);
    }
    const reviewed = await read(teen, status + '&review=1');
    assert.equal(reviewed.eligible, true);
    assert.equal(reviewed.treatment, 'teen');
    const ticket = await (await post(teen, claim + '&review=1')).json();
    assert.equal(ticket.treatment, 'teen');
    await closed.request('/v1/ads/ssv?' + signed(ticket.claim));
    assert.equal(await a.balance(), 0);
    await a.supporter();
    assert.equal((await post(closed, claim)).status, 204);
    assert.equal(await a.balance(), 2);
  },
);

test('AdMob setup can verify the URL without issuing a reward', db, async (t) => {
  const { pool, deliver } = await setup(t);
  const probe = signed('fimb-verify', { ad_unit: 'test', reward_amount: '1' });
  assert.equal((await deliver(probe)).status, 200);
  assert.equal((await deliver(probe.replace('ad_unit=test', 'ad_unit=other'))).status, 400);
  assert.equal((await pool.query('SELECT FROM shop_receipt')).rowCount, 0);
  assert.equal((await pool.query('SELECT FROM shop_ledger')).rowCount, 0);
});

test(
  'only linked humans in the rollout can request an ad, never web, guests or practice',
  db,
  async (t) => {
    const { player, router } = await setup(t);
    const guest = await player(false);
    const path = '/v1/ads/status?platform=android';
    const { headers, post, status } = await player();
    assert.equal((await router({}).request(path, { headers })).status, 404);
    assert.equal((await router().request(path)).status, 401);
    assert.equal((await (await player(true, true)).post()).status, 401);
    assert.equal((await guest.post()).status, 403);
    assert.equal((await post('web')).status, 404);
    assert.equal((await post('unknown')).status, 400);
    for (const body of [null, [], 42, { player: guest.id }])
      assert.equal((await post('ios', body)).status, 400);
    const restricted = router(sample);
    assert.equal(
      (
        await restricted.request('/v1/ads/claim?platform=ios', {
          method: 'POST',
          headers,
          body: '{}',
        })
      ).status,
      403,
    );
    assert.deepEqual(await (await status()).json(), {
      eligible: true,
      treatment: 'adult',
      claimed: false,
      coins: 2,
      mode: 'live',
      resetsAt: start + 60000,
    });
  },
);

test(
  'signed callbacks deduplicate globally and per day, and late delivery credits the claim day',
  db,
  async (t) => {
    const { player, deliver, advance, pool } = await setup(t);
    const a = await player(),
      b = await player();
    const [first, second] = await Promise.all([a.claim(), a.claim()]);
    assert.notEqual(first, second);
    const transaction = transactionId();
    const query = signed(first, { transaction_id: transaction, timestamp: String(start * 1000) });
    assert.equal((await deliver(query, 'HEAD')).status, 405);
    assert.equal((await deliver(query.replace('ad_network=1', 'ad_network=2'))).status, 400);
    assert.equal(await a.balance(), 0);
    const responses = await Promise.all([deliver(query), deliver(query)]);
    assert.equal((await deliver(signed(second))).status, 200);
    for (const response of responses) assert.equal(response.status, 200);
    assert.equal(await a.balance(), 2);
    assert.equal((await a.post()).status, 409);
    assert.equal(
      (await deliver(signed(await b.claim(), { transaction_id: transaction }))).status,
      200,
    );
    assert.equal(await b.balance(), 0);
    const late = signed(await b.claim());
    advance(61000);
    assert.equal((await deliver(late)).status, 200);
    assert.equal((await deliver(query)).status, 200);
    assert.equal(await b.balance(), 2);
    assert.deepEqual(await (await b.status()).json(), {
      eligible: true,
      treatment: 'adult',
      claimed: false,
      coins: 2,
      mode: 'live',
      resetsAt: start + 60000 + 86400000,
    });
    await deliver(signed(await b.claim(), { timestamp: String(start + 61000) }));
    assert.equal(await b.balance(), 4);
    assert.equal(await a.balance(), 2);
    const receipts = await pool.query(
      "SELECT transaction_id FROM shop_receipt WHERE provider='admob'",
    );
    for (const row of receipts.rows) assert.match(row.transaction_id, /^[a-f0-9]{64}$/);
  },
);

test('supporters get the same daily bonus by POST with no ad, even on web', db, async (t) => {
  const { player, pool, advance, deliver } = await setup(t);
  const a = await player();
  const pending = signed(await a.claim());
  await a.supporter();
  assert.deepEqual(await (await a.status()).json(), {
    eligible: false,
    claimed: false,
    coins: 2,
    mode: 'live',
    resetsAt: start + 60000,
  });
  assert.equal(await a.balance(), 0);
  const [one, two] = await Promise.all([a.post('web'), a.post('ios'), deliver(pending)]);
  assert.equal(one.status, 204);
  assert.equal(two.status, 204);
  assert.equal(await one.text(), '');
  assert.equal(await a.balance(), 2);
  assert.deepEqual(await (await a.status('web')).json(), {
    eligible: false,
    claimed: true,
    coins: 2,
    mode: 'live',
    resetsAt: start + 60000,
  });
  advance(60000);
  assert.equal((await a.post('web')).status, 204);
  assert.equal(await a.balance(), 4);
  await pool.query("UPDATE shop_receipt SET refunded=true WHERE product='supporter'");
  advance(86400000);
  assert.equal((await a.post('web')).status, 404);
  assert.equal(await a.balance(), 4);
});

test(
  'changed sessions, revoked eligibility and deleted players cannot be credited',
  db,
  async (t) => {
    const { player, pool, deliver, router } = await setup(t);
    const a = await player();
    const query = signed(await a.claim());
    await router({ ...live, ADS_PLAYERS: randomUUID() }).request(`/v1/ads/ssv?${query}`);
    assert.equal(await a.balance(), 0);
    await pool.query('UPDATE sessions SET digest=$1 WHERE player=$2', [
      await hash(randomUUID()),
      a.id,
    ]);
    assert.equal((await deliver(query)).status, 200);
    assert.equal(await a.balance(), 0);
    const b = await player();
    const other = signed(await b.claim());
    await pool.query('DELETE FROM players WHERE id=$1', [b.id]);
    assert.equal((await deliver(other)).status, 200);
    assert.equal((await pool.query('SELECT FROM shop_ledger')).rowCount, 0);
  },
);

test(
  'a failed wallet update rolls back the receipt and bonus without affecting other rewards',
  db,
  async (t) => {
    const { pool, player, deliver } = await setup(t);
    const a = await player();
    const shop = postgresShop(pool);
    await shop.award(a.id, 2, 'daily-blank');
    await shop.award(a.id, 3, 'daily-gift');
    const query = signed(await a.claim());
    await pool.query(
      'ALTER TABLE shop_wallet ADD CONSTRAINT simulated_failure CHECK (balance <= 5)',
    );
    const failed = await deliver(query);
    assert.equal(failed.status, 503);
    assert.deepEqual(await failed.json(), { error: 'Bonus unavailable.' });
    assert.equal((await pool.query('SELECT FROM shop_receipt')).rowCount, 0);
    assert.equal((await pool.query('SELECT FROM shop_ledger')).rowCount, 2);
    assert.equal(await a.balance(), 5);
    await pool.query('ALTER TABLE shop_wallet DROP CONSTRAINT simulated_failure');
    assert.equal((await deliver(query)).status, 200);
    assert.equal(await a.balance(), 7);
  },
);
