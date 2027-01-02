import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { Socket } from 'node:net';
import { Pool } from 'pg';
import { empty, join, startPractice } from '@fimb/engine';
import { api } from '../apps/api/src/http.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { Memory, type Store } from '../apps/api/src/store.ts';
import { type GroupAction, random } from '../apps/api/src/social/model.ts';
import { hash, secret } from '../apps/api/src/social/router.ts';
import { turn } from '../apps/api/src/social/turn.ts';
import { pilotDatabase } from './pilot-fixture.ts';
import budget from '../scripts/budgets.json' with { type: 'json' };

const connectionString = process.env.TEST_DATABASE_URL;
const pg = { skip: !connectionString };

async function membership(store: Store) {
  let now = 1000;
  const clock = () => now;
  const owner = await store.enter({ session: secret(), guest: { name: 'Test' } }, clock);
  const guest = async (name: string, invite: string) =>
    store.enter({ session: secret(), guest: { name }, invite }, clock);
  now = owner.expiresAt ?? 0;
  assert.equal(now, 604801000);
  await assert.rejects(guest('Expired', owner.invite), { status: 404 });
  const token = secret();
  const session = await hash(token);
  const group = await store.enter({ session, guest: { name: 'Owner' } }, clock);
  const results = await Promise.allSettled(
    Array.from({ length: 9 }, (_, i) => guest(`Guest ${i}`, group.invite)),
  );
  assert.equal(results.filter((r) => r.status === 'fulfilled').length, 7);
  for (const r of results)
    if (r.status === 'rejected')
      assert.equal(r.reason.message, 'This group is full (8 players max).');
  const full = await store.get(session);
  assert.equal(full.circle.players.length, 8);
  const code = secret();
  await store.recovery(session, await hash(code));
  const newer = secret();
  await store.recovery(session, await hash(newer));
  await assert.rejects(store.recover(await hash(code), secret()), { status: 401 });
  now = group.expiresAt ?? 0;
  const app = api(store, false, clock);
  const res = await app.request('/v1/inbox', { headers: { Authorization: `Bearer ${token}` } });
  assert.equal(((await res.json()) as { invite: string }).invite, '');
  await assert.rejects(guest('Cannot join', group.invite), { status: 404 });
  const replacement = await store.group(session, group.circleId, 'rotate', clock);
  assert.notEqual(replacement.invite, group.invite);
  assert.equal(replacement.expiresAt, now + 604800000);
  const friend = secret();
  const candidate = secret();
  await store.enter({ session: friend, guest: { name: 'Friend' } }, clock);
  await store.enter({ session: candidate, guest: { name: 'Candidate' } }, clock);
  const codeHash = await hash(secret());
  const expiresAt = now + 604800000;
  await store.friendCode(session, { hash: codeHash, expiresAt });
  await store.friend(friend, { action: 'request', codeHash }, clock);
  await store.friend(
    session,
    { action: 'accept', playerId: (await store.profile(friend)).id },
    clock,
  );
  const game = await store.enter(
    { session, title: 'Rematch', friends: [(await store.profile(friend)).id] },
    clock,
  );
  now = expiresAt;
  await assert.rejects(store.friend(candidate, { action: 'request', codeHash }, clock), {
    status: 404,
  });
  assert.equal((await store.friends(friend, { limit: 4 }, now)).contacts[0].invitation, undefined);
  await assert.rejects(store.enter({ session: friend, offer: game.circleId }, clock), {
    status: 404,
  });
}
test('invite expiry, recovery replacement and concurrent capacity in memory', () =>
  membership(new Memory()));

