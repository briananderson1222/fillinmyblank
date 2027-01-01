import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import { runBatch } from '../apps/api/src/drain.ts';
import { test } from 'node:test';
import type {
  ActivityFeed,
  DailyFeed,
  ShopView,
  Inbox,
  HomeFeed,
  MatchingView,
  Session,
  GroupPacks,
  ProfileRewards,
} from '@fimb/contracts';
import { pilot, pilotServices } from '../apps/api/src/pilot.ts';
import { drainActivity, TestSink } from '../apps/api/src/activity/worker.ts';
import { socialCheck } from '../apps/api/src/activity/social.ts';
import { retentionReport } from '../apps/api/src/activity/metrics.ts';
import { pilotDatabase } from './pilot-fixture.ts';

test(
  'combined admission, opt-in reminder, social block and sandbox pack respect real sessions',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const start = Date.UTC(2026, 5, 5);
    let now = start;
    const clock = () => now;
    let app = pilot(pool, {}, false, clock);
    async function call<T>(path: string, token: string, body?: unknown, status = 200) {
      const response = await app.request(`/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, status, path);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      if (status === 204 || status === 404) return;
      return (await response.json()) as T;
    }
    async function create(name: string, invite?: string) {
      const session = await call<Session>('sessions', '', { name, invite }, 201);
      assert.ok(session);
      const home = await call<HomeFeed>('home', session.token);
      assert.ok(home);
      return { id: home.profile.id, token: session.token, game: home.games[0] };
    }
    const a = await create('First');
    const b = await create('Second', a.game.inbox.invite);
    const c = await create('Third', a.game.inbox.invite);
    const outside = await create('Fourth');
    await call('matching', a.token, undefined, 404);
    for (let i = 0; i < 2; i++) await call('activity/visit', a.token, {}, 204);
    const report = await retentionReport(pool, start);
    assert.equal(report.inboxes, 1);
    assert.equal(report.empty, 0);
    const settings = {
      MATCHING_PLAYERS: [a.id, b.id, c.id].join(','),
      MATCHING_QUEUE: 'available',
    };
    app = pilot(pool, settings, false, clock);
    const opt = { kind: 'optIn', botFill: false };
    await call('matching', outside.token, opt, 403);
    const join = async (token: string) => call<MatchingView>('matching', token, opt);
    const quick = (await join(a.token))?.games[0];
    assert.ok(quick);
    const { circleId, inbox } = quick;
    const seat = inbox.seats[0].id;
    const submit = { kind: 'move', circleId, move: { kind: 'post', seat, index: 0 } };
    const waiting = await call<MatchingView>('matching', a.token, submit);
    assert.equal(waiting?.games[0].waiting, true);
    await join(b.token);
    await join(c.token);
    const play = { kind: 'move', circleId, move: { kind: 'play', seat, index: 0 } };
    await call('matching', b.token, play);
    await call('matching', c.token, play);
    const ballot = (await call<MatchingView>('matching', a.token))?.games[0].inbox.seats[0].turn;
    assert.ok(ballot?.kind === 'judge');
    for (const row of ballot.answers) assert.deepEqual(Object.keys(row).sort(), ['card', 'id']);
    await call('matching', a.token, {
      kind: 'move',
      circleId,
      move: { kind: 'crown', seat, answer: ballot.answers[0].id },
    });
    const { consume, shop } = pilotServices(pool, clock);
    assert.equal(await consume(), 4);
    assert.equal(await consume(), 0);
    assert.equal((await call<ProfileRewards>('rewards', a.token))?.xp, 15);
    const party = (await call<MatchingView>('matching', a.token, { kind: 'createParty' }))?.party;
    assert.ok(party?.code);
    const joinParty = { kind: 'joinParty', code: party.code };
    await call('matching', outside.token, joinParty, 403);
    await call('matching', b.token, joinParty);
    const receipt = {
      environment: 'sandbox' as const,
      appId: 'fixture',
      accountId: 'local',
      playerId: b.id,
      transactionId: crypto.randomUUID(),
      product: 'detour-pack',
      refunded: false,
      expiresAt: null,
    };
    const adapter = {
      id: 'test',
      expectedAppId: 'fixture',
      expectedAccountId: 'local',
      verify: async () => receipt,
    };
    for (let i = 0; i < 2; i++) await shop.reconcile(adapter, {}, b.id);
    const packs = () => call<GroupPacks>(`shop/groups/${a.game.circleId}`, a.token);
    assert.equal((await packs())?.packs.length, 1);
    await call('activity/preferences', b.token, {
      revision: 0,
      reminders: true,
      digest: false,
      muted: false,
      timeZone: 'UTC',
      quietStart: 0,
      quietEnd: 0,
    });
    const post = { kind: 'post', seat: a.game.inbox.seats[0].id, index: 0 };
    await call('moves', a.token, post);
    const sink = new TestSink();
    now += 2 * 3600000;
    assert.equal(await drainActivity(pool, socialCheck(pool, clock), sink, clock), 1);
    assert.deepEqual([...sink.received.values()], [{ channel: 'reminder' }]);
    assert.equal(await drainActivity(pool, socialCheck(pool, clock), sink, clock), 0);
    assert.equal((await retentionReport(pool, start)).posted, 1);
    await call('friends', a.token, { action: 'block', playerId: b.id }, 204);
    assert.equal((await packs())?.packs.length, 0);
    assert.equal((await call<MatchingView>('matching', b.token))?.party, undefined);
  },
);

for (const early of [true, false])
  test(
    `private human turn and verdict pipeline, ${early ? 'accelerated' : 'timed'} ballot`,
    { skip: !process.env.TEST_DATABASE_URL },
    async (t) => {
      const pool = await pilotDatabase(t);
      const start = Date.UTC(2026, 6, 1);
      let now = start;
      const clock = () => now;
      const settings = {
        ACTIVITY_DELIVERY: 'direct-production',
        ACTIVITY_DEVICE_CAP: '5',
        PUSH_PROJECT_ID: randomUUID(),
        PUSH_APP_ID: 'com.example.test',
        PUSH_STORAGE_KEY: randomBytes(32).toString('hex'),
        FCM_PROJECT_ID: 'test-project',
        APNS_PROVIDER_TOKEN: 'test.signing.token',
        FCM_ACCESS_TOKEN: randomBytes(24).toString('hex'),
      };
      const app = pilot(pool, settings, false, clock);
      async function call<T>(path: string, token: string, body?: unknown, status = 200) {
        const response = await app.request('/v1/' + path, {
          method: body ? 'POST' : 'GET',
          headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        });
        assert.equal(response.status, status, path);
        return (await response.json()) as T;
      }
      async function join(name: string, invite?: string) {
        const { token } = await call<Session>('sessions', '', { name, invite }, 201);
        const address = 'android-test:' + randomUUID();
        await call('activity/preferences', token, {
          revision: 0,
          turns: true,
          verdicts: true,
          reminders: false,
          digest: false,
          muted: false,
          timeZone: 'UTC',
          quietStart: 0,
          quietEnd: 0,
        });
        await call('activity/device', token, {
          token: address,
          projectId: settings.PUSH_PROJECT_ID,
          appId: settings.PUSH_APP_ID,
          platform: 'android',
          permission: 'granted',
          revision: 1,
        });
        return { token, address };
      }
      const host = await join('Host');
      const { invite, seats } = await call<Inbox>('inbox', host.token);
      const first = await join('Blue', invite),
        second = await join('Green', invite),
        away = await join('Gold', invite);
      const seat = seats[0].id;
      const delivered: string[] = [];
      async function deliver(turn = true) {
        await runBatch(pool, 'deliver', settings, clock, async (url, init) => {
          assert.equal(url, 'https://fcm.googleapis.com/v1/projects/test-project/messages:send');
          const {
            message: { token: to, ...payload },
          } = JSON.parse(String(init.body));
          assert.deepEqual(payload, {
            notification: turn
              ? { title: 'You’re up!', body: 'A blank needs your answer or your verdict.' }
              : {
                  title: 'Fill in my Blank',
                  body: 'New game activity. Your questionable judgment is requested.',
                },
            data: { body: JSON.stringify({ screen: 'activity' }) },
            android: turn
              ? {
                  ttl: '900s',
                  priority: 'high',
                  notification: { channel_id: 'turns', sound: 'default' },
                }
              : { ttl: '900s', notification: { channel_id: 'activity' } },
          });
          delivered.push(to);
          return Response.json({ name: 'projects/test-project/messages/' + randomUUID() });
        });
        return delivered.splice(0).sort();
      }
      await call('moves', host.token, { kind: 'post', seat, index: 0 });
      const late = await join('Late', invite);
      const play = { kind: 'play', seat, index: 0 };
      await call('moves', first.token, play);
      assert.deepEqual(await deliver(), [second.address, away.address].sort());
      await call('moves', second.token, play);
      assert.deepEqual(await deliver(), []);
      const activity = (token: string) => call<ActivityFeed>('activity', token);
      assert.deepEqual((await activity(host.token)).items, []);
      now += early ? 3600000 : 86400000;
      if (early) await call('moves', away.token, { kind: 'pass', seat });
      assert.deepEqual(await deliver(), [host.address]);
      const ballot = (await call<Inbox>('inbox', host.token)).seats[0].turn;
      assert.ok(ballot.kind === 'judge');
      const pick = { kind: 'crown', seat, answer: ballot.answers[0].id };
      await call('moves', host.token, pick);
      await call('moves', host.token, pick, 409);
      assert.deepEqual(await deliver(false), [first.address, second.address].sort());
      const items = [
        ...(await activity(first.token)).items,
        ...(await activity(second.token)).items,
      ];
      assert.deepEqual(
        items
          .map((i) => i.kind)
          .filter((k) => k === 'won' || k === 'verdict')
          .sort(),
        ['verdict', 'won'],
      );
      assert.deepEqual((await activity(late.token)).items, []);
      now += 86400000;
      assert.deepEqual(await deliver(), []);
      assert.equal(
        (await activity(host.token)).items.filter((i) => i.kind === 'turn_ready').length,
        2,
      );
    },
  );

test(
  'Daily Blank credits once when the wallet retries after midnight and the event replays',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const midnight = Date.UTC(2026, 6, 1);
    let now = midnight - 1;
    const clock = () => now;
    const app = pilot(pool, {}, false, clock);
    let token = '';
    async function call<T>(path: string, body?: unknown, status = 200) {
      const response = await app.request(`/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, status, path);
      return (await response.json()) as T;
    }
    token = (await call<Session>('sessions', { name: 'Indigo' }, 201)).token;
    async function enter() {
      const { today } = await call<DailyFeed>('daily');
      assert.equal(today.turn.kind, 'enter');
      await call('daily/moves', { kind: 'enter', round: today.id, card: today.turn.cards[0].id });
    }
    await enter();
    // Fail the wallet write after the progression receipt commits.
    await pool.query('ALTER TABLE shop_ledger ADD CONSTRAINT offline CHECK (amount <> 2)');
    assert.equal((await call<ShopView>('shop')).balance, 0);
    assert.equal((await call<ProfileRewards>('rewards')).xp, 100);
    await pool.query('ALTER TABLE shop_ledger DROP CONSTRAINT offline');
    now += 60_000;
    await enter();
    assert.equal((await call<ShopView>('shop')).balance, 4);
    await pool.query("UPDATE activity_outbox SET due=0 WHERE channel='event'");
    const drain = () => runBatch(pool, 'events', {}, clock, fetch);
    assert.deepEqual(await drain(), { eventsClaimed: 2 });
    assert.deepEqual(await drain(), { eventsClaimed: 0 });
    assert.equal((await call<ShopView>('shop')).balance, 4);
    assert.equal((await call<ProfileRewards>('rewards')).xp, 200);
    const ledger = await pool.query('SELECT source_id FROM shop_ledger ORDER BY source_id');
    assert.deepEqual(
      ledger.rows.map(({ source_id }) => source_id.split(':').slice(-2).join(':')),
      [`daily_blank:${midnight}`, `daily_blank:${midnight + 86_400_000}`],
    );
  },
);
