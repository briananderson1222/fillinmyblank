import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createInboxCache } from '../apps/game/src/inbox-cache.ts';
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
