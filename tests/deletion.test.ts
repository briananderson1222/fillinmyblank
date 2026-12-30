import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { DailyFeed, HomeFeed, Highlight, Inbox, MatchingView, Session } from '@fimb/contracts';
import { pilot, pilotServices } from '../apps/api/src/pilot.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { dispatchEvents } from '../apps/api/src/activity/worker.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const db = { skip: !process.env.TEST_DATABASE_URL };
async function fixture(t: TestContext) {
  const pool = await pilotDatabase(t);
  const clock = () => Date.UTC(2026, 5, 5);
  let app = pilot(pool, {}, false, clock);
  function call(token: string, path: string, body?: unknown, method = body ? 'POST' : 'GET') {
    return app.request(`/v1/${path}`, {
      method,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' },
      body: JSON.stringify(body),
    });
  }
  async function read<T>(token: string, path: string, body?: unknown) {
    const r = await call(token, path, body);
    assert.ok(r.ok, `${path} returned ${r.status}`);
    return (await r.json()) as T;
  }
  async function create(name: string, invite?: string) {
    const { token } = await read<Session>('', 'sessions', { name, invite });
    const {
      profile,
      games: [game],
    } = await read<HomeFeed>(token, 'home');
    const { code } = await read<{ code: string }>(token, 'friends/code', {});
    return { token, id: profile.id, game, code };
  }
  function enable(ids: string[]) {
    app = pilot(
      pool,
      { MATCHING_PLAYERS: ids.join(','), MATCHING_QUEUE: 'available' },
      false,
      clock,
    );
  }
  return {
    clock,
    pool,
    create,
    call,
    read,
    enable,
    erase: (token: string) => call(token, 'profile', { confirm: 'DELETE' }, 'DELETE'),
  };
}

test(
  'deletion races recovery on the current bearer and rolls back failed erasure',
  db,
  async (t) => {
    const { pool, create, erase, read, call, clock } = await fixture(t);
    const { token, id, game } = await create('First');
    const peer = await create('Second', game.inbox.invite);
    const code = await read<{ code: string }>(token, 'profile/recovery', {});
    await pool.query('CREATE TABLE hold (player uuid REFERENCES players)');
    await pool.query('INSERT INTO hold VALUES ($1)', [id]);
    const store = postgres(pool);
    await assert.rejects(store.deleteProfile(await hash(token), false, clock), { code: '23503' });
    assert.equal((await read<Inbox>(token, 'inbox')).invite, game.inbox.invite);
    assert.equal((await read<Inbox>(peer.token, 'inbox')).seats.length, 2);
    await pool.query('DROP TABLE hold');
    const [deleted, recovered] = await Promise.all([
      erase(token),
      call('', 'sessions/recover', code),
    ]);
    assert.equal((await call(token, 'home')).status, 401);
    if (recovered.status === 201) {
      assert.equal(deleted.status, 401);
      const next = (await recovered.json()) as Session;
      assert.equal((await read<HomeFeed>(next.token, 'home')).profile.id, id);
      assert.equal((await erase(next.token)).status, 204);
    } else {
      assert.equal(deleted.status, 204);
      assert.equal(recovered.status, 401);
    }
    assert.equal((await read<Inbox>(peer.token, 'inbox')).seats.length, 1);
  },
);

