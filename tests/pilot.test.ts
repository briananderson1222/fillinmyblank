import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HomeFeed, HomeGame, Inbox, Move, Session } from '@fimb/contracts';
import { api } from '../apps/api/src/http.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { connect } from '../apps/api/src/pool.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import type {
  DailyFeed,
  Highlight,
  ProfileRewards,
  ShopView,
  ActivityFeed,
  SeasonRankings,
} from '@fimb/contracts';
import { Memory } from '../apps/api/src/store.ts';
import { bundledWorker, type Dispatch } from './pilot-fixture.ts';

async function journey(dispatch: Dispatch, persistent = false) {
  async function call<T>(token: string, path: string, body?: unknown, status = 200) {
    const response = await dispatch(
      new Request(`http://localhost/v1/${path}`, {
        method: body === undefined ? 'GET' : 'POST',
        headers: {
          'content-type': 'application/json',
          ...(token ? { authorization: `Bearer ${token}` } : {}),
        },
        body: JSON.stringify(body),
      }),
    );
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    if (response.status === 204) return undefined as T;
    return (await response.json()) as T;
  }
  const enter = async (name: string, invite?: string) =>
    (await call<Session>('', 'sessions', { name, invite }, 201)).token;
  const home = (token: string) => call<HomeFeed>(token, 'home');
  const move = (token: string, id: string, m: Move) => call<Inbox>(token, `games/${id}/moves`, m);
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
  assert.equal(!!original.pilot, persistent);
  const [a] = original.games;
  assert.notEqual(a.circleId, a.inbox.invite);
  const first = await enter('Blue', a.inbox.invite);
  const second = await enter('Green', a.inbox.invite);
  const host = await enter('Cloud');
  const [b] = (await home(host)).games;
  await enter('Rain', b.inbox.invite);
  await call(owner, 'groups/join', { invite: b.inbox.invite }, 201);
  const history = `games/${a.circleId}/highlights`;
  const left = await post(owner, a);
  const right = await post(host, b);
  const play = { kind: 'play', seat: left, index: 0 } as const;
  const firstView = await move(first, a.circleId, play);
  const sent = firstView.seats.find((s) => s.id === left)?.turn;
  assert.ok(sent?.kind === 'sent');
  if (original.pilot) {
    const friend = (await home(first)).profile.id;
    const { code } = await call<{ code: string }>(first, 'friends/code', {}, 201);
    await call(owner, 'friends', { code, action: 'request' }, 204);
    await call(first, 'friends', { playerId: original.profile.id, action: 'accept' }, 204);
    const privateReward = await call<ProfileRewards>(first, 'rewards');
    assert.equal(privateReward.xp, 10);
    assert.deepEqual(privateReward.recap?.titles, ['Wordsmith']);
    const wear = { kind: 'wear', id: 'debut', previous: null };
    await call(first, 'rewards/display', { ...wear, playerId: friend }, 400);
    await call(first, 'rewards/display', { ...wear, id: 'legend' }, 409);
    await call(first, 'rewards/display', wear, 204);
    await call(first, 'rewards/display', { kind: 'dismiss', xp: 10 }, 204);
    assert.deepEqual((await call<SeasonRankings>(owner, 'rewards/rankings/friends')).entries, []);
  }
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
  if (original.pilot) assert.deepEqual(await call(owner, history), { rounds: [] });
  const verdict = { kind: 'crown', seat: left, answer: pick.id } as const;
  const next = mine(await move(owner, a.circleId, verdict));
  assert.equal(next.last?.winner, 'Blue');
  assert.equal(next.turn.kind, 'choose');
  assert.notEqual(next.id, left);
  await call(owner, `games/${a.circleId}/moves`, verdict, 409);
  assert.equal(find(await home(first), a.circleId).stars, 1);
  assert.equal((await home(host)).games.length, 1);
  assert.equal(find(await home(owner), b.circleId).stars, 0);
  if (!original.pilot) return;
  const [{ winner, roundId }] = (await call<{ rounds: Highlight[] }>(owner, history)).rounds;
  assert.equal(winner.author, 'Blue');
  assert.equal(roundId, left);
  const late = await enter('Late', a.inbox.invite);
  assert.deepEqual(await call(late, history), { rounds: [] });
  await call(host, history, undefined, 404);
  const react = { kind: 'react', answer: winner.id, reaction: 'hilarious' };
  for (let i = 0; i < 2; i++) await call(owner, `${history}/${roundId}`, react);
  assert.deepEqual(
    await call(owner, `${history}/${roundId}`, { kind: 'preview', includeLine: true }),
    { preview: { redacted: true } },
  );
  const activity = await call<ActivityFeed>(first, 'activity');
  assert.equal(activity.items.filter((i) => i.kind === 'reaction_received').length, 1);
  assert.ok(
    activity.items.every((i) =>
      Object.keys(i).every((k) => ['kind', 'circleId', 'occurredAt'].includes(k)),
    ),
  );
  const rewards = () => call<ProfileRewards>(first, 'rewards');
  // Preview and paid export must leave the win pending for a deliberate visit.
  for (let i = 0; i < 2; i++)
    assert.deepEqual(await call(first, 'shop?view=products'), { products: [] });
  assert.deepEqual((await call<SeasonRankings>(owner, 'rewards/rankings/friends')).entries, []);
  const collected = await rewards();
  assert.equal(collected.xp, 65);
  assert.equal(collected.featured, 'debut');
  assert.deepEqual(collected.recap, { xp: 55, levels: 0, titles: ['Crown Keeper'] });
  const peers = await call<SeasonRankings>(owner, 'rewards/rankings/friends');
  assert.deepEqual(peers.entries, [{ name: 'Blue', score: 55, rank: 1, mine: false }]);
  assert.deepEqual((await call<SeasonRankings>(late, 'rewards/rankings/friends')).entries, []);
  assert.equal((await rewards()).xp, 65);
  const board = await call<SeasonRankings>(owner, `rewards/rankings/${a.circleId}`);
  assert.equal(board.entries.find((e) => e.name === 'Blue')?.score, 55);
  await call(host, `rewards/rankings/${a.circleId}`, undefined, 404);
  for (const judge of [owner, second]) {
    const current = find(await home(judge), a.circleId);
    const seat = mine(current).id;
    await move(judge, a.circleId, { kind: 'post', seat, index: 0 });
    await move(first, a.circleId, { kind: 'play', seat, index: 0 });
  }
  const shop = (body?: unknown) => call<ShopView>(first, 'shop', body);
  assert.equal((await shop()).balance, 5);
  assert.equal((await rewards()).xp, 85);
  assert.equal((await rewards()).xp, 85);
  assert.equal((await shop()).balance, 5);
  for (let i = 0; i < 2; i++)
    assert.equal((await shop({ kind: 'buy', itemId: 'mint', expectedPrice: 5 })).balance, 0);
  assert.equal((await shop({ kind: 'equip', itemId: 'mint' })).equipped, 'mint');
  assert.deepEqual((await shop()).owned, ['mint']);
  assert.deepEqual(await call(first, `shop/groups/${a.circleId}`), { packs: [] });
  await call(host, `shop/groups/${a.circleId}`, undefined, 403);
  const { today } = await call<DailyFeed>(first, 'daily');
  assert.ok(today.turn.kind === 'enter');
  const daily = { kind: 'enter', round: today.id, card: today.turn.cards[0].id };
  await call(first, 'daily/moves', daily);
  await call(first, 'daily/moves', daily, 409);
  assert.equal((await shop()).balance, 2);
  assert.equal((await rewards()).xp, 185);
  assert.equal((await shop()).balance, 2);
  const solo = (await call<Session>('', 'sessions', { name: 'Solo', practice: true }, 201)).token;
  await call('', 'shop?view=products', undefined, 401);
  for (const path of ['rewards', 'activity', 'daily', 'shop', 'shop?view=products'])
    await call(solo, path, undefined, 401);
  await call(owner, 'activity/visit', {}, 204);
  await call(solo, 'activity/visit', {}, 403);
  await call(solo, 'rewards/display', { kind: 'dismiss', xp: 10 }, 401);
  await call(solo, 'rewards/rankings/friends', undefined, 401);
  await call(solo, history, undefined, 404);
  const sharing = `groups/${a.circleId}/sharing`;
  await call(host, sharing, { allow: true }, 404);
  await call(owner, sharing, { allow: true, player: first }, 400);
  for (const token of [owner, first, second, late])
    await call(token, sharing, { allow: true }, 204);
  const preview = { kind: 'preview', includeLine: true };
  assert.deepEqual(await call(owner, `${history}/${roundId}`, preview), {
    preview: { redacted: true },
  });
  const fresh = mine(find(await home(owner), a.circleId)).id;
  for (const token of [second, late])
    await move(token, a.circleId, { kind: 'play', seat: fresh, index: 0 });
  const ready = mine(find(await home(owner), a.circleId)).turn;
  assert.ok(ready.kind === 'judge');
  const judged = mine(
    await move(owner, a.circleId, { kind: 'crown', seat: fresh, answer: ready.answers[0].id }),
  );
  const path = `${history}/${fresh}`;
  assert.deepEqual(await call(owner, path, { kind: 'preview' }), { preview: { redacted: true } });
  assert.deepEqual(await call(owner, path, preview), {
    preview: { redacted: false, prompt: judged.last?.prompt, card: judged.last?.card },
  });
  await call(second, sharing, { allow: false }, 204);
  assert.deepEqual(await call(owner, path, preview), { preview: { redacted: true } });
  assert.doesNotMatch(JSON.stringify(await home(owner)), /shareLines|myConsent/);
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
    const node = pilot(pool);
    const worker = bundledWorker(t, url);
    let count = 0;
    await journey(async (req) => (++count % 2 ? node.fetch(req) : worker(req)), true);
  },
);
