import { execFileSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Miniflare } from 'miniflare';
import { test, type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import budgets from '../scripts/budgets.json' with { type: 'json' };
import { Hono } from 'hono';
import type { MatchingView, MatchGame } from '@fimb/contracts';
import { emptyMatching, match, type MatchingPolicy } from '@fimb/engine';
import {
  matchingRouter,
  memoryMatching,
  postgresMatching,
  type MatchingStore,
} from '../apps/api/src/matching/index.ts';
import type { GameEvent } from '../apps/api/src/events.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { connect } from '../apps/api/src/pool.ts';

const day = 86400000;
const people = { kind: 'optIn', botFill: false };
const ids = Array.from({ length: 20 }, (_, i) => `private-${i}`);
const allowed: MatchingPolicy = { invited: ids, queue: 'available', blocked: () => false };
function seeded() {
  let n = 0;
  return {
    id: () => `${(++n).toString(16).padStart(8, '0')}-aaaa-4aaa-8aaa-000000000000`,
    index: () => 0,
  };
}

function setup(
  store: MatchingStore | Miniflare = memoryMatching(),
  record?: (events: GameEvent[]) => Promise<void>,
) {
  const config = {
    now: 100,
    queue: 'available' as 'available' | 'paused' | undefined,
    invited: [...ids],
    blocked: allowed.blocked,
  };
  const app =
    store instanceof Miniflare
      ? {
          async request(path: string, init: RequestInit) {
            const headers = new Headers(init.headers);
            headers.set('Test-Time', String(config.now));
            const response = await store.dispatchFetch(`http://localhost${path}`, {
              method: init.method,
              headers: Object.fromEntries(headers),
              body: init.body as string | undefined,
            });
            return new Response(await response.text(), {
              status: response.status,
              headers: Object.fromEntries(response.headers),
            });
          },
        }
      : new Hono().route(
          '/v1/matching',
          matchingRouter({
            store,
            record,
            clock: () => config.now,
            access: async (token) => {
              const actor = ids.find((_, i) => token === `test${i}`);
              if (actor) return { ...config, actor };
            },
          }),
        );
  async function request(i: number, action?: unknown, status = 200, cursor?: string) {
    const r = await app.request(cursor ? `/v1/matching?cursor=${cursor}` : '/v1/matching', {
      method: action ? 'POST' : 'GET',
      headers:
        i < 0 ? {} : { Authorization: `Bearer test${i}`, 'Content-Type': 'application/json' },
      body: action ? JSON.stringify(action) : undefined,
    });
    const body = await r.text();
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.status, status, body);
    assert.ok(Buffer.byteLength(body) <= budgets.inboxBytes);
    assert.doesNotMatch(
      body,
      /private-|test\d|entries|postedAt|ballotAt|lastAudience|reports|blocks/,
    );
    return JSON.parse(body) as MatchingView;
  }
  return { request, config, app };
}
function post(game: MatchGame) {
  const seat = game.inbox.seats.find((s) => s.mine);
  assert.ok(seat);
  return { kind: 'move', circleId: game.circleId, move: { kind: 'post', seat: seat.id, index: 1 } };
}
function play(game: MatchGame) {
  return {
    kind: 'move',
    circleId: game.circleId,
    move: { kind: 'play', seat: game.inbox.seats[0].id, index: 2 },
  };
}

test('closed by default, fail closed on missing or invalid sessions, outside cohort and forged eligibility', async () => {
  const { request, config } = setup();
  config.queue = undefined;
  await request(-1, undefined, 401);
  await request(42, people, 401);
  assert.equal((await request(0)).queue, 'closed');
  await request(0, people, 409);
  await request(0, { ...people, actor: ids[1] }, 400);
  await request(0, { kind: 'joinParty', code: 'wrong' }, 400);
  const { party } = await request(0, { kind: 'createParty' });
  config.invited.pop();
  config.queue = 'available';
  await request(19, undefined, 403);
  await request(19, people, 403);
  await request(19, { kind: 'joinParty', code: party?.code }, 403);
  await request(19, { kind: 'createParty' }, 403);
  await request(0, { ...people, eligible: true }, 400);
  await request(0, people);
  config.invited.shift();
  await request(0, undefined, 403);
  await request(1, { kind: 'joinParty', code: party?.code }, 409);
  await request(1);
  config.invited.push(ids[0]);
  assert.deepEqual((await request(0)).games, []);
});

