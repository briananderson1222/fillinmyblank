import assert from 'node:assert/strict';
import { test } from 'node:test';
import { build } from 'esbuild';
import { Miniflare } from 'miniflare';
import { Pool } from 'pg';
import type { Highlight, HighlightResponse } from '@fimb/contracts';
import {
  beforeHighlight,
  empty,
  inbox,
  join,
  playTurn,
  startPractice,
  type Verdict,
} from '@fimb/engine';
import { friendsAccess } from '../apps/api/src/highlights/friends.ts';
import type { GameEvent } from '../apps/api/src/events.ts';
import { historyLimit, highlightsRouter } from '../apps/api/src/highlights/index.ts';
import { memoryHighlights } from '../apps/api/src/highlights/memory.ts';
import {
  postgresHighlights,
  recordHighlight,
  revokeHighlights,
} from '../apps/api/src/highlights/postgres.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { highlightsClient } from '../apps/game/src/highlights/client.ts';
import { database, viewer, stable } from './highlights.fixture.ts';

const random = { id: () => crypto.randomUUID(), index: () => 0 };
function ballot(sharingAllowed = true, house = false) {
  const state = empty();
  for (const name of ['Judge', 'Winner', 'Runner', 'Pass', 'Bot']) join(state, name, name, random);
  const seat = state.seats[0].id;
  playTurn(state, 'Judge', { kind: 'post', seat, index: 0 }, random, 0);
  join(state, 'Late', 'Late', random);
  if (house) state.seats[0].prompt = 'Private ____';
  for (const name of ['Winner', 'Runner', 'Bot'])
    playTurn(state, name, { kind: 'play', seat, index: 0 }, random, 1);
  playTurn(state, 'Pass', { kind: 'pass', seat }, random, 2);
  const turn = inbox(state, 'Judge', 'hidden', 2).seats[0].turn;
  assert.ok(turn.kind === 'judge');
  for (const reply of turn.answers) assert.deepEqual(Object.keys(reply).sort(), ['card', 'id']);
  const answer = state.seats[0].entries.find((e) => e.player === 'Winner')?.answer;
  assert.ok(answer);
  const move = { kind: 'crown', seat, answer: answer.id } as const;
  const source = {
    mode: 'friends' as const,
    sharingAllowed,
    identify: (name: string) => ({ playerId: stable(name), automated: name === 'Bot' }),
  };
  const capture = beforeHighlight(state, 'Judge', move, source);
  assert.ok(capture);
  assert.equal(capture(state, 2), undefined);
  assert.equal(beforeHighlight(state, 'Late', move, source), undefined);
  return {
    seat,
    answer: answer.id,
    crown() {
      playTurn(state, 'Judge', move, random, 3);
      const result = capture(state, 3);
      assert.ok(result);
      assert.throws(() => playTurn(state, 'Judge', move, random, 3));
      assert.equal(inbox(state, 'Judge', 'hidden', 3).seats[0].turn.kind, 'choose');
      return result;
    },
  };
}

