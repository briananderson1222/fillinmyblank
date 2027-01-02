import assert from 'node:assert/strict';
import { Socket } from 'node:net';
import { test, type TestContext } from 'node:test';
import { Client } from 'pg';
import type { Contacts, GroupInfo, HomeFeed, MatchingView, Session } from '@fimb/contracts';
import { pilot, type PilotSettings } from '../apps/api/src/pilot.ts';
import { finish } from '../apps/api/src/identity/store.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { rollout } from '../apps/api/src/matching/production.ts';
import { exclusions } from '../apps/api/src/matching/safety.ts';
import { connect } from '../apps/api/src/pool.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { bundledWorker, pilotDatabase } from './pilot-fixture.ts';
import budgets from '../scripts/budgets.json' with { type: 'json' };

const pg = { skip: !process.env.TEST_DATABASE_URL };
const members = { MATCHING_PLAYERS: 'consenting', MATCHING_QUEUE: 'enabled' };
const bots = { MATCHING_PLAYERS: 'guests', MATCHING_QUEUE: 'bots' };
const start = { kind: 'startBots' };
const join = { kind: 'optIn', botFill: false };
const party = { kind: 'createParty' };
const day = 86400000;
const move = (circleId: string, seat: string, kind = 'post', index = 0) => ({
  kind: 'move',
  circleId,
  move: { kind, seat, index },
});
const crown = (circleId: string, seat: string, answer: string) => ({
  kind: 'move',
  circleId,
  move: { kind: 'crown', seat, answer },
});

