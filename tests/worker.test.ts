import assert from 'node:assert/strict';
import { test } from 'node:test';
import { pilot } from '../apps/api/src/pilot.ts';
import { connect } from '../apps/api/src/pool.ts';
import worker from '../apps/api/src/worker.ts';

const HYPERDRIVE = { connectionString: 'postgres://localhost/unused' };
const game = 'https://game.fillinmyblank.com';
const custom = 'https://preview.example.org';
const api = 'https://api.example.org';

test('Worker preflight skips pilot setup and follows the same CORS policy', async (t) => {
  const pool = connect(HYPERDRIVE.connectionString, 1);
  t.after(() => pool.end());
  for (const IDENTITY_WEB_ORIGIN of [undefined, custom, 'http://invalid.example.org']) {
    const app = pilot(pool, { IDENTITY_WEB_ORIGIN });
    for (const origin of [game, custom, 'https://other.example.org']) {
      const request = new Request(`${api}/v1/home`, {
        method: 'OPTIONS',
        headers: {
          origin,
          'access-control-request-method': 'GET',
          'access-control-request-headers': 'authorization',
        },
      });
      const response = await worker.fetch(request, {
        HYPERDRIVE,
        IDENTITY_WEB_ORIGIN,
        get MATCHING_PLAYERS(): string {
          throw new Error('Preflight initialized matching');
        },
      });
      assert.equal(response.status, 204);
      assert.equal(response.headers.get('X-Home-Unchanged'), null);
      assert.equal(
        response.headers.get('access-control-allow-headers'),
        'authorization,x-home-digest',
      );
      assert.deepEqual([...response.headers], [...(await app.fetch(request)).headers]);
    }
  }
});

test('concurrent Worker requests isolate providers, matching routes and authorization', async () => {
  const configured = {
    HYPERDRIVE,
    IDENTITY_WEB_ORIGIN: custom,
    IDENTITY_API_ORIGIN: api,
    GOOGLE_CLIENT_ID: 'test.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'fixture',
    MATCHING_PLAYERS: 'guests',
    MATCHING_QUEUE: 'bots',
  };
  await Promise.all(
    [configured, { HYPERDRIVE }, configured, { HYPERDRIVE }].map(async (env) => {
      const active = env === configured;
      const get = (path: string, authorization = '') =>
        worker.fetch(new Request(api + path, { headers: { origin: custom, authorization } }), env);
      const identity = await get('/v1/identity');
      assert.deepEqual(await identity.json(), { providers: active ? ['google'] : [] });
      assert.equal(identity.headers.get('access-control-allow-origin'), active ? custom : null);
      assert.equal((await get('/v1/matching')).status, active ? 401 : 404);
      const expired = await get('/v1/identity', 'Bearer id1.1.expired');
      assert.equal(expired.status, 401);
      assert.equal(expired.headers.get('cache-control'), 'no-store');
      assert.equal(expired.headers.get('access-control-max-age'), null);
    }),
  );
});