type Dispatch = (path: string, init: RequestInit) => Promise<Response>;
async function contract(
  dispatch: Dispatch,
  record: (verdict: Verdict) => Promise<void>,
  events: () => Promise<GameEvent[]>,
  leave: (player: string) => Promise<void>,
  circleId: string,
) {
  const { seat, answer, crown } = ballot();
  const request = (token: string, body?: unknown, round = seat) =>
    dispatch(`/v1/games/${circleId}/highlights${body ? `/${round}` : ''}`, {
      method: body ? 'POST' : 'GET',
      headers: token
        ? { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' }
        : {},
      body: body ? JSON.stringify(body) : undefined,
    });
  async function read(token: string) {
    const response = await request(token);
    assert.equal(response.status, 200);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return ((await response.json()) as { rounds: Highlight[] }).rounds;
  }
  const client = (token: string) =>
    highlightsClient(circleId, async (path, body) => {
      const response = await dispatch(`/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
      assert.equal(response.status, 200);
      return (await response.json()) as HighlightResponse;
    });
  const judge = client('Judge');
  const late = client('Late');
  const react = { kind: 'react', answer, reaction: 'hilarious' } as const;
  const favorite = { kind: 'favorite', saved: true } as const;
  const preview = { kind: 'preview', includeLine: true };
  assert.equal((await request('')).status, 401);
  assert.equal((await request('Unknown')).status, 404);
  assert.deepEqual(await judge.read(), []);
  for (const action of [react, favorite, preview])
    assert.equal((await request('Judge', action)).status, 404);
  const result = crown();
  await record(result);
  const [shown] = await judge.read();
  assert.equal(shown.winner.author, 'Winner');
  assert.deepEqual(shown.others.map((r) => r.author).sort(), ['Bot', 'Runner']);
  assert.doesNotMatch(JSON.stringify(shown), /00000000-|Pass|Late|audience|entries|cards|invite/);
  assert.deepEqual(await late.read(), []);
  assert.deepEqual(await read('Replacement'), []);
  assert.deepEqual(await read('Judge/left'), []);
  assert.deepEqual(await read('Judge/blocked'), []);
  assert.equal((await read('Pass'))[0].winner.author, 'Winner');
  const runner = shown.others.find((r) => r.author === 'Runner');
  const bot = shown.others.find((r) => r.automated);
  assert.ok(runner && bot && !bot.canReact);
  const partial = (await read('Judge/blocking'))[0];
  assert.ok(!JSON.stringify(partial).includes('Runner'));
  assert.equal((await request('Judge/blocking', { ...react, answer: runner.id })).status, 404);
  assert.equal((await request('Judge', { ...react, answer: bot.id })).status, 404);
  for (const name of ['Late', 'Judge/blocked', 'Judge/left', 'Bot', 'Replacement'])
    for (const action of [react, favorite, preview])
      assert.equal((await request(name, action)).status, 404);
  assert.equal((await request('Winner', react)).status, 404);
  assert.equal((await request('Judge', { ...react, playerId: 'Winner' })).status, 400);
  assert.deepEqual(await events(), []);
  assert.deepEqual(await judge.preview(shown), { redacted: true });
  assert.deepEqual(await (await request('Judge', preview)).json(), { preview: { redacted: true } });
  assert.deepEqual(await (await request('Judge/consent', { kind: 'preview' })).json(), {
    preview: { redacted: true },
  });
  const consenting = client('Pass/consent');
  const [line] = await consenting.read();
  assert.deepEqual(await consenting.preview(line, true), {
    redacted: false,
    prompt: result.prompt,
    card: result.winner.card,
  });
  const [one, two] = await Promise.all([judge.change(shown, react), judge.change(shown, react)]);
  assert.equal(two, undefined);
  assert.equal(one?.winner.mine, 'hilarious');
  assert.equal(await judge.change(one, react), undefined);
  const duplicate = await Promise.all([request('Runner', react), request('Runner', react)]);
  assert.deepEqual(
    duplicate.map((r) => r.status),
    [200, 200],
  );
  assert.equal((await request('Judge', { ...react, answer: runner.id })).status, 404);
  assert.equal((await request('Judge', { ...react, reaction: 'dead' })).status, 404);
  assert.equal((await request('Pass', { ...react, answer: runner.id })).status, 200);
  const facts = await events();
  assert.deepEqual(facts.map((f) => f.playerId).sort(), [
    stable('Winner'),
    stable('Winner'),
    stable('Runner'),
  ]);
  assert.equal(new Set(facts.map((f) => f.id)).size, 3);
  for (const fact of facts) {
    assert.equal(fact.kind, 'reaction_received');
    assert.equal(fact.automated, false);
    assert.equal(fact.occurredAt, 123);
    assert.equal(fact.roundId, seat);
    assert.equal(fact.circleId, circleId);
    assert.equal(fact.mode, 'friends');
    assert.ok(!JSON.stringify(fact).includes(result.prompt));
  }
  assert.equal((await read('Judge/blocking'))[0].winner.counts.hilarious, 1);
  const saved = await judge.change(one, favorite);
  assert.ok(saved?.favorite);
  assert.equal((await judge.change(saved, favorite))?.favorite, true);
  assert.equal((await read('Winner'))[0].favorite, false);
  assert.equal((await judge.change(saved, { kind: 'favorite', saved: false }))?.favorite, false);
  await record(result);
  assert.equal((await judge.read())[0].winner.counts.hilarious, 2);
  await leave(stable('Runner'));
  assert.deepEqual(await read('Runner'), []);
  assert.equal((await request('Runner', react)).status, 404);
  assert.equal(
    (await judge.read())[0].others.some((r) => r.author === 'Runner'),
    false,
  );
  for (let i = 0; i < historyLimit; i++) await record(ballot(false).crown());
  assert.equal((await read('Judge')).length, historyLimit);
  assert.equal((await request('Judge', favorite)).status, 404);
  assert.equal((await events()).length, 3);
}

test('highlight projection and client across verdicts, retries, blocks and membership in memory', async () => {
  const facts: GameEvent[] = [];
  const id = random.id();
  const memory = memoryHighlights(
    (token, circle) => (circle === id ? viewer(token) : undefined),
    (event) => facts.push(event),
    () => 123,
  );
  const app = highlightsRouter(memory.store);
  await contract(
    async (path, init) => app.request(path, init),
    async (v) => memory.record(id, v),
    async () => facts,
    async (player) => memory.leave(id, player),
    id,
  );
  memory.remove(id);
  assert.deepEqual(await memory.store('Judge', id), { rounds: [] });
});

test('practice never enters history and group opt-in cannot release house or earlier private lines', () => {
  const state = empty();
  join(state, 'Guest', 'Guest', random);
  startPractice(state, random);
  assert.equal(
    beforeHighlight(
      state,
      'Guest',
      { kind: 'crown', seat: state.seats[0].id, answer: 'bot' },
      { mode: 'friends', identify: () => assert.fail() },
    ),
    undefined,
  );
  assert.equal(ballot(false).crown().shareable, false);
  assert.equal(ballot(true, true).crown().shareable, false);
});

const connectionString = process.env.TEST_DATABASE_URL;
test(
  'same highlights contract on PostgreSQL via Node and workerd, including outbox rollback',
  { skip: !connectionString },
  async (t) => {
    if (!connectionString) throw new Error('Test DB required');
    const pool = new Pool({ connectionString, max: 2 });
    t.after(() => pool.end());
    await migrate(pool);
    await pool.query(
      'CREATE TABLE IF NOT EXISTS test_highlight_events (id text PRIMARY KEY, circle_id uuid, fact jsonb)',
    );
    // Exercise the same statement integration uses under the circle lock.
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      const circleId = random.id();
      const verdict = ballot().crown();
      await tx.query('CREATE TEMP TABLE test_moves (id uuid, version integer)');
      await tx.query('INSERT INTO test_moves VALUES ($1,0)', [circleId]);
      await tx.query('SAVEPOINT crown');
      await tx.query(
        'UPDATE test_moves SET version=1 WHERE id=$1 RETURNING highlight_append(id,$2::jsonb)',
        [circleId, verdict],
      );
      const count = async () =>
        (await tx.query('SELECT round_id FROM highlights WHERE circle_id=$1', [circleId])).rowCount;
      assert.equal(await count(), 1);
      await tx.query('ROLLBACK TO crown');
      assert.equal(await count(), 0);
    } finally {
      await tx.query('ROLLBACK');
      tx.release();
    }
    const app = highlightsRouter(database(pool));
    const bundle = await build({
      entryPoints: ['tests/highlights.worker.ts'],
      bundle: true,
      format: 'esm',
      platform: 'node',
      banner: {
        js: "import {createRequire} from 'node:module'; const require = createRequire('/worker.js')",
      },
      conditions: ['workerd'],
      external: ['pg-native', 'cloudflare:*'],
      write: false,
    });
    const mf = new Miniflare({
      workers: [
        {
          config: {
            name: 'fimb-highlights-test',
            compatibilityDate: '2026-06-01',
            compatibilityFlags: ['nodejs_compat'],
            manifest: {
              mainModule: 'worker.js',
              modules: { 'worker.js': { type: 'esm', contents: bundle.outputFiles[0].text } },
            },
            env: {
              HYPERDRIVE: { type: 'hyperdrive', id: 'HYPERDRIVE', dev: { connectionString } },
            },
          },
        },
      ],
    });
    t.after(() => mf.dispose());
    const node: Dispatch = async (path, init) => app.request(path, init);
    const worker: Dispatch = async (path, init) => {
      const response = await mf.dispatchFetch(`http://localhost${path}`, {
        method: init.method,
        headers: init.headers as Record<string, string>,
        body: init.body as string | undefined,
      });
      return new Response(await response.text(), {
        status: response.status,
        headers: Object.fromEntries(response.headers),
      });
    };
    for (const dispatch of [node, worker]) {
      const id = random.id();
      const record = async (verdict: Verdict) => {
        const tx = await pool.connect();
        try {
          await tx.query('BEGIN');
          await recordHighlight(tx, id, verdict);
          await tx.query('COMMIT');
        } finally {
          tx.release();
        }
      };
      const events = async () =>
        (
          await pool.query('SELECT fact FROM test_highlight_events WHERE circle_id=$1', [id])
        ).rows.map((r) => r.fact);
      const leave = async (player: string) => {
        const tx = await pool.connect();
        try {
          await revokeHighlights(tx, id, player);
        } finally {
          tx.release();
        }
      };
      await contract(dispatch, record, events, leave, id);
      assert.equal(
        (await pool.query('SELECT round_id FROM highlights WHERE circle_id=$1', [id])).rowCount,
        historyLimit,
      );
      const result = ballot().crown();
      await record(result);
      const store = postgresHighlights(
        pool,
        async (_, token) => viewer(token),
        async () => {
          throw new Error('outbox failed');
        },
      );
      await assert.rejects(
        store('Pass', id, {
          roundId: result.roundId,
          action: { kind: 'react', answer: result.winner.id, reaction: 'brilliant' },
        }),
        /outbox failed/,
      );
      const view = await store('Pass', id);
      assert.ok(view && 'rounds' in view);
      assert.deepEqual(view.rounds[0].winner.counts, {});
      await pool.query('DELETE FROM highlights WHERE circle_id=$1', [id]);
      await pool.query('DELETE FROM test_highlight_events WHERE circle_id=$1', [id]);
    }
  },
);

