import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { test } from 'node:test';
import { createInterface } from 'node:readline';

// Run without tsx, just like the deployed Node image. Bundlers can resolve
// missing extensions and rewrite parameter properties that Node rejects.
test('plain Node starts the deployed API module graph', { timeout: 20000 }, async (t) => {
  const child = spawn(process.execPath, ['apps/api/src/node.ts'], {
    env: { NODE_ENV: 'test', PORT: '0' },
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
    if (!match) continue;
    const response = await fetch('http://127.0.0.1:' + match[1] + '/health', {
      signal: AbortSignal.timeout(5000),
    });
    assert.equal(response.status, 200);
    assert.deepEqual(await response.json(), { ok: true });
    return;
  }
  assert.fail('Node exited before reporting a listening port');
});
