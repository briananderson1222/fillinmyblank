import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomBytes, sign } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { test, type TestContext } from 'node:test';
import { gameProof } from '@fimb/contracts';
import type { Pool } from 'pg';
import { gameServices } from '../apps/api/src/game-services/index.ts';
import { games } from '../apps/api/src/game-services/providers.ts';
import { api } from '../apps/api/src/http.ts';
import type { Transport } from '../apps/api/src/identity/providers.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { connect } from '../apps/api/src/pool.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { bundledWorker, pilotDatabase } from './pilot-fixture.ts';

const play = {
  PLAY_GAMES_APP_ID: '123456',
  PLAY_GAMES_CLIENT_ID: 'synthetic.apps.googleusercontent.com',
  PLAY_GAMES_CLIENT_SECRET: 'synthetic',
};
const android = { provider: 'playGames', code: 'one-use' } as const;

function gameKit() {
  // Ephemeral synthetic signing key. No certificate or key in the repository.
  const cwd = mkdtempSync(join(tmpdir(), 'fimb-proof-'));
  try {
    writeFileSync(
      join(cwd, 'fixture.cnf'),
      '[req]\ndistinguished_name=dn\nx509_extensions=leaf\n[dn]\n[leaf]\nbasicConstraints=critical,CA:FALSE\n',
    );
    const cert = execFileSync(
      'openssl',
      [
        'req',
        '-new',
        '-x509',
        '-newkey',
        'rsa:2048',
        '-nodes',
        '-keyout',
        'fixture.key',
        '-subj',
        '/CN=Synthetic',
        '-outform',
        'DER',
        '-config',
        'fixture.cnf',
      ],
      { cwd, stdio: ['ignore', 'pipe', 'pipe'] },
    );
    const key = readFileSync(join(cwd, 'fixture.key'));
    const settings = {
      GAME_CENTER_BUNDLE_ID: 'com.fillinmyblank.game',
      GAME_CENTER_CERTIFICATES: cert.toString('base64'),
    };
    function proof(
      teamPlayerID = 'T:synthetic',
      timestamp = Date.now(),
      bundle = settings.GAME_CENTER_BUNDLE_ID,
    ) {
      const salt = randomBytes(16);
      const time = Buffer.alloc(8);
      time.writeBigUInt64BE(BigInt(timestamp));
      const signature = sign(
        'sha256',
        Buffer.concat([Buffer.from(teamPlayerID), Buffer.from(bundle), time, salt]),
        key,
      );
      return {
        provider: 'gameCenter',
        teamPlayerID,
        timestamp,
        salt: salt.toString('base64'),
        signature: signature.toString('base64'),
      } as const;
    }
    return { settings, proof };
  } finally {
    rmSync(cwd, { recursive: true, force: true });
  }
}

test('GameKit accepts only fresh signatures for this app and an active provisioned certificate', async () => {
  const { settings, proof } = gameKit();
  const now = Date.now();
  const valid = proof();
  const verifier = games(settings, () => now);
  assert.deepEqual(verifier.enabled(), ['gameCenter']);
  const verified = await verifier.check(valid);
  assert.match(verified.subject, /^[0-9a-f]{64}$/);
  assert.equal((await verifier.check(proof())).subject, verified.subject);
  for (const invalid of [
    proof('T:other', now - 120000),
    proof('T:other', now + 10001),
    proof('T:other', now, 'another.bundle'),
    { ...valid, teamPlayerID: 'T:other' },
    { ...valid, salt: proof().salt },
    { ...valid, signature: proof().signature },
    gameKit().proof(),
  ]) {
    await assert.rejects(verifier.check(invalid), { status: 403 });
  }
  assert.equal(
    gameProof.safeParse({ ...valid, publicKeyURL: 'https://example.invalid' }).success,
    false,
  );
  assert.deepEqual(
    games({ ...settings, GAME_CENTER_CERTIFICATES: 'invalid' }, Date.now).enabled(),
    [],
  );
  assert.deepEqual(games(settings, () => now + 365 * 86400000).enabled(), []);
});

