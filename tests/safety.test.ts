import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { GroupInfo, HomeFeed, Inbox, Session } from '@fimb/contracts';
import { safeLabel } from '@fimb/engine';
import { api } from '../apps/api/src/http.ts';
import { Memory } from '../apps/api/src/store.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { operators } from './operator-fixture.ts';
import { review } from '../apps/api/src/safety/review.ts';
import { connect } from '../apps/api/src/pool.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { bundledWorker, pilotDatabase, type Dispatch } from './pilot-fixture.ts';

function client(send: Dispatch) {
  async function call(
    path: string,
    token = '',
    body?: unknown,
    status = body ? 204 : 200,
    method = body ? 'POST' : 'GET',
  ) {
    const res = await send(
      new Request(`http://localhost/v1/${path}`, {
        method,
        headers: { authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: body ? JSON.stringify(body) : undefined,
      }),
    );
    assert.equal(res.headers.get('cache-control'), 'no-store');
    assert.equal(res.status, status, `${path} ${res.status}`);
    if (status === 204) assert.equal(await res.text(), '');
    return res;
  }
  async function read<T>(path: string, token = '', body?: unknown, status = body ? 201 : 200) {
    return (await (await call(path, token, body, status)).json()) as T;
  }
  const home = (token: string) => read<HomeFeed>('home', token);
  async function create(name: string, invite?: string, title?: string) {
    const { token } = await read<Session>('sessions', '', { name, invite, title });
    const {
      profile,
      games: [game],
    } = await home(token);
    const own = game.inbox.seats.find((s) => s.mine);
    assert.ok(own);
    const { code } = await read<{ code: string }>('friends/code', token, {});
    return { token, id: profile.id, seat: own.id, game, code };
  }
  return { call, read, home, create };
}

test('comparison folds accents, confusables, separators and repeated letters without censoring ordinary names', () => {
  for (const value of [
    'F.ü.c.k',
    'sh1t',
    'bіtch',
    'k i l l yourself',
    'whiiiite power',
    'FIMB Admin',
    '...',
    '\u034fX',
    'ＳＵＰＰＯＲＴ',
  ])
    assert.equal(safeLabel(value), false, value);
  for (const value of [
    'Scunthorpe',
    'Sonia',
    'Éloïse',
    'Nigerian friends',
    '松本',
    'O’Neil',
    'Classics',
    'Dickens',
  ])
    assert.equal(safeLabel(value), true, value);
});

async function journey(send: Dispatch) {
  const { call, read, create, home } = client(send);
  for (const body of [{ name: 'F.u.c.k' }, { name: 'Bee', title: 'KILL YOURSELF' }])
    await call('sessions', '', body, 400);
  const a = await create('Ash', undefined, 'Night owls');
  const {
    circleId,
    inbox: { invite },
  } = a.game;
  const b = await create('Bee', invite);
  const c = await create('Cee', invite);
  const d = await create('Dee');
  const solo = await read<Session>('sessions', '', { name: 'Test', practice: true });
  const path = `groups/${circleId}/safety`;
  const report = { action: 'report', seat: b.seat, reason: 'harassment' };
  await call('profile', b.token, { name: 'sh1t' }, 400, 'PATCH');
  await call('groups', a.token, { title: 'b i t c h' }, 400);
  await call('groups/join', d.token, { invite, name: 'fück' }, 400);
  await call(path, '', report, 401);
  await call(path, solo.token, report, 403);
  await call(path, d.token, report, 404);
  await call(path, b.token, report, 404);
  await call(path, a.token, { ...report, text: 'no narrative' }, 400);
  await call(path, a.token, { ...report, reason: 'other' }, 400);
  await call(path, a.token, { ...report, seat: d.seat }, 404);
  await call(path, b.token, { action: 'reportTitle' });
  await call(path, a.token, { action: 'reportTitle' }, 404);
  const remove = { action: 'remove', seat: b.seat };
  await call(path, c.token, remove, 403);
  await call(path, b.token, remove, 404);
  await call('moves', a.token, { kind: 'post', index: 0, seat: a.seat }, 200);
  const play = { kind: 'play', index: 0, seat: a.seat };
  const turn = (await read<Inbox>('moves', b.token, play, 200)).seats[0].turn;
  assert.ok(turn.kind === 'sent');
  await call('moves', c.token, play, 200);
  const ballot = (await read<Inbox>('inbox', a.token)).seats[0].turn;
  assert.ok(ballot.kind === 'judge');
  const winner = ballot.answers.find((x) => x.card === turn.card);
  assert.ok(winner);
  await call(path, a.token, { ...report, seat: winner.id }, 404);
  await call(path, a.token, report);
  await call(path, a.token, report);
  await call('groups/join', d.token, { invite }, 201);
  await call(path, a.token, remove);
  await call(path, a.token, remove, 404);
  await call(`games/${circleId}/moves`, b.token, play, 404);
  await call(`groups/${circleId}`, b.token, undefined, 404);
  await call('inbox', b.token, undefined, 404);
  assert.deepEqual((await home(b.token)).games, []);
  await call('sessions', '', { name: 'Extra', invite }, 404);
  const after = await home(a.token);
  assert.doesNotMatch(
    JSON.stringify(after),
    /Bee|harassment|reporter|subject|evidence|lastWinner|departed/,
  );
  assert.deepEqual(after.games[0].inbox.seats[0].turn, ballot);
  const crown = { kind: 'crown', seat: a.seat, answer: winner.id };
  const result = await read<Inbox>('moves', a.token, crown, 200);
  assert.equal(result.seats[0].last?.winner, 'Removed player');
  await call('moves', a.token, crown, 409);
  await call(path, c.token, { action: 'block', seat: a.seat }, 404);
  const next = await read<GroupInfo>(`groups/${circleId}/invite`, a.token, {}, 200);
  await call('groups/join', b.token, { invite: next.invite }, 404);
  assert.equal(
    (await home(d.token)).games.find((g) => g.circleId === circleId)?.inbox.seats[0].last,
    undefined,
  );

  const second = await read<GroupInfo>('groups', c.token, { title: 'Other' });
  await call('groups/join', a.token, { invite: second.invite }, 201);
  await call(path, a.token, { action: 'block', seat: c.seat });
  assert.deepEqual(
    (await home(a.token)).games.map((g) => g.circleId),
    [circleId],
  );
  assert.deepEqual(
    (await home(c.token)).games.map((g) => g.circleId),
    [second.circleId],
  );
  assert.equal((await read<Inbox>('inbox', c.token)).invite, second.invite);
  await call('groups/join', a.token, { invite: second.invite }, 404);
  await call('friends', c.token, { action: 'request', code: a.code }, 404);
  await call('friends', d.token, { action: 'block', playerId: a.id });
  assert.deepEqual(
    (await home(d.token)).games.map((g) => g.circleId),
    [d.game.circleId],
  );
  assert.equal((await home(a.token)).games[0].inbox.seats.length, 1);
}

test('group moderation on the memory API', () => {
  const app = api(new Memory());
  return journey(async (req) => app.request(req));
});
const connectionString = process.env.TEST_DATABASE_URL;
const pg = { skip: !connectionString };
test('group moderation on PostgreSQL and bundled workerd', pg, async (t) => {
  if (!connectionString) throw new Error('Test DB required');
  const pool = connect(connectionString, 2);
  t.after(() => pool.end());
  await migrate(pool);
  const app = api(postgres(pool));
  await journey(async (req) => app.request(req));
  await journey(bundledWorker(t, connectionString));
});

test(
  'reports require visible contacts, throttle across retries, redact the queue and erase on either side',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const ops = await operators(t, pool);
    let now = Date.now() - 7200000;
    const app = api(postgres(pool), false, () => now);
    const { call, create, home } = client(async (req) => app.request(req));
    const a = await create('Ash', undefined, 'Hidden title');
    const b = await create('Bee', a.game.inbox.invite);
    const path = `groups/${a.game.circleId}/safety`;
    const report = { playerId: b.id, reason: 'spam' };
    await call('friends/report', a.token, report, 404);
    await call('friends', b.token, { action: 'request', code: a.code });
    await Promise.all(Array.from({ length: 9 }, () => call('friends/report', a.token, report)));
    await call('friends/report', a.token, report, 429);
    now += 3600000;
    await call(path, a.token, { action: 'report', seat: b.seat, reason: 'unsafe' });
    await call(path, b.token, { action: 'reportTitle' });
    const cases = await review(ops.triage, ['list']);
    assert.ok(Array.isArray(cases));
    assert.equal(cases.length, 3);
    assert.doesNotMatch(
      JSON.stringify(cases),
      new RegExp([a.id, b.id, 'Ash', 'Bee', 'Hidden title', a.game.inbox.invite].join('|')),
    );
    const profile = cases.find((r) => r.kind === 'profile').id;
    const member = cases.find((r) => r.kind === 'member').id;
    const title = cases.find((r) => r.kind === 'title').id;
    assert.deepEqual(await review(ops.reviewer, ['show', profile]), [
      { ...cases[0], evidence: 'Bee', reporters: 1, remedies: 0 },
    ]);
    await assert.rejects(review(ops.remedies, ['reset-title', member, '--apply']));
    await assert.rejects(review(ops.remedies, ['remove', crypto.randomUUID(), '--apply']));
    await review(ops.remedies, ['reset-title', title, '--apply']);
    assert.equal((await home(a.token)).games[0].title, 'Friends');
    assert.equal((await home(a.token)).games[0].inbox.invite, '');
    await review(ops.remedies, ['reset-profile', profile, '--apply']);
    assert.equal((await home(b.token)).profile.name, 'Player');
    const decisions = await Promise.allSettled([
      review(ops.remedies, ['remove', member, '--apply']),
      review(ops.remedies, ['remove', member, '--apply']),
    ]);
    assert.equal(decisions.filter((x) => x.status === 'fulfilled').length, 1);
    assert.deepEqual((await home(b.token)).games, []);
    assert.deepEqual(await review(ops.triage, ['list']), []);
    assert.equal((await pool.query('SELECT FROM safety_removals')).rowCount, 1);
    await call('profile', b.token, { confirm: 'DELETE' }, 204, 'DELETE');
    for (const table of ['safety_reports', 'safety_removals'])
      assert.equal((await pool.query(`SELECT FROM ${table}`)).rowCount, 0);
    assert.equal(
      (await pool.query('SELECT FROM safety_limits WHERE player=$1', [b.id])).rowCount,
      0,
    );
    assert.equal(
      (
        await pool.query('SELECT FROM safety_reviews WHERE reviewer=$1 AND report IS NULL', [
          ops.roles.remedies,
        ])
      ).rowCount,
      3,
    );
    assert.doesNotMatch(
      JSON.stringify((await pool.query('SELECT * FROM safety_reviews')).rows),
      new RegExp([a.id, b.id, 'Ash', 'Bee', 'Hidden title'].join('|')),
    );
  },
);

