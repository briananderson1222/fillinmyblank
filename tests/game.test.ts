import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pool } from 'pg';
import { bundledWorker, type Dispatch } from './pilot-fixture.ts';
import { botNames, defaultBotCount, type Inbox, type Session } from '@fimb/contracts';
import {
  advance,
  empty,
  favorite,
  inbox,
  join,
  playTurn,
  RuleError,
  startPractice,
} from '@fimb/engine';
import budgets from '../scripts/budgets.json' with { type: 'json' };
import { api } from '../apps/api/src/http.ts';
import { Memory } from '../apps/api/src/store.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import worker from '../apps/api/src/worker.ts';

test('production API allows browser access from the game and excludes the landing sites', async () => {
  const app = api();
  const game = 'https://game.fillinmyblank.com';
  for (const origin of [game, 'https://fillinmyblank.com', 'https://fillinmyblank.app']) {
    const response = await app.request('/v1/home', {
      method: 'OPTIONS',
      headers: { origin, 'access-control-request-method': 'GET' },
    });
    assert.equal(
      response.headers.get('access-control-allow-origin'),
      origin === game ? game : null,
    );
  }
});

test('the game can reuse preflight permission but an expired session still fails', async () => {
  const app = api(new Memory(), false, () => 1000);
  const origin = 'https://game.fillinmyblank.com';
  for (const headers of [
    'authorization',
    'authorization,content-type',
    'authorization,x-home-digest',
  ]) {
    const response = await app.request('/v1/home', {
      method: 'OPTIONS',
      headers: {
        origin,
        'access-control-request-method': 'GET',
        'access-control-request-headers': headers,
      },
    });
    assert.equal(response.status, 204);
    assert.equal(response.headers.get('access-control-allow-origin'), origin);
    assert.equal(
      response.headers.get('access-control-allow-headers'),
      headers === 'authorization' ? 'authorization,x-home-digest' : headers,
    );
    assert.equal(response.headers.get('access-control-max-age'), '600');
  }
  const expired = await app.request('/v1/home', {
    headers: { origin, authorization: 'Bearer id1.1000.expired' },
  });
  assert.equal(expired.status, 401);
  assert.deepEqual(await expired.json(), { error: 'Session expired' });
  assert.equal(expired.headers.get('cache-control'), 'no-store');
  assert.equal(expired.headers.get('access-control-max-age'), null);
});

