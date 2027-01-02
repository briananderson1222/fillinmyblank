import assert from 'node:assert/strict';
import { randomUUID as uid } from 'node:crypto';
import { test, type TestContext } from 'node:test';
import { Pool } from 'pg';
import { empty, join, playTurn } from '@fimb/engine';
import { socialViewer, socialCheck } from '../apps/api/src/activity/social.ts';
import { Hono } from 'hono';
import type { ActivityFeed, NotificationPreferences } from '@fimb/contracts';
import type { GameEvent } from '../apps/api/src/events.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import {
  activityKey,
  appendActivity,
  recordActivity,
  activityBatch,
  type Observation,
} from '../apps/api/src/activity/events.ts';
import { activityRouter } from '../apps/api/src/activity/router.ts';
import {
  activityCheck,
  dispatchEvents,
  drainActivity,
  TestSink,
  type Candidate,
  type CheckActivity,
} from '../apps/api/src/activity/worker.ts';
import { pruneActivity, retentionReport } from '../apps/api/src/activity/metrics.ts';

const connectionString = process.env.TEST_DATABASE_URL;

test(
  'return metrics deduplicate UTC days, count Daily and ignore reminders and practice',
  { skip: !connectionString },
  async (t) => {
    const { db, add } = await fixture(t);
    const peer = uid();
    const last = start + 7 * day - 1;
    await add(
      event('answered', start),
      event('inbox_busy', start + 1),
      event('inbox_empty', start + 2),
      event('won', start + day),
      { ...event('answered', start + day), mode: 'practice' },
      event('turn_ready', start + 7 * day),
      { ...event('inbox_empty', last), playerId: peer },
      { ...event('inbox_busy', last + 1), playerId: peer },
      { ...event('daily_completed', last + 7 * day), playerId: peer, mode: 'daily' },
      { ...event('inbox_busy', last + 7 * day), playerId: peer },
      { ...event('inbox_empty', last + 1), playerId: uid() },
    );
    const result = await retentionReport(db, start);
    assert.equal(result.visitors, 2);
    assert.equal(result.playedFirstDay, 0);
    assert.equal(result.returnedDay1, 1);
    assert.equal(result.returnedDay7, 1);
    assert.equal(result.playedDay7, 1);
    assert.ok(!JSON.stringify(result).includes(peer));
  },
);
const hour = 3600000,
  day = 24 * hour;
const start = Date.UTC(2026, 0, 1);
const all: CheckActivity = async (jobs) => new Set(jobs.map((j) => j.key));
const player = uid(),
  circle = uid();
function event(
  kind: GameEvent['kind'] | Observation['kind'],
  occurredAt = start,
  roundId: string = uid(),
) {
  return {
    id: uid(),
    playerId: player,
    circleId: circle,
    kind,
    occurredAt,
    roundId,
    automated: false,
    mode: 'friends',
  } as GameEvent | Observation;
}
async function fixture(t: TestContext, clock = () => start + day) {
  const schema = `activity_${uid().replaceAll('-', '')}`;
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
  await migrate(db);
  await db.query("INSERT INTO players(id,name) VALUES ($1,'Player')", [player]);
  let circles = [circle];
  const app = new Hono().route(
    '/v1/activity',
    activityRouter(
      db,
      async (req) =>
        req.headers.get('authorization') === 'Bearer fixture'
          ? { playerId: player, circleIds: circles }
          : undefined,
      clock,
    ),
  );
  const request = (path = '', payload?: unknown, auth = true) =>
    app.request(`/v1/activity${path}`, {
      method: payload ? 'POST' : 'GET',
      headers: auth ? { authorization: 'Bearer fixture' } : {},
      body: payload ? JSON.stringify(payload) : undefined,
    });
  async function read() {
    const response = await request();
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.equal(response.status, 200);
    return (await response.json()) as ActivityFeed;
  }
  async function save(changes: Partial<NotificationPreferences>) {
    const { preferences } = await read();
    const result = await request('/preferences', { ...preferences, ...changes });
    assert.equal(result.status, 200, await result.clone().text());
    return (await result.json()) as NotificationPreferences;
  }
  async function add(...facts: (GameEvent | Observation)[]) {
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      await tx.query(
        "INSERT INTO players(id,name) SELECT id,'Peer' FROM unnest($1::uuid[]) id ON CONFLICT DO NOTHING",
        [facts.map((f) => f.playerId)],
      );
      const count = await appendActivity(tx, facts);
      await tx.query('COMMIT');
      return count;
    } catch (err) {
      await tx.query('ROLLBACK');
      throw err;
    } finally {
      tx.release();
    }
  }
  return {
    db,
    request,
    read,
    save,
    add,
    leave: () => {
      circles = [];
    },
  };
}

