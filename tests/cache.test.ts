import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInboxCache } from '../apps/game/src/inbox-cache.ts';

test('a clock rollback cannot extend Home freshness or suppress a forced read', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 60_000 });
  let elapsed = 0;
  t.mock.method(performance, 'now', () => elapsed);
  const cache = createInboxCache<number>();
  t.after(() => cache.clear());
  let reads = 0;
  const fetcher = async () => ++reads;
  await cache.read('guest', fetcher);
  t.mock.timers.setTime(50_000);
  assert.equal(cache.isFresh('guest', 1), false);
  assert.equal(await cache.read('guest', fetcher, true), 2);
  t.mock.timers.setTime(40_000);
  assert.equal(await cache.read('guest', fetcher, true), 3);

  // A smaller clock correction can leave the timestamp in the past. A
  // partial merge over an overlapping read must keep both original limits.
  const original = cache.freshness();
  elapsed = 14_999;
  t.mock.timers.tick(5000);
  assert.ok(cache.isFresh('guest', 3));
  await cache.read('guest', fetcher, true);
  cache.patch('guest', 4, original);
  elapsed++;
  assert.equal(cache.isFresh('guest', 4), false);
  assert.equal(await cache.read('guest', fetcher), 5);
});

test('cache hits return the exact snapshot just shown, even after an identical refresh or move', async () => {
  const cache = createInboxCache();
  const fetcher = async () => ({ name: 'A', invite: 'local', seats: [], stars: 0 });
  const first = await cache.read('one', fetcher);
  const refreshed = await cache.read('one', fetcher, true);
  assert.notEqual(refreshed, first);
  assert.equal(await cache.read('one', fetcher), refreshed);
  const moved = { ...refreshed, stars: 1 };
  await cache.accept('one', moved, true);
  assert.equal(await cache.read('one', fetcher), moved);
  cache.clear();
});

test('deduplicate reads, honor manual refresh, consume mutations and isolate guests', async () => {
  const cache = createInboxCache();
  let reads = 0;
  const fetcher = async () => ({ name: 'A', invite: 'local', seats: [], stars: ++reads });
  const read = () => cache.read('one', fetcher);
  await Promise.all([read(), read()]);
  assert.equal((await read()).stars, 1);
  assert.equal((await cache.read('one', fetcher, true)).stars, 2);
  await cache.accept('one', { ...(await read()), stars: 42 });
  assert.equal((await read()).stars, 42);
  assert.equal((await cache.read('two', fetcher)).stars, 3);
  await cache.accept('one', { ...(await fetcher()), stars: 99 });
  assert.equal((await cache.read('two', fetcher)).stars, 3);
  cache.clear();
});
