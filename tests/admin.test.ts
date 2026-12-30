import assert from 'node:assert/strict';
import { createHash, randomBytes, randomUUID } from 'node:crypto';
import { test } from 'node:test';
import { jwtVerify } from 'jose';
import type { AdminTicket } from '@fimb/contracts';
import { adminRouter } from '../apps/api/src/identity/admin.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { hash, secret } from '../apps/api/src/social/router.ts';
import { bundledWorker, pilotDatabase } from './pilot-fixture.ts';

const game = 'https://game.fillinmyblank.com';
const issuer = 'https://api.fillinmyblank.com';
const audience = 'https://admin.fillinmyblank.com';
const path = '/v1/admin/handoff';

test(
  'only configured Node can attest a current linked game session to admin',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const key = randomBytes(32);
    const nonce = randomBytes(32).toString('base64url');
    let now = Date.UTC(2027, 2, 3) + 123;
    const clock = () => now;
    const until = now + 120000;
    const player = randomUUID();
    const token = `id1.${until}.${secret()}`;
    const digest = await hash(token);
    const server = (encoded?: string) => {
      const api = pilot(pool, { IDENTITY_WEB_ORIGIN: game }, false, clock);
      api.route('/', adminRouter(pool, encoded, clock));
      return api;
    };
    const app = server(key.toString('base64url'));
    const request = (bearer = token, origin = game, data: unknown = { nonce }) =>
      new Request(issuer + path, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          ...(origin && { Origin: origin }),
          ...(bearer && { Authorization: `Bearer ${bearer}` }),
        },
        body: JSON.stringify(data),
      });
    for (const encoded of [undefined, '', 'bad', key.toString('base64'), 'x'.repeat(43)]) {
      assert.equal((await server(encoded).request(request())).status, 404);
    }
    const worker = bundledWorker(t, process.env.TEST_DATABASE_URL ?? '');
    assert.equal((await worker(request(''))).status, 404);
    const supplied = request();
    assert.equal((await app.request(new Request(`${supplied.url}?admin=1`, supplied))).status, 400);
    const plain = request();
    plain.headers.set('Content-Type', 'text/plain');
    assert.equal((await app.request(plain)).status, 400);
    for (const origin of ['', 'null', audience, 'https://fillinmyblank.com', `${game}.invalid`])
      assert.equal((await app.request(request(token, origin))).status, 403);
    for (const data of [
      {},
      { nonce: nonce.slice(1) },
      { nonce: `${nonce}=` },
      { nonce, role: 'admin' },
      { nonce, returnUrl: game },
    ])
      assert.equal((await app.request(request(token, game, data))).status, 400);
    for (const bearer of ['', secret(), `id1.invalid.${secret()}`, token])
      assert.equal((await app.request(request(bearer))).status, 401);

    await pool.query("INSERT INTO players(id,name) VALUES ($1,'Sky')", [player]);
    await pool.query('INSERT INTO sessions(player,digest) VALUES ($1,$2)', [player, digest]);
    assert.equal((await app.request(request())).status, 403);
    await pool.query(
      "INSERT INTO identities(player,provider,subject) VALUES ($1,'google','synthetic')",
      [player],
    );
    // A guest token cannot attest a provider just because a link exists.
    assert.equal((await app.request(request())).status, 403);
    await pool.query("UPDATE sessions SET provider='google' WHERE digest=$1", [digest]);
    await pool.query('UPDATE players SET practice=true WHERE id=$1', [player]);
    assert.equal((await app.request(request())).status, 403);
    await pool.query('UPDATE players SET practice=false WHERE id=$1', [player]);

    for (const remaining of [120000, 12789]) {
      now = until - remaining;
      const response = await app.request(request());
      assert.equal(response.status, 200);
      assert.equal(response.headers.get('cache-control'), 'no-store');
      assert.equal(response.headers.get('access-control-allow-origin'), game);
      assert.equal(response.headers.get('set-cookie'), null);
      const data = (await response.json()) as AdminTicket;
      assert.deepEqual(Object.keys(data), ['ticket']);
      const { payload, protectedHeader } = await jwtVerify(data.ticket, key, {
        algorithms: ['HS256'],
        issuer,
        audience,
        currentDate: new Date(now),
      });
      assert.deepEqual(protectedHeader, { alg: 'HS256', typ: 'JWT' });
      const iat = Math.floor(now / 1000);
      assert.deepEqual(payload, {
        iss: issuer,
        aud: audience,
        iat,
        exp: Math.min(iat + 60, Math.floor(until / 1000)),
        sub: player,
        nonce,
        until,
        session: createHash('sha256').update(digest).digest('hex'),
      });
    }
    now = until - 1;
    assert.equal((await app.request(request())).status, 401);
    now = until;
    assert.equal((await app.request(request())).status, 401);
    now -= 30000;
    await pool.query('UPDATE sessions SET digest=$1 WHERE player=$2', [
      await hash(secret()),
      player,
    ]);
    assert.equal((await app.request(request())).status, 401);
  },
);