test(
  'former names, feedback and queued work are erased without changing earned credits or other blocks',
  db,
  async (t) => {
    const { pool, create, erase, read, call, clock, enable } = await fixture(t);
    const judge = await create('Judge');
    const { circleId, inbox } = judge.game;
    const a = await create('Former', inbox.invite);
    const b = await create('Winner', inbox.invite);
    const c = await create('Observer');
    const { shop, rewards, consume } = pilotServices(pool, clock);
    const history = `games/${circleId}/highlights`;
    const play = (token: string, body: unknown) => read<Inbox>(token, 'moves', body);
    async function award(winner: string) {
      const seat = (await read<Inbox>(judge.token, 'inbox')).seats[0].id;
      await play(judge.token, { kind: 'post', seat, index: 0 });
      const first = (await play(a.token, { kind: 'play', seat, index: 0 })).seats[0].turn;
      assert.ok(first.kind === 'sent');
      await play(b.token, { kind: 'play', seat, index: 0 });
      const turn = (await read<Inbox>(judge.token, 'inbox')).seats[0].turn;
      assert.ok(turn.kind === 'judge');
      const chosen = turn.answers.find((row) => (row.card === first.card) === (winner === a.id));
      assert.ok(chosen);
      await play(judge.token, { kind: 'crown', seat, answer: chosen.id });
      return (await read<{ rounds: Highlight[] }>(judge.token, history)).rounds[0];
    }
    const kept = await award(b.id);
    const saved = `${history}/${kept.roundId}`;
    const react = { kind: 'react', reaction: 'hilarious' };
    await read(a.token, saved, { kind: 'favorite', saved: true });
    await read(a.token, saved, { ...react, answer: kept.winner.id });
    await read(judge.token, saved, { ...react, answer: kept.others[0].id });
    await award(a.id);
    await consume(a.id);
    await consume(b.id);
    assert.ok((await rewards.profile(a.id, clock())).xp > 0);
    const peerBefore = await rewards.profile(b.id, clock());
    await shop.award(a.id, 10, 'fixture');
    await shop.shop(a.id, { kind: 'buy', itemId: 'mint', expectedPrice: 5 });
    await pool.query(
      "INSERT INTO shop_receipt VALUES ('sandbox','test',$1,'detour-pack',NULL,false)",
      [a.id],
    );
    const ledger = async () => (await pool.query('SELECT * FROM shop_ledger ORDER BY kind')).rows;
    const entries = await ledger();
    assert.equal(entries.length, 2);
    await read(a.token, 'activity/preferences', {
      revision: 0,
      reminders: true,
      digest: true,
      muted: false,
      timeZone: 'UTC',
      quietStart: 0,
      quietEnd: 8,
    });
    const { today } = await read<DailyFeed>(a.token, 'daily');
    assert.ok(today.turn.kind === 'enter');
    await read(a.token, 'daily/moves', {
      kind: 'enter',
      round: today.id,
      card: today.turn.cards[0].id,
    });
    assert.equal((await call(a.token, `groups/${circleId}`, undefined, 'DELETE')).status, 204);
    assert.equal((await call(a.token, 'profile', { name: 'Renamed' }, 'PATCH')).status, 200);
    assert.equal((await call(c.token, 'friends', { action: 'block', playerId: b.id })).status, 204);
    assert.equal(
      (await call(a.token, 'friends', { action: 'request', code: judge.code })).status,
      204,
    );
    enable([a.id, b.id, judge.id]);
    const match = (token: string, body: unknown) => read<MatchingView>(token, 'matching', body);
    const opt = { kind: 'optIn', botFill: false };
    const quick = (await match(judge.token, opt)).games[0];
    await match(a.token, opt);
    await match(b.token, opt);
    const seat = quick.inbox.seats[0].id;
    await match(judge.token, {
      kind: 'move',
      circleId: quick.circleId,
      move: { kind: 'post', seat, index: 0 },
    });
    const party = (await match(b.token, { kind: 'createParty' })).party;
    assert.ok(party?.code);
    const joined = await match(a.token, { kind: 'joinParty', code: party.code });
    const room = joined.games.find((g) => g.mode === 'party');
    assert.ok(room);
    await match(a.token, {
      kind: 'report',
      member: room.others[0].member,
      circleId: room.circleId,
      reason: 'unsafe',
    });

    // A leased event can outlive the outbox cascade. Its consumer must still
    // find the account under lock before minting XP or issuing wallet credits.
    const jobs = (
      await pool.query(
        'SELECT job_key FROM activity_outbox JOIN activity_events ON event_key=source WHERE player=$1',
        [a.id],
      )
    ).rows;
    assert.ok(jobs.length);
    let status: number | undefined;
    let grants: Awaited<ReturnType<typeof rewards.consume>> | undefined;
    const count = await dispatchEvents(
      pool,
      async (event) => {
        status = (await erase(a.token)).status;
        grants = await rewards.consume(event);
      },
      clock,
      1,
      a.id,
    );
    assert.equal(count, 1);
    // The dispatcher catches consumer errors for retries. Assert outside it.
    assert.equal(status, 204);
    assert.deepEqual(grants, []);
    assert.equal(
      (
        await pool.query('SELECT FROM activity_outbox WHERE job_key=ANY($1)', [
          jobs.map((j) => j.job_key),
        ])
      ).rowCount,
      0,
    );
    for (const table of [
      'players',
      'sessions',
      'memberships',
      'friendships',
      'circles',
      'matching_pilot',
      'daily_entries',
      'daily_rounds',
      'highlights',
      'activity_events',
      'activity_preferences',
      'shop_wallet',
      'progression_profiles',
      'progression_weeks',
      'progression_runs',
      'progression_scores',
      'progression_receipts',
    ]) {
      const rows = (await pool.query(`SELECT * FROM ${table}`)).rows;
      assert.doesNotMatch(JSON.stringify(rows), new RegExp(`${a.id}|Former|Renamed`), table);
    }
    assert.deepEqual(await ledger(), entries);
    assert.equal(
      (await pool.query('SELECT FROM shop_receipt WHERE player_id=$1', [a.id])).rowCount,
      1,
    );
    await assert.rejects(shop.award(a.id, 5, 'late'), { status: 403 });
    assert.deepEqual(await rewards.profile(b.id, clock()), peerBefore);
    assert.equal((await call(b.token, 'friends', { action: 'request', code: c.code })).status, 404);
    const after = await read<Inbox>(judge.token, 'inbox');
    assert.equal(after.seats[0].last?.winner, 'Deleted player');
    const { rounds } = await read<{ rounds: Highlight[] }>(judge.token, history);
    assert.deepEqual(
      rounds.map((r) => r.roundId),
      [kept.roundId],
    );
    assert.deepEqual(rounds[0].others, []);
    assert.deepEqual(rounds[0].winner.counts, {});
    assert.equal(rounds[0].winner.canReact, false);
    assert.equal(
      (await call(judge.token, saved, { ...react, answer: kept.winner.id })).status,
      404,
    );
    const next = await read<MatchingView>(judge.token, 'matching');
    assert.equal(next.games[0].inbox.seats[0].turn.kind, 'choose');
    assert.notEqual(next.games[0].inbox.seats[0].id, seat);
    assert.equal((await read<MatchingView>(b.token, 'matching')).party?.circleId, party.circleId);
  },
);
