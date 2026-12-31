import assert from 'node:assert/strict';
import { randomBytes, randomUUID as uuid } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import type { PushDevice } from '@fimb/contracts';
import { Pool } from 'pg';
import { runBatch } from '../apps/api/src/drain.ts';
import { activityBatch } from '../apps/api/src/activity/events.ts';
import { drainPush, type PushSettings } from '../apps/api/src/activity/push.ts';
import { activityRouter } from '../apps/api/src/activity/router.ts';
import { socialViewer } from '../apps/api/src/activity/social.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { hash } from '../apps/api/src/social/router.ts';
import {
  isActivityTap,
  registerWithConsent,
  syncInstallation,
} from '../apps/game/src/activity/consent.ts';

const connectionString = process.env.TEST_DATABASE_URL;
const pg = { skip: !connectionString };
const minute = 60000;
const day = 1440 * minute;
const start = Date.UTC(2026, 1, 1);
const address = () => `ExponentPushToken[${uuid()}]`;
const invalid = { status: 'error', details: { error: 'DeviceNotRegistered' } };
const offer = { projectId: uuid(), appId: 'com.example.beta', registered: false };

test('native push requires explicit permission and a current panel, taps allow only Activity', async () => {
  const calls: string[] = [];
  let granted = false,
    active = true;
  const token = address();
  const actions = {
    prepareAndroid: async () => {
      calls.push('channel');
    },
    permission: async () => {
      calls.push('permission');
      return granted;
    },
    address: async () => {
      calls.push('expo');
      return token;
    },
    current: () => active,
    register: async (body: PushDevice) => {
      calls.push('register');
      assert.deepEqual(body, {
        token,
        projectId: offer.projectId,
        appId: offer.appId,
        permission: 'granted',
        platform: 'android',
        revision: 1,
      });
      return { registration: uuid() };
    },
  };
  assert.equal(await registerWithConsent(offer, 1, 'android', actions), undefined);
  assert.deepEqual(calls.splice(0), ['channel', 'permission']);
  granted = true;
  assert.ok(await registerWithConsent(offer, 1, 'android', actions));
  assert.deepEqual(calls.splice(0), ['channel', 'permission', 'expo', 'register']);
  await registerWithConsent(offer, 1, 'ios', {
    ...actions,
    address: async () => {
      active = false;
      return token;
    },
  });
  assert.deepEqual(calls, ['permission']);
  assert.equal(isActivityTap({ screen: 'activity' }), true);
  for (const data of [null, {}, { screen: 'activity', url: 'other' }, { screen: 'profile' }])
    assert.equal(isActivityTap(data), false);
});