test('deterministic pair choice avoids a blocked first candidate and respects blockers in both directions', () => {
  function run() {
    const random = seeded();
    const state = emptyMatching();
    const policy = { ...allowed, blocked: (a: string, b: string) => b === ids[1] && a !== ids[0] };
    const opt = { kind: 'optIn', botFill: false } as const;
    for (const actor of ids.slice(0, 4)) match(state, policy, actor, opt, random, 1);
    const judge = state.quick[0];
    const result = match(
      state,
      policy,
      ids[0],
      {
        kind: 'move',
        circleId: judge.id,
        move: { kind: 'post', seat: judge.circle.seats[0].id, index: 0 },
      },
      random,
      1,
    );
    assert.deepEqual(
      judge.circle.players.map((p) => p.id),
      [ids[0], ids[2], ids[3]],
    );
    return result;
  }
  assert.deepEqual(run(), run());
});

test('queued posts expire, a pause freezes admissions, revocation or exit clears outstanding hands', async () => {
  const { request, config } = setup();
  const game = (await request(0, people)).games[0];
  assert.ok((await request(0, post(game))).games[0].waiting);
  await request(0, post(game), 409);
  await request(1, people);
  config.queue = 'paused';
  await request(2, people, 409);
  config.now += day;
  const fresh = (await request(0)).games[0];
  assert.notEqual(fresh.inbox.seats[0].id, game.inbox.seats[0].id);
  await request(0, post(fresh), 409);
  config.queue = 'available';
  await request(0, post(fresh));
  const joined = await request(2, people);
  const hand = joined.games[1];
  assert.equal(hand.inbox.seats[0].turn.kind, 'answer');
  await request(2, { kind: 'leave', circleId: joined.quick?.circleId });
  await request(2, play(hand), 409);
  assert.equal((await request(1)).games.length, 1);
  await request(2, people);
  await request(0, post((await request(0)).games[0]));
  config.invited.splice(1, 1);
  assert.equal((await request(2)).games.length, 1);
  config.now += 7 * day;
  assert.deepEqual((await request(0)).games, []);
});

test('bot personalities fill consenting games only, with separate counts, no automated actors in the roster or score', async () => {
  const { request } = setup();
  const opts = { ...people, botFill: true };
  const game = (await request(0, opts)).games[0];
  await request(1, people);
  const filled = (await request(0, post(game))).games[0];
  assert.equal(filled.people, 1);
  assert.deepEqual(filled.others, []);
  assert.deepEqual(filled.bots, ['Pip · BOT', 'Dot · BOT']);
  assert.equal((await request(1)).games.length, 1);
  const { id, turn } = filled.inbox.seats[0];
  assert.ok(turn.kind === 'judge');
  for (const item of turn.answers) assert.deepEqual(Object.keys(item).sort(), ['card', 'id']);
  const next = await request(0, {
    kind: 'move',
    circleId: game.circleId,
    move: { kind: 'crown', seat: id, answer: turn.answers[0].id },
  });
  assert.match(next.quick?.latest?.winner ?? '', /BOT$/);
  assert.equal(next.games[0].inbox.stars, 0);
  assert.equal(next.games[0].inbox.seats[0].turn.kind, 'choose');
  await request(1, { kind: 'leave', circleId: (await request(1)).quick?.circleId });
  await request(2, opts);
  const mixed = (await request(0, post(next.games[0]))).games[0];
  assert.equal(mixed.people, 2);
  assert.equal(mixed.bots.length, 1);
  assert.deepEqual((await request(2)).games[1].bots, mixed.bots);
});