test('fresh guests and practice each commit in one statement or leave no rows', pg, async (t) => {
  const pool = await pilotDatabase(t);
  let queries = 0;
  const store = postgres(pool, () => queries++);
  const clock = () => 1000;
  const session = await hash(secret());
  const entry = { session, guest: { name: 'Host' }, title: 'Game night' };
  const results = await Promise.allSettled([store.enter(entry, clock), store.enter(entry, clock)]);
  assert.equal(queries, 2);
  const created = results.find((r) => r.status === 'fulfilled');
  assert.ok(created);
  assert.equal(results.find((r) => r.status === 'rejected')?.reason.code, '23505');
  const group = created.value;
  assert.equal(group.owner, true);
  assert.equal(group.title, entry.title);
  assert.equal(group.expiresAt, 604801000);
  assert.ok(group.invite);
  assert.deepEqual(await store.group(session, group.circleId, 'read', clock), group);
  const before = await store.get(session);
  await assert.rejects(
    store.enter({ session, guest: { name: 'Newcomer' }, invite: group.invite }, clock),
    { code: '23505' },
  );
  assert.deepEqual(await store.get(session), before);

  const practice = await hash(secret());
  queries = 0;
  const solo = await store.enter(
    { session: practice, guest: { name: 'Player', practice: true, botCount: 7 } },
    clock,
  );
  assert.equal(queries, 1);
  assert.equal(solo.owner, true);
  assert.equal(solo.invite, '');
  assert.equal(solo.expiresAt, undefined);
  assert.equal((await store.get(practice)).circle.bots?.length, 7);
  // The losing digest must leave neither a spare profile nor an orphaned game.
  const { rows } = await pool.query(`SELECT
    (SELECT count(*)::int FROM circles) AS circles,
    (SELECT count(*)::int FROM players) AS players,
    (SELECT count(*)::int FROM sessions) AS sessions,
    (SELECT count(*)::int FROM memberships) AS memberships`);
  assert.deepEqual(rows, [{ circles: 2, players: 2, sessions: 2, memberships: 2 }]);
});

test('group settings and invite retries keep dealt hands in Postgres', pg, async (t) => {
  const pool = new Pool({ connectionString, max: 1 });
  t.after(() => pool.end());
  await migrate(pool);
  const client = await pool.connect();
  const socket = client.connection.stream;
  client.release();
  assert.ok(socket instanceof Socket);
  const transferred = () => socket.bytesRead + socket.bytesWritten;
  let queries = 0;
  const store = postgres(pool, () => queries++);
  for (const size of [3, 8]) {
    const session = secret();
    const { circleId, invite } = await store.enter({ session, guest: { name: 'Owner' } }, Date.now);
    const members = Array.from({ length: size - 1 }, secret);
    for (const [i, guest] of members.entries())
      await store.enter({ session: guest, guest: { name: `Peer ${i}` }, invite }, Date.now);
    const { seats } = (await store.get(session)).circle;
    for (const [i, player] of [session, ...members].entries())
      await store.get(player, (row) =>
        turn(row, { kind: 'post', seat: seats[i].id, index: 0 }, 100),
      );
    const expected = (await store.get(session)).circle;
    async function request(action: Exclude<GroupAction, 'leave'>, actor = session) {
      queries = 0;
      const start = transferred();
      const result = await store.group(actor, circleId, action, Date.now);
      const bytes = transferred() - start;
      assert.equal(queries, action === 'read' ? 1 : 4);
      const limit = action === 'read' || action === 'rotate' || action === 'revoke' ? 2048 : 3072;
      assert.ok(
        bytes > 0 && bytes <= limit,
        `${size} players, ${action} transferred ${bytes} bytes`,
      );
      return result;
    }
    assert.equal((await request('read')).invite, invite);
    const lost = await request('rotate');
    const retry = await request('rotate');
    assert.notEqual(retry.invite, lost.invite);
    assert.deepEqual(await request('read'), retry);
    const peer = await request('read', members[0]);
    assert.deepEqual(peer, {
      circleId,
      title: 'Friends',
      owner: false,
      invite: '',
      expiresAt: undefined,
    });
    const revoked = await request('revoke');
    assert.equal(revoked.invite, '');
    assert.deepEqual(await request('revoke'), revoked);
    assert.deepEqual((await store.get(session)).circle, expected);
    await request('showStyle', members[0]);
    await request('allowLines', members[1]);
    expected.players[1].shareStyle = true;
    expected.players[2].shareLines = true;
    assert.deepEqual((await store.get(session)).circle, expected);
    await request('hideStyle', members[0]);
    await request('hideLines', members[1]);
    delete expected.players[1].shareStyle;
    expected.players[2].shareLines = false;
    assert.deepEqual((await store.get(session)).circle, expected);
    assert.deepEqual(await request('read'), revoked);
  }
});