test('adapter uses an allowlist and never serializes practice, bots, raw event IDs or unexpected fields', () => {
  const fact = {
    ...event('won'),
    name: 'private',
    card: 'private',
    invite: 'private',
    token: 'private',
  };
  const batch = activityBatch([fact, { ...fact, automated: true }, { ...fact, mode: 'practice' }]);
  assert.equal(JSON.parse(batch).length, 1);
  for (const secret of ['private', fact.id, fact.roundId]) assert.ok(!batch.includes(secret));
  assert.throws(() => activityBatch(Array(65).fill(fact)), RangeError);
});

test(
  'activity joins a game write, rolls back with it, retries once and projects only authorized facts',
  { skip: !connectionString },
  async (t) => {
    const { db, request, read, save, add, leave } = await fixture(t);
    assert.equal((await request('', undefined, false)).status, 401);
    const initial = await read();
    assert.deepEqual(initial.items, []);
    assert.equal(initial.preferences.reminders, false);
    assert.equal(initial.preferences.digest, false);
    for (const bad of [{ quietEnd: 24 }, { timeZone: 'Not/AZone' }, { playerId: uid() }]) {
      assert.equal((await request('/preferences', { ...initial.preferences, ...bad })).status, 400);
    }
    await save({ reminders: true });
    const ready = event('turn_ready');
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('INSERT INTO circles VALUES ($1,$2) RETURNING activity_append($3::jsonb)', [
        uid(),
        { version: 1 },
        activityBatch([ready]),
      ]);
      assert.deepEqual((await tx.query('SELECT channel FROM activity_outbox')).rows, [
        { channel: 'reminder' },
      ]);
      assert.equal((await read()).items.length, 0);
      await tx.query('ROLLBACK');
    } finally {
      tx.release();
    }
    assert.equal((await db.query('SELECT * FROM activity_outbox')).rowCount, 0);
    assert.equal(
      await add(
        ready,
        ready,
        { ...event('answered'), playerId: uid() },
        { ...event('won'), circleId: uid() },
        event('posted'),
        { ...event('daily_completed', start + 1), mode: 'daily' },
        { ...event('judged'), automated: true },
        { ...event('won'), mode: 'practice' },
      ),
      5,
    );
    assert.equal(await add(ready), 0);
    const daily = { kind: 'daily_completed', occurredAt: start + 1 };
    assert.deepEqual((await read()).items, [
      daily,
      { kind: 'turn_ready', occurredAt: start, circleId: circle },
    ]);
    await add(...Array.from({ length: 24 }, (_, i) => event('won', start + i + 2)));
    const feed = await read();
    assert.equal(feed.items.length, 20);
    assert.equal(feed.items[0].occurredAt, start + 25);
    leave();
    assert.deepEqual((await read()).items, [daily]);
  },
);

test(
  'a returning player sees the newest 20 visible events with ties broken at the 14-day boundary',
  { skip: !connectionString },
  async (t) => {
    let now = start + 14 * day;
    const { db, add, read } = await fixture(t, () => now);
    await db.query(
      `INSERT INTO activity_events(event_key,round_key,player,circle,mode,kind,happened)
       VALUES ('a','a',$1,$2,'friends','won',$3), ('b','b',$1,$2,'friends','prompt_ready',$3)`,
      [player, circle, start],
    );
    const replies = Array.from({ length: 18 }, (_, i) => event('answered', start + i + 1));
    const peer = uid();
    await add(
      ...replies,
      ...Array.from({ length: 30 }, (_, i) => ({ ...event('won', now - i), playerId: peer })),
      { ...event('won', now), circleId: uid() },
      { ...event('daily_completed', now), mode: 'daily' },
      event('posted', now),
      event('verdict', now + 2),
    );
    const latest = [
      { kind: 'daily_completed', occurredAt: now },
      ...replies.reverse().map(({ kind, occurredAt }) => ({ kind, occurredAt, circleId: circle })),
    ];
    const query = t.mock.method(db, 'query');
    assert.deepEqual((await read()).items, [
      ...latest,
      { kind: 'turn_ready', occurredAt: start, circleId: circle },
    ]);
    assert.equal(query.mock.callCount(), 2); // Preferences and feed after authorization.
    now++;
    assert.deepEqual((await read()).items, latest);
  },
);