async function fixture(t: TestContext) {
  const pool = await pilotDatabase(t);
  let now = 100;
  const clock = () => now;
  let app = pilot(pool, {}, false, clock);
  const enable = (settings: PilotSettings) => {
    app = pilot(pool, settings, false, clock);
  };
  async function request<T>(token: string, path: string, body?: unknown, status = 200) {
    const r = await app.request(`/v1/${path}`, {
      method: status === 204 && path === 'profile' ? 'DELETE' : body ? 'POST' : 'GET',
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
    const data = await r.text();
    assert.equal(r.status, status, `${path} ${data.slice(0, 80)}`);
    assert.equal(r.headers.get('cache-control'), 'no-store');
    if (path === 'matching') {
      assert.ok(Buffer.byteLength(data) <= budgets.inboxBytes);
      assert.doesNotMatch(
        data,
        /"(ticket|lastAssigned|lastAudience|lastWinner|postedAt|ballotAt|cleanupAt|secret)":|Guest[0-9a-f]{8}/,
      );
    }
    return (data && status !== 404 ? JSON.parse(data) : undefined) as T;
  }
  const match = (token: string, command?: unknown, status = 200) =>
    request<MatchingView>(token, 'matching', command, status);
  const home = (token: string) => request<HomeFeed>(token, 'home');
  const guest = async (invite?: string) => {
    const { token } = await request<Session>(
      '',
      'sessions',
      { name: `Guest${crypto.randomUUID().slice(0, 8)}`, invite },
      201,
    );
    const feed = await home(token);
    return { token, id: feed.profile.id, invite: feed.games[0].inbox.invite };
  };
  // Start at the verified-subject boundary. Exercise the real session rotation
  // without registering a provider or sending anything to one.
  async function identity(token: string, intent: 'link' | 'disconnect' | 'erase') {
    const player = (await home(token)).profile.id;
    return finish(
      pool,
      {
        player,
        bearer: await hash(token),
        provider: 'google',
        platform: 'web',
        intent,
        nonce: 'synthetic',
        sealed: null,
        expires: String(clock() + 60000),
      },
      await hash(player),
      clock,
      {},
    );
  }
  async function create(invite?: string) {
    const profile = await guest(invite);
    const linked = await identity(profile.token, 'link');
    assert.ok(linked);
    return { ...profile, token: linked.token };
  }
  const erase = (token: string) => identity(token, 'erase');
  return {
    pool,
    guest,
    identity,
    create,
    match,
    home,
    enable,
    request,
    erase,
    tick: (n: number) => {
      now += n;
    },
  };
}

test('owner and guest gates require an exact pair of settings', () => {
  for (const settings of [
    ['guests', 'enabled'],
    ['consenting', 'bots'],
    ['owner:bad', 'owner'],
    ['*', 'enabled'],
    ['guests', 'paused'],
  ])
    assert.equal(rollout(...settings), undefined);
});

test(
  'bot career is private, replay-safe across reconnect and rematch, and never pays human rewards',
  pg,
  async (t) => {
    const { pool, guest: create, match, home, enable, request } = await fixture(t);
    const a = await create(),
      b = await create();
    const { token } = a;
    assert.ok(!('quickPlayRequiresLink' in (await home(token))));
    await match(token, undefined, 404);
    enable({ ...bots, MATCHING_QUEUE: 'enabled' });
    assert.equal((await home(token)).pilot?.matching, false);
    await match(token, start, 404);
    const owner = { MATCHING_PLAYERS: `owner:${a.id}`, MATCHING_QUEUE: 'owner' };
    enable(owner);
    const ownerHome = await home(token);
    assert.deepEqual(ownerHome.pilot, { matching: true, bots: true });
    assert.ok(!('quickPlayRequiresLink' in ownerHome));
    assert.deepEqual((await home(b.token)).pilot, { matching: false });
    await match(b.token, start, 403);
    await match(token, join, 403);
    await match(token, party, 403);
    const practice = await request<Session>(
      '',
      'sessions',
      { name: 'Learning', practice: true },
      201,
    );
    enable(bots);
    const botHome = await home(token);
    assert.deepEqual(botHome.pilot, { matching: true, bots: true });
    assert.ok(!('quickPlayRequiresLink' in botHome));
    await match(practice.token, start, 403);
    assert.equal((await match(b.token)).games.length, 0);
    const initial = await match(token, start);
    assert.equal(initial.access, 'bots');
    const { circleId, inbox, bots: roster } = initial.games[0];
    assert.deepEqual(roster, ['Pip · BOT', 'Dot · BOT']);
    assert.deepEqual(
      inbox.seats.map((s) => s.turn.kind),
      ['choose', 'answer', 'answer'],
    );
    assert.deepEqual(await match(token, start), initial);
    const seat = inbox.seats[0].id;
    const posted = await match(token, move(circleId, seat));
    assert.deepEqual(await match(token, start), posted);
    const ballot = posted.games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    assert.deepEqual(Object.keys(ballot.answers[0]).sort(), ['card', 'id']);
    const decision = crown(circleId, seat, ballot.answers[0].id);
    const result = await match(token, decision);
    await match(token, decision, 409);
    assert.equal(result.games[0].inbox.seats[0].turn.kind, 'choose');
    const play = move(circleId, inbox.seats[1].id, 'play');
    const answered = await match(token, play);
    await match(token, play, 409);
    assert.ok(answered.games[0].inbox.seats[1].last);
    assert.equal(answered.solo?.rounds, 2);
    enable(owner);
    assert.deepEqual((await match(token)).solo, answered.solo);
    const rematch = { kind: 'rematchBots', circleId };
    const fresh = await match(token, rematch);
    assert.notEqual(fresh.solo?.circleId, circleId);
    await match(token, rematch, 409);
    await match(token, { kind: 'leave', circleId: fresh.solo?.circleId });
    assert.equal((await match(token)).solo?.rounds, 2);
    for (const table of [
      'activity_events',
      'activity_outbox',
      'progression_profiles',
      'matching_parties',
    ])
      assert.equal((await pool.query(`SELECT FROM ${table}`)).rowCount, 0);
    enable({});
    await request(token, 'profile', { confirm: 'DELETE' }, 204);
    assert.equal((await pool.query('SELECT FROM matching_bots')).rowCount, 0);
  },
);

test(
  'persistent bot tables preserve size, scores and hands until deliberately replaced',
  pg,
  async (t) => {
    const { pool, guest: create, match, enable } = await fixture(t);
    const { token } = await create();
    enable(bots);
    for (const botCount of [1, 8, 2.5, '3', null]) await match(token, { ...start, botCount }, 400);
    assert.equal((await match(token)).games.length, 0);
    const opening = await match(token, { ...start, botCount: 7 });
    const { circleId, inbox, bots: roster } = opening.games[0];
    assert.equal(roster.length, 7);
    assert.equal(inbox.seats.length, 8);
    assert.deepEqual(await match(token, { ...start, botCount: 2 }), opening);
    const played = await match(token, move(circleId, inbox.seats[7].id, 'play'));
    assert.equal(played.solo?.rounds, 1);
    assert.deepEqual((await match(token)).games, played.games);
    assert.deepEqual(played.games[0].inbox.seats.slice(0, 7), inbox.seats.slice(0, 7));
    const rematch = { kind: 'rematchBots', circleId };
    await match(token, { ...rematch, botCount: 4 }, 400);
    const fresh = await match(token, rematch);
    assert.equal(fresh.solo?.rounds, 1);
    assert.deepEqual(fresh.games[0].bots, roster);
    assert.ok(fresh.games[0].inbox.practice?.scores.every((p) => p.stars === 0));
    await match(token, rematch, 409);
    await match(token, { kind: 'leave', circleId: fresh.solo?.circleId });
    const smaller = await match(token, { ...start, botCount: 4 });
    assert.equal(smaller.games[0].bots.length, 4);
    assert.equal(smaller.solo?.rounds, 1);
    for (const table of ['players', 'sessions', 'matching_bots'])
      assert.equal((await pool.query(`SELECT FROM ${table}`)).rowCount, 1);
  },
);

test('bot starts count once each and resume without rewriting the saved career', pg, async (t) => {
  const { pool, guest, match, enable } = await fixture(t);
  const { token, id } = await guest();
  enable({ MATCHING_PLAYERS: `owner:${id}`, MATCHING_QUEUE: 'owner' });
  const client = await pool.connect();
  const { stream } = client.connection;
  client.release();
  assert.ok(stream instanceof Socket);
  const query = t.mock.method(Client.prototype, 'query');
  const first = await match(token, { ...start, botCount: 4 });
  assert.equal(query.mock.callCount(), 7);
  const revision = async () => (await pool.query('SELECT xmin FROM matching_bots')).rows;
  const before = await revision();
  query.mock.resetCalls();
  const sent = stream.bytesWritten;
  assert.deepEqual(await match(token, start), first);
  const bytes = stream.bytesWritten - sent;
  assert.equal(query.mock.callCount(), budgets.botResumeQueries);
  assert.ok(bytes > 0 && bytes <= budgets.botResumeBytesSent, `Resume sent ${bytes} bytes`);
  for (let i = 2; i < 24; i++) await match(token, start);
  await match(token, start, 429);
  assert.deepEqual(await revision(), before);
});

test('bot resume observes moves and exits committed during admission', pg, async (t) => {
  const { pool, guest, match, enable } = await fixture(t);
  enable(bots);
  const { token } = await guest();
  const [a, b] = await Promise.all([match(token, start), match(token, start)]);
  assert.deepEqual(a, b);
  const { circleId, inbox } = a.games[0];
  const play = move(circleId, inbox.seats[1].id, 'play');
  // Reserve one connection to hold admission while the two requests overlap.
  pool.options.max = 3;
  const writer = await pool.connect();
  const query = t.mock.method(Client.prototype, 'query');
  try {
    for (const action of [play, { kind: 'leave', circleId }]) {
      await writer.query('BEGIN');
      await writer.query("SELECT FROM matching_limits WHERE category='admit' FOR UPDATE");
      query.mock.resetCalls();
      const resume = match(token, start);
      await t.waitFor(() => assert.equal(query.mock.callCount(), 2));
      const changed = await match(token, action);
      await writer.query('COMMIT');
      const result = await resume;
      if (action === play) {
        assert.deepEqual(result, changed);
        await match(token, play, 409);
      } else {
        assert.notEqual(result.games[0].circleId, circleId);
        assert.equal(result.solo?.rounds, 1);
      }
      assert.deepEqual(await match(token), result);
    }
  } finally {
    await writer.query('ROLLBACK');
    writer.release();
  }
});

test('contended bot starts recheck the session and never return a revoked hand', pg, async (t) => {
  const { pool, guest, match, enable } = await fixture(t);
  enable(bots);
  const { token, id } = await guest();
  const first = await match(token, start);
  const writer = await pool.connect();
  const query = t.mock.method(Client.prototype, 'query');
  try {
    for (const revoke of [false, true]) {
      await writer.query('BEGIN');
      if (revoke) await writer.query('DELETE FROM sessions WHERE player=$1', [id]);
      else await writer.query('SELECT FROM players WHERE id=$1 FOR NO KEY UPDATE', [id]);
      query.mock.resetCalls();
      const resume = match(token, start, revoke ? 401 : 200);
      // Wait for the locked retry before releasing the conflicting writer.
      await t.waitFor(() => assert.ok(query.mock.callCount() >= 4));
      await writer.query('COMMIT');
      const result = await resume;
      if (!revoke) assert.deepEqual(result, first);
    }
  } finally {
    await writer.query('ROLLBACK');
    writer.release();
  }
});

test(
  'public matching requires a linked profile before reading rooms or consuming quota',
  pg,
  async (t) => {
    const { pool, match, enable, guest, identity, home, request } = await fixture(t);
    const a = await guest();
    enable(members);
    const guestHome = await home(a.token);
    assert.deepEqual(guestHome.pilot, { matching: true });
    assert.equal(guestHome.quickPlayRequiresLink, true);
    assert.deepEqual(await request('', 'identity'), { providers: [] });
    for (const command of [
      undefined,
      join,
      party,
      { kind: 'joinParty', code: '000000000000' },
      { kind: 'block', circleId: crypto.randomUUID(), member: crypto.randomUUID() },
    ]) {
      await match(a.token, command, 403);
    }
    assert.equal((await pool.query('SELECT FROM matching_limits')).rowCount, 0);
    assert.equal(
      (await pool.query('SELECT FROM matching_queue WHERE player IS NOT NULL')).rowCount,
      0,
    );
    const linked = await identity(a.token, 'link');
    assert.ok(linked);
    await match(a.token, join, 401);
    const linkedHome = await home(linked.token);
    assert.deepEqual(linkedHome.pilot, { matching: true });
    assert.ok(!('quickPlayRequiresLink' in linkedHome));
    assert.equal(linkedHome.profile.id, a.id);
    assert.deepEqual(linkedHome.games, guestHome.games);
    const initial = await match(linked.token);
    assert.equal(initial.access, 'members');
    assert.equal(initial.quick, undefined);
    assert.deepEqual(initial.games, []);
    await match(linked.token, { kind: 'optIn' }, 400);
    const own = await match(linked.token, join);
    assert.equal(own.quick?.botFill, false);
    assert.deepEqual((await match(linked.token, { ...join, botFill: true })).quick, own.quick);
    assert.ok(
      (await match(linked.token, move(own.games[0].circleId, own.games[0].inbox.seats[0].id)))
        .games[0].waiting,
    );
    const disconnected = await identity(linked.token, 'disconnect');
    assert.ok(disconnected);
    await match(linked.token, undefined, 401);
    await match(disconnected.token, undefined, 403);
    enable({ ...members, MATCHING_QUEUE: 'paused' });
    assert.equal((await home(disconnected.token)).quickPlayRequiresLink, true);
    await match(disconnected.token, join, 403);
    enable({ MATCHING_PLAYERS: a.id, MATCHING_QUEUE: 'available' });
    const testerHome = await home(disconnected.token);
    assert.deepEqual(testerHome.pilot, { matching: true });
    assert.ok(!('quickPlayRequiresLink' in testerHome));
    assert.ok((await match(disconnected.token, join)).quick);
  },
);

test(
  'one read without a ticket or party preserves private blocks and the bot table',
  pg,
  async (t) => {
    const { pool, create, match, enable, tick, request } = await fixture(t);
    enable(members);
    const { token, id } = await create();
    const query = t.mock.method(Client.prototype, 'query');
    async function visit() {
      query.mock.resetCalls();
      const view = await match(token);
      assert.equal(query.mock.callCount(), 1);
      return view;
    }
    const empty = await visit();
    assert.equal(empty.queue, 'available');
    assert.deepEqual(empty.blocked, []);
    assert.equal(empty.moreBlocks, false);
    const { rows } = await pool.query<{ block_ref: string }>(
      `WITH peers AS (
       INSERT INTO players(id,name) SELECT gen_random_uuid(),'Peer' FROM generate_series(1,6)
       RETURNING id
     )
     INSERT INTO friendships(low_id,high_id,actor,status,anonymous_block,block_ref)
     SELECT least(id,$1),greatest(id,$1),$1,'blocked',$1,gen_random_uuid() FROM peers
     RETURNING block_ref`,
      [id],
    );
    const refs = rows.map((row) => row.block_ref).sort();
    const table = await match(token, { ...start, botCount: 7 });
    assert.deepEqual(table.blocked, refs.slice(0, 4));
    assert.equal(table.moreBlocks, true);
    assert.deepEqual(await visit(), table);
    const next = await match(token, { kind: 'moreBlocks', after: refs[3] });
    assert.deepEqual(next.blocked, refs.slice(4));
    assert.equal(next.moreBlocks, false);
    await match(token, party);
    assert.ok((await match(token)).party);
    tick(7 * day);
    enable({ ...members, MATCHING_QUEUE: 'paused' });
    assert.deepEqual(await match(token), { ...table, queue: 'paused' });
    assert.equal((await pool.query('SELECT FROM matching_parties')).rowCount, 0);
    assert.deepEqual(await visit(), { ...table, queue: 'paused' });
    await pool.query('INSERT INTO matching_exclusions(player) VALUES ($1)', [id]);
    await match(token, undefined, 403);
    const practice = await request<Session>('', 'sessions', { name: 'Solo', practice: true }, 201);
    await match(practice.token, undefined, 403);
    tick(23 * day);
    await match(token, undefined, 401);
  },
);

test(
  'unchanged waiting games use one statement and keep slot order for tied tickets',
  pg,
  async (t) => {
    const { pool, create, match, enable, request, tick } = await fixture(t);
    enable(members);
    const players = await Promise.all([create(), create(), create()]);
    const [reader, first] = players;
    const games = [];
    for (const player of players) games.push((await match(player.token, join)).games[0]);
    for (const [i, { circleId, inbox }] of games.entries()) {
      await match(players[i].token, move(circleId, inbox.seats[0].id));
    }
    for (const { circleId, inbox } of games.slice(1)) {
      await match(reader.token, move(circleId, inbox.seats[0].id, 'play'));
    }
    // Touch the earlier slot last so heap order is not assignment order.
    await pool.query('UPDATE matching_queue SET expires=expires WHERE player=$1', [first.id]);
    tick(15000);
    const query = t.mock.method(Client.prototype, 'query');
    const view = await request<MatchingView>(reader.token, 'matching?cursor=' + games[0].circleId);
    assert.equal(query.mock.callCount(), 1);
    assert.deepEqual(
      view.games.map((g) => g.circleId),
      games.map((g) => g.circleId),
    );
    assert.equal(view.games[0].inbox.seats[0].turn.kind, 'collect');
    assert.equal(view.nextQuick, undefined);
    for (const player of players) assert.ok(!JSON.stringify(view).includes(player.id));
    tick(2 * day);
    query.mock.resetCalls();
    const next = await match(reader.token);
    assert.ok(!JSON.stringify(await query.mock.calls[0].result).includes(games[0].circleId));
    assert.notEqual(next.games[0].inbox.seats[0].id, games[0].inbox.seats[0].id);
    query.mock.resetCalls();
    assert.deepEqual(await match(reader.token), next);
    assert.equal(query.mock.callCount(), 1);
  },
);

test('pending expiry skips the preview and a failed cleanup can be retried', pg, async (t) => {
  const { pool, create, match, enable, tick } = await fixture(t);
  enable(members);
  const { token } = await create();
  const { circleId, inbox } = (await match(token, join)).games[0];
  const seat = inbox.seats[0].id;
  const pending = await match(token, move(circleId, seat));
  tick(day - 1);
  const query = t.mock.method(Client.prototype, 'query');
  assert.deepEqual(await match(token), pending);
  assert.equal(query.mock.callCount(), 1);
  tick(1);
  await pool.query(
    "ALTER TABLE matching_queue ADD CONSTRAINT keep_pending CHECK (ticket ? 'pending')",
  );
  await match(token, undefined, 500);
  await pool.query('ALTER TABLE matching_queue DROP CONSTRAINT keep_pending');
  query.mock.resetCalls();
  const next = await match(token);
  assert.ok(!JSON.stringify(await query.mock.calls[0].result).includes(circleId));
  assert.notEqual(next.games[0].inbox.seats[0].id, seat);
  query.mock.resetCalls();
  assert.deepEqual(await match(token), next);
  assert.equal(query.mock.callCount(), 1);
});

test(
  'missing or stale cleanup hints cannot change the lifetime of a waiting post',
  pg,
  async (t) => {
    const { pool, create, match, enable, tick } = await fixture(t);
    enable(members);
    const { token, id } = await create();
    const { circleId, inbox } = (await match(token, join)).games[0];
    let seat = inbox.seats[0].id;
    for (const hint of [null, 7 * day]) {
      const pending = await match(token, move(circleId, seat));
      const setHint = (at: number | null) =>
        pool.query(
          `UPDATE matching_queue SET ticket=CASE WHEN $2::bigint IS NULL THEN ticket - 'cleanupAt'
        ELSE jsonb_set(ticket,'{cleanupAt}',to_jsonb($2::bigint)) END WHERE player=$1`,
          [id, at],
        );
      await setHint(0);
      assert.deepEqual(await match(token), pending);
      await setHint(hint);
      tick(day);
      const next = await match(token);
      assert.notEqual(next.games[0].inbox.seats[0].id, seat);
      assert.deepEqual(await match(token), next);
      seat = next.games[0].inbox.seats[0].id;
    }
  },
);

test(
  'a Quick Play read racing a session rotation rechecks the bearer after commit',
  pg,
  async (t) => {
    const { pool, create, match, enable } = await fixture(t);
    enable(members);
    const { id, token } = await create();
    await match(token, join);
    const writer = await pool.connect();
    try {
      await writer.query('BEGIN');
      await writer.query('UPDATE sessions SET digest=$1 WHERE player=$2', [
        await hash(crypto.randomUUID()),
        id,
      ]);
      const query = t.mock.method(Client.prototype, 'query');
      const read = match(token, undefined, 401);
      await t.waitFor(() => assert.ok(query.mock.callCount() >= 2));
      await writer.query('COMMIT');
      await read;
    } finally {
      await writer.query('ROLLBACK');
      writer.release();
    }
  },
);

test('a Quick Play visit observes the outcome of a concurrent ticket removal', pg, async (t) => {
  const { pool, create, match, enable } = await fixture(t);
  enable(members);
  const { id, token } = await create();
  const joined = await match(token, join);
  const writer = await pool.connect();
  const query = t.mock.method(Client.prototype, 'query');
  try {
    for (const outcome of ['ROLLBACK', 'COMMIT']) {
      await writer.query('BEGIN');
      await writer.query(
        'UPDATE matching_queue SET player=NULL, ticket=NULL, expires=NULL WHERE player=$1',
        [id],
      );
      query.mock.resetCalls();
      const read = match(token);
      // The reader must have discarded its old snapshot before the writer finishes.
      await t.waitFor(() => assert.ok(query.mock.callCount() >= 2));
      await writer.query(outcome);
      const view = await read;
      if (outcome === 'ROLLBACK') assert.deepEqual(view, joined);
      else {
        assert.equal(view.quick, undefined);
        assert.deepEqual(view.games, []);
      }
    }
  } finally {
    await writer.query('ROLLBACK');
    writer.release();
  }
});

test(
  'disconnected players lose pending eligibility and active hands in quick play and parties',
  pg,
  async (t) => {
    const { pool, match, enable, create, identity } = await fixture(t);
    enable(members);
    const [judge, a, b, late] = await Promise.all(Array.from({ length: 4 }, () => create()));
    const { circleId, inbox } = (await match(judge.token, join)).games[0];
    const host = await match(judge.token, party);
    const enter = { kind: 'joinParty', code: host.party?.code };
    await match(a.token, enter);
    await match(a.token, join);
    await identity(a.token, 'disconnect');
    await match(b.token, join);
    const seat = inbox.seats[0].id;
    const pending = await match(judge.token, move(circleId, seat));
    assert.equal(pending.games[1].people, 1);
    assert.ok(pending.games[0].waiting);
    assert.equal(
      (await pool.query('SELECT FROM matching_queue WHERE player=$1', [a.id])).rowCount,
      0,
    );
    await match(late.token, join);
    assert.equal((await match(judge.token)).games[0].people, 3);
    await identity(b.token, 'disconnect');
    await match(late.token, move(circleId, seat, 'play'), 409);
    const replacement = (await match(judge.token)).games[0];
    assert.notEqual(replacement.inbox.seats[0].id, seat);
    assert.equal(replacement.inbox.seats[0].turn.kind, 'choose');
    assert.equal((await pool.query('SELECT FROM activity_events')).rowCount, 0);
    await identity(judge.token, 'disconnect');
    await match(late.token, enter, 409);
  },
);

test('matching exclusions are symmetric and block rows never grant eligibility', pg, async (t) => {
  const { pool, create, guest } = await fixture(t);
  const [a, b, c, unlinked] = await Promise.all([create(), create(), create(), guest()]);
  await pool.query(
    "INSERT INTO friendships(low_id,high_id,actor,status) VALUES ($1,$2,$1,'blocked')",
    [a.id, b.id].sort(),
  );
  await pool.query("UPDATE matching_pilot SET state=jsonb_set(state,'{blocks}',$1)", [
    JSON.stringify([
      { from: c.id, to: b.id },
      { from: unlinked.id, to: b.id },
    ]),
  ]);
  const tx = await pool.connect();
  try {
    const { invited, blocked } = await exclusions(tx, [c.id, unlinked.id, a.id, b.id]);
    assert.deepEqual(invited, [c.id, a.id, b.id]);
    for (const peer of [a, c, unlinked]) {
      assert.equal(blocked(b.id, peer.id), true);
      assert.equal(blocked(peer.id, b.id), true);
    }
    assert.equal(blocked(a.id, c.id), false);
  } finally {
    tx.release();
  }
});

test('paused quick play still accepts private reports, blocks and exits', pg, async (t) => {
  const { pool, match, enable, create } = await fixture(t);
  enable(members);
  const [judge, a, b] = await Promise.all(Array.from({ length: 3 }, () => create()));
  const { circleId, inbox } = (await match(judge.token, join)).games[0];
  const own = await match(a.token, join);
  await match(b.token, join);
  await match(judge.token, move(circleId, inbox.seats[0].id));
  enable({ ...members, MATCHING_QUEUE: 'paused' });
  const hand = (await match(a.token)).games[1];
  const target = { circleId, member: hand.others[0].member };
  await match(a.token, { kind: 'report', ...target, reason: 'unsafe' });
  assert.deepEqual((await pool.query('SELECT subject,kind FROM safety_reports')).rows, [
    { subject: judge.id, kind: 'match' },
  ]);
  const blocked = await match(a.token, { kind: 'block', ...target });
  assert.equal(blocked.blocked?.length, 1);
  assert.equal(blocked.games.length, 1);
  assert.ok(!JSON.stringify(blocked).includes(judge.id));
  assert.equal((await match(judge.token)).games[0].inbox.seats[0].turn.kind, 'choose');
  const left = await match(a.token, { kind: 'leave', circleId: own.quick?.circleId });
  assert.equal(left.quick, undefined);
  assert.deepEqual(left.games, []);
});

test(
  'indexed admissions, frozen hands, stale verdict, honest rematch, pause and expiry',
  pg,
  async (t) => {
    const { pool, match, enable, create, tick } = await fixture(t);
    enable(members);
    const [a, b, c, d] = await Promise.all(Array.from({ length: 4 }, () => create()));
    const [own, repeated] = await Promise.all([match(a.token, join), match(a.token, join)]);
    assert.deepEqual(own.quick, repeated.quick);
    const { circleId, inbox } = own.games[0];
    const seat = inbox.seats[0].id;
    assert.ok((await match(a.token, move(circleId, seat))).games[0].waiting);
    await Promise.all([match(b.token, join), match(c.token, join)]);
    await match(d.token, join);
    await match(d.token, move(circleId, seat, 'play'), 409);
    await Promise.all([
      match(b.token, move(circleId, seat, 'play')),
      match(c.token, move(circleId, seat, 'play')),
    ]);
    const view = await match(a.token);
    for (const other of [a, b, c, d]) assert.ok(!JSON.stringify(view).includes(other.id));
    const ballot = view.games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    const decision = crown(circleId, seat, ballot.answers[0].id);
    const next = (await match(a.token, decision)).games[0];
    assert.ok(next.rematch);
    await match(a.token, decision, 409);
    assert.equal((await pool.query('SELECT FROM activity_events')).rowCount, 4);
    const action = { kind: 'rematch', circleId, seat: next.inbox.seats[0].id, index: 2 };
    assert.equal((await match(a.token, action)).games[0].people, 3);
    await match(a.token, action, 409);
    assert.equal((await match(d.token)).games.length, 1);
    enable({ ...members, MATCHING_QUEUE: 'paused' });
    await match(a.token, party, 409);
    await match(d.token, join, 409);
    await match(b.token, move(circleId, action.seat, 'play'));
    await match(c.token, { kind: 'leave', circleId: (await match(c.token)).quick?.circleId });
    assert.equal((await match(a.token)).games[0].inbox.seats[0].turn.kind, 'choose');
    tick(7 * day);
    assert.deepEqual((await match(a.token)).games, []);
    assert.equal(
      (await pool.query('SELECT FROM matching_queue WHERE player IS NOT NULL')).rowCount,
      0,
    );
  },
);

test(
  'indexed matching finds four mutually compatible respondents, freezes the deal and rematches only that group',
  pg,
  async (t) => {
    const { pool, match, enable, create } = await fixture(t);
    enable(members);
    const users = await Promise.all(Array.from({ length: 7 }, () => create()));
    const [judge, first, a, b, c, d, late] = users;
    // The first candidate is safe with the judge and A, but blocks a full group.
    const exclude = (blocks: { from: string; to: string }[]) =>
      pool.query("UPDATE matching_pilot SET state=jsonb_set(state,'{blocks}',$1)", [
        JSON.stringify(blocks),
      ]);
    const blocked = [
      { from: first.id, to: b.id },
      { from: c.id, to: first.id },
      { from: first.id, to: d.id },
    ];
    await exclude(blocked);
    for (const u of users.slice(0, -1)) await match(u.token, join);
    const { circleId, inbox } = (await match(judge.token)).games[0];
    const seat = inbox.seats[0].id;
    const deal = (await match(judge.token, move(circleId, seat))).games[0];
    assert.equal(deal.people, 5);
    assert.deepEqual(deal.inbox.seats[0].turn, { kind: 'collect', count: 0, total: 4 });
    await match(late.token, join);
    for (const u of [first, late]) {
      assert.equal((await match(u.token)).games.length, 1);
      await match(u.token, move(circleId, seat, 'play'), 409);
    }
    async function verdict(id: string) {
      for (const u of [a, b, c, d]) {
        const hand = (await match(u.token)).games[1].inbox.seats[0];
        assert.equal(hand.id, id);
        assert.ok(hand.turn.kind === 'answer');
        assert.equal(hand.turn.cards.length, 4);
        await match(u.token, move(circleId, id, 'play'));
      }
      const ballot = (await match(judge.token)).games[0].inbox.seats[0].turn;
      assert.ok(ballot.kind === 'judge');
      assert.equal(ballot.answers.length, 4);
      for (const entry of ballot.answers)
        assert.deepEqual(Object.keys(entry).sort(), ['card', 'id']);
      const action = crown(circleId, id, ballot.answers[0].id);
      const result = (await match(judge.token, action)).games[0];
      await match(judge.token, action, 409);
      assert.ok(result.rematch);
      return { kind: 'rematch', circleId, seat: result.inbox.seats[0].id, index: 0 };
    }
    const repeat = await verdict(seat);
    const next = (await match(judge.token, repeat)).games[0];
    assert.equal(next.people, 5);
    assert.equal((await match(late.token)).games.length, 1);
    const again = await verdict(repeat.seat);
    assert.equal((await pool.query('SELECT FROM activity_events')).rowCount, 12);
    // A new block between two respondents disqualifies the entire rematch.
    await exclude([...blocked, { from: d.id, to: c.id }]);
    assert.equal((await match(judge.token)).games[0].rematch, undefined);
    await match(judge.token, again, 409);
    await exclude(blocked);
    assert.ok((await match(judge.token)).games[0].rematch);
    // A replacement opt-in must not revive the previous ticket or silently shrink the group.
    await match(d.token, { kind: 'leave', circleId: (await match(d.token)).quick?.circleId });
    await match(d.token, join);
    assert.equal((await match(judge.token)).games[0].rematch, undefined);
    await match(judge.token, again, 409);
  },
);

test(
  'quick judges can close at three replies and rematch the exact four when capacity returns',
  pg,
  async (t) => {
    const { create, match, enable } = await fixture(t);
    enable(members);
    const users = await Promise.all(Array.from({ length: 5 }, () => create()));
    const [judge, a, b, c, d] = users;
    for (const u of users) await match(u.token, join);
    const { circleId, inbox } = (await match(judge.token)).games[0];
    const seat = inbox.seats[0].id;
    await match(judge.token, move(circleId, seat));
    const open = { kind: 'move', circleId, move: { kind: 'openBallot', seat } };
    for (const u of [a, b]) await match(u.token, move(circleId, seat, 'play'));
    await match(judge.token, open, 409);
    await match(c.token, move(circleId, seat, 'play'));
    assert.deepEqual((await match(judge.token)).games[0].inbox.seats[0].turn, {
      kind: 'collect',
      count: 3,
      total: 4,
      canJudge: true,
    });
    await match(a.token, open, 409);
    const ballot = (await match(judge.token, open)).games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    assert.equal(ballot.answers.length, 3);
    await match(judge.token, open, 409);
    await match(d.token, move(circleId, seat, 'play'), 409);
    const next = (await match(judge.token, crown(circleId, seat, ballot.answers[0].id))).games[0];
    assert.ok(next.rematch);
    const repeat = { kind: 'rematch', circleId, seat: next.inbox.seats[0].id, index: 1 };

    // D now holds three hands. Never deal a partial rematch or silently add bots.
    for (const user of [a, b, c]) {
      const own = (await match(user.token)).games[0];
      await match(user.token, move(own.circleId, own.inbox.seats[0].id));
    }
    assert.equal((await match(judge.token)).games[0].rematch, undefined);
    await match(judge.token, repeat, 409);
    const hand = (await match(d.token)).games[1];
    await match(d.token, {
      kind: 'move',
      circleId: hand.circleId,
      move: { kind: 'pass', seat: hand.inbox.seats[0].id },
    });
    const rematched = (await match(judge.token, repeat)).games[0];
    assert.equal(rematched.people, 5);
    assert.deepEqual(rematched.bots, []);
  },
);

test(
  'three respondents can play independently while an inactive quick judge times out',
  pg,
  async (t) => {
    const { match, enable, create, tick, pool } = await fixture(t);
    enable(members);
    const users = await Promise.all(Array.from({ length: 4 }, () => create()));
    for (const user of users) await match(user.token, join);
    const [judge, a, b, c] = users;
    const { circleId, inbox } = (await match(judge.token)).games[0];
    const seat = inbox.seats[0].id;
    const deal = await match(judge.token, move(circleId, seat));
    assert.equal(deal.games[0].people, 4);
    for (const user of [a, b]) await match(user.token, move(circleId, seat, 'play'));
    tick(day - 1);
    assert.equal((await match(judge.token)).games[0].inbox.seats[0].turn.kind, 'collect');
    tick(1);
    const ballot = (await match(judge.token)).games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    assert.equal(ballot.answers.length, 2);
    await match(c.token, move(circleId, seat, 'play'), 409);
    tick(2 * day - 1);
    const query = t.mock.method(Client.prototype, 'query');
    assert.equal((await match(a.token)).games[1].inbox.seats[0].turn.kind, 'sent');
    assert.equal(query.mock.callCount(), 1);
    tick(1);
    query.mock.resetCalls();
    assert.equal((await match(a.token)).games.length, 1);
    assert.ok(!JSON.stringify(await query.mock.calls[0].result).includes(circleId));
    const replacement = (await match(judge.token)).games[0].inbox.seats[0];
    assert.notEqual(replacement.id, seat);
    assert.equal(replacement.turn.kind, 'choose');
    assert.equal(replacement.last, undefined);
    await match(judge.token, crown(circleId, seat, ballot.answers[0].id), 409);
    assert.equal((await pool.query('SELECT FROM activity_events')).rowCount, 2);
  },
);

test(
  'a match block revokes invitations in both directions without exposing either profile',
  pg,
  async (t) => {
    const { match, enable, create, request } = await fixture(t);
    enable(members);
    for (const reverse of [false, true]) {
      const pair = [await create(), await create()].sort((a, b) => a.id.localeCompare(b.id));
      const [a, b] = reverse ? pair.reverse() : pair;
      const { code } = await request<{ code: string }>(a.token, 'friends/code', {}, 201);
      await request(b.token, 'friends', { action: 'request', code }, 204);
      await request(a.token, 'friends', { action: 'accept', playerId: b.id }, 204);
      const offers = [];
      for (const [host, peer] of [
        [a, b],
        [b, a],
      ]) {
        const { circleId } = await request<GroupInfo>(
          host.token,
          'groups',
          { title: 'Rematch', friends: [peer.id] },
          201,
        );
        const { contacts } = await request<Contacts>(peer.token, 'friends');
        assert.equal(contacts[0].invitation?.circleId, circleId);
        offers.push({ token: peer.token, offer: circleId });
      }
      const host = await match(a.token, party);
      const guest = await match(b.token, { kind: 'joinParty', code: host.party?.code });
      const { circleId, others } = guest.games[0];
      const result = await match(b.token, { kind: 'block', circleId, member: others[0].member });
      assert.ok(!JSON.stringify(result).includes(a.id));
      for (const { token, offer } of offers) {
        assert.deepEqual(await request(token, 'friends'), { contacts: [] });
        await request(token, 'groups/join', { offer }, 404);
      }
    }
  },
);

test(
  'shared safety, opaque blocks, code quotas and deletion even with rollout off',
  pg,
  async (t) => {
    const { pool, match, enable, create, home, request, tick, erase } = await fixture(t);
    enable(members);
    const a = await create(),
      b = await create(a.invite),
      c = await create(),
      d = await create();
    const host = await match(a.token, party);
    const enter = { kind: 'joinParty', code: host.party?.code };
    assert.ok(enter.code);
    const guest = await match(b.token, enter);
    assert.equal(guest.party?.code, undefined);
    await match(c.token, enter);
    const { circleId, others } = guest.games[0];
    const member = others[0].member;
    const report = { kind: 'report', circleId, member, reason: 'cheating' };
    await match(d.token, report, 409);
    await match(b.token, report);
    await match(b.token, report);
    assert.deepEqual((await pool.query('SELECT kind,reason,evidence FROM safety_reports')).rows, [
      { kind: 'match', reason: 'cheating', evidence: circleId },
    ]);
    const block = { kind: 'block', circleId, member };
    await match(b.token, { ...block, member: crypto.randomUUID() }, 409);
    const blocked = await match(b.token, block);
    assert.equal(blocked.party, undefined);
    assert.equal(blocked.blocked?.length, 1);
    assert.ok(!JSON.stringify(blocked).includes(a.id));
    assert.deepEqual(await request(b.token, 'friends'), { contacts: [] });
    assert.equal((await home(b.token)).games.length, 0);
    await match(b.token, enter, 409);
    const undo = { kind: 'unblock', block: blocked.blocked?.[0] };
    await match(c.token, undo, 409);
    await request(a.token, 'friends', { action: 'block', playerId: b.id }, 204);
    assert.deepEqual(await request(b.token, 'friends'), { contacts: [] });
    await match(b.token, undo);
    await match(b.token, enter, 409);
    await request(a.token, 'friends', { action: 'unblock', playerId: b.id }, 204);
    await match(b.token, enter);
    for (let i = 0; i < 12; i++) await match(d.token, { ...enter, code: '000000000000' }, 409);
    await match(d.token, enter, 429);
    tick(3600000);
    await match(d.token, enter);
    for (const actor of [a, b, c]) await match(actor.token, join);
    const game = (await match(a.token)).games[0];
    await match(a.token, move(game.circleId, game.inbox.seats[0].id));
    enable({});
    await erase(b.token);
    for (const table of [
      'matching_queue',
      'matching_parties',
      'matching_limits',
      'safety_reports',
    ]) {
      assert.equal(
        (await pool.query(`SELECT FROM ${table} t WHERE t::text LIKE $1`, [`%${b.id}%`])).rowCount,
        0,
      );
    }
    enable(members);
    const after = await match(a.token);
    assert.equal(after.games[0].inbox.seats[0].turn.kind, 'choose');
    assert.equal(after.games[1].people, 3);
  },
);

test(
  'a second bucket proceeds independently, party codes bridge buckets, only real deals emit facts',
  pg,
  async (t) => {
    const { pool, match, enable, create } = await fixture(t);
    enable(members);
    const players = await Promise.all(Array.from({ length: 25 }, () => create()));
    for (const player of players) await match(player.token, { ...join, botFill: true });
    const { rows } = await pool.query(
      'SELECT bucket,count(*)::int AS n FROM matching_queue WHERE player IS NOT NULL GROUP BY bucket ORDER BY bucket',
    );
    assert.deepEqual(rows, [
      { bucket: 0, n: 24 },
      { bucket: 1, n: 1 },
    ]);
    const last = players[24].token;
    const tx = await pool.connect();
    try {
      await tx.query('BEGIN');
      await tx.query("SET LOCAL idle_in_transaction_session_timeout='4s'");
      await tx.query('SELECT FROM matching_queue WHERE bucket=0 FOR UPDATE');
      const own = (await match(last)).games[0];
      const { circleId, inbox } = own;
      const { id } = inbox.seats[0];
      const game = (await match(last, move(circleId, id))).games[0];
      assert.equal(game.bots.length, 2);
      const turn = game.inbox.seats[0].turn;
      assert.ok(turn.kind === 'judge');
      await match(last, crown(circleId, id, turn.answers[0].id));
      assert.equal((await pool.query('SELECT FROM activity_events')).rowCount, 0);
      assert.equal((await tx.query('SELECT 1')).rowCount, 1);
    } finally {
      await tx.query('ROLLBACK');
      tx.release();
    }
    const room = (await match(last, party)).party;
    assert.ok(room?.code);
    const { party: joined } = await match(players[0].token, { kind: 'joinParty', code: room.code });
    assert.equal(joined?.circleId, room.circleId);
    const roomId = room.circleId;
    const owner = await match(last);
    const table = owner.games.find((g) => g.circleId === roomId);
    assert.equal(table?.people, 2);
    assert.equal(
      (await pool.query("SELECT state->'quick' AS q FROM matching_pilot")).rows[0].q.length,
      0,
    );
  },
);

test(
  'Worker preserves private bot tables and requires a linked profile for human rollout',
  pg,
  async (t) => {
    const url = process.env.TEST_DATABASE_URL;
    if (!url) throw new Error('Missing disposable database');
    const pool = connect(url, 1);
    t.after(() => pool.end());
    await migrate(pool);
    let dispatch = bundledWorker(t, url, bots);
    async function call<T>(path: string, token: string, body?: unknown, status = 200) {
      const response = await dispatch(
        new Request(`http://localhost/v1/${path}`, {
          method: body ? 'POST' : 'GET',
          headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
          body: JSON.stringify(body),
        }),
      );
      assert.equal(response.status, status);
      return (await response.json()) as T;
    }
    const { token } = await call<Session>('sessions', '', { name: 'Fixture' }, 201);
    await call('matching', token, join, 403);
    const view = await call<MatchingView>('matching', token, { ...start, botCount: 7 });
    assert.equal(view.games[0].bots.length, 7);
    assert.deepEqual(await call('matching', token, start), view);
    const { circleId, inbox } = view.games[0];
    const play = move(circleId, inbox.seats[2].id, 'play');
    await call('matching', token, play);
    await call('matching', token, play, 409);
    assert.equal((await call<MatchingView>('matching', token)).solo?.rounds, 1);
    dispatch = bundledWorker(t, url, members);
    await call('matching', token, undefined, 403);
    await call('matching', token, join, 403);
    const { profile, quickPlayRequiresLink } = await call<HomeFeed>('home', token);
    assert.equal(quickPlayRequiresLink, true);
    const linked = await finish(
      pool,
      {
        player: profile.id,
        bearer: await hash(token),
        provider: 'apple',
        platform: 'ios',
        intent: 'link',
        nonce: 'synthetic',
        sealed: null,
        expires: String(Date.now() + 60000),
      },
      await hash(profile.id),
      Date.now,
      {},
    );
    assert.ok(linked);
    await call('matching', token, join, 401);
    assert.ok(!('quickPlayRequiresLink' in (await call<HomeFeed>('home', linked.token))));
    const lobby = await call<MatchingView>('matching', linked.token);
    assert.equal(lobby.access, 'members');
    assert.equal(lobby.quick, undefined);
    assert.equal(lobby.solo?.circleId, circleId);
    const joined = await call<MatchingView>('matching', linked.token, join);
    assert.equal(joined.quick?.botFill, false);
    assert.deepEqual(await call<MatchingView>('matching', linked.token), joined);
    await call('matching', linked.token, { kind: 'leave', circleId: joined.quick?.circleId });
  },
);

test(
  'review exclusion cancels active hands, denies entry and cascades on deletion',
  pg,
  async (t) => {
    const { pool, match, enable, create, erase } = await fixture(t);
    enable(members);
    const a = await create(),
      b = await create(),
      c = await create();
    const { circleId, inbox } = (await match(a.token, join)).games[0];
    await match(b.token, join);
    await match(c.token, join);
    const deal = await match(a.token, move(circleId, inbox.seats[0].id));
    const member = deal.games[0].others[0].member;
    await match(a.token, { kind: 'report', reason: 'unsafe', circleId, member });
    await pool.query(
      "INSERT INTO matching_exclusions(player) SELECT subject FROM safety_reports WHERE kind='match'",
    );
    await pool.query(
      "INSERT INTO safety_reviews(report,decision) SELECT id,'exclude-match' FROM safety_reports",
    );
    await match(b.token, undefined, 403);
    await match(b.token, party, 403);
    const query = t.mock.method(Client.prototype, 'query');
    const after = await match(a.token);
    // Only the locked read should transfer the affected bucket for cleanup.
    const preview = await query.mock.calls[0].result;
    assert.ok(!JSON.stringify(preview).includes(circleId));
    assert.equal(after.games[0].inbox.seats[0].turn.kind, 'choose');
    assert.notEqual(after.games[0].inbox.seats[0].id, inbox.seats[0].id);
    await erase(b.token);
    assert.equal((await pool.query('SELECT FROM matching_exclusions')).rowCount, 0);
  },
);

test(
  'quick backfill rotates idle players and honors a legacy block without reading another hand',
  pg,
  async (t) => {
    const { pool, match, enable, create } = await fixture(t);
    const users = await Promise.all(Array.from({ length: 10 }, () => create()));
    const [a, b] = users;
    await pool.query("UPDATE matching_pilot SET state=jsonb_set(state,'{blocks}',$1)", [
      JSON.stringify([{ from: b.id, to: a.id }]),
    ]);
    enable(members);
    for (const u of users) await match(u.token, join);
    const post = async () => {
      const game = (await match(a.token)).games[0];
      const seat = game.inbox.seats[0].id;
      await match(a.token, move(game.circleId, seat));
      return { seat, id: game.circleId };
    };
    const { seat, id } = await post();
    assert.equal((await match(b.token)).games.length, 1);
    for (const player of users.slice(2, 6)) await match(player.token, move(id, seat, 'play'));
    const ballot = (await match(a.token)).games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    await match(a.token, crown(id, seat, ballot.answers[0].id));
    const next = await post();
    for (const player of users.slice(1, 6))
      assert.equal((await match(player.token)).games.length, 1);
    for (const player of users.slice(6))
      assert.equal((await match(player.token)).games[1].inbox.seats[0].id, next.seat);
  },
);

test(
  'an overdue quick ballot leases one impartial judge and awards only a single verdict',
  pg,
  async (t) => {
    const { pool, match, enable, create, tick } = await fixture(t);
    enable(members);
    const [owner, a, b, helper, backup] = await Promise.all(
      Array.from({ length: 5 }, () => create()),
    );
    for (const p of [owner, a, b]) await match(p.token, join);
    const { circleId, inbox } = (await match(owner.token)).games[0];
    const seat = inbox.seats[0].id;
    await match(owner.token, move(circleId, seat));
    for (const p of [a, b]) await match(p.token, move(circleId, seat, 'play'));
    for (const p of [helper, backup]) await match(p.token, join);
    const ballot = (await match(owner.token)).games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    const decision = crown(circleId, seat, ballot.answers[0].id);
    tick(15 * 60000 - 1);
    assert.equal((await match(helper.token)).games.length, 1);
    await match(helper.token, decision, 409);
    tick(1);
    enable({ ...members, MATCHING_QUEUE: 'paused' });
    assert.equal((await match(helper.token)).games.length, 1);
    enable(members);
    assert.equal((await match(a.token)).games[1].relief, undefined);
    const privateTable = await match(helper.token, start);
    assert.equal(privateTable.nextQuick, undefined);
    const cover = await match(helper.token);
    assert.equal(cover.nextQuick, circleId);
    const offered = cover.games.find((g) => g.circleId === circleId);
    assert.equal(offered?.relief, 'covering');
    assert.deepEqual(offered?.inbox.seats[0].turn, { ...ballot, closesAt: 100 + 20 * 60000 });
    assert.equal(offered?.inbox.seats[0].last, undefined);
    for (const p of [owner, a, b, helper]) assert.ok(!JSON.stringify(cover).includes(p.id));
    assert.equal((await match(owner.token)).games[0].inbox.seats[0].turn.kind, 'idle');
    assert.equal((await match(backup.token)).games.length, 1);
    await match(owner.token, decision, 409);
    await match(a.token, decision, 409);
    tick(5 * 60000);
    await match(helper.token, decision, 409);
    assert.ok(!(await match(helper.token)).games.some((g) => g.relief));
    const other = await match(backup.token);
    assert.equal(other.games[1].relief, 'covering');
    await match(helper.token, decision, 409);
    await match(backup.token, decision);
    await match(backup.token, decision, 409);
    await match(owner.token, decision, 409);
    const next = (await match(owner.token)).games[0];
    assert.equal(next.inbox.seats[0].turn.kind, 'choose');
    assert.notEqual(next.inbox.seats[0].id, seat);
    assert.ok(next.rematch);
    assert.equal(
      (
        await match(owner.token, {
          kind: 'rematch',
          circleId,
          seat: next.inbox.seats[0].id,
          index: 0,
        })
      ).games[0].people,
      3,
    );
    assert.deepEqual(
      (await pool.query("SELECT player FROM activity_events WHERE kind='judged'")).rows,
      [{ player: backup.id }],
    );
    assert.equal((await pool.query("SELECT FROM activity_events WHERE kind='won'")).rowCount, 1);
  },
);

test('last-table favorites stay private, follow rematches and disappear on exit', pg, async (t) => {
  const { match, enable, create } = await fixture(t);
  enable(members);
  const [judge, a, b, c] = await Promise.all(Array.from({ length: 4 }, () => create()));
  const { circleId, inbox } = (await match(judge.token, join)).games[0];
  const first = (await match(a.token, join)).quick;
  const second = (await match(b.token, join)).quick;
  const outsider = (await match(c.token, join)).quick;
  assert.ok(first && second && outsider);
  async function play(seat: string, repeat: boolean) {
    await match(
      judge.token,
      repeat ? { kind: 'rematch', circleId, seat, index: 0 } : move(circleId, seat),
    );
    for (const p of [a, b, c]) await match(p.token, move(circleId, seat, 'play'));
    const ballot = (await match(judge.token)).games[0].inbox.seats[0].turn;
    assert.ok(ballot.kind === 'judge');
    return match(judge.token, crown(circleId, seat, ballot.answers[0].id));
  }
  const dealt = await play(inbox.seats[0].id, false);
  const membersList = dealt.quick?.rivals;
  assert.equal(membersList?.length, 3);
  assert.ok(membersList);
  const target = membersList[0];
  for (const other of [first, second, outsider])
    assert.ok(!JSON.stringify(dealt).includes(other.circleId));
  const set = { kind: 'favorite', member: target.member, value: true };
  await match(a.token, set, 409);
  assert.equal((await match(judge.token, set)).quick?.rivals?.[0].favorite, true);
  assert.equal((await match(judge.token, set)).quick?.rivals?.[0].favorite, true);
  assert.ok((await match(a.token)).quick?.rivals?.every((r) => !r.favorite));
  const repeat = await play(dealt.games[0].inbox.seats[0].id, true);
  assert.equal(repeat.quick?.rivals?.[0].favorite, true);
  assert.equal(
    repeat.quick?.rivals?.reduce((n, r) => n + r.losses, 0),
    2,
  );
  await match(judge.token, set, 409);
  await match(a.token, { kind: 'leave', circleId: first.circleId });
  assert.equal((await match(judge.token)).quick?.rivals?.length, 2);
  await match(a.token, join);
  assert.equal((await match(judge.token)).quick?.rivals?.length, 2);
});

test('mutual favorites break a load tie without overriding anonymity or blocks', pg, async (t) => {
  const { match, enable, create } = await fixture(t);
  enable(members);
  const [judge, a, b, c, d, newcomer] = await Promise.all(
    Array.from({ length: 6 }, () => create()),
  );
  const { circleId, inbox } = (await match(judge.token, join)).games[0];
  const seat = inbox.seats[0].id;
  for (const p of [a, b, c, d]) await match(p.token, join);
  await match(judge.token, move(circleId, seat));
  for (const p of [a, b, c, d]) await match(p.token, move(circleId, seat, 'play'));
  const table = (await match(judge.token)).games[0];
  const ballot = table.inbox.seats[0].turn;
  assert.ok(ballot.kind === 'judge');
  assert.equal(ballot.answers.length, 4);
  for (const answer of ballot.answers) {
    assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
    assert.ok(table.others.every((peer) => peer.member !== answer.id));
  }
  const verdict = await match(judge.token, crown(circleId, seat, ballot.answers[0].id));
  const rival = verdict.quick?.rivals?.[3];
  const host = (await match(d.token)).quick?.rivals?.[0];
  assert.ok(rival && host);
  const pick = (member: string) => ({ kind: 'favorite', member, value: true });
  await match(judge.token, pick(rival.member));
  await match(d.token, pick(host.member));
  await match(newcomer.token, join);
  const next = verdict.games[0].inbox.seats[0].id;
  const dealt = (await match(judge.token, move(circleId, next))).games[0];
  assert.equal((await match(d.token)).games[1].circleId, circleId);
  assert.equal((await match(c.token)).games.length, 1);
  const blocked = await match(judge.token, {
    kind: 'block',
    circleId,
    member: dealt.others[0].member,
  });
  assert.ok(!blocked.quick?.rivals?.some((r) => r.favorite));
  assert.ok(!(await match(d.token)).quick?.rivals?.some((r) => r.favorite));
  await match(d.token, pick(host.member), 409);
  await match(judge.token, move(circleId, blocked.games[0].inbox.seats[0].id));
  assert.equal((await match(d.token)).games.length, 1);
  assert.equal((await match(c.token)).games[1].circleId, circleId);
});