async function round(dispatch: Dispatch) {
  const request = async (path: string, token?: string, payload?: unknown) => {
    const headers = new Headers({ 'content-type': 'application/json' });
    if (token) headers.set('Authorization', `Bearer ${token}`);
    return dispatch(
      new Request(`http://localhost/v1/${path}`, {
        method: payload ? 'POST' : 'GET',
        headers,
        body: payload ? JSON.stringify(payload) : undefined,
      }),
    );
  };
  async function create(name: string, invite?: string) {
    const r = await request('sessions', undefined, { name, invite });
    assert.equal(r.status, 201);
    return ((await r.json()) as Session).token;
  }
  async function read(token: string) {
    const r = await request('inbox', token);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    assert.equal(r.status, 200);
    return (await r.json()) as Inbox;
  }
  assert.equal((await request('inbox')).status, 401);
  assert.equal((await request('sessions', undefined, { name: ' ' })).status, 400);
  const learner = { name: 'Player', practice: true };
  for (const botCount of [1, 8, 2.5, '4', null]) {
    assert.equal((await request('sessions', undefined, { ...learner, botCount })).status, 400);
  }
  assert.equal((await request('sessions', undefined, { name: 'Player', botCount: 4 })).status, 400);
  for (const botCount of [2, defaultBotCount, 7]) {
    const session = await request('sessions', undefined, { ...learner, botCount });
    assert.equal(session.status, 201);
    const { token } = (await session.json()) as Session;
    const { seats, practice } = await read(token);
    assert.equal(seats.length, botCount + 1);
    assert.equal(practice?.scores.filter((p) => p.bot).length, botCount);
    const seat = seats[0].id;
    assert.equal((await request('moves', token, { kind: 'post', seat, index: 0 })).status, 200);
    const { turn } = (await read(token)).seats[0];
    assert.ok(turn.kind === 'judge');
    assert.equal(turn.answers.length, botCount);
    const crown = { kind: 'crown', seat, answer: turn.answers[0].id };
    assert.equal((await request('moves', token, crown)).status, 200);
    assert.equal((await request('moves', token, crown)).status, 409);
    const updated = await read(token);
    assert.equal(
      updated.practice?.scores.reduce((n, s) => n + s.stars, 0),
      1,
    );
    assert.deepEqual(updated.seats.slice(1), seats.slice(1));
  }
  // Existing app builds have a two-opponent layout and send no count.
  const practice = await request('sessions', undefined, { name: 'Player', practice: true });
  assert.equal(practice.status, 201);
  const solo = ((await practice.json()) as Session).token;
  const opening = await read(solo);
  assert.equal(opening.invite, '');
  assert.deepEqual(
    opening.practice?.scores.map((s) => s.bot),
    [false, true, true],
  );
  const own = opening.seats[0];
  const postSolo = { kind: 'post', seat: own.id, index: 0 };
  assert.equal((await request('moves', solo, postSolo)).status, 200);
  const ballot = (await read(solo)).seats[0].turn;
  assert.ok(ballot.kind === 'judge');
  assert.equal(ballot.answers.length, 2);
  for (const answer of ballot.answers) assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
  const botSeat = opening.seats[1].id;
  const answerBot = { kind: 'play', seat: botSeat, index: 2 };
  const races = await Promise.all([
    request('moves', solo, answerBot),
    request('moves', solo, answerBot),
  ]);
  assert.deepEqual(races.map((r) => r.status).sort(), [200, 409]);
  const played = await read(solo);
  assert.equal(
    played.practice?.scores.reduce((n, s) => n + s.stars, 0),
    1,
  );
  assert.equal(played.seats[1].turn.kind, 'answer');
  assert.notEqual(played.seats[1].id, botSeat);
  assert.deepEqual(played.seats[0].turn, ballot);
  const owner = await create('Ari');
  const {
    invite,
    seats: [{ id: seat }],
  } = await read(owner);
  assert.equal(
    (await request('sessions', undefined, { name: 'Fake', practice: true, invite })).status,
    400,
  );
  assert.equal((await read(owner)).practice, undefined);
  const post = { kind: 'post', seat, index: 0 };
  assert.equal((await request('moves', owner, post)).status, 409);
  const [b, c] = await Promise.all([create('Bea', invite), create('Cal', invite)]);
  const other = (await read(b)).seats.find((x) => x.mine);
  assert.ok(other);
  assert.equal((await request('moves', b, post)).status, 409);
  assert.equal((await request('moves', owner, post)).status, 200);
  assert.equal((await request('moves', b, { ...post, seat: other.id })).status, 200);
  const play = { kind: 'play', seat, index: 1 };
  assert.equal((await request('moves', owner, play)).status, 409);
  assert.equal((await request('moves', b, { ...play, index: 4 })).status, 400);
  const attempts = await Promise.all([request('moves', b, play), request('moves', b, play)]);
  assert.deepEqual(attempts.map((x) => x.status).sort(), [200, 409]);
  const waiting = await read(owner);
  assert.deepEqual(waiting.seats.find((x) => x.mine)?.turn, {
    kind: 'collect',
    count: 1,
    total: 2,
  });
  assert.equal(waiting.seats.find((x) => x.id === other.id)?.turn.kind, 'answer');
  const late = await create('Dee', invite);
  assert.equal((await request('moves', late, play)).status, 409);
  assert.equal((await request('moves', c, play)).status, 200);
  const judge = (await read(owner)).seats.find((x) => x.mine)?.turn;
  assert.ok(judge?.kind === 'judge');
  assert.equal(judge.answers.length, 2);
  for (const answer of judge.answers) assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
  const verdict = { kind: 'crown', seat, answer: judge.answers[0].id };
  assert.equal((await request('moves', b, verdict)).status, 409);
  const votes = await Promise.all([
    request('moves', owner, verdict),
    request('moves', owner, verdict),
  ]);
  assert.deepEqual(votes.map((x) => x.status).sort(), [200, 409]);
  const next = (await read(owner)).seats.find((x) => x.mine);
  assert.equal(next?.turn.kind, 'choose');
  assert.notEqual(next?.id, seat);
  assert.equal(next?.last?.card, judge.answers[0].card);
  for (const guest of [b, c]) {
    const result: Inbox['seats'][number]['last'] = (await read(guest)).seats.find(
      (s) => s.id === next.id,
    )?.last;
    assert.deepEqual(result, next.last);
    assert.deepEqual(Object.keys(result ?? {}).sort(), ['card', 'prompt', 'winner']);
  }
  const outsider = (await read(late)).seats.find((s) => s.id === next.id);
  assert.ok(outsider && !('last' in outsider));
  assert.equal((await read(b)).stars + (await read(c)).stars, 1);
  const pass = { kind: 'pass', seat: other.id };
  assert.equal((await request('moves', owner, pass)).status, 200);
  assert.equal((await request('moves', owner, pass)).status, 409);
  assert.equal((await read(b)).seats.find((s) => s.mine)?.turn.kind, 'expired');
  const renew = { kind: 'renew', seat: other.id };
  assert.equal((await request('moves', owner, renew)).status, 409);
  assert.equal((await request('moves', b, renew)).status, 200);
  assert.equal((await request('moves', b, renew)).status, 409);
  assert.equal((await read(b)).seats.find((s) => s.mine)?.turn.kind, 'choose');
}
test('the seven practice characters favor their own themed cards even without keywords', () => {
  const random = { id: () => crypto.randomUUID(), index: () => 0 };
  const themed = [
    'double whiskers',
    'a tactical crouton',
    'a suit full of air',
    'a lucky shin guard',
    'a chalky handprint',
    'my trusty mule',
    'a mic drop dent',
  ];
  assert.deepEqual(botNames, ['Pip', 'Dot', 'Kit', 'Ace', 'Bea', 'Max', 'Lou']);
  for (const [i, card] of themed.entries()) {
    assert.equal(favorite(['a tiny door', card], i, random), 1);
    assert.equal(favorite([card, 'a tiny door'], i, random), 0);
    assert.equal(favorite(['a tiny door', card], (i + 1) % botNames.length, random), 0);
  }
});