test(
  'older turns stay in the feed without crowding earned rewards out of the first claim',
  { skip: !connectionString },
  async (t) => {
    const { db, add, read } = await fixture(t);
    const turns = Array.from({ length: 9 }, () => event('turn_ready', start - 1));
    await add(
      ...turns,
      event('answered'),
      event('judged'),
      event('won'),
      event('reaction_received'),
      { ...event('daily_completed'), mode: 'daily' },
    );
    const claimed: string[] = [];
    const consume = async (fact: GameEvent) => {
      claimed.push(fact.kind);
    };
    assert.equal(await dispatchEvents(db, consume, () => start, 8, player), 5);
    assert.deepEqual(claimed.sort(), [
      'answered',
      'daily_completed',
      'judged',
      'reaction_received',
      'won',
    ]);
    assert.equal(await dispatchEvents(db, consume, () => start), 0);
    assert.equal((await read()).items.filter((item) => item.kind === 'turn_ready').length, 9);
  },
);

test(
  'opt-in, dedupe, concurrent claims, cancellation and stale settings',
  { skip: !connectionString },
  async (t) => {
    const { db, save, request, add } = await fixture(t);
    const sink = new TestSink();
    const run = (at: number) => drainActivity(db, all, sink, () => at);
    await add(event('turn_ready'), event('won'));
    assert.equal(await run(start + day), 0);
    const prefs = await save({ reminders: true, digest: true, quietEnd: 0, quietStart: 0 });
    const ready = event('turn_ready');
    await add(ready, { ...ready, id: uid() }, event('won'), event('reaction_received'));
    assert.equal(await run(start + hour), 0);
    assert.deepEqual(
      (await Promise.all([run(start + 2 * hour), run(start + 2 * hour)])).sort(),
      [0, 1],
    );
    assert.equal(await run(start + day + 8 * hour), 0);
    assert.equal(await run(start + day + 9 * hour), 1);
    assert.deepEqual(
      [...sink.received.values()],
      [
        { channel: 'reminder' },
        { channel: 'digest', totals: { won: 1, reaction_received: 1, daily_completed: 0 } },
      ],
    );
    await add(event('turn_ready', start + day));
    await save({ muted: true });
    await save({ muted: false });
    assert.equal(await run(start + day + 3 * hour), 1);
    await add(event('turn_ready', start + day));
    const result = await request('/unsubscribe', {});
    assert.equal(result.status, 200);
    assert.equal((await request('/preferences', prefs)).status, 409);
    await save({ reminders: true });
    await run(start + day + 3 * hour);
    await add(event('turn_ready', start + day));
    await drainActivity(
      db,
      async () => new Set(),
      sink,
      () => start + day + 3 * hour,
    );
    assert.equal(sink.received.size, 2);
    await assert.rejects(drainActivity(db, all, sink, Date.now, 33), RangeError);
  },
);

test(
  'only wholly expired batches skip access and policy checks at 48 hours',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add } = await fixture(t);
    await save({ reminders: true, quietStart: 0, quietEnd: 0 });
    const sink = new TestSink();
    const check = t.mock.fn(all);
    const run = () => drainActivity(db, check, sink, () => start + 2 * day);
    await add(event('turn_ready', start - 1), event('turn_ready', start));
    const query = t.mock.method(db, 'query');
    assert.equal(await run(), 2);
    assert.equal(query.mock.callCount(), 2); // claim and settle
    assert.equal(check.mock.callCount(), 0);
    assert.equal(sink.received.size, 0);
    const settled = await db.query(
      'SELECT FROM activity_outbox WHERE due IS NULL AND lease=1 AND attempts=1 AND NOT failed',
    );
    assert.equal(settled.rowCount, 2);

    await add(event('turn_ready', start), event('turn_ready', start + 1));
    assert.equal(await run(), 2);
    assert.equal(check.mock.callCount(), 1);
    const [jobs] = check.mock.calls[0].arguments;
    assert.equal(jobs.length, 2);
    assert.deepEqual([...sink.received.keys()], [jobs[1].key]);

    // A clock correction during claim can put the job back inside the window.
    await add(event('turn_ready', start));
    const clock = t.mock.fn(() => start + 2 * day - 1);
    clock.mock.mockImplementationOnce(() => start + 2 * day);
    assert.equal(await drainActivity(db, check, sink, clock), 1);
    assert.equal(check.mock.callCount(), 2);
    assert.equal(sink.received.size, 2);
  },
);

test(
  'expired notices remain reclaimable when the claim takes a full lease',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add } = await fixture(t);
    await save({ reminders: true });
    await add(event('turn_ready'));
    const sink = new TestSink();
    const check = t.mock.fn(all);
    const now = start + 2 * day;
    const slow = t.mock.fn(() => now + 60000);
    slow.mock.mockImplementationOnce(() => now);
    assert.equal(await drainActivity(db, check, sink, slow), 1);
    const run = () => drainActivity(db, check, sink, () => now + 60000);
    assert.deepEqual((await Promise.all([run(), run()])).sort(), [0, 1]);
    assert.equal(check.mock.callCount(), 0);
    assert.equal(sink.received.size, 0);
    assert.deepEqual(
      (await db.query('SELECT due,lease,attempts,failed FROM activity_outbox')).rows,
      [{ due: null, lease: 2, attempts: 2, failed: false }],
    );
  },
);