test(
  'friends access scopes sessions to one group and filters either direction of a block',
  { skip: !connectionString },
  async (t) => {
    const pool = new Pool({ connectionString, max: 1 });
    t.after(() => pool.end());
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      // Temporary copies of the columns used by the social 010 integration.
      await tx.query(`
      CREATE TEMP TABLE sessions(digest text, player uuid);
      CREATE TEMP TABLE circles(id uuid, mode text, state jsonb);
      CREATE TEMP TABLE memberships(player uuid,circle uuid);
      CREATE TEMP TABLE players(id uuid,practice boolean);
      CREATE TEMP TABLE friendships(low_id uuid,high_id uuid,status text);
    `);
      const circle = random.id();
      const actor = stable('Winner');
      const players = ['Judge', 'Winner', 'Runner', 'Pass'].map((name) => ({
        id: stable(name),
        name,
      }));
      await tx.query("INSERT INTO circles VALUES ($1,'friends',$2)", [circle, { players }]);
      await tx.query("INSERT INTO sessions VALUES ('digest', $1)", [actor]);
      for (const { id } of players) {
        await tx.query('INSERT INTO players VALUES ($1,false)', [id]);
        await tx.query('INSERT INTO memberships VALUES ($1,$2)', [id, circle]);
      }
      await tx.query("INSERT INTO friendships VALUES ($1,$2,'blocked'), ($2,$3,'mutual')", [
        stable('Judge'),
        actor,
        stable('Runner'),
      ]);
      const authorize = friendsAccess(async (token) => (token === 'secret' ? 'digest' : 'missing'));
      assert.equal(await authorize(tx, 'wrong', circle, false), undefined);
      assert.equal(await authorize(tx, 'secret', random.id(), false), undefined);
      const view = await authorize(tx, 'secret', circle, true);
      assert.equal(view?.playerId, actor);
      assert.deepEqual(Array.from(view?.visible.keys() ?? []).sort(), [actor, stable('Pass')]);
      assert.ok(!view?.sharingAllowed);
      await tx.query('DELETE FROM memberships WHERE player=$1', [actor]);
      assert.equal(await authorize(tx, 'secret', circle, false), undefined);
    } finally {
      await tx.query('ROLLBACK');
      tx.release();
    }
  },
);