test(
  'upgraded blocks separate existing groups and simultaneous blocks cannot race a join',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const ops = await operators(t, pool);
    const app = api(postgres(pool));
    const { create, call, home } = client(async (req) => app.request(req));
    const a = await create('A');
    const b = await create('B', a.game.inbox.invite);
    const c = await create('C');
    await pool.query(
      "INSERT INTO friendships(low_id,high_id,actor,status) VALUES(least($1::uuid,$2::uuid),greatest($1::uuid,$2::uuid),$1,'blocked')",
      [a.id, b.id],
    );
    assert.deepEqual(await review(ops.upgrade, ['reconcile', '--apply']), { pairs: 1 });
    assert.deepEqual(await review(ops.upgrade, ['reconcile', '--apply']), { pairs: 0 });
    assert.deepEqual((await home(b.token)).games, []);
    assert.equal((await home(a.token)).games[0].inbox.invite, '');
    const join = app.request('/v1/groups/join', {
      method: 'POST',
      headers: { authorization: `Bearer ${b.token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify({ invite: c.game.inbox.invite }),
    });
    const [response] = await Promise.all([
      join,
      call('friends', b.token, { action: 'block', playerId: c.id }),
      call('friends', c.token, { action: 'block', playerId: b.id }),
    ]);
    assert.ok([201, 404].includes(response.status));
    assert.deepEqual((await home(b.token)).games, []);
    assert.equal((await home(c.token)).games[0].inbox.seats.length, 1);
    await call('friends', b.token, { action: 'unblock', playerId: c.id });
    await call('friends', b.token, { action: 'request', code: c.code }, 404);
  },
);

test(
  'an inherited title still reports its author, and stale profile evidence cannot reset a new name',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const ops = await operators(t, pool);
    const app = api(postgres(pool));
    const { create, call, home } = client(async (req) => app.request(req));
    const a = await create('A', undefined, 'Legacy');
    const b = await create('B', a.game.inbox.invite);
    const path = `groups/${a.game.circleId}`;
    assert.equal(a.game.canReportTitle, undefined);
    await call(path, a.token, undefined, 204, 'DELETE');
    assert.equal((await home(b.token)).games[0].canReportTitle, true);
    await call(`${path}/safety`, b.token, { action: 'reportTitle' });
    await call('friends', a.token, { action: 'request', code: b.code });
    await call('friends/report', b.token, { playerId: a.id, reason: 'name' });
    await call('profile', a.token, { name: 'New' }, 200, 'PATCH');
    const cases = await review(ops.triage, ['list']);
    assert.ok(Array.isArray(cases));
    const profile = cases.find((r) => r.kind === 'profile').id;
    await assert.rejects(review(ops.remedies, ['reset-profile', profile, '--apply']));
    assert.equal((await home(a.token)).profile.name, 'New');
    await review(ops.remedies, ['dismiss', profile, '--apply']);
    await assert.rejects(review(ops.remedies, ['dismiss', profile, '--apply']));
    await pool.query('UPDATE safety_reports SET filed=1000');
    assert.deepEqual(await review(ops.retention, ['prune', '--apply']), {
      deleted: 2,
      unresolved: 1,
    });
    assert.deepEqual(await review(ops.retention, ['prune', '--apply']), {
      deleted: 0,
      unresolved: 0,
    });
    assert.equal((await pool.query('SELECT FROM safety_reviews WHERE report IS NULL')).rowCount, 1);
  },
);