test(
  'notification saves require exact zone names and reject stale edits even for the same zone',
  { skip: !connectionString },
  async (t) => {
    const { db, request, read, save } = await fixture(t);
    const first = await save({ timeZone: 'America/Denver', digest: true });
    assert.equal(first.revision, 1);
    const query = t.mock.method(db, 'query');
    const repeat = await request('/preferences', { ...first, quietStart: 21 });
    assert.equal(repeat.status, 200);
    assert.ok(query.mock.callCount() <= 2);
    const current = { ...first, quietStart: 21, revision: 2 };
    assert.deepEqual(await repeat.json(), current);
    assert.equal((await request('/preferences', first)).status, 409);
    const invalid = await request('/preferences', { ...current, timeZone: 'america/denver' });
    assert.equal(invalid.status, 400);
    assert.deepEqual(await invalid.json(), { error: 'Check time zone' });
    assert.deepEqual((await read()).preferences, current);
    const changed = await save({ timeZone: 'Asia/Tokyo' });
    assert.deepEqual(changed, { ...current, revision: 3, timeZone: 'Asia/Tokyo' });
    assert.equal((await request('/preferences', current)).status, 409);
    assert.deepEqual((await read()).preferences, changed);
  },
);

test(
  'quiet hours cross midnight, missing and repeated hours, and zone changes',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add } = await fixture(t);
    const sink = new TestSink();
    const run = (time: string) => drainActivity(db, all, sink, () => Date.parse(time));
    await save({
      reminders: true,
      digest: true,
      timeZone: 'America/Denver',
      quietStart: 22,
      quietEnd: 2,
    });
    await add(
      event('turn_ready', Date.parse('2026-03-08T04:00Z')),
      event('won', Date.parse('2026-03-08T04:00Z')),
    );
    assert.equal(await run('2026-03-08T06:00Z'), 1); // 23:00
    assert.equal(await run('2026-03-08T08:59Z'), 0);
    assert.equal(sink.received.size, 0);
    assert.equal(await run('2026-03-08T09:00Z'), 1); // 03:00, no 02:00
    assert.equal(await run('2026-03-08T14:59Z'), 0);
    assert.equal(await run('2026-03-08T15:00Z'), 1); // 09:00 in daylight time
    await save({ quietEnd: 1 });
    await add(event('turn_ready', Date.parse('2026-11-01T04:00Z')));
    assert.equal(await run('2026-11-01T06:00Z'), 1);
    assert.equal(await run('2026-11-01T07:00Z'), 0);
    assert.equal(await run('2026-11-01T08:00Z'), 1);
    assert.equal(sink.received.size, 3);
    await add(event('turn_ready', Date.parse('2026-11-02T07:00Z')));
    await save({ timeZone: 'UTC', quietStart: 8, quietEnd: 12 });
    await run('2026-11-02T09:00Z');
    assert.equal(sink.received.size, 3);
    await run('2026-11-02T12:00Z');
    assert.equal(sink.received.size, 4);
  },
);

test(
  'failed delivery leaves the game committed, retries are fenced and bounded',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add } = await fixture(t);
    await save({ reminders: true, quietEnd: 0, quietStart: 0 });
    const sink = new TestSink();
    const ready = event('turn_ready');
    let attempts = 0;
    const send = sink.send.bind(sink);
    sink.send = async (message) => {
      attempts++;
      await send(message);
      throw new Error('ambiguous');
    };
    const invite = uid();
    await db.query('INSERT INTO circles VALUES ($1,$2)', [invite, { version: 1 }]);
    await db.query(
      'UPDATE circles SET state=$2 WHERE invite=$1 RETURNING activity_append($3::jsonb)',
      [invite, { version: 1, played: true }, activityBatch([ready])],
    );
    const run = (minutes: number) =>
      drainActivity(db, all, sink, () => start + 2 * hour + minutes * 60000, 1);
    for (const minute of [0, 1, 3, 7]) assert.equal(await run(minute), 1);
    assert.equal(await run(30), 0);
    assert.equal(attempts, 4);
    assert.equal(sink.received.size, 1);
    assert.equal(
      (await db.query('SELECT state FROM circles WHERE invite=$1', [invite])).rows[0].state.played,
      true,
    );
    await add(event('turn_ready'), event('turn_ready'));
    sink.send = send;
    const check: CheckActivity = async (jobs) => {
      assert.equal(jobs.length, 1);
      await run(32);
      await run(32);
      return all(jobs);
    };
    await drainActivity(db, check, sink, () => start + 2 * hour + 30 * 60000, 1);
    assert.equal(sink.received.size, 3);
    assert.equal(await run(40), 0);
    await add(event('turn_ready'));
    await drainActivity(
      db,
      async () => {
        throw new Error('unavailable');
      },
      sink,
      () => start + 2 * hour,
    );
    assert.equal(await run(0), 0);
    assert.equal(await run(1), 1);
    assert.equal(sink.received.size, 4);
  },
);

