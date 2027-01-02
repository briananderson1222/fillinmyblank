import { createHash } from 'node:crypto';
import { Socket } from 'node:net';
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { Client } from 'pg';
import { api } from '../apps/api/src/http.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { connect } from '../apps/api/src/pool.ts';
import { secret } from '../apps/api/src/social/router.ts';
import { turn } from '../apps/api/src/social/turn.ts';
import { homeDigest } from '@fimb/contracts';
import type { GroupInfo, HomeFeed, Inbox, ProfileRewards } from '@fimb/contracts';
import budget from '../scripts/budgets.json' with { type: 'json' };

const url = process.env.TEST_DATABASE_URL;
test(
  'a late guest appends one seat without transferring the seven posted hands',
  { skip: !url },
  async (t) => {
    if (!url) throw new Error('Test DB required');
    const pool = connect(url, 1);
    t.after(() => pool.end());
    await migrate(pool);
    let queries = 0;
    const store = postgres(pool, () => queries++);
    const host = secret();
    const { invite } = await store.enter({ session: host, guest: { name: 'Host' } }, Date.now);
    const members = [host];
    for (let i = 1; i < 7; i++) {
      const session = secret();
      await store.enter({ session, invite, guest: { name: `Peer ${i}` } }, Date.now);
      members.push(session);
    }
    for (const [i, session] of members.entries()) {
      await store.get(session, (row) =>
        turn(row, { kind: 'post', seat: row.circle.seats[i].id, index: 0 }, Date.now()),
      );
    }
    const before = (await store.get(host)).circle;
    const client = await pool.connect();
    client.release();
    const stream = client.connection.stream;
    assert.ok(stream instanceof Socket);
    const session = secret();
    queries = 0;
    const start = stream.bytesRead + stream.bytesWritten;
    const group = await store.enter({ session, invite, guest: { name: 'Late' } }, Date.now);
    const bytes = stream.bytesRead + stream.bytesWritten - start;
    t.diagnostic(`Eighth guest exchanged ${bytes} PostgreSQL bytes in ${queries} statements`);
    assert.equal(queries, budget.inviteGuestQueries);
    assert.ok(bytes > 0 && bytes <= budget.inviteGuestDatabaseBytes);
    assert.equal(group.owner, false);
    assert.equal(group.invite, '');
    const { player, circle } = await store.get(session);
    assert.deepEqual(circle.players.pop(), { id: player, name: 'Late', stars: 0 });
    const seat = circle.seats.pop();
    assert.equal(seat?.owner, player);
    assert.equal(seat?.prompts.length, 3);
    assert.deepEqual(seat?.entries, []);
    assert.deepEqual(circle, before);
  },
);

