import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import type { HomeFeed, Session } from '@fimb/contracts';
import { pilot } from '../apps/api/src/pilot.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const postgres = { skip: !process.env.TEST_DATABASE_URL };
const windowMs = 900_000;
async function fixture(t: TestContext) {
  const pool = await pilotDatabase(t);
  let now = Date.UTC(2026, 6, 1);
  const app = pilot(pool, {}, false, () => now);
  async function call<T>(token: string, path: string, body?: unknown, status = 200) {
    const response = await app.request('/v1/' + path, {
      method: body ? 'POST' : 'GET',
      body: JSON.stringify(body),
      headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
    });
    assert.equal(response.status, status, path);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    return (response.status === 204 ? undefined : await response.json()) as T;
  }
  async function join(name: string, invite?: string) {
    return (await call<Session>('', 'sessions', { name, invite }, 201)).token;
  }
  const home = (token: string) => call<HomeFeed>(token, 'home?limit=8');
  async function visit(token: string, expected?: 'busy' | 'empty') {
    const page = await home(token);
    const busy = page.games.some(({ inbox }) =>
      inbox.seats.some(
        ({ turn }) =>
          turn.kind === 'judge' ||
          turn.kind === 'expired' ||
          turn.kind === 'answer' ||
          (turn.kind === 'collect' && turn.canJudge) ||
          (turn.kind === 'choose' && inbox.seats.length >= 3),
      ),
    );
    assert.equal(busy ? 'busy' : page.nextCursor ? undefined : 'empty', expected);
    await call(token, 'activity/visit', { busy: !busy, player: 'ignored' }, 204);
    const recorded = await pool.query(
      "SELECT kind, player, happened::float8 FROM activity_events WHERE kind IN ('inbox_busy','inbox_empty') AND happened=$1",
      [now],
    );
    assert.deepEqual(
      recorded.rows,
      expected ? [{ kind: 'inbox_' + expected, player: page.profile.id, happened: now }] : [],
    );
    now += windowMs;
  }
  return {
    pool,
    call,
    join,
    home,
    visit,
    clock: () => now,
    at(time: number) {
      now = time;
    },
  };
}

test(
  'visits follow live hands, early judging, timed ballots and session rotation',
  postgres,
  async (t) => {
    const { call, join, home, visit, clock, at } = await fixture(t);
    const host = await join('First');
    const { invite, seats } = (await home(host)).games[0].inbox;
    const seat = seats[0].id;
    await visit(host, 'empty');
    const second = await join('Second', invite);
    const third = await join('Third', invite);
    const fourth = await join('Fourth', invite);
    const away = await join('Away', invite);
    const postedAt = clock();
    const post = { kind: 'post', seat, index: 0 };
    const play = { kind: 'play', seat, index: 0 };
    await call(host, 'moves', post);
    await visit(host, 'empty');
    const late = await join('Late', invite);
    const lateSeat = (await home(late)).games[0].inbox.seats.find((s) => s.mine);
    await call(late, 'moves', { ...post, seat: lateSeat?.id });
    await visit(late, 'empty');
    await call(host, 'moves', { kind: 'pass', seat: lateSeat?.id });
    await call(second, 'moves', play);
    await call(third, 'moves', play);
    await visit(host, 'empty');
    await call(fourth, 'moves', play);
    await visit(host, 'busy');
    const awaySeat = (await home(away)).games[0].inbox.seats.find((s) => s.mine);
    await call(away, 'moves', { ...post, seat: awaySeat?.id });
    await call(away, 'moves', { kind: 'pass', seat: lateSeat?.id });
    await call(host, 'moves', { kind: 'pass', seat: awaySeat?.id });
    await visit(away, 'busy');
    at(postedAt + 86_400_000);
    await visit(away, 'empty');
    await visit(host, 'busy');
    const code = await call<{ code: string }>(host, 'profile/recovery', {}, 201);
    const rotated = await call<Session>('', 'sessions/recover', code, 201);
    await call(host, 'activity/visit', {}, 401);
    await call('invalid', 'activity/visit', {}, 401);
    await call('id1.1.expired', 'activity/visit', {}, 401);
    at(postedAt + 3 * 86_400_000);
    await visit(rotated.token, 'busy');
  },
);

test('an empty first page is ambiguous only when another group follows', postgres, async (t) => {
  const { pool, call, join, home, visit } = await fixture(t);
  const token = await join('Host');
  for (let i = 1; i < 8; i++) await call(token, 'groups', { title: 'Group ' + i }, 201);
  await visit(token, 'empty');
  await call(token, 'groups', { title: 'Last' }, 201);
  const page = await home(token);
  const ninth = await call<HomeFeed>(token, 'home?cursor=' + page.nextCursor);
  await join('One', ninth.games[0].inbox.invite);
  await join('Two', ninth.games[0].inbox.invite);
  await visit(token);
  await join('One', page.games[7].inbox.invite);
  await join('Two', page.games[7].inbox.invite);
  await visit(token, 'busy');

  // Home validates every displayed circle, even after finding a turn.
  const invalidate = (id: string) =>
    pool.query(`UPDATE circles SET state=jsonb_set(state,'{players}','[]') WHERE id=$1`, [id]);
  await invalidate(ninth.games[0].circleId);
  await visit(token, 'busy');
  await invalidate(page.games[0].circleId);
  await call(token, 'activity/visit', {}, 409);
});