test('practice sizes keep anonymous hands frozen through other verdicts and long breaks', () => {
  const random = { id: () => crypto.randomUUID(), index: () => 0 };
  const state = empty();
  const player = random.id();
  join(state, player, 'Player', random);
  for (const count of [1, 8, 3.5, NaN]) {
    assert.throws(() => startPractice(state, random, count), RuleError);
    assert.equal(state.players.length, 1);
  }
  startPractice(state, random);
  assert.equal(state.bots?.length, 4);
  const preferences = ['raccoon', 'lasagna', 'planet', 'coach', 'pencil', 'wizard', 'piano'];
  for (let i = 0; i < preferences.length; i++) assert.equal(favorite(preferences, i, random), i);

  for (let count = 2; count <= 7; count++) {
    const circle = empty();
    join(circle, player, 'Player', random);
    startPractice(circle, random, count);
    assert.throws(() => join(circle, random.id(), 'Late player', random), RuleError);
    const hand = inbox(circle, player, '', 0);
    const names = hand.seats.slice(1).map((seat) => seat.owner);
    assert.equal(new Set(names).size, count);
    for (const name of names) assert.match(name, / · BOT$/);
    for (const { turn } of hand.seats.slice(1)) {
      assert.ok(turn.kind === 'answer');
      assert.equal(new Set(turn.cards).size, 4);
    }
    const seat = hand.seats[0].id;
    playTurn(circle, player, { kind: 'post', seat, index: 0 }, random, 0);
    const frozen = structuredClone(circle.seats[0]);
    assert.equal(frozen.entries.length, count);
    assert.equal(new Set(frozen.entries.flatMap((e) => e.cards)).size, 4 * count);
    for (const bot of hand.seats.slice(1)) {
      playTurn(circle, player, { kind: 'play', seat: bot.id, index: 0 }, random, 1e12);
    }
    assert.deepEqual(circle.seats[0], frozen);
    const view = inbox(circle, player, '', 1e12);
    assert.ok(Buffer.byteLength(JSON.stringify(view)) <= budgets.inboxBytes);
    const ballot = view.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    assert.equal(ballot.answers.length, count);
    for (const answer of ballot.answers)
      assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
    assert.equal(
      view.practice?.scores.reduce((n, p) => n + p.stars, 0),
      count,
    );
  }
});