test('bound SQL work and payload for an eight-player inbox', { skip: !url }, async (t) => {
  if (!url) throw new Error('Test DB required');
  const pool = connect(url, 2);
  t.after(() => pool.end());
  await migrate(pool);
  let queries = 0;
  const app = api(postgres(pool, () => queries++));
  async function send(path: string, token: string, body?: unknown) {
    const response = await app.request(`/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.ok(response.ok, await response.clone().text());
    return response;
  }
  let invite: string | undefined;
  const players: string[] = [];
  for (let i = 0; i < 8; i++) {
    const { token } = (await (
      await send('sessions', '', { name: `Guest ${i}`, invite })
    ).json()) as { token: string };
    players.push(token);
    if (!invite) invite = ((await (await send('inbox', token)).json()) as Inbox).invite;
  }
  for (const token of players) {
    const view = (await (await send('inbox', token)).json()) as Inbox;
    const own = view.seats.find((s) => s.mine);
    queries = 0;
    await send('moves', token, { kind: 'post', seat: own?.id, index: 0 });
    assert.ok(queries <= budget.moveQueries, 'post query budget');
  }
  // All seven friends get four distinct cards, even at maximum circle size.
  const dealt = new Set<string>();
  for (const token of players.slice(1)) {
    const view = (await (await send('inbox', token)).json()) as Inbox;
    const turn = view.seats[0].turn;
    assert.equal(turn.kind, 'answer');
    if (turn.kind === 'answer') for (const card of turn.cards) dealt.add(card);
  }
  assert.equal(dealt.size, 28);
  const durations: number[] = [];
  let bytes = 0;
  for (let i = 0; i < 50; i++) {
    queries = 0;
    const start = performance.now();
    const response = await send('inbox', players[i % 8]);
    const payload = await response.arrayBuffer();
    durations.push(performance.now() - start);
    assert.equal(queries, budget.inboxQueries);
    bytes = Math.max(bytes, payload.byteLength);
  }
  assert.ok(bytes <= budget.inboxBytes);
  assert.ok(pool.totalCount <= 2);
  assert.equal(pool.waitingCount, 0);
  t.diagnostic(
    `Largest inbox ${bytes} bytes. Local p95 ${durations.sort((a, b) => a - b)[47].toFixed(2)} ms`,
  );
});

// A one-query dashboard can still regress by shipping too much per circle.
// Use the real API to populate all 64 seats and every pending hand.
test('bound dashboard bytes and statements at maximum page size', { skip: !url }, async (t) => {
  if (!url) throw new Error('Test DB required');
  const pool = connect(url, 2);
  t.after(() => pool.end());
  await migrate(pool);
  let queries = 0;
  const now = Date.now();
  const app = api(
    postgres(pool, () => queries++),
    false,
    () => now,
    ['*'],
  );
  async function send<T>(path: string, token: string, body?: unknown): Promise<T> {
    const response = await app.request(`/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
    });
    assert.ok(response.ok, path);
    return (await response.json()) as T;
  }
  const { token } = await send<{ token: string }>('sessions', '', { name: 'Host' });
  const initial = await send<HomeFeed>('home', token);
  const first = initial.games[0];
  await pool.query(
    `INSERT INTO shop_wallet(player_id,avatar,card_back) VALUES ($1,'miso','eclipse')`,
    [initial.profile.id],
  );
  for (let i = 0; i < 8; i++) {
    const { invite, circleId } = i
      ? await send<GroupInfo>('groups', token, { title: `Group ${i}` })
      : { invite: first.inbox.invite, circleId: first.circleId };
    const players = [token];
    for (let j = 1; j < 8; j++) {
      players.push(
        (await send<{ token: string }>('sessions', '', { name: `Guest ${j}`, invite })).token,
      );
    }
    const peer = await send<HomeFeed>('home', players[1]);
    assert.equal(peer.profile.companion, undefined);
    assert.equal(peer.profile.frame, undefined);
    assert.equal(peer.games[0].inbox.seats[0].look, undefined);
    if (!i) {
      const consent = async (allow: boolean) => {
        const response = await app.request(`/v1/groups/${circleId}/style`, {
          method: 'POST',
          headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ allow }),
        });
        assert.equal(response.status, 204);
      };
      await consent(true);
      const visible = await send<HomeFeed>('home', players[1]);
      assert.equal(visible.games[0].inbox.sharingStyle, undefined);
      assert.deepEqual(visible.games[0].inbox.seats[0].look, {
        companion: 'miso',
        frame: 'eclipse',
      });
      assert.equal((await send<Inbox>('inbox', token)).sharingStyle, true);
      await consent(false);
      assert.equal(JSON.stringify(await send<Inbox>('inbox', players[1])).includes('miso'), false);
    }
    const view = await send<Inbox>('inbox', players[1]);
    for (const [index, seat] of view.seats.entries()) {
      await send(`games/${circleId}/moves`, players[index], {
        kind: 'post',
        seat: seat.id,
        index: 0,
      });
    }
  }
  queries = 0;
  const page = await send<HomeFeed>('home?limit=8', token);
  assert.equal(queries, budget.inboxQueries);
  const reference = createHash('sha256')
    .update('support:' + initial.profile.id)
    .digest('hex')
    .slice(0, 16);
  assert.equal(page.supportRef, reference);
  assert.equal(JSON.stringify(page.games).includes(reference), false);
  assert.equal(page.quickPlayRequiresLink, true);
  assert.equal(page.profile.companion, 'miso');
  assert.equal(page.profile.frame, 'eclipse');
  assert.equal(JSON.stringify(page.games).includes('"companion"'), false);
  assert.equal(page.games.length, 8);
  for (const game of page.games)
    assert.equal(game.inbox.seats.filter((s) => s.turn.kind === 'answer').length, 7);
  const bytes = Buffer.byteLength(JSON.stringify(page));
  t.diagnostic(`Eight full groups with 56 pending hands: ${bytes} bytes, ${queries} statement`);
  assert.ok(bytes <= budget.homePageBytes, `Dashboard is ${bytes} bytes`);
  await pool.query(
    `INSERT INTO identities SELECT $1,method,gen_random_uuid()::text
       FROM unnest(ARRAY['apple','google','email']) method`,
    [initial.profile.id],
  );
  await pool.query("UPDATE sessions SET provider='google', verified_until=$2 WHERE player=$1", [
    initial.profile.id,
    now + 300000,
  ]);
  queries = 0;
  const linked = await send<HomeFeed>('home?limit=8', token);
  assert.equal(queries, budget.inboxQueries);
  assert.equal(linked.supportRef, reference);
  assert.deepEqual(linked.games, page.games);
  assert.equal(linked.nextCursor, undefined);
  assert.equal(linked.quickPlayRequiresLink, undefined);
  assert.deepEqual(linked.profile.providers, ['apple', 'email', 'google']);
  const linkedBytes = Buffer.byteLength(JSON.stringify(linked));
  assert.ok(linkedBytes <= budget.homePageBytes);
  for (const [prior, status] of [
    [page, 200],
    [linked, 204],
  ] as const) {
    queries = 0;
    const response = await app.request('/v1/home?limit=8', {
      headers: {
        Authorization: `Bearer ${token}`,
        'X-Home-Digest': await homeDigest(token, undefined, JSON.stringify(prior)),
      },
    });
    assert.equal(queries, budget.inboxQueries);
    assert.equal(response.status, status);
    assert.equal(await response.text(), status === 204 ? '' : JSON.stringify(linked));
  }
  t.diagnostic(`Three sign-ins, same groups: ${linkedBytes} bytes, ${queries} statement`);
  // Count both database replies for this 204, including protocol overhead.
  const visits = pilot(pool, {}, false, () => now);
  const client = await pool.connect();
  client.release();
  const query = t.mock.method(pool, 'query');
  const stream = client.connection.stream;
  assert.ok(stream instanceof Socket);
  for (let i = 0; i < 2; i++) {
    const before = stream.bytesRead;
    query.mock.resetCalls();
    const result = await visits.request('/v1/activity/visit', {
      method: 'POST',
      headers: { authorization: `Bearer ${token}` },
    });
    assert.equal(result.status, 204);
    assert.equal(query.mock.callCount(), budget.visitQueries);
    const received = stream.bytesRead - before;
    assert.ok(
      received > 0 && received <= budget.visitDatabaseBytes,
      `Visit read ${received} bytes`,
    );
    t.diagnostic(`Visit read ${received} bytes in ${query.mock.callCount()} statements`);
  }
  query.mock.restore();
  assert.equal(pool.waitingCount, 0);

  await t.test(
    '56 answers settle in batches of eight with bounded work after the cap',
    async (t) => {
      for (const game of page.games)
        for (const seat of game.inbox.seats)
          if (seat.turn.kind === 'answer')
            await send(`games/${game.circleId}/moves`, token, {
              kind: 'play',
              seat: seat.id,
              index: 0,
            });

      // Count transaction statements on checked-out clients as well as pool queries.
      const sql = t.mock.method(Client.prototype, 'query');
      let capped: ProfileRewards | undefined;
      for (let visit = 1; visit <= 8; visit++) {
        sql.mock.resetCalls();
        const response = await visits.request('/v1/rewards', {
          headers: { authorization: `Bearer ${token}` },
        });
        assert.equal(response.status, 200);
        const profile = (await response.json()) as ProfileRewards;
        assert.equal(profile.xp, Math.min(80 * visit, 200));
        if (visit === 3) capped = profile;
        if (visit > 3) {
          assert.deepEqual(profile, capped);
          assert.equal(sql.mock.callCount(), visit === 8 ? 3 : budget.cappedRewardVisitQueries);
        }
        t.diagnostic(
          `Rewards visit ${visit}: ${profile.xp} XP, ${sql.mock.callCount()} statements`,
        );
      }
      const { rows } = await pool.query(
        `SELECT count(*)::int AS settled, count(r.event_id)::int AS receipts,
       count(*) FILTER (WHERE r.coins <> '[]'::jsonb)::int AS payouts
       FROM activity_outbox q JOIN activity_events e ON e.event_key=q.source
       LEFT JOIN progression_receipts r ON r.event_id=q.source
       WHERE e.player=$1 AND q.channel='event' AND q.due IS NULL AND NOT q.failed`,
        [initial.profile.id],
      );
      assert.deepEqual(rows, [{ settled: 56, receipts: 20, payouts: 1 }]);
    },
  );
});
