import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HomeFeed, HomeGame, Inbox, Move, Session } from '@fimb/contracts';
import { api } from '../apps/api/src/http.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { connect } from '../apps/api/src/pool.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { Memory } from '../apps/api/src/store.ts';
import { bundledWorker, type Dispatch } from './pilot-fixture.ts';

async function journey(dispatch: Dispatch) {
  async function call<T>(token: string, path: string, body?: unknown, status = 200) {
    const response = await dispatch(
      new Request('http://localhost/v1/' + path, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: 'Bearer ' + token } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return (await response.json()) as T;
  }
  const enter = async (name: string, invite?: string) =>
    (await call<Session>('', 'sessions', { name, invite }, 201)).token;
  const home = (token: string) => call<HomeFeed>(token, 'home');
  const move = (token: string, id: string, m: Move) =>
    call<Inbox>(token, 'games/' + id + '/moves', m);
  function find(feed: HomeFeed, id: string) {
    const g = feed.games.find((g) => g.circleId === id);
    assert.ok(g);
    return g.inbox;
  }
  function mine(inbox: Inbox) {
    const seat = inbox.seats.find((s) => s.mine);
    assert.ok(seat);
    return seat;
  }
  async function post(token: string, g: HomeGame) {
    const seat = mine(g.inbox).id;
    const inbox = await move(token, g.circleId, { kind: 'post', seat, index: 0 });
    assert.deepEqual(mine(inbox).turn, { kind: 'collect', count: 0, total: 2 });
    return seat;
  }
  const owner = await enter('Sky');
  const original = await home(owner);
  const [a] = original.games;
  assert.notEqual(a.circleId, a.inbox.invite);
  const first = await enter('Blue', a.inbox.invite);
  const second = await enter('Green', a.inbox.invite);
  const host = await enter('Cloud');
  const [b] = (await home(host)).games;
  await enter('Rain', b.inbox.invite);
  await call(owner, 'groups/join', { invite: b.inbox.invite }, 201);
  const left = await post(owner, a);
  const right = await post(host, b);
  const play = { kind: 'play', seat: left, index: 0 } as const;
  const firstView = await move(first, a.circleId, play);
  const sent = firstView.seats.find((s) => s.id === left)?.turn;
  assert.ok(sent?.kind === 'sent');
  await move(second, a.circleId, play);
  const both = await home(owner);
  assert.equal(both.games.length, 2);
  assert.deepEqual(both.profile, original.profile);
  const ballot = mine(find(both, a.circleId)).turn;
  assert.ok(ballot.kind === 'judge');
  for (const answer of ballot.answers) assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
  const pick = ballot.answers.find((answer) => answer.card === sent.card);
  assert.ok(pick);
  const hand = find(both, b.circleId).seats.find((s) => s.id === right)?.turn;
  assert.ok(hand?.kind === 'answer');
  assert.equal(hand.cards.length, 4);
  const other = await move(owner, b.circleId, { ...play, seat: right });
  assert.deepEqual(other.seats.find((s) => s.id === right)?.turn, {
    kind: 'sent',
    card: hand.cards[0],
  });
  assert.deepEqual(mine(find(await home(owner), a.circleId)).turn, ballot);
  const verdict = { kind: 'crown', seat: left, answer: pick.id } as const;
  const next = mine(await move(owner, a.circleId, verdict));
  assert.equal(next.last?.winner, 'Blue');
  assert.equal(next.turn.kind, 'choose');
  assert.notEqual(next.id, left);
  await call(owner, 'games/' + a.circleId + '/moves', verdict, 409);
  assert.equal(find(await home(first), a.circleId).stars, 1);
  assert.equal((await home(host)).games.length, 1);
  assert.equal(find(await home(owner), b.circleId).stars, 0);
}

test('play two groups with one identity in memory', async () => {
  const app = api(new Memory());
  await journey(async (req) => app.fetch(req));
});
const url = process.env.TEST_DATABASE_URL;
test(
  'play two groups across independent Node and bundled Worker requests',
  { skip: !url },
  async (t) => {
    if (!url) throw new Error('Test DB required');
    const pool = connect(url, 2);
    t.after(() => pool.end());
    await migrate(pool);
    const node = api(postgres(pool));
    const worker = bundledWorker(t, url);
    let count = 0;
    await journey(async (req) => (++count % 2 ? node.fetch(req) : worker(req)));
  },
);
