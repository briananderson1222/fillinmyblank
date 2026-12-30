import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HomeFeed, MatchingView, Session, GroupPacks, ProfileRewards } from '@fimb/contracts';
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
