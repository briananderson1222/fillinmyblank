import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { Miniflare } from 'miniflare';
import { homeDigest } from '@fimb/contracts';
import type { Contacts, GroupInfo, HomeFeed, Inbox, Profile, Session } from '@fimb/contracts';
import { api } from '../apps/api/src/http.ts';
import { Memory } from '../apps/api/src/store.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { connect } from '../apps/api/src/pool.ts';
import type { GameEvent } from '../apps/api/src/events.ts';

type Dispatch = (path: string, init: RequestInit) => Promise<Response>;
function client(dispatch: Dispatch) {
  async function send(path: string, token = '', body?: unknown, method = body ? 'POST' : 'GET') {
    const headers: Record<string, string> = { 'Content-Type': 'application/json' };
    if (token) headers.Authorization = `Bearer ${token}`;
    const res = await dispatch(`/v1/${path}`, {
      method,
      headers,
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.equal(res.headers.get('Cache-Control'), 'no-store');
    return res;
  }
  async function read<T>(
    path: string,
    token = '',
    body?: unknown,
    status = body ? 201 : 200,
    method?: string,
  ) {
    const response = await send(path, token, body, method);
    assert.equal(response.status, status, `${path} returned ${response.status} expected ${status}`);
    return (await response.json()) as T;
  }
  const create = async (name: string, practice?: true) =>
    (await read<Session>('sessions', '', { name, practice })).token;
  const home = (token: string, suffix = '') => read<HomeFeed>(`home${suffix}`, token);
  const join = (token: string, invite: string) => send('groups/join', token, { invite });
  return { send, read, create, home, join };
}
async function journey(dispatch: Dispatch) {
  const { send, read, create, home, join } = client(dispatch);
  const { token: a } = await read<Session>('sessions', '', { name: 'Ash', title: 'Long Distance' });
  const b = await create('Bee');
  const c = await create('Cee');
  const d = await create('Dee');
  const solo = await create('Solo', true);
  assert.equal((await send('home')).status, 401);
  assert.equal((await send('home', solo)).status, 403);
  assert.equal((await send('home?limit=9', a)).status, 400);
  assert.equal((await send('home?cursor=oops', a)).status, 400);
  const first = await home(a);
  assert.equal(first.games[0].title, 'Long Distance');
  const check = async (token: string, digest: string, suffix = '') => {
    const result = await dispatch(`/v1/home${suffix}`, {
      method: 'GET',
      headers: { Authorization: `Bearer ${token}`, 'X-Home-Digest': digest },
    });
    assert.equal(result.headers.get('cache-control'), 'no-store');
    assert.equal(result.headers.get('etag'), null);
    assert.equal(result.headers.get('x-home-digest'), null);
    assert.equal(
      result.headers.get('x-home-unchanged'),
      result.status === 204 ? digest.split('.')[0] : null,
    );
    if (result.status === 204)
      assert.equal(result.headers.get('access-control-expose-headers'), 'X-Home-Unchanged');
    return result;
  };
  const json = JSON.stringify(first);
  const digest = await homeDigest(a, undefined, json);
  assert.notEqual(digest, await homeDigest(a, undefined, json));
  const unchanged = await check(a, digest);
  assert.equal(unchanged.status, 204);
  assert.equal(await unchanged.text(), '');
  for (const miss of [
    '-',
    'invalid',
    await homeDigest(a, undefined, `${json} `),
    await homeDigest(b, undefined, json),
  ]) {
    const result = await check(a, miss);
    assert.equal(result.status, 200);
    assert.equal(await result.text(), json);
  }
  assert.deepEqual(await (await check(b, digest)).json(), await home(b));
  assert.equal(
    (
      await send('sessions', '', {
        name: 'Invalid',
        title: 'Other',
        invite: first.games[0].inbox.invite,
      })
    ).status,
    400,
  );
  const { circleId, inbox } = first.games[0];
  assert.notEqual(circleId, inbox.invite);
  assert.deepEqual(first.profile, { id: first.profile.id, name: 'Ash' });
  assert.deepEqual(await read('inbox', a), inbox);
  assert.equal((await join(solo, inbox.invite)).status, 403);
  assert.equal((await join(c, circleId)).status, 404);
  const second = await read<GroupInfo>('groups', a, { title: 'After Hours' });
  assert.equal(second.title, 'After Hours');
  assert.equal(second.owner, true);
  const page1 = await home(a, '?limit=1');
  assert.equal(page1.games.length, 1);
  assert.equal(page1.nextCursor, page1.games[0].circleId);
  const page2 = await home(a, `?limit=1&cursor=${page1.nextCursor}`);
  assert.equal(page2.nextCursor, undefined);
  assert.equal((await check(a, digest)).status, 200);
  const cursor = page1.nextCursor;
  const suffix = `?limit=1&cursor=${cursor}`;
  const body = JSON.stringify(page2);
  assert.equal((await check(a, await homeDigest(a, cursor, body), suffix)).status, 204);
  assert.equal((await check(a, await homeDigest(a, undefined, body), suffix)).status, 200);
  assert.deepEqual(
    [page1.games[0].circleId, page2.games[0].circleId],
    [circleId, second.circleId].sort(),
  );
  assert.equal((await home(a, `?cursor=${page2.games[0].circleId}`)).games.length, 0);
  const races = await Promise.all([
    join(b, inbox.invite),
    join(b, inbox.invite),
    join(c, inbox.invite),
  ]);
  assert.deepEqual(races.map((r) => r.status).sort(), [201, 201, 409]);
  assert.equal((await join(b, second.invite)).status, 201);
  assert.equal((await join(c, second.invite)).status, 201);
  const path = `games/${circleId}/moves`;
  const seat = inbox.seats[0].id;
  const post = { kind: 'post', seat, index: 0 };
  const play = { kind: 'play', seat, index: 0 };
  assert.equal((await send(path, d, post)).status, 404);
  assert.equal((await send(path, solo, post)).status, 403);
  assert.equal((await send(`games/${inbox.invite}/moves`, a, post)).status, 404);
  assert.equal((await send(`games/${second.circleId}/moves`, a, post)).status, 409);
  assert.equal((await send(path, b, post)).status, 409);
  assert.equal((await send(path, a, post)).status, 200);
  const other = (await home(b)).games.find((g) => g.circleId === second.circleId);
  assert.ok(other);
  assert.equal(other.inbox.invite, '');
  const seat2 = other.inbox.seats.find((s) => s.mine)?.id;
  const path2 = `games/${second.circleId}/moves`;
  assert.equal((await send(path2, b, { ...post, seat: seat2 })).status, 200);
  assert.equal((await send(path2, a, { ...play, seat: seat2 })).status, 200);
  assert.equal((await send(path, b, play)).status, 200);
  assert.equal((await send(path, c, play)).status, 200);
  assert.equal((await join(d, inbox.invite)).status, 201);
  assert.equal((await send(path, d, play)).status, 409);
  const ballot = (await read<Inbox>('inbox', a)).seats[0].turn;
  assert.ok(ballot.kind === 'judge');
  for (const answer of ballot.answers) assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
  assert.equal((await send(`groups/${circleId}`, b, undefined, 'DELETE')).status, 204);
  assert.equal((await send(path, b, play)).status, 404);
  assert.equal((await join(b, inbox.invite)).status, 201);
  assert.equal((await send(path, b, play)).status, 409);
  assert.deepEqual((await read<Inbox>('inbox', a)).seats[0].turn, ballot);
  const crown = { kind: 'crown', seat, answer: ballot.answers[0].id };
  const verdicts = await Promise.all([send(path, a, crown), send(path, a, crown)]);
  assert.deepEqual(verdicts.map((r) => r.status).sort(), [200, 409]);
  const next = (await read<Inbox>('inbox', a)).seats[0];
  assert.equal(next.turn.kind, 'choose');
  assert.ok(next.last);
  for (const token of [b, d]) {
    const game = (await home(token)).games.find((g) => g.circleId === circleId);
    assert.ok(game && !('last' in game.inbox.seats[0]));
  }
  const info = `groups/${circleId}`;
  assert.equal((await send(`${info}/invite`, b, {}, 'POST')).status, 403);
  const rotated = await read<GroupInfo>(`${info}/invite`, a, {}, 200);
  assert.notEqual(rotated.invite, inbox.invite);
  assert.equal((await send('sessions', '', { invite: inbox.invite, name: 'Bad' })).status, 404);
  assert.equal((await send(`${info}/invite`, a, undefined, 'DELETE')).status, 200);
  assert.equal((await join(b, rotated.invite)).status, 404);
  assert.equal((await send(info, a, undefined, 'DELETE')).status, 204);
  assert.equal((await send(info, a)).status, 404);
  assert.equal((await read<GroupInfo>(info, c)).owner, true);
  assert.equal((await read<Inbox>('inbox', a)).invite, second.invite);
  for (const avatar of ['other', '', null, { name: 'sunny' }])
    assert.equal((await send('profile', a, { avatar }, 'PATCH')).status, 400);
  assert.equal((await send('profile', solo, { avatar: 'miso' }, 'PATCH')).status, 403);
  const saved = await read<Profile>('profile', a, { avatar: 'miso' }, 200, 'PATCH');
  assert.deepEqual(saved, { ...first.profile, requests: true, avatar: 'miso' });
  await read('profile', a, { requests: false }, 200, 'PATCH');
  assert.equal((await read<Profile>('profile', a)).avatar, 'miso');
  assert.equal((await home(a)).profile.avatar, 'miso');
  assert.equal(JSON.stringify(await home(b)).includes('"avatar"'), false);
  const beforeRecovery = await homeDigest(a, undefined, JSON.stringify(await home(a)));
  const code = await read<{ code: string }>('profile/recovery', a, {}, 201);
  const attempts = await Promise.all([
    send('sessions/recover', '', code),
    send('sessions/recover', '', code),
  ]);
  assert.deepEqual(attempts.map((r) => r.status).sort(), [201, 401]);
  const recovered = (await attempts.find((r) => r.ok)?.json()) as Session;
  assert.equal((await send('home', a)).status, 401);
  assert.equal((await check(a, beforeRecovery)).status, 401);
  assert.equal((await check(recovered.token, beforeRecovery)).status, 200);
  assert.deepEqual((await home(recovered.token)).profile, { ...first.profile, avatar: 'miso' });
  assert.equal((await home(recovered.token)).games[0].circleId, second.circleId);
  // A rotation can commit before the host leaves, or miss the departed member.
  // Neither order should leave the successor with an active invite.
  const [departure, rotation] = await Promise.all([
    send(`groups/${second.circleId}`, recovered.token, undefined, 'DELETE'),
    send(`groups/${second.circleId}/invite`, recovered.token, {}),
  ]);
  assert.equal(departure.status, 204);
  assert.ok(rotation.status === 200 || rotation.status === 404);
  assert.deepEqual((await home(recovered.token)).games, []);
  const successor = await read<GroupInfo>(`groups/${second.circleId}`, b);
  assert.equal(successor.owner, true);
  assert.equal(successor.invite, '');
  assert.equal((await join(recovered.token, second.invite)).status, 404);
  const replacement = await read<GroupInfo>('groups', recovered.token, { title: 'Fresh Start' });
  assert.equal((await read<Inbox>('inbox', recovered.token)).invite, replacement.invite);
}

async function deletion(dispatch: Dispatch) {
  const { send, read, create, home, join } = client(dispatch);
  const erase = (token: string, body: unknown = { confirm: 'DELETE' }) =>
    send('profile', token, body, 'DELETE');
  const owner = (await read<Session>('sessions', '', { name: 'River', title: 'River group' }))
    .token;
  const {
    profile,
    games: [{ circleId, inbox }],
  } = await home(owner);
  const invite = inbox.invite;
  const judge = await create('Judge');
  const peer = await create('Friend');
  const late = await create('Late');
  for (const token of [judge, peer]) assert.equal((await join(token, invite)).status, 201);
  const solo = await create('Solo', true);
  const practice = { confirm: 'DELETE PRACTICE' };
  assert.equal((await erase(solo)).status, 403);
  assert.equal((await send('inbox', solo)).status, 200);
  assert.equal((await erase(solo, practice)).status, 204);
  assert.equal((await send('inbox', solo)).status, 401);
  assert.equal((await erase(owner, practice)).status, 403);
  assert.equal((await erase('')).status, 401);
  for (const body of [
    null,
    {},
    { confirm: true },
    { confirm: 'delete' },
    { confirm: 'DELETE', playerId: profile.id },
  ])
    assert.equal((await erase(owner, body)).status, 400);
  const code = await read<{ code: string }>('profile/recovery', owner, {}, 201);
  const { token } = await read<Session>('sessions/recover', '', code, 201);
  assert.equal((await erase(owner)).status, 401);
  const activeCode = await read<{ code: string }>('profile/recovery', token, {}, 201);
  const group = async (who: string) => {
    const game = (await home(who)).games.find((game) => game.circleId === circleId);
    assert.ok(game);
    return game;
  };
  const path = `games/${circleId}/moves`;
  const seat = (await group(judge)).inbox.seats[1].id;
  await read(path, judge, { kind: 'post', seat, index: 0 }, 200);
  const play = { kind: 'play', seat, index: 0 };
  const sent = (await read<Inbox>(path, token, play, 200)).seats[1].turn;
  assert.ok(sent.kind === 'sent');
  const ballot = (await read<Inbox>(path, peer, play, 200)).seats[1].turn;
  assert.equal(ballot.kind, 'sent');
  const before = (await group(judge)).inbox.seats[1].turn;
  assert.ok(before.kind === 'judge');
  const selected = before.answers.find((a) => a.card === sent.card);
  assert.ok(selected);
  assert.equal((await join(late, invite)).status, 201);
  const otherGroup = await read<GroupInfo>('groups', token, { title: 'Only me' });
  assert.equal((await erase(token)).status, 204);
  assert.equal((await erase(token)).status, 401);
  assert.equal((await send('sessions/recover', '', activeCode)).status, 401);
  assert.equal((await send('home', token)).status, 401);
  for (const dead of [invite, otherGroup.invite])
    assert.equal((await send('sessions', '', { name: 'New', invite: dead })).status, 404);
  const after = await group(judge);
  assert.doesNotMatch(JSON.stringify(after), /River|departed|lastWinner|lastAudience/);
  assert.equal(after.inbox.invite, '');
  assert.deepEqual(after.inbox.seats[0].turn, before);
  assert.equal((await read<GroupInfo>(`groups/${circleId}`, judge)).owner, true);
  const crown = { kind: 'crown', seat, answer: selected.id };
  const result = (await read<Inbox>(path, judge, crown, 200)).seats[0];
  assert.equal(result.last?.winner, 'Deleted player');
  assert.equal(result.turn.kind, 'choose');
  assert.equal((await send(path, judge, crown)).status, 409);
  assert.equal((await group(late)).inbox.seats[0].last, undefined);
  assert.equal((await group(peer)).inbox.stars, 0);
}

async function relationships(dispatch: Dispatch) {
  const { send, read, create, home, join } = client(dispatch);
  const a = await create('Ash');
  const b = await create('Bee');
  const owner = await home(a);
  const peer = await home(b);
  const code = async (token: string) =>
    (await read<{ code: string }>('friends/code', token, {})).code;
  const aCode = await code(a);
  const attempt = (code: string) => send('friends', b, { action: 'request', code });
  assert.equal((await send('friends', a, { action: 'request', code: aCode })).status, 404);
  const old = await code(b);
  assert.equal((await send('friends/code', b, undefined, 'DELETE')).status, 204);
  assert.equal((await send('friends', a, { action: 'request', code: old })).status, 404);
  assert.equal((await attempt('f'.repeat(20))).status, 404);
  let bCode = await code(b);
  const act = (token: string, action: string) =>
    action === 'request'
      ? send('friends', token, { action, code: token === a ? bCode : aCode })
      : send('friends', token, {
          action,
          playerId: token === a ? peer.profile.id : owner.profile.id,
        });
  const list = async (token: string) => (await read<Contacts>('friends', token)).contacts;
  const profile = await read<Profile>(
    'profile',
    b,
    { name: 'Blue', requests: false },
    200,
    'PATCH',
  );
  assert.deepEqual(profile, { id: peer.profile.id, name: 'Blue', requests: false });
  assert.equal((await act(a, 'request')).status, 404);
  await read('profile', b, { requests: true }, 200, 'PATCH');
  assert.equal((await act(a, 'request')).status, 404);
  assert.equal(
    (await send('friends', a, { action: 'request', playerId: peer.profile.id })).status,
    400,
  );
  bCode = await code(b);
  assert.equal((await act(a, 'request')).status, 204);
  assert.equal((await act(a, 'accept')).status, 409);
  assert.deepEqual(await list(b), [{ ...owner.profile, status: 'incoming' }]);
  assert.equal((await act(b, 'accept')).status, 204);
  assert.deepEqual(await list(a), [{ id: peer.profile.id, name: 'Blue', status: 'friends' }]);
  const third = await create('New');
  const erased = await create('Erased');
  const expired = await code(erased);
  assert.equal((await send('profile', erased, { confirm: 'DELETE' }, 'DELETE')).status, 204);
  assert.equal((await attempt(expired)).status, 404);
  const make = () => read<GroupInfo>('groups', a, { title: 'Rematch', friends: [peer.profile.id] });
  const invalid = await send('groups', a, {
    title: 'Invalid',
    friends: [peer.profile.id, (await home(third)).profile.id],
  });
  assert.equal(invalid.status, 404);
  assert.equal((await home(a)).games.length, 1);
  const first = await make();
  const accept = (token: string, offer: string) => send('groups/join', token, { offer });
  assert.deepEqual((await list(b))[0].invitation, { title: 'Rematch', circleId: first.circleId });
  assert.equal((await home(b)).games.length, 1);
  assert.equal((await accept(third, first.circleId)).status, 404);
  assert.equal(
    (
      await send('friends', b, {
        action: 'decline',
        playerId: owner.profile.id,
        offer: first.circleId,
      })
    ).status,
    204,
  );
  assert.equal((await accept(b, first.circleId)).status, 404);
  const second = await make();
  await read(`groups/${second.circleId}/invite`, a, {}, 200);
  assert.equal((await accept(b, second.circleId)).status, 404);
  const thirdGame = await make();
  const fourth = await make();
  assert.equal((await accept(b, thirdGame.circleId)).status, 404);
  const race = await Promise.all([accept(b, fourth.circleId), accept(b, fourth.circleId)]);
  assert.deepEqual(race.map((r) => r.status).sort(), [201, 404]);
  assert.equal((await list(b))[0].invitation, undefined);
  assert.equal((await home(b)).games.find((g) => g.circleId === fourth.circleId)?.inbox.invite, '');
  const pending = await make();
  assert.equal((await act(a, 'block')).status, 204);
  assert.equal((await accept(b, pending.circleId)).status, 404);
  assert.deepEqual(await list(a), [{ id: peer.profile.id, name: '', status: 'blocked' }]);
  assert.deepEqual(await list(b), []);
  assert.equal((await act(b, 'request')).status, 404);
  assert.equal((await join(b, owner.games[0].inbox.invite)).status, 404);
  assert.equal((await join(a, peer.games[0].inbox.invite)).status, 404);
  assert.equal((await act(b, 'block')).status, 204);
  assert.equal((await act(a, 'unblock')).status, 204);
  assert.equal((await act(a, 'request')).status, 404);
  assert.equal((await act(b, 'unblock')).status, 204);
  assert.equal((await join(b, owner.games[0].inbox.invite)).status, 201);
}

test('social journey and privacy in memory', async () => {
  const facts: GameEvent[] = [];
  const app = api(new Memory((events) => facts.push(...events)));
  const dispatch: Dispatch = async (path, init) => app.request(path, init);
  await journey(dispatch);
  await relationships(dispatch);
  assert.equal(facts.filter((f) => f.kind === 'judged').length, 1);
  assert.equal(facts.filter((f) => f.kind === 'answered').length, 3);
  assert.equal(new Set(facts.map((f) => f.id)).size, facts.length);
  assert.ok(facts.every((f) => !f.automated && f.mode === 'friends'));
  const start = facts.length;
  await deletion(dispatch);
  assert.ok(!facts.slice(start).some((f) => f.kind === 'won'));
});

const url = process.env.TEST_DATABASE_URL;
test('social journey on Postgres and bundled workerd', { skip: !url }, async (t) => {
  if (!url) throw new Error('Test DB required');
  const pool = connect(url, 2);
  t.after(() => pool.end());
  await migrate(pool);
  const app = api(postgres(pool));
  const dispatch: Dispatch = async (path, init) => app.request(path, init);
  await journey(dispatch);
  await relationships(dispatch);
  await deletion(dispatch);
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'fimb-social',
          compatibilityDate: '2026-06-01',
          compatibilityFlags: ['nodejs_compat'],
          manifest: {
            mainModule: 'worker.js',
            modules: {
              'worker.js': {
                type: 'esm',
                contents: readFileSync('apps/api/dist/worker.js', 'utf8'),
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
  const worker: Dispatch = async (path, init) => {
    const res = await mf.dispatchFetch(`http://localhost${path}`, {
      method: init.method,
      headers: init.headers as Record<string, string>,
      body: init.body as string | undefined,
    });
    return new Response(res.status === 204 ? null : await res.text(), {
      status: res.status,
      headers: Object.fromEntries(res.headers),
    });
  };
  await journey(worker);
  await relationships(worker);
  await deletion(worker);
});
