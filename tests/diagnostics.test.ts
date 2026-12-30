import assert from 'node:assert/strict';
import { test } from 'node:test';
import { Hono } from 'hono';
import { diagnostics } from '../apps/api/src/diagnostics.ts';

test('client diagnostics accept a closed vocabulary without player credentials or exception text', async () => {
  const lines: string[] = [];
  const app = new Hono();
  let now = 0;
  diagnostics(
    app,
    () => now,
    (s) => lines.push(s),
  );
  const sample = { kind: 'render', platform: 'android', build: 5 };
  const post = (extra: object = {}, headers: Record<string, string> = {}, suffix = '') =>
    app.request(`/v1/diagnostics${suffix}`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...headers },
      body: JSON.stringify({ ...sample, ...extra }),
    });
  for (const extra of [
    { stack: 'private' },
    { token: 'private' },
    { kind: 'private' },
    { build: -1 },
    { build: 1.4 },
    { platform: 'other' },
  ])
    assert.equal((await post(extra)).status, 400);
  assert.equal((await post({}, { authorization: 'Bearer private' })).status, 400);
  assert.equal((await post({}, { cookie: 'session=private' })).status, 400);
  assert.equal((await post({}, {}, '?name=private')).status, 400);
  assert.deepEqual(lines, []);
  for (let i = 0; i < 60; i++) assert.equal((await post()).status, 204);
  assert.equal((await post()).status, 429);
  assert.equal(lines.length, 60);
  assert.deepEqual(JSON.parse(lines[0]), { metric: 'client_health', ...sample });
  now += 60000;
  assert.equal((await post()).status, 204);
});

test('operator report only counts validated categories', async () => {
  const { execFileSync } = await import('node:child_process');
  const sample = { metric: 'client_health', platform: 'ios', build: 5, kind: 'render' };
  const input = [
    'noise',
    null,
    sample,
    { ...sample, name: 'secret' },
    sample,
    { ...sample, metric: 'other' },
  ]
    .map((x) => JSON.stringify(x))
    .join('\n');
  const output = execFileSync(process.execPath, ['apps/api/src/report.ts', 'health'], {
    input,
    encoding: 'utf8',
  });
  assert.deepEqual(JSON.parse(output), { 'ios/5/render': 2 });
});