test(
  'pilot report counts only human facts and suppresses all identifiers, then expires history',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add } = await fixture(t);
    await save({ reminders: true });
    for (const d of [0, 7, 8, 8]) {
      const at = start + d * day,
        round = uid();
      const first = event('answered', at + 100, round);
      await add(
        event('posted', at, round),
        first,
        first,
        { ...event('answered', at + 120, round), automated: true },
        { ...event('answered', at + 200, round), playerId: uid() },
        event('judged', at + 300, round),
        event('turn_ready', at, round),
      );
    }
    await add(
      event('posted'),
      event('missed'),
      event('inbox_empty'),
      event('inbox_busy'),
      { ...event('missed'), mode: 'practice' },
      event('missed', start + 14 * day),
    );
    assert.deepEqual(await retentionReport(db, start), {
      posted: 5,
      completed: 4,
      meanSecondReplyMs: 200,
      missed: 1,
      empty: 1,
      inboxes: 2,
      groups: 1,
      returningGroups: 1,
      visitors: 1,
      playedFirstDay: 1,
      returnedDay1: 0,
      returnedDay7: 1,
      playedDay7: 1,
    });
    assert.equal(await pruneActivity(db, start + 28 * day), 0);
    assert.equal(await pruneActivity(db, start + 42 * day), 24);
    assert.equal((await db.query('SELECT * FROM activity_outbox')).rowCount, 0);
  },
);

test(
  'only still-playable rounds in current memberships can trigger reminders',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add, request } = await fixture(t);
    await save({ reminders: true, quietStart: 0, quietEnd: 0 });
    const sink = new TestSink();
    const ready = event('turn_ready');
    await add(ready, event('turn_ready'), { ...event('turn_ready'), circleId: uid() });
    const check = activityCheck(async (targets) => {
      assert.equal(targets.length, 3);
      return [{ player, circle, pendingRounds: [ready.roundId] }];
    });
    await drainActivity(db, check, sink, () => start + 2 * hour);
    assert.equal(sink.received.size, 1);
    await add(event('turn_ready'));
    await drainActivity(
      db,
      async (jobs) => {
        await request('/unsubscribe', {});
        return all(jobs);
      },
      sink,
      () => start + 2 * hour,
    );
    assert.equal(sink.received.size, 1);
  },
);

test('a recap cannot include a group the player left', { skip: !connectionString }, async (t) => {
  const { db, save, add } = await fixture(t);
  await save({ digest: true });
  const sink = new TestSink();
  await add(event('won'), { ...event('reaction_received'), circleId: uid() });
  const check = activityCheck(async (targets) => {
    assert.equal(targets.length, 2);
    return [{ player, circle, pendingRounds: [] }];
  });
  await drainActivity(db, check, sink, () => start + day + 9 * hour);
  assert.equal(sink.received.size, 0);
});

test(
  'the appender directly assigns reward owners and preserves opted-in turn notices',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add } = await fixture(t);
    await save({ turns: true, reminders: true });
    // A fallback for direct SQL inserts must not mask a regression in activity_append.
    await db.query('ALTER TABLE activity_outbox DISABLE TRIGGER activity_dispatch_insert');
    const peer = uid();
    await add(event('turn_ready'), { ...event('answered'), playerId: peer }, event('won'));
    const jobs = await db.query(
      `SELECT e.kind,q.channel,q.event_player FROM activity_outbox q
       JOIN activity_events e ON e.event_key=q.source ORDER BY e.kind,q.channel`,
    );
    assert.deepEqual(jobs.rows, [
      { kind: 'answered', channel: 'event', event_player: peer },
      { kind: 'turn_ready', channel: 'reminder', event_player: null },
      { kind: 'turn_ready', channel: 'turn', event_player: null },
      { kind: 'won', channel: 'event', event_player: player },
    ]);
  },
);

