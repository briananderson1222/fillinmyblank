import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { Pool } from 'pg';
import type { DailyFeed, DailyMove, DailyCard, DailyRound } from '@fimb/contracts';
import {
  dayMs,
  dailyLimit,
  dailyView,
  editorialDeck,
  openDaily,
  playDaily,
  DailyConflict,
} from '@fimb/engine';
import {
  dailyRouter,
  DailyMemory,
  dailyPostgres,
  type DailyStore,
} from '../apps/api/src/daily/index.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import type { GameEvent } from '../apps/api/src/events.ts';

const players = Array.from({ length: 5 }, () => crypto.randomUUID());
const random = { id: () => crypto.randomUUID(), index: () => 0 };
const start = Date.UTC(2027, 0, 1);
function fixture(store: DailyStore) {
  let now = start;
  const app = new Hono().route(
    '/v1/daily',
    dailyRouter({
      store,
      clock: () => now,
      authenticate: async (token) => {
        const playerId = players[Number(token.at(-1))];
        if (!playerId) return;
        return {
          playerId,
          automated: token.startsWith('bot'),
          practice: token.startsWith('practice'),
        };
      },
    }),
  );
  const send = (token: string, move?: unknown) =>
    app.request(`/v1/daily${move ? '/moves' : ''}`, {
      method: move ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: move ? JSON.stringify(move) : undefined,
    });
  const read = async (n: number) => {
    const r = await send(`session${n}`);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.status, 200);
    const body = await r.text();
    assert.ok(Buffer.byteLength(body) < 4096);
    for (const value of [
      ...players,
      'session',
      'seed',
      'packIds',
      'appearances',
      'entries',
      'votes',
      'playerId',
      'occurredAt',
    ])
      assert.ok(!body.includes(value));
    return JSON.parse(body) as DailyFeed;
  };
  return {
    set: (t: number) => {
      now = t;
    },
    send,
    read,
  };
}

async function competition(store: DailyStore) {
  const { set, send, read } = fixture(store);
  assert.equal((await send('bad')).status, 401);
  assert.equal((await send('bot0')).status, 403);
  assert.equal((await send('practice0')).status, 403);
  const first = await Promise.all(players.slice(0, 3).map((_, n) => read(n)));
  const round = first[0].today.id;
  assert.deepEqual(first[0], await read(0));
  const answers: DailyCard[] = [];
  set(start + dayMs - 1);
  for (const [n, { today }] of first.entries()) {
    assert.equal(today.id, round);
    assert.equal(today.prompt, first[0].today.prompt);
    assert.equal(today.closesAt, start + dayMs);
    assert.ok(today.turn.kind === 'enter');
    assert.equal(today.turn.cards.length, 4);
    const card = today.turn.cards.find((c) => !answers.some((a) => a.id === c.id));
    assert.ok(card);
    answers.push(card);
    const move: DailyMove = { kind: 'enter', round, card: card.id };
    assert.equal((await send(`session${n}`, { ...move, playerId: players[n] })).status, 400);
    assert.equal((await send(`session${n}`, { ...move, card: random.id() })).status, 409);
    const responses = await Promise.all([send(`session${n}`, move), send(`alias${n}`, move)]);
    assert.deepEqual(responses.map((r) => r.status).sort(), [200, 409]);
    const response = responses.find((r) => r.ok);
    assert.ok(response);
    const view = (await response.json()) as DailyRound;
    assert.deepEqual(view.turn, { kind: 'entered', card: card.text });
    assert.deepEqual((await read(n)).today, view);
    assert.equal((await send(`session${n}`, { ...move, kind: 'vote' })).status, 409);
  }
  const late = (await read(3)).today.turn;
  assert.ok(late.kind === 'enter');
  set(start + dayMs);
  assert.equal(
    (await send('session3', { kind: 'enter', round, card: late.cards[0].id })).status,
    409,
  );
  assert.equal((await read(3)).ballot?.turn.kind, 'missed');
  assert.equal((await send('session3', { kind: 'vote', round, card: answers[0].id })).status, 409);
  for (let n = 0; n < 3; n++) {
    const { ballot, today, result } = await read(n);
    assert.equal(result, undefined);
    assert.notEqual(today.id, round);
    assert.ok(ballot?.turn.kind === 'vote');
    assert.equal(ballot.id, round);
    const options = ballot.turn.cards;
    assert.equal(options.length, 2);
    assert.deepEqual(
      options.map((c) => c.text).sort(),
      answers
        .filter((_, i) => i !== n)
        .map((c) => c.text)
        .sort(),
    );
    for (const c of options) assert.deepEqual(Object.keys(c).sort(), ['id', 'text']);
    const vote = { kind: 'vote', round, card: answers[n ? 0 : 1].id };
    assert.equal((await send(`session${n}`, { ...vote, card: answers[n].id })).status, 409);
    const pair = await Promise.all([send(`session${n}`, vote), send(`session${n}`, vote)]);
    assert.deepEqual(pair.map((r) => r.status).sort(), [200, 409]);
    assert.deepEqual((await read(n)).ballot?.turn, { kind: 'voted' });
  }
  set(start + 2 * dayMs - 1);
  assert.equal((await read(0)).result, undefined);
  set(start + 2 * dayMs);
  assert.equal((await send('session0', { kind: 'vote', round, card: answers[1].id })).status, 409);
  for (let n = 0; n < 4; n++) {
    const { result } = await read(n);
    const expected = { kind: 'results', winners: [answers[0].text] };
    assert.deepEqual(
      result?.turn,
      n === 3
        ? expected
        : { ...expected, mine: { card: answers[n].text, percentile: [83, 50, 17][n] } },
    );
  }
  set(start + 3 * dayMs);
  assert.notEqual((await read(0)).result?.id, round);
  return round;
}

