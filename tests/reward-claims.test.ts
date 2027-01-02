import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import type { HomeFeed, ProfileRewards, Session, ShopView } from '@fimb/contracts';
import { activityBatch } from '../apps/api/src/activity/events.ts';
import { dispatchEvents, drainActivity, TestSink } from '../apps/api/src/activity/worker.ts';
import type { GameEvent } from '../apps/api/src/events.ts';
import { pilot, pilotServices } from '../apps/api/src/pilot.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const db = { skip: !process.env.TEST_DATABASE_URL };
const monday = Date.UTC(2024, 0, 1);
const minute = 60_000;

async function fixture(t: TestContext) {
  const pool = await pilotDatabase(t);
  let now = monday;
  const clock = () => now;
  const app = pilot(pool, {}, false, clock);
  const services = pilotServices(pool, clock);
  async function create() {
    const session = await app.request('/v1/sessions', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ name: 'Player' }),
    });
    const { token } = (await session.json()) as Session;
    const headers = { authorization: `Bearer ${token}`, 'content-type': 'application/json' };
    async function read<T>(path: string) {
      const response = await app.request(`/v1/${path}`, { headers });
      assert.equal(response.status, 200);
      return (await response.json()) as T;
    }
    const { profile, games } = await read<HomeFeed>('home');
    return {
      id: profile.id,
      rewards: () => read<ProfileRewards>('rewards'),
      shop: () => read<ShopView>('shop'),
      erase: () =>
        app.request('/v1/profile', {
          method: 'DELETE',
          headers,
          body: JSON.stringify({ confirm: 'DELETE' }),
        }),
      fact(kind: GameEvent['kind'] = 'daily_completed', occurredAt = now): GameEvent {
        return {
          id: crypto.randomUUID(),
          roundId: crypto.randomUUID(),
          playerId: profile.id,
          circleId: games[0].circleId,
          mode: kind === 'daily_completed' ? 'daily' : 'friends',
          occurredAt,
          kind,
          automated: false,
        };
      },
    };
  }
  const add = (...facts: GameEvent[]) =>
    pool.query('SELECT activity_append($1::jsonb)', [activityBatch(facts)]);
  return {
    pool,
    services,
    clock,
    advance: (ms: number) => {
      now += ms;
    },
    create,
    add,
    a: await create(),
  };
}

test(
  'a cap is local to one kind, player and UTC day, including a delayed Sunday entry',
  db,
  async (t) => {
    const { a, add, create, services, pool, advance } = await fixture(t);
    const b = await create();
    await add(a.fact());
    assert.equal((await a.shop()).balance, 2);
    await add(a.fact(), a.fact('answered'), a.fact('daily_completed', monday - 1), b.fact());
    const consume = t.mock.method(services.rewards, 'consume');
    assert.equal(await services.consume(a.id), 3);
    assert.deepEqual(
      consume.mock.calls.map(({ arguments: [e] }) => [e.kind, e.occurredAt]),
      [
        ['daily_completed', monday - 1],
        ['answered', monday],
      ],
    );
    assert.equal((await a.rewards()).xp, 210);
    assert.equal((await a.shop()).balance, 4);
    assert.equal(
      (await pool.query('SELECT FROM progression_profiles WHERE player_id=$1', [b.id])).rowCount,
      0,
    );
    assert.equal((await b.rewards()).xp, 100);
    assert.equal((await b.shop()).balance, 2);
    advance(86_400_000);
    await add(a.fact());
    assert.equal((await a.shop()).balance, 6);
    assert.equal((await a.rewards()).xp, 310);
  },
);

test('a single ordinary answer and an empty visit keep their query counts', db, async (t) => {
  const { a, add } = await fixture(t);
  await add(a.fact('answered'));
  const sql = t.mock.method(Client.prototype, 'query');
  assert.equal((await a.rewards()).xp, 10);
  assert.equal(sql.mock.callCount(), 9);
  sql.mock.resetCalls();
  assert.equal((await a.rewards()).xp, 10);
  assert.equal(sql.mock.callCount(), 3);
});

test(
  'a newly recreated job with an existing receipt must replay its missed credit',
  db,
  async (t) => {
    const { a, add, pool } = await fixture(t);
    const entry = a.fact();
    await add(entry);
    await pool.query('ALTER TABLE shop_ledger ADD CONSTRAINT offline CHECK (amount <> 2)');
    assert.equal((await a.shop()).balance, 0);
    assert.equal((await a.rewards()).xp, 100);
    await pool.query('ALTER TABLE shop_ledger DROP CONSTRAINT offline');
    // Re-append the same fact after activity retention, with attempts back at zero.
    await pool.query('DELETE FROM activity_events WHERE player=$1', [a.id]);
    await add(entry);
    assert.equal((await a.shop()).balance, 2);
    assert.equal((await a.rewards()).xp, 100);
  },
);

test(
  'retries recover lost commit replies for progression and wallet, even at the cap',
  db,
  async (t) => {
    const { a, add, services, advance, pool } = await fixture(t);
    const consume = services.rewards.consume;
    const award = services.shop.award;
    t.mock.method(
      services.rewards,
      'consume',
      async (event: GameEvent) => {
        await consume(event);
        throw new Error('lost receipt commit reply');
      },
      { times: 1 },
    );
    t.mock.method(
      services.shop,
      'award',
      async (...args: Parameters<typeof award>) => {
        await award(...args);
        throw new Error('lost wallet reply');
      },
      { times: 1 },
    );
    await add(a.fact());
    assert.equal(await services.consume(a.id), 1);
    assert.equal((await a.shop()).balance, 0);
    advance(minute);
    assert.equal(await services.consume(a.id), 1);
    advance(2 * minute);
    assert.equal((await a.shop()).balance, 2);
    assert.equal((await a.rewards()).xp, 100);
    assert.deepEqual(
      (await pool.query("SELECT attempts,due,failed FROM activity_outbox WHERE channel='event'"))
        .rows,
      [{ attempts: 3, due: null, failed: false }],
    );
    assert.equal((await pool.query('SELECT FROM shop_ledger')).rowCount, 1);
  },
);