test('a practice crown bounds work on waiting seats and only draws the next prompts', () => {
  const random = { id: () => crypto.randomUUID(), index: () => 0 };
  const circle = empty();
  const player = random.id();
  join(circle, player, 'Player', random);
  startPractice(circle, random, 7);
  const seat = circle.seats[0];
  playTurn(circle, player, { kind: 'post', seat: seat.id, index: 0 }, random, 0);
  const answer = seat.entries[0].answer;
  assert.ok(answer);
  const crown = { kind: 'crown' as const, seat: seat.id, answer: answer.id };
  const expected = structuredClone(circle);
  const draws: (string | number)[] = [];
  const next = {
    id: () => String(draws.push('id')),
    index: (max: number) => draws.push(max) % max,
  };
  advance(expected, player, crown, next, 0);
  const expectedDraws = draws.splice(0);

  let reads = 0;
  for (const bot of circle.seats.slice(1)) {
    const entries = bot.entries;
    Object.defineProperty(bot, 'entries', {
      get() {
        reads++;
        return entries;
      },
    });
  }
  playTurn(circle, player, crown, next, 1e12);
  assert.ok(reads <= 4 * botNames.length, `waiting seat reads: ${reads}`);
  assert.deepEqual(draws, expectedDraws);
  assert.deepEqual(circle, expected);
});

test('a practice crown still plays a pending bot hand on an older untimed seat', () => {
  const random = { id: () => crypto.randomUUID(), index: () => 0 };
  const circle = empty();
  const player = random.id();
  join(circle, player, 'Player', random);
  startPractice(circle, random, 2);
  const [own, other] = circle.seats;
  playTurn(circle, player, { kind: 'post', seat: own.id, index: 0 }, random, 0);
  const answer = own.entries[0].answer;
  const pending = other.entries.find((entry) => entry.player !== player);
  assert.ok(answer && pending?.answer);
  delete other.postedAt;
  delete pending.answer;
  playTurn(circle, player, { kind: 'crown', seat: own.id, answer: answer.id }, random, 1e12);
  assert.ok(pending.answer);
  assert.equal(other.postedAt, 0);
  assert.equal(inbox(circle, player, '', 1e12).seats[1].turn.kind, 'answer');
});

test('guest round, privacy, parallel games and retries in memory', async () => {
  const app = api(new Memory());
  await round(async (req) => app.fetch(req));
});
test('an unbound Worker never stores live data in ephemeral memory', async () => {
  assert.equal((await worker.fetch(new Request('http://localhost/health'), {})).status, 200);
  assert.equal((await worker.fetch(new Request('http://localhost/v1/inbox'), {})).status, 503);
});
const connectionString = process.env.TEST_DATABASE_URL;
test(
  'same round through Postgres on Node and bundled workerd',
  { skip: !connectionString },
  async (t) => {
    if (!connectionString) throw new Error('Test DB required');
    const pool = new Pool({ connectionString });
    t.after(() => pool.end());
    await migrate(pool);
    await migrate(pool);
    const app = api(postgres(pool));
    await round(async (req) => app.fetch(req));
    await round(bundledWorker(t, connectionString));
  },
);