test(
  'one foreground claim skips settled history and another player’s backlog',
  { skip: !connectionString },
  async (t) => {
    const { db } = await fixture(t);
    const peer = uid();
    await db.query("INSERT INTO players(id,name) VALUES ($1,'Peer')", [peer]);
    await db.query(
      `INSERT INTO activity_events(event_key,round_key,player,mode,kind,happened)
       SELECT i::text,i::text,CASE WHEN i<=2048 THEN $1::uuid ELSE $2::uuid END,
              'daily','daily_completed',i FROM generate_series(1,8192) i`,
      [player, peer],
    );
    await db.query(
      `INSERT INTO activity_outbox(job_key,source,channel,epoch,due)
       SELECT 'event:'||event_key,event_key,'event',0,CASE WHEN player=$1 THEN happened END
       FROM activity_events`,
      [peer],
    );
    await db.query('ANALYZE activity_events; ANALYZE activity_outbox');
    const query = t.mock.method(db, 'query');
    const unexpected = async () => assert.fail();
    assert.equal(await dispatchEvents(db, unexpected, () => start, 8, player), 0);
    assert.equal(query.mock.callCount(), 1);
    const [sql, values] = query.mock.calls[0].arguments;
    query.mock.restore();
    const { rows } = await db.query(`EXPLAIN (ANALYZE, BUFFERS, FORMAT JSON) ${sql}`, values);
    const plan = rows[0]['QUERY PLAN'][0].Plan;
    const blocks = plan['Shared Hit Blocks'] + plan['Shared Read Blocks'];
    t.diagnostic(`Empty player claim with 6,144 unrelated due jobs touched ${blocks} buffers`);
    assert.ok(blocks <= 32);
  },
);

test(
  'foreground claims skip locked jobs, respect due order and share leases with the global drain',
  { skip: !connectionString },
  async (t) => {
    const { db, add } = await fixture(t);
    const peer = uid();
    const first = event('answered', start - 1);
    const tied = [event('won'), event('judged'), event('answered')];
    const ids = tied.map((fact) => activityKey(fact.id)).sort();
    const other = { ...event('won', start - 2), playerId: peer };
    await add(other, first, ...tied, event('won', start + 1));
    const seen: string[] = [];
    const consume = async (fact: GameEvent) => {
      seen.push(fact.id);
    };
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('SELECT FROM activity_outbox WHERE source=$1 FOR UPDATE', [
        activityKey(first.id),
      ]);
      assert.equal(await dispatchEvents(db, consume, () => start, 2, player), 2);
      assert.deepEqual(seen, ids.slice(0, 2));
    } finally {
      await tx.query('ROLLBACK');
      tx.release();
    }
    seen.length = 0;
    assert.equal(await dispatchEvents(db, consume, () => start, 8, player), 2);
    assert.deepEqual(seen, [activityKey(first.id), ids[2]]);
    seen.length = 0;
    assert.equal(await dispatchEvents(db, consume, () => start), 1);
    assert.deepEqual(seen, [activityKey(other.id)]);
  },
);

test(
  'a lost foreground claim can be retried globally only after lease expiry',
  { skip: !connectionString },
  async (t) => {
    const { db, add } = await fixture(t);
    await add(event('won'));
    const query = t.mock.method(db, 'query', async (sql: string, values: unknown[]) => {
      const client = await db.connect();
      try {
        await client.query(sql, values);
        throw new Error('lost claim response');
      } finally {
        client.release(true);
      }
    });
    const seen: string[] = [];
    const consume = async (fact: GameEvent) => {
      seen.push(fact.id);
    };
    await assert.rejects(
      dispatchEvents(db, consume, () => start, 8, player),
      /lost claim response/,
    );
    query.mock.restore();
    assert.equal(await dispatchEvents(db, consume, () => start + 59999), 0);
    assert.equal(seen.length, 0);
    assert.equal(await dispatchEvents(db, consume, () => start + 60000), 1);
    assert.equal(await dispatchEvents(db, consume, () => start + day, 8, player), 0);
    assert.equal(seen.length, 1);
  },
);

test(
  'a private event consumer can replay a partial credit without opt-in or duplicate effects',
  { skip: !connectionString },
  async (t) => {
    const { db, add } = await fixture(t);
    const fact = event('won');
    await add(
      fact,
      fact,
      event('posted'),
      { ...event('won'), mode: 'practice' },
      { ...event('won'), automated: true },
    );
    const receipts = new Set<string>();
    let previous: GameEvent | undefined;
    const consume = async (e: GameEvent) => {
      receipts.add(e.id);
      if (previous) assert.deepEqual(e, previous);
      else {
        previous = e;
        throw new Error('simulated partial failure');
      }
    };
    assert.equal(await dispatchEvents(db, consume, () => start), 1);
    assert.equal(await dispatchEvents(db, consume, () => start), 0);
    assert.equal(await dispatchEvents(db, consume, () => start + 60000, 8, player), 1);
    assert.equal(await dispatchEvents(db, consume, () => start + day), 0);
    assert.equal(receipts.size, 1);
    assert.ok(previous);
    assert.notEqual(previous.id, fact.id);
    assert.notEqual(previous.roundId, fact.roundId);
    assert.deepEqual(previous, { ...fact, id: previous.id, roundId: previous.roundId });
  },
);