test('a stale lease cannot reschedule the winner of a concurrent replay', db, async (t) => {
  const { a, add, services, advance, pool } = await fixture(t);
  let balance: number | undefined;
  t.mock.method(services.shop, 'award', async () => {
    // Hold the first delivery open while another request reclaims its lease.
    advance(minute);
    balance = (await a.shop()).balance;
    throw new Error('credit dropped');
  });
  await add(a.fact());
  assert.equal(await services.consume(a.id), 1);
  assert.equal(balance, 2);
  assert.deepEqual(
    (await pool.query("SELECT lease,due FROM activity_outbox WHERE channel='event'")).rows,
    [{ lease: 2, due: null }],
  );
  assert.equal((await a.rewards()).xp, 100);
});

test(
  'a claim that runs out of time leaves even capped work for the normal retry path',
  db,
  async (t) => {
    const { a, add, pool, clock, advance, services } = await fixture(t);
    await add(a.fact());
    await a.rewards();
    await add(a.fact());
    let calls = 0;
    const slow = pilotServices(pool, () => clock() + (calls++ ? minute : 0));
    assert.equal(await slow.consume(a.id), 1);
    assert.equal(await services.consume(a.id), 0);
    advance(minute);
    const consume = t.mock.method(services.rewards, 'consume');
    assert.equal(await services.consume(a.id), 1);
    assert.equal(consume.mock.callCount(), 1);
    assert.equal((await a.shop()).balance, 2);
  },
);

test(
  'general, background and notification claims stay independent of progression',
  db,
  async (t) => {
    const { a, add, pool, clock, services } = await fixture(t);
    await add(a.fact());
    await a.rewards();
    const query = t.mock.method(Client.prototype, 'query');
    for (const player of [a.id, undefined]) {
      await add(a.fact());
      const seen: GameEvent[] = [];
      query.mock.resetCalls();
      await dispatchEvents(
        pool,
        async (event) => {
          seen.push(event);
        },
        clock,
        8,
        player,
      );
      assert.equal(seen.length, 1);
      assert.deepEqual(Object.keys(seen[0]).sort(), [
        'automated',
        'id',
        'kind',
        'mode',
        'occurredAt',
        'playerId',
        'roundId',
      ]);
      assert.doesNotMatch(String(query.mock.calls[0].arguments[0]), /progression_/);
    }
    await add(a.fact());
    const consume = t.mock.method(services.rewards, 'consume');
    assert.equal(await services.consume(), 1);
    assert.equal(consume.mock.callCount(), 1);
    query.mock.resetCalls();
    await drainActivity(pool, async () => new Set(), new TestSink(), clock, 8, a.id);
    assert.doesNotMatch(String(query.mock.calls[0].arguments[0]), /progression_/);
  },
);

test(
  'deletion during a mixed reward claim cannot resurrect a player or a credit',
  db,
  async (t) => {
    const { a, add, pool, services } = await fixture(t);
    await add(a.fact());
    await a.rewards();
    await add(a.fact(), a.fact('answered'));
    const consume = services.rewards.consume;
    const ledger = async () => (await pool.query('SELECT * FROM shop_ledger')).rows;
    const before = await ledger();
    let status: number | undefined;
    t.mock.method(services.rewards, 'consume', async (event: GameEvent) => {
      status = (await a.erase()).status;
      return consume(event);
    });
    assert.equal(await services.consume(a.id), 2);
    assert.equal(status, 204);
    assert.deepEqual(await ledger(), before);
    for (const table of [
      'progression_profiles',
      'progression_weeks',
      'progression_receipts',
      'shop_wallet',
      'activity_outbox',
    ])
      assert.equal((await pool.query(`SELECT FROM ${table}`)).rowCount, 0);
  },
);

test(
  'a stalled player lock blocks new earnings but cannot delay an already capped job',
  db,
  async (t) => {
    const { pool, a, add, advance } = await fixture(t);
    await add(a.fact());
    await a.rewards();
    await add(a.fact(), a.fact('answered'));
    const lock = await pool.connect();
    try {
      await lock.query('BEGIN');
      await lock.query('SELECT FROM players WHERE id=$1 FOR NO KEY UPDATE', [a.id]);
      // Only the other connection serves this request. A blocked award must retry.
      await pool.query("SET lock_timeout = '100ms'");
      assert.equal((await a.rewards()).xp, 100);
      const result = await pool.query(
        `SELECT e.kind, q.due IS NULL AS settled FROM activity_outbox q
       JOIN activity_events e ON e.event_key=q.source WHERE q.channel='event'
       ORDER BY e.kind`,
      );
      assert.deepEqual(result.rows, [
        { kind: 'answered', settled: false },
        { kind: 'daily_completed', settled: true },
        { kind: 'daily_completed', settled: true },
      ]);
    } finally {
      await lock.query('ROLLBACK');
      lock.release();
    }
    advance(minute);
    assert.equal((await a.rewards()).xp, 110);
    assert.equal((await a.shop()).balance, 2);
  },
);
