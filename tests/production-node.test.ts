import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { randomBytes, randomUUID } from 'node:crypto';
import { once } from 'node:events';
import { test, type TestContext } from 'node:test';
import { createInterface } from 'node:readline';

// Run without tsx, just like the deployed Node image. Bundlers can resolve
// missing extensions and rewrite parameter properties that Node rejects.
async function start(t: TestContext, env: NodeJS.ProcessEnv, args: string[] = []) {
  const child = spawn(process.execPath, [...args, 'apps/api/src/node.ts'], {
    env: { NODE_ENV: 'test', PORT: '0', ...env },
    stdio: ['ignore', 'pipe', 'inherit'],
  });
  t.after(async () => {
    if (child.exitCode !== null || child.signalCode !== null) return;
    const stopped = once(child, 'exit');
    child.kill('SIGTERM');
    await stopped;
  });
  const lines = createInterface({ input: child.stdout });
  for await (const line of lines) {
    const match = /^API listening (\d+) /.exec(line);
    if (match) return `http://127.0.0.1:${match[1]}`;
  }
  assert.fail('Node exited before reporting a listening port');
}

// Neither health nor an unauthenticated billing request needs a database connection.
const DATABASE_URL = 'postgres://127.0.0.1:1/test';

for (const [name, env] of Object.entries({ memory: {}, postgres: { DATABASE_URL } })) {
  test(
    `plain Node starts without loading disabled billing (${name})`,
    { timeout: 20000 },
    async (t) => {
      const origin = await start(t, env, ['--import', './tests/no-billing.fixture.ts']);
      const response = await fetch(`${origin}/health`, { signal: AbortSignal.timeout(5000) });
      assert.equal(response.status, 200);
      assert.deepEqual(await response.json(), { ok: true });
    },
  );
}

test('plain Node mounts sandbox billing before serving requests', { timeout: 20000 }, async (t) => {
  const origin = await start(t, {
    DATABASE_URL,
    BILLING_MODE: 'sandbox',
    BILLING_PLAYERS: randomUUID(),
    BILLING_KEY: randomBytes(32).toString('base64'),
    BILLING_STRIPE: 'sandbox',
    BILLING_STRIPE_ACCOUNT: 'acct_fixture',
    BILLING_STRIPE_APP: 'game.test',
    BILLING_STRIPE_SECRET: 'rk_test_fixture',
    BILLING_STRIPE_WEBHOOK_SECRET: 'whsec_fixture',
    BILLING_STRIPE_PRICE: 'price_fixture',
    BILLING_STRIPE_ORIGIN: 'https://game.test',
  });
  const response = await fetch(`${origin}/v1/billing/stripe`, {
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, 401);
});