test('Play Games requires a dedicated client, a one-time exchange and Google verification for this application', async () => {
  assert.deepEqual(
    games({ ...play, GOOGLE_CLIENT_ID: play.PLAY_GAMES_CLIENT_ID }, Date.now).enabled(),
    [],
  );
  assert.deepEqual(games({ ...play, PLAY_GAMES_CLIENT_SECRET: '' }, Date.now).enabled(), []);
  assert.equal(gameProof.safeParse({ ...android, playerId: 'injected' }).success, false);
  const calls: string[] = [];
  const transport: Transport = async (url, options) => {
    calls.push(url);
    assert.equal(options.redirect, 'manual');
    if (options.method === 'POST') {
      const form = new URLSearchParams(String(options.body));
      assert.equal(form.get('client_id'), play.PLAY_GAMES_CLIENT_ID);
      assert.equal(form.get('client_secret'), play.PLAY_GAMES_CLIENT_SECRET);
      assert.equal(form.get('code'), android.code);
      return Response.json({ access_token: 'synthetic', player_id: 'ignored' });
    }
    assert.deepEqual(options.headers, { Authorization: 'Bearer synthetic' });
    return Response.json({ player_id: 'verified' });
  };
  const result = await games(play, Date.now, transport).check(android);
  assert.equal(result.subject, await hash(JSON.stringify(['playGames', '123456', 'verified'])));
  assert.deepEqual(calls, [
    'https://oauth2.googleapis.com/token',
    'https://games.googleapis.com/games/v1/applications/123456/verify',
  ]);
  for (const fail of [
    async () => new Response(null, { status: 302 }),
    async () => Response.json({ player_id: 'only' }),
    async () => Response.json({ access_token: 'only' }),
  ])
    await assert.rejects(games(play, Date.now, fail).check(android), { status: 403 });
});

async function seed(pool: Pool, verified = true, practice = false) {
  const id = crypto.randomUUID();
  const token = `id1.${Date.now() + 600000}.${crypto.randomUUID()}`;
  await pool.query("INSERT INTO players(id,name,practice) VALUES ($1,'Fixture',$2)", [
    id,
    practice,
  ]);
  if (verified)
    await pool.query("INSERT INTO identities(player,provider,subject) VALUES ($1,'google',$2)", [
      id,
      await hash(id),
    ]);
  await pool.query('INSERT INTO sessions(player,digest,provider) VALUES ($1,$2,$3)', [
    id,
    await hash(token),
    verified ? 'google' : null,
  ]);
  return { token, id };
}
const db = { skip: !process.env.TEST_DATABASE_URL };
function request(token: string, path = '', proof?: unknown) {
  return new Request(`https://example.invalid/v1/game-services${path}`, {
    method: proof ? 'POST' : 'GET',
    headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(proof),
  });
}
async function setup(t: TestContext) {
  const pool = await pilotDatabase(t);
  const { settings, proof } = gameKit();
  let beforeVerify = async () => {};
  const transport: Transport = async (_url, init) => {
    if (init.method === 'POST') return Response.json({ access_token: 'fixture' });
    await beforeVerify();
    return Response.json({ player_id: 'verified' });
  };
  const app = api(postgres(pool));
  app.route('/v1/game-services', gameServices(pool, { ...settings, ...play }, Date.now, transport));
  return {
    pool,
    proof,
    call: (...args: Parameters<typeof request>) => app.request(request(...args)),
    intercept: (fn: typeof beforeVerify) => {
      beforeVerify = fn;
    },
  };
}

test(
  'linked sessions only, no implicit reassignment, proof consumption survives unlink and deletion',
  db,
  async (t) => {
    const { pool, proof, call } = await setup(t);
    const a = await seed(pool);
    const b = await seed(pool);
    assert.equal((await pilot(pool).request(request(a.token))).status, 404);
    assert.equal((await pilot(pool, play).request('/v1/game-services')).status, 401);
    for (const who of [await seed(pool, false), await seed(pool, true, true)])
      assert.equal((await call(who.token, '/link', android)).status, 403);
    assert.equal((await call(a.token, '/link', { ...android, player_id: 'spoof' })).status, 400);
    assert.equal((await call(a.token, '/link', android)).status, 204);
    const first = proof();
    assert.equal((await call(a.token, '/link', first)).status, 204);
    const state = await call(a.token);
    assert.equal(state.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await state.json(), {
      enabled: ['playGames', 'gameCenter'],
      linked: ['gameCenter', 'playGames'],
    });
    const conflict = proof();
    for (const [token, verb, input] of [
      [a.token, '/link', proof('another')],
      [b.token, '/link', conflict],
      [a.token, '/unlink', proof('another')],
      [a.token, '/unlink', first],
    ] as const)
      assert.equal((await call(token, verb, input)).status, 403);
    const disconnect = proof();
    assert.equal((await call(a.token, '/unlink', disconnect)).status, 204);
    for (const replay of [first, conflict, disconnect])
      assert.equal((await call(b.token, '/link', replay)).status, 403);
    const fresh = proof();
    assert.equal((await call(b.token, '/link', fresh)).status, 204);
    await pool.query('DELETE FROM players WHERE id=$1', [b.id]);
    assert.equal((await call(a.token, '/link', fresh)).status, 403);
    assert.equal((await call(a.token, '/link', proof())).status, 204);
    assert.equal((await call(a.token, '/unlink', android)).status, 204);
    assert.equal((await call(b.token)).status, 401);
    assert.deepEqual(
      (await pool.query('SELECT player,provider FROM identities')).rows.filter(
        (row) => row.player === a.id,
      ),
      [{ player: a.id, provider: 'google' }],
    );
  },
);