test('party code stays with host, late arrivals wait, reports are private and blocks remove access', async () => {
  const store = memoryMatching();
  const { request, config } = setup(store);
  const host = await request(0, { kind: 'createParty' });
  const code = host.party?.code;
  assert.ok(code);
  const join = { kind: 'joinParty', code: code.toLowerCase() };
  const guest = await request(1, join);
  assert.equal(guest.party?.code, undefined);
  assert.equal(guest.games[0].inbox.invite, '');
  await request(1, join, 409);
  await request(2, join);
  const posted = (await request(0, post(host.games[0]))).games[0];
  const late = await request(3, join);
  assert.equal(late.games[0].inbox.seats[0].turn.kind, 'idle');
  await request(3, play(posted), 409);
  const target = { circleId: posted.circleId, member: posted.others[0].member };
  await request(4, { kind: 'block', ...target }, 409);
  await request(0, { kind: 'report', ...target, reason: 'unsafe', text: 'extra' }, 400);
  await request(0, { kind: 'report', ...target, reason: 'unsafe' });
  await request(0, { kind: 'report', ...target, reason: 'unsafe' });
  await store.edit(async (state) => {
    assert.deepEqual(state.reports, [
      { from: ids[0], to: ids[1], circleId: posted.circleId, reason: 'unsafe', at: config.now },
    ]);
    return { games: [], queue: 'closed' };
  });
  const after = await request(0, { kind: 'block', ...target });
  assert.equal(after.games[0].people, 3);
  assert.equal(after.games[0].inbox.seats[0].turn.kind, 'choose');
  await request(1, join, 409);
  await request(1, play(posted), 409);
  await request(0, people);
  await request(1, people);
  await request(2, people);
  assert.ok((await request(0, post((await request(0)).games[0]))).games[0].waiting);
  config.now += day;
  assert.equal((await request(0)).party, undefined);
  await request(2, join, 409);
});

async function races(store: MatchingStore | Miniflare) {
  const { request, config, app } = setup(store);
  const race = async (i: number, cmd: unknown) => {
    const send = () =>
      app.request('/v1/matching', {
        method: 'POST',
        headers: { Authorization: `Bearer test${i}` },
        body: JSON.stringify(cmd),
      });
    const pair = await Promise.all([send(), send()]);
    assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
  };
  const [a, b] = await Promise.all([request(0, people), request(0, people)]);
  assert.equal(a.quick?.circleId, b.quick?.circleId);
  assert.equal(a.games.length, 1);
  await request(0, post(a.games[0]));
  await Promise.all([request(1, people), request(2, people)]);
  const q = (await request(0)).games[0];
  assert.equal(q.people, 3);
  assert.equal(q.inbox.seats.length, 1);
  assert.equal(q.inbox.seats[0].turn.kind, 'collect');
  await race(1, play(q));
  await request(2, play(q));
  const { id, turn } = (await request(0)).games[0].inbox.seats[0];
  assert.ok(turn.kind === 'judge');
  assert.equal(turn.answers.length, 2);
  for (const answer of turn.answers) assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
  await race(0, {
    kind: 'move',
    circleId: q.circleId,
    move: { kind: 'crown', seat: id, answer: turn.answers[0].id },
  });
  const next = await request(0);
  assert.equal(next.games[0].inbox.seats[0].turn.kind, 'choose');
  assert.deepEqual((await request(1)).quick?.latest, next.quick?.latest);
  const { party } = await request(0, { kind: 'createParty' });
  const join = { kind: 'joinParty', code: party?.code };
  for (let i = 1; i < 7; i++) await request(i, join);
  const joined = await Promise.all(
    [7, 8].map((i) =>
      app.request('/v1/matching', {
        method: 'POST',
        headers: { Authorization: `Bearer test${i}` },
        body: JSON.stringify(join),
      }),
    ),
  );
  assert.deepEqual(joined.map((r) => r.status).sort(), [200, 409]);
  assert.equal((await request(0)).games.at(-1)?.people, 8);
  await request(0, { kind: 'leave', circleId: party?.circleId });
  await request(10, join, 409);
  config.now += 8 * day;
  assert.deepEqual((await request(1)).games, []);
}