test(
  'social adapter rechecks a real hand, late join, block and session',
  { skip: !connectionString },
  async (t) => {
    const { db, save } = await fixture(t);
    // Supply the columns used by this adapter when running without migration 010.
    const standalone = !(await db.query("SELECT to_regclass('memberships') AS table_name")).rows[0]
      .table_name;
    if (standalone)
      await db.query(`
    ALTER TABLE circles ADD COLUMN id uuid UNIQUE;
    CREATE TABLE players (id uuid PRIMARY KEY,name text,practice boolean DEFAULT false);
    CREATE TABLE memberships (player uuid,circle uuid);
    CREATE TABLE friendships (low_id uuid,high_id uuid,actor uuid,status text);
    ALTER TABLE sessions DROP COLUMN invite;
  `);
    const others = [uid(), uid(), uid()],
      invite = uid();
    const random = { id: uid, index: () => 0 };
    const state = empty();
    for (const id of [player, ...others.slice(0, 2)])
      join(state, id, `P${state.players.length}`, random);
    const seat = state.seats[1];
    playTurn(state, others[0], { kind: 'post', seat: seat.id, index: 0 }, random, start);
    join(state, others[2], 'Late', random);
    await db.query('INSERT INTO circles (id,invite,state) VALUES ($1,$2,$3)', [
      circle,
      invite,
      state,
    ]);
    for (const id of [player, ...others]) {
      if (id !== player) await db.query("INSERT INTO players(id,name) VALUES ($1,'Player')", [id]);
      await db.query('INSERT INTO memberships(player,circle) VALUES ($1,$2)', [id, circle]);
    }
    await db.query("INSERT INTO sessions(digest,player) VALUES ('test', $1)", [player]);
    const viewer = socialViewer(db, async (token) => token);
    const req = new Request('http://localhost/', { headers: { authorization: 'Bearer test' } });
    assert.deepEqual(await viewer(req), { playerId: player, circleIds: [circle] });
    assert.deepEqual(await viewer(new Request(req, { method: 'HEAD' })), {
      playerId: player,
      circleIds: [circle],
    });
    assert.deepEqual(await viewer(new Request(req, { method: 'POST' })), {
      playerId: player,
      circleIds: [],
    });
    assert.equal(await viewer(new Request('http://localhost/')), undefined);
    const check = socialCheck(db, () => start + 2 * hour);
    await save({ reminders: true, quietStart: 0, quietEnd: 0 });
    const ready = event('turn_ready', start, seat.id) as GameEvent;
    const tx = await db.connect();
    try {
      await tx.query('BEGIN');
      await tx.query('SELECT state FROM circles WHERE id=$1 FOR UPDATE', [circle]);
      await tx.query(
        'UPDATE circles SET state=$2 WHERE id=$1 RETURNING activity_append($3::jsonb)',
        [circle, state, activityBatch([ready])],
      );
      await tx.query('COMMIT');
      await tx.query('BEGIN');
      await recordActivity(tx, [ready]);
      await recordActivity(tx, ready);
      await tx.query('COMMIT');
    } finally {
      tx.release();
    }
    const sink = new TestSink();
    await drainActivity(
      db,
      async (jobs) => {
        const late = { ...jobs[0], player: others[2], key: 'late' };
        const eligible = await check([...jobs, late]);
        assert.equal(eligible.size, 1);
        assert.ok(!eligible.has('late'));
        return eligible;
      },
      sink,
      () => start + 2 * hour,
    );
    assert.equal(sink.received.size, 1);
    const app = activityRouter(db, viewer, () => start + 2 * hour);
    const feed = async () => ((await (await app.request(req)).json()) as ActivityFeed).items;
    assert.deepEqual(await feed(), [{ kind: 'turn_ready', occurredAt: start, circleId: circle }]);
    await db.query(
      "INSERT INTO friendships(low_id,high_id,actor,status) VALUES (least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$1,'blocked')",
      [player, others[0]],
    );
    assert.deepEqual(await viewer(req), { playerId: player, circleIds: [] });
    assert.deepEqual(await feed(), []);
  },
);