function verify(facts: GameEvent[], round: string) {
  assert.equal(facts.length, 3);
  for (const playerId of players.slice(0, 3))
    assert.deepEqual(
      facts.find((f) => f.playerId === playerId),
      {
        id: `daily_completed:${round}:${playerId}`,
        playerId,
        roundId: round,
        mode: 'daily',
        kind: 'daily_completed',
        automated: false,
        occurredAt: start + dayMs - 1,
      },
    );
}
test('daily HTTP cycle, anonymity, one entry and vote per identity in memory', async () => {
  const store = new DailyMemory();
  const round = await competition(store);
  verify(store.facts, round);
});

const connectionString = process.env.TEST_DATABASE_URL;
test(
  'daily HTTP cycle on PostgreSQL, retries and transactional outbox rollback',
  { skip: !connectionString },
  async (t) => {
    const schema = `daily_test_${crypto.randomUUID().replaceAll('-', '')}`;
    const pool = new Pool({ connectionString, max: 3, options: `-c search_path=${schema}` });
    t.after(async () => {
      await pool.query(`DROP SCHEMA ${schema} CASCADE`);
      await pool.end();
    });
    await pool.query(`CREATE SCHEMA ${schema}`);
    await migrate(pool);
    await migrate(pool);
    await pool.query("INSERT INTO players(id,name) SELECT id,'Player' FROM unnest($1::uuid[]) id", [
      players,
    ]);
    await pool.query('CREATE TABLE daily_test_outbox (id text PRIMARY KEY, fact jsonb)');
    const store = dailyPostgres(pool, async (tx, fact) => {
      await tx.query('INSERT INTO daily_test_outbox VALUES ($1,$2)', [fact.id, fact]);
    });
    const broken = fixture(
      dailyPostgres(pool, async () => {
        throw new Error('outbox down');
      }),
    );
    const { today } = await broken.read(0);
    assert.ok(today.turn.kind === 'enter');
    assert.equal(
      (
        await broken.send('session0', {
          kind: 'enter',
          round: today.id,
          card: today.turn.cards[0].id,
        })
      ).status,
      500,
    );
    assert.deepEqual((await broken.read(0)).today, today);
    const round = await competition(store);
    const { rows } = await pool.query('SELECT fact FROM daily_test_outbox');
    verify(
      rows.map((r) => r.fact),
      round,
    );
    assert.equal((await pool.query('SELECT 1 FROM daily_rounds')).rowCount, 3);
    assert.equal((await pool.query('SELECT 1 FROM daily_entries')).rowCount, 0);
    assert.equal(pool.waitingCount, 0);
  },
);

test('ties, identical answers, exposure normalization, minimum sample and capacity', () => {
  const deck = editorialDeck();
  const state = openDaily(start, deck, random);
  const [a, b, c] = state.pool;
  Object.assign(a, { entries: 4, appearances: 2, votes: 1 });
  Object.assign(b, { entries: 2, appearances: 4, votes: 2 });
  Object.assign(c, { entries: 1, appearances: 6, votes: 3 });
  const mine = { card: a.id, voted: true };
  const view = () => dailyView(state, players[0], mine, start + 2 * dayMs, deck).turn;
  assert.deepEqual(view(), {
    kind: 'results',
    winners: [a.text, b.text, c.text],
    mine: { card: a.text, percentile: 50 },
  });
  b.appearances = 1;
  assert.equal(view().kind, 'unranked');
  c.entries = 0;
  assert.equal(dailyView(state, players[0], mine, start + dayMs, deck).turn.kind, 'unranked');
  a.entries = dailyLimit - b.entries;
  assert.equal(dailyView(state, players[0], undefined, start, deck).turn.kind, 'full');
  assert.throws(
    () =>
      playDaily(
        state,
        players[0],
        undefined,
        { kind: 'enter', round: state.id, card: c.id },
        start,
        deck,
      ),
    DailyConflict,
  );
});

test('a known card outside the hand is rejected and a vote cannot target another copy of your answer', () => {
  const deck = editorialDeck();
  const state = openDaily(start, deck, random);
  const actor = players[0];
  const { turn } = dailyView(state, actor, undefined, start, deck);
  assert.ok(turn.kind === 'enter');
  const undealt = state.pool.find((c) => !turn.cards.some((card) => card.id === c.id));
  assert.ok(undealt);
  const round = state.id;
  assert.throws(
    () =>
      playDaily(state, actor, undefined, { kind: 'enter', round, card: undealt.id }, start, deck),
    DailyConflict,
  );
  const card = turn.cards[0].id;
  const mine = playDaily(state, actor, undefined, { kind: 'enter', round, card }, start, deck);
  for (const option of state.pool) option.entries++;
  const now = start + dayMs;
  const ballot = dailyView(state, actor, mine, now, deck);
  assert.ok(ballot.turn.kind === 'vote');
  assert.equal(ballot.turn.cards.length, 6);
  assert.ok(ballot.turn.cards.every((c) => c.id !== card));
  assert.throws(
    () => playDaily(state, actor, mine, { kind: 'vote', round, card }, now, deck),
    DailyConflict,
  );
  const next = playDaily(state, actor, mine, { kind: 'vote', round, card: undealt.id }, now, deck);
  assert.deepEqual(next, { card, voted: true });
  assert.equal(undealt.votes, 1);
  assert.equal(state.pool.find((c) => c.id === card)?.appearances, 0);
});