test(
  'one owner wins a concurrent link and a rotated bearer loses authority during exchange',
  db,
  async (t) => {
    const { pool, proof, call, intercept } = await setup(t);
    const a = await seed(pool);
    const b = await seed(pool);
    const results = await Promise.all([a, b].map((who) => call(who.token, '/link', proof())));
    assert.deepEqual(results.map((r) => r.status).sort(), [204, 403]);
    intercept(async () => {
      await pool.query('UPDATE sessions SET digest=$1 WHERE player=$2', [
        await hash('rotated'),
        a.id,
      ]);
    });
    assert.equal((await call(a.token, '/link', android)).status, 401);
    assert.equal((await pool.query('SELECT FROM game_identities')).rowCount, 1);
  },
);

test('bundled Worker verifies GameKit offline and stores only a hash', db, async (t) => {
  const url = process.env.TEST_DATABASE_URL;
  assert.ok(url);
  const pool = connect(url);
  t.after(() => pool.end());
  await migrate(pool);
  const { settings, proof } = gameKit();
  const { token, id } = await seed(pool);
  const worker = bundledWorker(t, url, undefined, settings);
  assert.equal((await worker(request(token, '/link', proof(`T:${id}`)))).status, 204);
  assert.match(
    (await pool.query('SELECT subject FROM game_identities WHERE player=$1', [id])).rows[0].subject,
    /^[a-f0-9]{64}$/,
  );
});

test(
  'achievement sync returns only settled ribbons for the freshly verified linked player',
  db,
  async (t) => {
    const { call, pool, proof, intercept } = await setup(t);
    const a = await seed(pool);
    const b = await seed(pool);
    const route = '/achievements';
    assert.equal((await call(a.token, route, android)).status, 403);
    assert.equal((await call(a.token, '/link', android)).status, 204);
    assert.equal((await call(a.token, '/link', proof())).status, 204);
    assert.equal((await call(b.token, route, android)).status, 403);
    assert.equal((await call(a.token, route, { ...android, earned: ['legend'] })).status, 400);
    assert.deepEqual(await (await call(a.token, route, android)).json(), {
      provider: 'playGames',
      playerId: 'verified',
      earned: [],
    });
    const totals = { xp: 500, counts: { answered: 50 } };
    await pool.query('INSERT INTO progression_profiles (player_id,totals) VALUES ($1,$2)', [
      a.id,
      totals,
    ]);
    const fresh = proof();
    const result = await call(a.token, route, fresh);
    assert.equal(result.headers.get('Cache-Control'), 'no-store');
    assert.deepEqual(await result.json(), {
      provider: 'gameCenter',
      playerId: fresh.teamPlayerID,
      earned: ['debut', 'unhinged'],
    });
    assert.equal((await call(a.token, route, fresh)).status, 403);
    assert.equal((await call(a.token, route, proof('wrong'))).status, 403);
    for (let i = 0; i < 2; i++)
      assert.deepEqual(await (await call(a.token, route, android)).json(), {
        provider: 'playGames',
        playerId: 'verified',
        earned: ['debut', 'unhinged'],
      });
    assert.deepEqual(
      (await pool.query('SELECT totals FROM progression_profiles WHERE player_id=$1', [a.id])).rows,
      [{ totals }],
    );
    intercept(async () => {
      await pool.query("DELETE FROM game_identities WHERE provider='playGames' AND player=$1", [
        a.id,
      ]);
    });
    assert.equal((await call(a.token, route, android)).status, 403);
  },
);