test('concurrent admissions and repeated moves in memory', () => races(memoryMatching()));
const url = process.env.TEST_DATABASE_URL;
test(
  'concurrent admissions and repeated moves in Node and bundled workerd with Postgres',
  { skip: !url },
  async (t) => {
    if (!url) throw new Error('Test DB required');
    const pool = connect(url, 2);
    t.after(() => pool.end());
    await migrate(pool);
    let queries = 0;
    const { request } = setup(postgresMatching(pool, () => queries++));
    const initial = await request(0, people);
    assert.equal(queries, budgets.moveQueries);
    queries = 0;
    await request(0);
    assert.equal(queries, budgets.inboxQueries);
    await request(0, { kind: 'leave', circleId: initial.quick?.circleId });
    await races(postgresMatching(pool));
    await capacity(postgresMatching(pool), t);
    const dir = mkdtempSync(join(tmpdir(), 'matching-worker-'));
    t.after(() => rmSync(dir, { recursive: true, force: true }));
    execFileSync(
      'node_modules/.bin/wrangler',
      [
        'deploy',
        'tests/matching.worker.ts',
        '--config',
        'apps/api/wrangler.jsonc',
        '--dry-run',
        '--outdir',
        dir,
      ],
      { env: { ...process.env, WRANGLER_SEND_METRICS: 'false', WRANGLER_HIDE_BANNER: 'true' } },
    );
    const mf = new Miniflare({
      workers: [
        {
          config: {
            name: 'matching-test',
            compatibilityDate: '2026-06-01',
            compatibilityFlags: ['nodejs_compat'],
            manifest: {
              mainModule: 'worker.js',
              modules: {
                'worker.js': {
                  type: 'esm',
                  contents: readFileSync(join(dir, 'matching.worker.js'), 'utf8'),
                },
              },
            },
            env: {
              HYPERDRIVE: { type: 'hyperdrive', id: 'HYPERDRIVE', dev: { connectionString: url } },
            },
          },
        },
      ],
    });
    t.after(() => mf.dispose());
    await races(mf);
  },
);

async function capacity(store: MatchingStore, t: TestContext) {
  const { request, config } = setup(store);
  // Each judge is compatible only with the same two responders.
  config.blocked = (a, b) => ids.indexOf(a) >= 2 && ids.indexOf(b) >= 2;
  await request(0, people);
  await request(1, people);
  const judges = Array.from({ length: 11 }, (_, i) => i + 2);
  const joined = await Promise.all(judges.map((i) => request(i, people)));
  const posted = await Promise.all(judges.map((i, n) => request(i, post(joined[n].games[0]))));
  const pending = posted.filter((v) => v.games[0].waiting);
  assert.equal(pending.length, 1);
  async function hands() {
    const first = await request(0);
    if (!first.nextCursor) return first;
    const second = await request(0, undefined, 200, first.nextCursor);
    assert.equal(second.nextCursor, undefined);
    t.diagnostic(
      `Ten answer hands and one judge, pages ${Buffer.byteLength(JSON.stringify(first))} and ${Buffer.byteLength(JSON.stringify(second))} bytes`,
    );
    return { ...first, games: [...first.games, ...second.games] };
  }
  const before = await hands();
  assert.equal(before.games.length, 11);
  assert.equal(before.games.filter((g) => g.inbox.seats[0].turn.kind === 'answer').length, 10);
  const room = (await request(13, { kind: 'createParty' })).party;
  assert.ok(room);
  await request(0, { kind: 'joinParty', code: room.code });
  await request(1, { kind: 'joinParty', code: room.code });
  await request(13, post((await request(13)).games[0]), 409);
  await request(13, { kind: 'leave', circleId: room.circleId });
  const first = before.games[1];
  await request(0, play(first));
  await request(1, play(first));
  const index = posted.findIndex((v) => v.quick?.circleId === first.circleId);
  const { id, turn } = (await request(judges[index])).games[0].inbox.seats[0];
  assert.ok(turn.kind === 'judge');
  await request(judges[index], {
    kind: 'move',
    circleId: first.circleId,
    move: { kind: 'crown', seat: id, answer: turn.answers[0].id },
  });
  const after = await hands();
  assert.equal(after.games.length, 11);
  assert.ok(!after.games.some((g) => g.circleId === first.circleId));
  assert.ok(after.games.some((g) => g.circleId === pending[0].quick?.circleId));
  config.now += 2 * day;
  assert.equal((await request(0)).games.length, 1);
  config.now += 6 * day;
  assert.deepEqual((await request(0)).games, []);
}
test('ten concurrent answer slots refill after a verdict', (t) => capacity(memoryMatching(), t));