async function fixture(t: TestContext) {
  const schema = `push_${uuid().replaceAll('-', '')}`;
  const db = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 2 });
  t.after(async () => {
    try {
      await db.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await db.end();
    }
  });
  await db.query(`CREATE SCHEMA ${schema}`);
  await migrate(db);
  const player = uuid(),
    other = uuid(),
    bot = uuid();
  for (const id of [player, other, bot]) {
    await db.query("INSERT INTO players(id,name,practice) VALUES ($1,'Guest',$2)", [
      id,
      id === bot,
    ]);
    await db.query('INSERT INTO sessions(digest,player) VALUES ($1,$2)', [await hash(id), id]);
  }
  let now = start;
  const clock = () => now;
  const settings = {
    ACTIVITY_DELIVERY: 'expo-beta',
    ACTIVITY_TESTER_IDS: [player, other, bot].join(','),
    PUSH_APP_ID: offer.appId,
    PUSH_PROJECT_ID: offer.projectId,
    PUSH_STORAGE_KEY: randomBytes(32).toString('hex'),
    EXPO_ACCESS_TOKEN: uuid(),
  };
  const prefs = {
    reminders: true,
    digest: true,
    muted: false,
    quietStart: 0,
    quietEnd: 0,
    timeZone: 'UTC',
    revision: 0,
  };
  const device: PushDevice = {
    token: address(),
    projectId: offer.projectId,
    appId: offer.appId,
    platform: 'ios',
    permission: 'granted',
    revision: 1,
  };
  const call = (
    path: string,
    body?: unknown,
    bearer: string = player,
    config: PushSettings = settings,
  ) =>
    activityRouter(db, socialViewer(db, hash), clock, config).request(path, {
      method: body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${bearer}` },
      body: body ? JSON.stringify(body) : undefined,
    });
  const activate = async () => {
    assert.equal((await call('/preferences', prefs)).status, 200);
    const response = await call('/device', device);
    assert.equal(response.status, 200);
    return ((await response.json()) as { registration: string }).registration;
  };
  async function daily() {
    await db.query('SELECT activity_append($1::jsonb)', [
      activityBatch([
        {
          playerId: player,
          id: uuid(),
          roundId: uuid(),
          mode: 'daily',
          automated: false,
          kind: 'daily_completed',
          occurredAt: now,
        },
      ]),
    ]);
    now = Math.floor(now / day) * day + day + 9 * 60 * minute;
  }
  const calls: { url: string; auth: string | null; body: unknown; redirect?: string }[] = [];
  const run = (data: unknown, config: PushSettings = settings) =>
    drainPush(db, config, clock, async (url, init) => {
      calls.push({
        url,
        auth: new Headers(init.headers).get('authorization'),
        body: JSON.parse(String(init.body)),
        redirect: init.redirect,
      });
      if (data instanceof Error) throw data;
      return data instanceof Response ? data : Response.json({ data });
    });
  const devices = async () => (await db.query('SELECT * FROM push_devices')).rows;
  const deliveries = async () => (await db.query('SELECT * FROM push_deliveries')).rows;
  return {
    db,
    player,
    other,
    bot,
    settings,
    prefs,
    device,
    call,
    activate,
    daily,
    run,
    calls,
    devices,
    deliveries,
    clock,
    advance: (ms: number) => {
      now += ms;
    },
  };
}

test(
  'push is off by default, allowlisted, scoped and bound to the saved preference revision',
  pg,
  async (t) => {
    const { player, other, bot, settings, prefs, device, call, run, calls, devices } =
      await fixture(t);
    for (const config of [
      {},
      { ...settings, ACTIVITY_DELIVERY: 'production' },
      { ...settings, EXPO_ACCESS_TOKEN: '' },
      { ...settings, PUSH_STORAGE_KEY: 'invalid' },
      { ...settings, ACTIVITY_TESTER_IDS: other },
      { ...settings, ACTIVITY_TESTER_IDS: `${player},bad` },
      { ...settings, ACTIVITY_TESTER_IDS: Array(81).fill(player).join(',') },
    ]) {
      assert.equal((await call('/device', device, player, config)).status, 403);
      assert.equal(
        'push' in ((await (await call('/', undefined, player, config)).json()) as object),
        false,
      );
      assert.deepEqual(await run([], config), { claimed: 0, receipts: 0 });
    }
    assert.equal((await call('/device', device, bot)).status, 401);
    assert.equal((await call('/device', device, uuid())).status, 401);
    assert.equal((await call('/device', device)).status, 409);
    assert.equal((await call('/preferences', prefs)).status, 200);
    for (const change of [
      { permission: 'denied' },
      { token: 'bad' },
      { platform: 'web' },
      { projectId: uuid() },
      { appId: 'com.example.other' },
      { player: other },
      { url: 'https://example.com' },
    ])
      assert.equal((await call('/device', { ...device, ...change })).status, 400);
    assert.equal((await call('/device', { ...device, revision: 2 })).status, 409);
    assert.equal((await call('/device', device)).status, 200);
    assert.equal((await call('/preferences', prefs, other)).status, 200);
    assert.equal((await call('/device', device, other)).status, 409);
    const stored = await devices();
    assert.equal(stored.length, 1);
    assert.equal(stored[0].encrypted.includes(Buffer.from(device.token)), false);
    const feed = await call('/');
    assert.equal(feed.headers.get('cache-control'), 'no-store');
    const json = (await feed.json()) as { push: unknown };
    assert.deepEqual(json.push, { ...offer, registered: true });
    assert.equal(JSON.stringify(json).includes(device.token), false);
    assert.equal(calls.length, 0);
  },
);

test(
  'one generic alert across concurrent drains, receipts stay separate from acceptance',
  pg,
  async (t) => {
    const { db, activate, daily, device, settings, run, calls, deliveries, advance } =
      await fixture(t);
    await activate();
    await daily();
    assert.deepEqual(await run([], {}), { claimed: 0, receipts: 0 });
    const ok = [{ status: 'ok', id: 'test-ticket' }];
    await Promise.all([run(ok), run(ok)]);
    assert.deepEqual(calls, [
      {
        url: 'https://exp.host/--/api/v2/push/send',
        auth: `Bearer ${settings.EXPO_ACCESS_TOKEN}`,
        redirect: 'error',
        body: [
          {
            to: device.token,
            title: 'Fill in my Blank',
            body: 'New game activity. Your questionable judgment is requested.',
            data: { screen: 'activity' },
            channelId: 'activity',
            ttl: 900,
          },
        ],
      },
    ]);
    assert.equal((await deliveries())[0].status, 'pending');
    await db.query("UPDATE activity_outbox SET due=0 WHERE channel='digest'");
    advance(14 * minute);
    assert.deepEqual(await run(ok), { claimed: 1, receipts: 0 });
    assert.equal(calls.length, 1);
    advance(minute);
    assert.deepEqual(await run({}), { claimed: 0, receipts: 1 });
    assert.deepEqual(calls[1], {
      url: 'https://exp.host/--/api/v2/push/getReceipts',
      auth: calls[0].auth,
      redirect: 'error',
      body: { ids: ['test-ticket'] },
    });
    advance(15 * minute);
    await run({ 'test-ticket': { status: 'ok' } });
    const [settled] = await deliveries();
    assert.equal(settled.status, 'accepted');
    assert.equal(settled.ticket, null);
    assert.equal(settled.due, null);
  },
);

test(
  'stale permission and receipt cannot remove a rotated address, invalid tokens are purged',
  pg,
  async (t) => {
    const { activate, daily, device, call, run, advance, devices, deliveries } = await fixture(t);
    const registration = await activate();
    await daily();
    await run([{ status: 'ok', id: 'old' }]);
    assert.equal((await call('/device', { ...device, token: address() })).status, 200);
    assert.equal((await call('/device/remove', { registration })).status, 204);
    advance(15 * minute);
    await run({ old: invalid });
    assert.equal((await devices()).length, 1);
    await daily();
    await run([{ status: 'ok', id: 'new' }]);
    advance(15 * minute);
    await run({ new: invalid });
    assert.deepEqual(await devices(), []);
    assert.deepEqual(await deliveries(), []);
    await call('/device', device);
    await daily();
    await run([invalid]);
    assert.deepEqual(await devices(), []);
  },
);

test(
  'consent and job privacy survive mute, unsubscribe, recovery and account deletion',
  pg,
  async (t) => {
    const { db, player, activate, prefs, device, daily, call, run, calls, devices, deliveries } =
      await fixture(t);
    await activate();
    await daily();
    await call('/preferences', { ...prefs, muted: true, revision: 1 });
    assert.equal((await call('/device', { ...device, revision: 2 })).status, 409);
    await run([]);
    assert.equal(calls.length, 0);
    await call('/unsubscribe', {});
    assert.deepEqual(await devices(), []);
    await call('/preferences', { ...prefs, revision: 3 });
    await call('/device', { ...device, revision: 4 });
    await db.query('UPDATE sessions SET digest=$1 WHERE player=$2', [
      await hash('new-session'),
      player,
    ]);
    assert.deepEqual(await devices(), []);
    assert.equal((await call('/device', device)).status, 401);
    assert.equal((await call('/device', { ...device, revision: 4 }, 'new-session')).status, 200);
    await daily();
    await run([{ status: 'ok', id: 'pending' }]);
    assert.equal((await deliveries()).length, 1);
    await db.query('DELETE FROM players WHERE id=$1', [player]);
    assert.deepEqual(await devices(), []);
    assert.deepEqual(await deliveries(), []);
  },
);

test(
  'only definite throttling retries, ambiguous provider failures never duplicate',
  pg,
  async (t) => {
    const { activate, daily, run, calls, deliveries, advance } = await fixture(t);
    await activate();
    await daily();
    await run(new Response(null, { status: 429 }));
    assert.deepEqual(await deliveries(), []);
    advance(minute);
    await run(new Error('sensitive provider response'));
    advance(2 * minute);
    await run([]);
    assert.equal(calls.length, 2);
    assert.equal((await deliveries())[0].status, 'unknown');
    assert.equal(JSON.stringify(await deliveries()).includes('sensitive'), false);
  },
);

test(
  'quiet hours defer push, and expired, revoked or ineligible devices cannot receive it',
  pg,
  async (t) => {
    const {
      activate,
      call,
      run,
      prefs,
      device,
      calls,
      advance,
      daily,
      settings,
      other,
      player,
      devices,
    } = await fixture(t);
    const registration = await activate();
    await call('/preferences', { ...prefs, revision: 1, quietStart: 8, quietEnd: 10 });
    await daily();
    assert.equal((await run([])).claimed, 1);
    assert.equal(calls.length, 0);
    advance(60 * minute);
    await run([{ status: 'ok', id: 'quiet' }]);
    assert.equal(calls.length, 1);
    await daily();
    advance(60 * minute);
    await run([], { ...settings, ACTIVITY_TESTER_IDS: other });
    assert.equal(calls.length, 1);
    assert.equal((await call('/device/remove', { registration }, other)).status, 204);
    assert.equal((await devices()).length, 1);
    assert.equal((await call('/device/remove', { registration }, player, {})).status, 204);
    assert.deepEqual(await devices(), []);
    await daily();
    advance(60 * minute);
    assert.equal((await call('/device', { ...device, revision: 2 })).status, 200);
    await run([]);
    assert.equal(calls.length, 1);
    advance(27 * day);
    await daily();
    advance(60 * minute);
    await run([]);
    assert.deepEqual(await devices(), []);
    assert.equal(calls.length, 1);
  },
);

test(
  'missing receipts expire, provider text is discarded and tampered addresses fail closed',
  pg,
  async (t) => {
    const { db, activate, daily, run, advance, calls, deliveries } = await fixture(t);
    await activate();
    await daily();
    await run([{ status: 'ok', id: 'one' }]);
    for (let i = 0; i < 6; i++) {
      advance(15 * minute);
      await run(new Error('private provider error'));
    }
    assert.equal(calls.length, 6);
    const [expired] = await deliveries();
    assert.equal(expired.status, 'expired');
    assert.equal(expired.ticket, null);
    await daily();
    await run([
      {
        status: 'error',
        message: 'private provider error',
        details: { error: 'InvalidCredentials' },
      },
    ]);
    const outcomes = await deliveries();
    assert.ok(outcomes.some((r) => r.status === 'failed'));
    assert.equal(JSON.stringify(outcomes).includes('private provider error'), false);
    await db.query("UPDATE push_devices SET platform='android'");
    await daily();
    await run([]);
    assert.equal(calls.length, 7);
  },
);

test('installation checks fail closed before rotating or routing after a tap', async () => {
  const actions: string[] = [];
  const registration = uuid();
  let active = true;
  const options = {
    current: () => active,
    permitted: async () => true,
    revoke: async (id: string) => {
      assert.equal(id, registration);
      actions.push('revoke');
    },
    status: async (id: string) => {
      assert.equal(id, registration);
      actions.push('status');
      return { ...offer, registered: true, revision: 1 };
    },
    supports: () => true,
    rotate: async () => {
      actions.push('rotate');
    },
    open: () => actions.push('open'),
  };
  const saved = registration + '/42';
  await syncInstallation(saved, 42, options);
  assert.deepEqual(actions.splice(0), ['status', 'open', 'rotate']);
  await syncInstallation(saved, 43, options);
  await syncInstallation(registration, 42, options);
  await syncInstallation(saved, 42, { ...options, permitted: async () => false });
  assert.deepEqual(actions.splice(0), ['revoke', 'revoke', 'revoke']);
  await syncInstallation(saved, 42, { ...options, status: async () => undefined });
  await syncInstallation(saved, 42, { ...options, supports: () => false });
  await syncInstallation(saved, 42, {
    ...options,
    status: async (id) => {
      active = false;
      return options.status(id);
    },
  });
  await syncInstallation(saved, 42, options);
  assert.deepEqual(actions, ['status', 'status']);
});

test(
  'rotation checks the installation, never renews consent and cannot resurrect a logged out device',
  pg,
  async (t) => {
    const { activate, call, player, other, device, advance, devices, db, daily, run, calls } =
      await fixture(t);
    const registration = await activate();
    const status = () => call('/device/status', { registration });
    assert.deepEqual(await (await status()).json(), { ...offer, registered: true, revision: 1 });
    assert.equal((await call('/device/status', { registration }, other)).status, 204);
    assert.equal((await call('/device/status', { registration }, player, {})).status, 204);
    advance(day);
    const refresh = { ...device, refresh: registration };
    assert.deepEqual(await (await call('/device', refresh)).json(), { registration });
    const token = address();
    const rotated = await call('/device', { ...refresh, token });
    assert.equal(rotated.status, 200);
    const next = ((await rotated.json()) as { registration: string }).registration;
    assert.notEqual(next, registration);
    assert.equal(Number((await devices())[0].consented), start);
    assert.equal((await status()).status, 204);
    assert.equal((await call('/device', refresh)).status, 409);
    await daily();
    await run([{ status: 'ok', id: 'ticket' }]);
    assert.equal((calls[0].body as { to: string }[])[0].to, token);
    await db.query('DELETE FROM sessions WHERE player=$1', [player]);
    assert.equal((await call('/device', { ...device, refresh: next })).status, 401);
    assert.deepEqual(await devices(), []);
    assert.equal((await db.query('SELECT FROM push_deliveries')).rowCount, 0);
  },
);

test(
  'production requires a separate mode and a hard cap, with no allowlist crossover',
  pg,
  async (t) => {
    const { player, other, call, prefs, device, settings, daily, run, calls, devices } =
      await fixture(t);
    const production = {
      ...settings,
      ACTIVITY_DELIVERY: 'expo-production',
      ACTIVITY_TESTER_IDS: undefined,
      ACTIVITY_DEVICE_CAP: '1',
    };
    for (const id of [player, other])
      assert.equal((await call('/preferences', prefs, id)).status, 200);
    for (const config of [
      { ...production, ACTIVITY_TESTER_IDS: player },
      ...['0', '81', '1.5', '', undefined].map((ACTIVITY_DEVICE_CAP) => ({
        ...production,
        ACTIVITY_DEVICE_CAP,
      })),
    ])
      assert.equal((await call('/device', device, player, config)).status, 403);
    const otherDevice = { ...device, token: address() };
    const statuses = await Promise.all([
      call('/device', device, player, production),
      call('/device', otherDevice, other, production),
    ]);
    assert.deepEqual(statuses.map((s) => s.status).sort(), [200, 409]);
    assert.equal((await devices()).length, 1);
    const full = await call('/', undefined, statuses[0].ok ? other : player, production);
    assert.equal('push' in ((await full.json()) as object), false);
    await call('/unsubscribe', {}, other);
    assert.equal((await call('/device', device, player, production)).status, 200);
    assert.equal(
      (
        await call(
          '/device/status',
          { registration: (await devices())[0].registration },
          player,
          settings,
        )
      ).status,
      204,
    );
    await daily();
    await run([], settings);
    assert.equal(calls.length, 0);
    await daily();
    await run([{ status: 'ok', id: 'production-ticket' }], production);
    assert.equal(calls.length, 1);
    await call('/unsubscribe', {}, player);
    assert.equal((await devices()).length, 0);
  },
);

test(
  'bounded runner isolates simulation, caps simultaneous bursts and prunes with delivery off',
  pg,
  async (t) => {
    const { db, activate, settings, clock, player, call, prefs, advance, devices } =
      await fixture(t);
    await activate();
    await call('/preferences', { ...prefs, revision: 1, verdicts: true, digest: false });
    const circle = uuid();
    await db.query('INSERT INTO circles(id,state) VALUES ($1,$2)', [
      circle,
      { version: 1, players: [{ id: player }], seats: [] },
    ]);
    await db.query('INSERT INTO memberships(player,circle) VALUES ($1,$2)', [player, circle]);
    let sends = 0;
    const batch = (command: string, config: PushSettings = settings) =>
      runBatch(db, command, config, clock, async (url) => {
        if (url.endsWith('getReceipts')) return Response.json({ data: {} });
        sends++;
        return Response.json({ data: [{ status: 'ok', id: uuid() }] });
      });
    async function enqueue(count: number) {
      await db.query('SELECT activity_append($1::jsonb)', [
        activityBatch(
          Array.from({ length: count }, () => ({
            playerId: player,
            circleId: circle,
            mode: 'friends',
            id: uuid(),
            roundId: uuid(),
            occurredAt: clock(),
            kind: 'verdict',
            automated: false,
          })),
        ),
      ]);
    }
    await enqueue(9);
    await assert.rejects(batch('deliver', {}));
    await assert.rejects(batch('simulate'));
    await assert.rejects(batch('bad'));
    assert.deepEqual(await batch('events'), { eventsClaimed: 0 });
    assert.equal(sends, 0);
    const pair = await Promise.all([batch('deliver'), batch('deliver')]);
    for (const result of pair) assert.deepEqual(result, { claimed: 4, receipts: 0 });
    assert.equal(sends, 1);
    advance(14 * minute);
    await batch('deliver');
    assert.equal(sends, 1);
    advance(minute);
    for (let i = 0; i < 4; i++) {
      await enqueue(1);
      await batch('deliver');
      advance(15 * minute);
    }
    assert.equal(sends, 4);
    advance(day);
    await enqueue(1);
    await batch('deliver');
    assert.equal(sends, 5);
    advance(29 * day);
    assert.deepEqual(await batch('prune', {}), { devices: 1, events: 14 });
    assert.deepEqual(await devices(), []);
    assert.deepEqual(await batch('simulate', {}), { noticesClaimed: 0, simulated: 0 });
    assert.equal(sends, 5);
  },
);
