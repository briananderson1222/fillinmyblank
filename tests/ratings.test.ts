import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Pool } from 'pg';
import { migrate } from '../apps/api/src/migrate.ts';
import { pilot } from '../apps/api/src/pilot.ts';

const connectionString = process.env.TEST_DATABASE_URL;
test(
  'anonymous feedback validates, caps writes and rotates daily counters atomically',
  { skip: !connectionString },
  async (t) => {
    const pool = new Pool({ connectionString, max: 1 });
    t.after(() => pool.end());
    await migrate(pool);
    let now = Date.parse('2026-12-01T23:59:59Z');
    const app = pilot(pool, {}, false, () => now);
    const sample = { platform: 'ios', topic: 'cards', score: 5 };
    const post = (extra: object = {}, headers: Record<string, string> = {}, suffix = '') =>
      app.request(`/v1/feedback${suffix}`, {
        method: 'POST',
        headers: { 'content-type': 'application/json', ...headers },
        body: JSON.stringify({ ...sample, ...extra }),
      });
    await pool.query(
      'CREATE TEMP TABLE feedback_totals (LIKE public.feedback_totals INCLUDING ALL)',
    );
    for (const bad of [
      { score: 0 },
      { score: 6 },
      { score: 2.5 },
      { score: '2' },
      { topic: 'secret' },
      { name: 'secret' },
      { platform: 'mac' },
    ])
      assert.equal((await post(bad)).status, 400);
    for (const header of ['authorization', 'cookie', 'content-type'])
      assert.equal((await post({}, { [header]: 'bad' })).status, 400);
    assert.equal((await post({}, {}, '?a=b')).status, 400);
    const counts = async () =>
      (await pool.query('SELECT responses FROM feedback_totals ORDER BY day')).rows.map(
        (r) => r.responses,
      );
    assert.deepEqual(await counts(), []);
    const results = await Promise.all(Array.from({ length: 30 }, () => post()));
    assert.ok(
      results.every((r) => r.status === 204 && r.headers.get('cache-control') === 'no-store'),
    );
    assert.equal((await post()).status, 429);
    assert.deepEqual(await counts(), [30]);
    now += 1000;
    assert.equal((await post()).status, 204);
    assert.deepEqual(await counts(), [30, 1]);
    now += 28 * 86400000;
    assert.equal((await post()).status, 204);
    assert.deepEqual(await counts(), [1, 1]);
    now -= 29 * 86400000;
    assert.equal((await post()).status, 503);
    assert.deepEqual(await counts(), [1, 1]);
  },
);
