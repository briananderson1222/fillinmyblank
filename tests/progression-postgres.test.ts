import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { Hono } from 'hono';
import { Pool } from 'pg';
import budget from '../scripts/budgets.json' with { type: 'json' };
import type { GameEvent } from '../apps/api/src/events.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { progression, rewardsApi } from '../apps/api/src/progression/index.ts';

const connectionString = process.env.TEST_DATABASE_URL;
const db = { skip: !connectionString };
const day = 86_400_000;
const start = Date.parse('2024-01-01T00:00:00Z');
const player = (suffix: string) => `00000000-0000-4000-8000-${suffix.padStart(12, '0')}`;
const a = player('a');
const b = player('b');
const c = player('c');
const ranked = Array.from({ length: 21 }, (_, i) => player(String(i + 10)));
function fact(kind: GameEvent['kind'], overrides: Partial<GameEvent> = {}): GameEvent {
  return {
    id: crypto.randomUUID(),
    roundId: crypto.randomUUID(),
    playerId: a,
    circleId: 'circle',
    mode: kind === 'daily_completed' ? 'daily' : 'friends',
    kind,
    occurredAt: start,
    automated: false,
    ...overrides,
  };
}

async function fixture(t: TestContext) {
  const schema = `rewards_${crypto.randomUUID().replaceAll('-', '')}`;
  const pool = new Pool({ connectionString, max: 3, options: `-c search_path=${schema}` });
  await pool.query(`CREATE SCHEMA ${schema}`);
  t.after(async () => {
    try {
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await migrate(pool);
  await pool.query("INSERT INTO players(id,name) SELECT id,'Player' FROM unnest($1::uuid[]) id", [
    [a, b, c, player('f'), ...ranked],
  ]);
  return { ...progression(pool), pool };
}

test(
  'concurrent outbox delivery and replay after failed shop credit return one stable instruction',
  db,
  async (t) => {
    const rewards = await fixture(t);
    const first = fact('answered');
    await Promise.all(Array.from({ length: 6 }, () => rewards.consume(first)));
    await rewards.consume({ ...first, id: crypto.randomUUID() });
    assert.equal((await rewards.profile(a, start)).xp, 10);
    await rewards.consume(fact('answered', { circleId: 'other' }));
    const third = fact('answered');
    const attempts = await Promise.all([rewards.consume(third), rewards.consume(third)]);
    const instruction = {
      playerId: a,
      amount: 5,
      reason: 'daily',
      idempotencyKey: `progression:${a}:daily:${start + day}`,
    };
    assert.deepEqual(attempts, [[instruction], [instruction]]);
    assert.deepEqual(await rewards.consume(fact('answered')), []);
    assert.deepEqual(await rewards.consume(third), [instruction]);
    const profile = await rewards.profile(a, start);
    assert.equal(profile.xp, 40);
    assert.equal(profile.challenges[0].progress, 3);
    assert.equal(profile.streak.days, 1);
    assert.equal((await rewards.profile(a, start + day)).challenges[0].progress, 0);
    const weekly = await Promise.all(
      [0, 2, 6, 6].map((d) => rewards.consume(fact('judged', { occurredAt: start + d * day }))),
    );
    assert.deepEqual(weekly.flat(), [
      {
        playerId: a,
        amount: 20,
        reason: 'weekly',
        idempotencyKey: `progression:${a}:weekly:${start + 7 * day}`,
      },
    ]);
    assert.equal((await rewards.profile(a, start + 7 * day - 1)).challenges[1].progress, 3);
    assert.equal((await rewards.profile(a, start + 7 * day)).challenges[1].progress, 0);
  },
);

test(
  'bots, practice, notifications, duplicate reactions and daily farming cannot inflate progress',
  db,
  async (t) => {
    const rewards = await fixture(t);
    for (const event of [
      fact('turn_ready'),
      fact('won', { mode: 'practice' }),
      fact('answered', { automated: true }),
      fact('daily_completed', { mode: 'quick' }),
    ]) {
      assert.deepEqual(await rewards.consume(event), []);
    }
    const empty = await rewards.profile(a, start);
    assert.equal(empty.xp, 0);
    assert.deepEqual(empty.achievements, []);
    assert.deepEqual((await rewards.rankings(a, start)).entries, []);
    const reaction = fact('reaction_received');
    await rewards.consume(reaction);
    await rewards.consume({ ...reaction, id: crypto.randomUUID() });
    assert.equal((await rewards.profile(a, start)).xp, 5);
    await Promise.all(Array.from({ length: 9 }, () => rewards.consume(fact('reaction_received'))));
    const capped = await rewards.profile(a, start);
    assert.equal(capped.xp, 25);
    assert.equal(capped.streak.days, 0);
    const daily = (reset: number) => ({
      playerId: a,
      amount: 2,
      reason: 'daily_blank',
      idempotencyKey: `progression:${a}:daily_blank:${reset}`,
    });
    const entries = [fact('daily_completed'), fact('daily_completed')];
    const grants = await Promise.all(entries.map(rewards.consume));
    assert.deepEqual(grants.flat(), [daily(start + day)]);
    assert.equal((await rewards.profile(a, start)).xp, 125);
    const nextDay = fact('daily_completed', { occurredAt: start + day });
    assert.deepEqual(await rewards.consume(nextDay), [daily(start + 2 * day)]);
    assert.deepEqual(await Promise.all(entries.map(rewards.consume)), grants);
    assert.equal((await rewards.profile(a, start + day)).xp, 225);
  },
);

test(
  'late visits repair grace gaps and bridge runs across weeks without counting absent days',
  db,
  async (t) => {
    const rewards = await fixture(t);
    const visit = (d: number) => rewards.consume(fact('answered', { occurredAt: start + d * day }));
    const streak = async (d: number) => (await rewards.profile(a, start + d * day)).streak;
    await visit(5);
    assert.deepEqual(await streak(7), { days: 1, inGrace: true });
    await rewards.consume(fact('won', { occurredAt: start + 7 * day }));
    assert.deepEqual(await streak(8), { days: 0, inGrace: false });
    await visit(9);
    assert.equal((await streak(9)).days, 1);
    await visit(7);
    assert.equal((await streak(9)).days, 3);
    await visit(6);
    await visit(6);
    await visit(8);
    assert.equal((await streak(9)).days, 5);
    await visit(12);
    assert.equal((await streak(12)).days, 1);
  },
);

test(
  'mountable private routes filter current members, hide answer activity and order seasonal ties',
  db,
  async (t) => {
    const rewards = await fixture(t);
    let now = start;
    let roster = [b, a, c];
    const app = new Hono().route(
      '/v1/rewards',
      rewardsApi({
        rewards,
        clock: () => now,
        authenticate: async (req) =>
          req.headers.get('Authorization') === 'Bearer fixture' ? a : undefined,
        members: async (_, circle) =>
          circle === 'circle'
            ? roster.map((id) => ({ id, name: `Guest ${id.slice(-1)}` }))
            : undefined,
      }),
    );
    const get = async (path = '') => {
      const response = await app.request(`/v1/rewards${path}`, {
        headers: { Authorization: 'Bearer fixture' },
      });
      assert.equal(response.headers.get('cache-control'), 'no-store');
      return response;
    };
    assert.equal((await app.request('/v1/rewards')).status, 401);
    assert.equal(
      (
        await app.request('/v1/rewards', {
          method: 'POST',
          body: JSON.stringify(fact('won')),
          headers: { Authorization: 'Bearer fixture' },
        })
      ).status,
      404,
    );
    assert.equal((await get('/rankings/other')).status, 404);
    await rewards.consume(fact('answered'));
    assert.deepEqual(await (await get('?playerId=b')).json(), await rewards.profile(a, start));
    const group = async () => (await get('/rankings/circle')).json();
    const end = Date.parse('2024-02-01T00:00:00Z');
    assert.deepEqual(await group(), { season: '2024-01', endsAt: end, entries: [] });
    for (const playerId of [b, a, player('f')]) await rewards.consume(fact('won', { playerId }));
    await rewards.consume(fact('judged', { playerId: c }));
    await rewards.consume(fact('won', { circleId: 'elsewhere' }));
    const entries = [
      { name: 'Guest a', rank: 1, score: 50, mine: true },
      { name: 'Guest b', rank: 1, score: 50, mine: false },
      { name: 'Guest c', rank: 3, score: 15, mine: false },
    ];
    assert.deepEqual(await group(), { season: '2024-01', endsAt: end, entries });
    assert.deepEqual(await (await get('/rankings')).json(), {
      season: '2024-01',
      endsAt: end,
      entries: [
        { rank: 1, score: 100, mine: true },
        { rank: 2, score: 50, mine: false },
        { rank: 2, score: 50, mine: false },
        { rank: 4, score: 15, mine: false },
      ],
    });
    now = end;
    await rewards.consume(fact('won', { occurredAt: end }));
    await rewards.consume(fact('won', { occurredAt: end - 1, playerId: b }));
    assert.deepEqual(await group(), {
      season: '2024-02',
      endsAt: Date.parse('2024-03-01Z'),
      entries: [entries[0]],
    });
    roster = [b, c];
    assert.equal((await get('/rankings/circle')).status, 404);
    const profile = await rewards.profile(a, end);
    assert.equal(profile.xp, 160);
    assert.deepEqual(
      profile.achievements.map((a) => a.id),
      ['debut', 'winner'],
    );
  },
);

test(
  'failed projection writes roll back the receipt and all awards before retry',
  db,
  async (t) => {
    const rewards = await fixture(t);
    await rewards.consume(fact('judged'));
    await rewards.consume(fact('judged'));
    const before = await rewards.profile(a, start);
    const third = fact('judged');
    await rewards.pool.query(
      'ALTER TABLE progression_scores ADD CONSTRAINT score_fault CHECK (score <= 30)',
    );
    await assert.rejects(rewards.consume(third), { code: '23514' });
    assert.deepEqual(await rewards.profile(a, start), before);
    await rewards.pool.query('ALTER TABLE progression_scores DROP CONSTRAINT score_fault');
    const coins = await rewards.consume(third);
    assert.equal(coins[0].amount, 20);
    assert.deepEqual(await rewards.consume(third), coins);
    assert.equal((await rewards.profile(a, start)).xp, 45);
    assert.equal((await rewards.rankings(a, start)).entries[0].score, 45);
  },
);

test('the anonymous top twenty uses stable IDs to break ties at the cutoff', db, async (t) => {
  const rewards = await fixture(t);
  const players = [...ranked];
  await Promise.all(
    players.reverse().map((playerId) => rewards.consume(fact('won', { playerId }))),
  );
  const inside = await rewards.rankings(player('29'), start);
  assert.equal(inside.entries.length, 20);
  assert.equal(inside.entries[19].mine, true);
  const outside = await rewards.rankings(player('30'), start);
  assert.ok(outside.entries.every((row) => row.rank === 1 && !row.mine));
});

test('named boards skip practice players before breaking a tie at twenty', db, async (t) => {
  const rewards = await fixture(t);
  await rewards.pool.query(
    "INSERT INTO friendships SELECT $1,id,$1,'friends' FROM unnest($2::uuid[]) id",
    [a, ranked],
  );
  // Wins also count for the weekly race on this date.
  for (const playerId of [a, ...ranked]) await rewards.consume(fact('won', { playerId }));
  await rewards.pool.query('UPDATE players SET practice=true WHERE id=$1', [ranked[0]]);
  await rewards.pool.query("UPDATE players SET name='Renamed' WHERE id=$1", [ranked[19]]);
  const query = t.mock.method(rewards.pool, 'query');
  for (const board of ['friends', 'weekly'] as const) {
    query.mock.resetCalls();
    const { entries } = await rewards.rankings(a, start, board);
    assert.equal(query.mock.callCount(), 1);
    assert.equal(entries.length, 20);
    assert.ok(entries.every((entry) => entry.rank === 1));
    assert.equal(entries[0].mine, true);
    assert.equal(entries[19].name, 'Renamed');
  }
});

test(
  'only accepted friends see scored rounds, across groups and in either direction',
  db,
  async (t) => {
    const rewards = await fixture(t);
    const f = player('f');
    await rewards.pool.query(
      `INSERT INTO friendships VALUES
    ($1,$2,$1,'friends'), ($2,$3,$2,'friends'), ($2,$4,$4,'pending')`,
      [a, b, c, f],
    );
    for (const playerId of [a, b, c, f]) {
      await rewards.consume(fact('answered', { playerId }));
      await rewards.consume(fact('daily_completed', { playerId }));
    }
    const board = async () => (await rewards.rankings(b, start, 'friends')).entries;
    assert.deepEqual(await board(), []);
    assert.deepEqual((await rewards.rankings(b, start)).entries, []);
    for (const playerId of [a, b, c, f]) await rewards.consume(fact('won', { playerId }));
    await rewards.consume(fact('judged', { playerId: c, circleId: 'other' }));
    // An old, anonymous-only Daily score must never appear next to a name.
    await rewards.pool.query("UPDATE progression_scores SET score=score+100 WHERE scope=''");
    assert.deepEqual(await board(), [
      { name: 'Player', score: 65, rank: 1, mine: false },
      { name: 'Player', score: 50, rank: 2, mine: false },
      { name: 'Player', score: 50, rank: 2, mine: true },
    ]);
    await rewards.pool.query(
      "UPDATE friendships SET status='blocked' WHERE low_id=$1 AND high_id=$2",
      [b, c],
    );
    await rewards.pool.query('DELETE FROM friendships WHERE low_id=$1', [a]);
    assert.deepEqual(await board(), [{ name: 'Player', score: 50, rank: 1, mine: true }]);
    assert.deepEqual((await rewards.rankings(b, Date.parse('2024-02-01Z'), 'friends')).entries, []);
  },
);

test(
  'display changes cannot grant XP, overwrite newer selections or dismiss unseen rewards',
  db,
  async (t) => {
    const rewards = await fixture(t);
    const view = () => rewards.profile(a, start);
    const first = fact('answered');
    await rewards.consume(first);
    const before = await view();
    const wear = { kind: 'wear', id: 'debut', previous: null } as const;
    assert.equal(await rewards.display(a, start, { ...wear, id: 'legend' }), false);
    assert.equal(await rewards.display(b, start, wear), false);
    assert.deepEqual(await view(), before);
    await Promise.all([
      rewards.consume(first),
      rewards.consume(fact('won')),
      rewards.display(a, start, wear),
    ]);
    assert.equal((await view()).featured, 'debut');
    assert.equal(await rewards.display(a, start, wear), true);
    assert.equal(await rewards.display(a, start, { kind: 'dismiss', xp: before.xp }), false);
    assert.deepEqual((await view()).recap, {
      xp: 60,
      levels: 0,
      titles: ['Wordsmith', 'Crown Keeper'],
    });
    assert.equal(
      await rewards.display(a, start, { ...wear, id: 'winner', previous: 'debut' }),
      true,
    );
    assert.equal(await rewards.display(a, start, wear), false);
    for (let i = 0; i < 2; i++)
      assert.equal(await rewards.display(a, start, { kind: 'dismiss', xp: 60 }), true);
    assert.equal((await view()).recap, undefined);
    await rewards.consume(fact('judged'));
    const after = await view();
    assert.equal(after.featured, 'winner');
    assert.equal(after.xp, 75);
    assert.deepEqual(after.recap, { xp: 15, levels: 0, titles: ['The Decider'] });
    const remove = { ...wear, id: null, previous: 'winner' };
    assert.equal(await rewards.display(a, start, remove), true);
    assert.equal(await rewards.display(a, start, remove), true);
    assert.equal((await view()).featured, null);
  },
);

test('a decade of rewards stays within one profile read and a fixed payload', db, async (t) => {
  const { pool } = await fixture(t);
  const read = progression(pool);
  const query = t.mock.method(pool, 'query');
  const sample = async () => {
    query.mock.resetCalls();
    const view = await read.profile(a, start);
    assert.equal(query.mock.callCount(), budget.rewardProfileQueries);
    const bytes = Buffer.byteLength(JSON.stringify(view));
    assert.ok(bytes <= budget.rewardProfileBytes, `Rewards profile is ${bytes} bytes`);
    t.diagnostic(
      `Reward profile at level ${view.level}: ${bytes} bytes, ${query.mock.callCount()} statement`,
    );
    return view;
  };
  assert.equal((await sample()).level, 1);
  const totals = {
    xp: 2123450,
    counts: {
      judged: 30510,
      won: 15100,
      answered: 62349,
      reaction_received: 16365,
      daily_completed: 3512,
    },
  };
  await pool.query(
    'INSERT INTO progression_profiles(player_id,totals,featured) VALUES ($1,$2,$3)',
    [a, totals, 'judge'],
  );
  await pool.query(
    "INSERT INTO progression_weeks SELECT $1, $2::int-7*n, '{}'::jsonb FROM generate_series(0,521) n",
    [a, Math.floor(start / day)],
  );
  await pool.query(
    'INSERT INTO progression_runs SELECT $1, $2::int-7*n, $2::int-7*n, 1 FROM generate_series(0,521) n',
    [a, Math.floor(start / day)],
  );
  const veteran = await sample();
  assert.equal(veteran.achievements.length, 9);
  assert.equal(veteran.achievements.filter((r) => r.edition).length, 5);
  assert.equal(veteran.featured, 'judge');
  assert.equal(veteran.streak.days, 1);
  assert.equal(pool.waitingCount, 0);
});

test(
  'weekly cup rotates, resets on Monday, hides private activity and removes former friends',
  db,
  async (t) => {
    const rewards = await fixture(t);
    await rewards.pool.query(
      "INSERT INTO friendships VALUES ($1,$2,$1,'friends'), ($1,$3,$1,'pending')",
      [a, b, c],
    );
    const themes = new Set<string>();
    for (let n = 0; n < 3; n++) {
      const now = start + 7 * day * n;
      const board = () => rewards.rankings(a, now, 'weekly');
      const fresh = await board();
      assert.deepEqual(fresh.entries, []);
      assert.equal(fresh.endsAt, now + 7 * day);
      assert.ok(fresh.race);
      themes.add(fresh.race.title);
      assert.deepEqual((await rewards.profile(a, now)).cup, {
        ...fresh.race,
        score: 0,
        endsAt: fresh.endsAt,
      });
      for (const playerId of [a, b, c]) {
        await rewards.consume(fact('answered', { playerId, occurredAt: now }));
        await rewards.consume(fact('daily_completed', { playerId, occurredAt: now }));
      }
      assert.deepEqual((await board()).entries, []);
      for (const playerId of [a, b, c]) {
        for (const kind of ['judged', 'won', 'reaction_received'] as const) {
          const event = fact(kind, { playerId, occurredAt: now });
          await rewards.consume(event);
          await rewards.consume(event);
        }
      }
      const scores = (await board()).entries;
      const mine = await rewards.profile(a, now);
      assert.equal(mine.cup?.score, scores.find((row) => row.mine)?.score);
      assert.equal(mine.dailyBlank?.completed, true);
      assert.deepEqual(scores, [
        { rank: 1, mine: true, score: 1, name: 'Player' },
        { rank: 1, mine: false, score: 1, name: 'Player' },
      ]);
    }
    assert.equal(themes.size, 3);
    await rewards.pool.query(
      "UPDATE friendships SET status='blocked' WHERE low_id=$1 AND high_id=$2",
      [a, b],
    );
    assert.deepEqual((await rewards.rankings(a, start, 'weekly')).entries, [
      { rank: 1, mine: true, score: 1, name: 'Player' },
    ]);
  },
);

test(
  'private recent win rate includes only settled friend answers in a bounded history',
  db,
  async (t) => {
    const { pool, profile } = await fixture(t);
    const circle = crypto.randomUUID();
    for (const [i, [player, kind, mode]] of [
      [a, 'won', 'friends'],
      [a, 'verdict', 'friends'],
      [a, 'judged', 'friends'],
      [a, 'answered', 'friends'],
      [a, 'won', 'quick'],
      [b, 'won', 'friends'],
    ].entries()) {
      await pool.query(
        'INSERT INTO activity_events(event_key,round_key,player,circle,mode,kind,happened) VALUES($1,$1,$2,$3,$4,$5,$6)',
        [crypto.randomUUID(), player, circle, mode, kind, start + i],
      );
    }
    assert.deepEqual((await profile(a, start + day)).recent, { wins: 1, results: 2 });
    await pool.query(
      "INSERT INTO activity_events(event_key,round_key,player,circle,mode,kind,happened) SELECT i::text,i::text,$1,$2,'friends','answered',$3::bigint+i FROM generate_series(1,100) i",
      [a, circle, start + 1000],
    );
    assert.deepEqual((await profile(a, start + 999)).recent, { wins: 1, results: 2 });
    assert.equal((await profile(a, start + day)).recent, undefined);
  },
);

test('a returning player breaks ties by event key at the 100-event cutoff', db, async (t) => {
  const { pool, profile } = await fixture(t);
  await pool.query(
    `INSERT INTO activity_events(event_key,round_key,player,circle,mode,kind,happened)
     VALUES ('tie-a','a',$1,$2,'friends','won',$3), ('tie-b','b',$1,$2,'friends','verdict',$3)`,
    [a, crypto.randomUUID(), start],
  );
  await pool.query(
    `INSERT INTO activity_events(event_key,round_key,player,circle,mode,kind,happened)
     SELECT i::text,i::text,CASE WHEN i<=99 THEN $1 ELSE $2 END::uuid,$3,'friends','answered',$4::bigint+i
     FROM generate_series(1,200) i`,
    [a, b, crypto.randomUUID(), start],
  );
  assert.deepEqual((await profile(a, start)).recent, { wins: 1, results: 2 });
  assert.deepEqual((await profile(a, start + day)).recent, { wins: 0, results: 1 });
  assert.equal((await profile(c, start + day)).recent, undefined);
});