test('upgrade from 001 preserves human and practice bearers and legacy invite', pg, async (t) => {
  const schema = `social_${crypto.randomUUID().replaceAll('-', '')}`;
  const admin = new Pool({ connectionString, max: 1 });
  await admin.query(`CREATE SCHEMA ${schema}`);
  const pool = new Pool({ connectionString, max: 1, options: `-c search_path=${schema}` });
  t.after(async () => {
    await pool.end();
    await admin.query(`DROP SCHEMA ${schema} CASCADE`);
    await admin.end();
  });
  const original = readFileSync('apps/api/migrations/001_circles.sql', 'utf8');
  await pool.query(original);
  await pool.query('CREATE TABLE schema_migrations(name text PRIMARY KEY,digest text NOT NULL)');
  await pool.query('INSERT INTO schema_migrations VALUES ($1,$2)', [
    '001_circles.sql',
    createHash('sha256').update(original).digest('hex'),
  ]);
  async function seed(practice: boolean) {
    const state = empty(),
      id = random.id(),
      invite = random.id(),
      session = await hash(secret());
    join(state, id, 'Legacy', random);
    if (practice) startPractice(state, random, 2);
    await pool.query('INSERT INTO circles(invite,state) VALUES ($1,$2)', [invite, state]);
    await pool.query('INSERT INTO sessions(digest,player,invite) VALUES ($1,$2,$3)', [
      session,
      id,
      invite,
    ]);
    return { session, id, invite, state };
  }
  const player = await seed(false),
    solo = await seed(true);
  await migrate(pool);
  await migrate(pool);
  const store = postgres(pool);
  const feed = await store.home(player.session, { limit: 1 }, Date.now);
  assert.equal(feed.profile.id, player.id);
  assert.equal(feed.games[0].inbox.invite, player.invite);
  assert.notEqual(feed.games[0].circleId, player.invite);
  assert.deepEqual((await store.get(player.session)).circle, player.state);
  await store.enter(
    { guest: { name: 'Guest' }, invite: player.invite, session: secret() },
    Date.now,
  );
  assert.deepEqual((await store.get(solo.session)).circle, solo.state);
  await assert.rejects(store.home(solo.session, { limit: 1 }, Date.now), { status: 403 });
  await assert.rejects(
    store.enter({ guest: { name: 'Guest' }, invite: solo.invite, session: secret() }, Date.now),
    { status: 404 },
  );
});

test('Postgres capacity, query budgets and atomic game event handoff', pg, async (t) => {
  const pool = new Pool({ connectionString, max: 3 });
  t.after(() => pool.end());
  await migrate(pool);
  let queries = 0;
  const store = postgres(pool, () => queries++);
  await membership(store);
  const session = secret();
  const group = await store.enter({ session, guest: { name: 'Teacher' } }, Date.now);
  for (const name of ['One', 'Two'])
    await store.enter({ session: secret(), guest: { name }, invite: group.invite }, Date.now);
  for (let i = 0; i < 8; i++) await store.enter({ session, title: `Group ${i}` }, Date.now);
  queries = 0;
  const home = await store.home(session, { limit: 8 }, Date.now);
  assert.equal(home.games.length, 8);
  assert.ok(home.nextCursor);
  assert.equal(queries, budget.inboxQueries);
  const seat = (await store.get(session)).circle.seats[0].id;
  const edit = (row: Parameters<typeof turn>[0]) =>
    turn(row, { kind: 'post', seat, index: 0 }, 100);
  const failing = postgres(pool, undefined, async (tx, facts) => {
    assert.equal(facts.length, 2);
    assert.ok(
      facts.every(
        (f) => f.kind === 'turn_ready' && f.circleId === group.circleId && f.occurredAt === 100,
      ),
    );
    const [locked] = (
      await tx.query("SELECT state->'seats'->0->>'prompt' AS prompt FROM circles WHERE id=$1", [
        group.circleId,
      ])
    ).rows;
    assert.ok(locked.prompt);
    throw new Error('Outbox unavailable');
  });
  await assert.rejects(failing.get(session, edit, group.circleId), /Outbox unavailable/);
  assert.equal((await store.get(session)).circle.seats[0].prompt, undefined);
  queries = 0;
  const posted = await store.get(session, edit, group.circleId);
  assert.equal(queries, budget.moveQueries);
  t.diagnostic(
    `Eight games ${Buffer.byteLength(JSON.stringify(home))} bytes, one SELECT, ${queries} statements for scoped post`,
  );
  const [rotated] = await Promise.all([
    store.group(session, group.circleId, 'rotate', Date.now),
    store.group(session, group.circleId, 'showStyle', Date.now),
    store.group(session, group.circleId, 'allowLines', Date.now),
  ]);
  const saved = await store.get(session);
  assert.equal(saved.invite, rotated.invite);
  assert.equal(saved.expires, rotated.expiresAt);
  posted.circle.players[0].shareStyle = true;
  posted.circle.players[0].shareLines = true;
  assert.deepEqual(saved.circle, posted.circle);
});