test('an outbox failure rolls back a turn, accepted human facts are unique and bot deals emit none', async () => {
  let fail = true;
  const events: GameEvent[] = [];
  const { request } = setup(memoryMatching(), async (batch) => {
    if (fail) throw new Error('Test outbox unavailable');
    events.push(...batch);
  });
  const game = (await request(0, { ...people, botFill: true })).games[0];
  const solo = (await request(0, post(game))).games[0].inbox.seats[0];
  assert.ok(solo.turn.kind === 'judge');
  const crown = {
    kind: 'move',
    circleId: game.circleId,
    move: { kind: 'crown', seat: solo.id, answer: solo.turn.answers[0].id },
  };
  const next = (await request(0, crown)).games[0];
  assert.equal(events.length, 0);
  await request(1, people);
  await request(2, people);
  const current = (await request(0, post(next))).games[0];
  await request(1, play(current), 500);
  fail = false;
  await request(1, play(current));
  await request(2, play(current));
  const seat = (await request(0)).games[0].inbox.seats[0];
  assert.ok(seat.turn.kind === 'judge');
  const verdict = {
    ...crown,
    move: { kind: 'crown', seat: seat.id, answer: seat.turn.answers[0].id },
  };
  await request(0, verdict);
  await request(0, verdict, 409);
  assert.deepEqual(
    events.map((e) => e.kind),
    ['answered', 'answered', 'judged', 'won'],
  );
  assert.ok(events.every((e) => e.roundId === seat.id && !e.automated && e.mode === 'quick'));
  assert.equal(new Set(events.map((e) => e.id)).size, 4);
  assert.ok(ids.slice(1, 3).includes(events[3].playerId));
});

test('pause lets an open deal finish, an external block revokes both sides, and a pass frees capacity', async () => {
  const { request, config } = setup();
  const own = (await request(0, people)).games[0];
  await request(1, people);
  await request(2, people);
  const game = (await request(0, post(own))).games[0];
  config.queue = 'paused';
  await request(1, play(game));
  const pass = {
    kind: 'move',
    circleId: game.circleId,
    move: { kind: 'pass', seat: game.inbox.seats[0].id },
  };
  await request(2, pass);
  await request(2, pass, 409);
  assert.equal((await request(1)).games.length, 1);
  const fresh = (await request(0)).games[0];
  assert.equal(fresh.inbox.seats[0].turn.kind, 'choose');
  config.queue = 'available';
  const replacement = (await request(0, post(fresh))).games[0];
  config.blocked = (a, b) => a === ids[2] && b === ids[1];
  await request(2, play(replacement), 409);
  assert.equal((await request(1)).games.length, 1);
  assert.equal((await request(2)).games.length, 1);
  assert.equal((await request(0)).games[0].inbox.seats[0].turn.kind, 'choose');
});