test(
  'delivery reads only pending hands and rechecks every verdict and digest scope',
  { skip: !connectionString },
  async (t) => {
    const { activityKey } = await import('../apps/api/src/activity/events.ts');
    const { db } = await fixture(t);
    const peer = uid();
    const random = { id: uid, index: () => 0 };
    const state = empty();
    for (const id of [player, peer, uid()]) join(state, id, 'P' + state.players.length, random);
    const seat = state.seats[1].id;
    playTurn(state, peer, { kind: 'post', seat, index: 0 }, random, start);
    await db.query("INSERT INTO players(id,name) VALUES ($1,'Peer')", [peer]);
    await db.query('INSERT INTO circles(id,state) VALUES ($1,$2)', [circle, state]);
    await db.query('INSERT INTO memberships(player,circle) VALUES ($1,$3),($2,$3)', [
      player,
      peer,
      circle,
    ]);
    const check = socialCheck(db, () => start + hour);
    const verdict: Candidate = {
      key: 'verdict',
      player,
      circle,
      channel: 'verdict',
      round: activityKey(uid()),
      items: [],
    };
    const digest: Candidate = {
      ...verdict,
      key: 'digest',
      channel: 'digest',
      player: peer,
      circle: null,
      items: [
        { kind: 'daily_completed', circle: null },
        { kind: 'won', circle },
      ],
    };
    const turn: Candidate = { ...verdict, key: 'turn', channel: 'turn', round: activityKey(seat) };
    const reminder: Candidate = { ...turn, key: 'reminder', channel: 'reminder' };
    const notices = [verdict, digest];
    const query = t.mock.method<{ query(sql: string): Promise<{ rows: unknown[] }> }, 'query'>(
      db,
      'query',
    );
    async function projected(jobs: Candidate[], expected: string[]) {
      query.mock.resetCalls();
      assert.deepEqual(await check(jobs), new Set(expected));
      assert.equal(query.mock.callCount(), 1);
      const result = await query.mock.calls[0].result;
      assert.ok(result);
      return new Set(result.rows);
    }
    const recapRows = [
      { player: peer, circle, state: null },
      { player: peer, circle: null, state: null },
    ];
    assert.deepEqual(
      await projected(notices, ['verdict', 'digest']),
      new Set([...recapRows, { player, circle, state: null }]),
    );
    for (const job of [turn, reminder]) {
      assert.deepEqual(
        await projected([...notices, job], ['verdict', 'digest', job.key]),
        new Set([...recapRows, { player, circle, state }]),
      );
    }
    await db.query('UPDATE circles SET state=$1', [{ ...state, bots: [peer] }]);
    assert.deepEqual(await check(notices), new Set());
    assert.deepEqual(await check([turn, ...notices]), new Set());
    playTurn(state, player, { kind: 'pass', seat }, random, start + hour);
    await db.query('UPDATE circles SET state=$1', [state]);
    assert.deepEqual(await check([turn, ...notices, reminder]), new Set(['verdict', 'digest']));
    await db.query(
      "INSERT INTO friendships(low_id,high_id,actor,status) VALUES (least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$1,'blocked')",
      [player, peer],
    );
    assert.deepEqual(await check(notices), new Set());
    await db.query('DELETE FROM friendships');
    await db.query('DELETE FROM memberships WHERE player=$1', [peer]);
    assert.deepEqual(await check(notices), new Set(['verdict']));
  },
);

test(
  'channel switches cancel outstanding jobs independently and isolate a new recap after mute',
  { skip: !connectionString },
  async (t) => {
    const { db, save, add, read } = await fixture(t);
    const initial = (await read()).preferences;
    assert.equal(initial.turns, false);
    assert.equal(initial.verdicts, false);
    const sink = new TestSink();
    await save({
      turns: true,
      verdicts: true,
      reminders: true,
      digest: true,
      quietStart: 0,
      quietEnd: 0,
    });
    await add(event('turn_ready'), event('won'));
    await save({ turns: false });
    await save({ turns: true });
    await drainActivity(db, all, sink, () => start);
    assert.deepEqual([...sink.received.values()], [{ channel: 'verdict' }]);
    await drainActivity(db, all, sink, () => start + 2 * hour);
    assert.deepEqual([...sink.received.values()].at(-1), { channel: 'reminder' });
    await save({ muted: true });
    await save({ muted: false });
    await add(event('reaction_received', start + 3 * hour));
    await drainActivity(db, all, sink, () => start + day + 9 * hour);
    assert.deepEqual([...sink.received.values()].slice(2), [
      { channel: 'digest', totals: { won: 0, reaction_received: 1, daily_completed: 0 } },
    ]);
  },
);

test(
  'morning recap waits for local nine and disappears on loss of access',
  { skip: !connectionString },
  async (t) => {
    let now = start + day + 16 * hour - 1;
    const { read, save, add, leave } = await fixture(t, () => now);
    await save({ digest: true, timeZone: 'America/Denver' });
    await add(event('won', start + 8 * hour), event('reaction_received', start + 9 * hour), {
      ...event('daily_completed', start + 10 * hour),
      mode: 'daily',
    });
    assert.equal((await read()).recap, undefined);
    now++;
    assert.deepEqual((await read()).recap, { wins: 1, reactions: 1, challenges: 1 });
    leave();
    assert.equal((await read()).recap, undefined);
  },
);
