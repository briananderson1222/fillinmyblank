import { test } from 'node:test';
import assert from 'node:assert/strict';
import { api } from '../apps/api/src/http.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { connect } from '../apps/api/src/pool.ts';
import type { Inbox } from '@fimb/contracts';
import budget from '../scripts/budgets.json' with { type: 'json' };

const url = process.env.TEST_DATABASE_URL;
test('bound SQL work and payload for an eight-player inbox', { skip: !url }, async (t) => {
  if (!url) throw new Error('Test DB required');
  const pool = connect(url, 2);
  t.after(() => pool.end());
  await migrate(pool);
  let queries = 0;
  const app = api(postgres(pool, () => queries++));
  async function send(path: string, token: string, body?: unknown) {
    const response = await app.request(`/v1/${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    assert.ok(response.ok, await response.clone().text());
    return response;
  }
  let invite: string | undefined;
  const players: string[] = [];
  for (let i = 0; i < 8; i++) {
    const { token } = (await (
      await send('sessions', '', { name: `Guest ${i}`, invite })
    ).json()) as { token: string };
    players.push(token);
    if (!invite) invite = ((await (await send('inbox', token)).json()) as Inbox).invite;
  }
  for (const token of players) {
    const view = (await (await send('inbox', token)).json()) as Inbox;
    const own = view.seats.find((s) => s.mine);
    queries = 0;
    await send('moves', token, { kind: 'post', seat: own?.id, index: 0 });
    assert.ok(queries <= budget.moveQueries, 'post query budget');
  }
  // All seven friends get four distinct cards, even at maximum circle size.
  const dealt = new Set<string>();
  for (const token of players.slice(1)) {
    const view = (await (await send('inbox', token)).json()) as Inbox;
    const turn = view.seats[0].turn;
    assert.equal(turn.kind, 'answer');
    if (turn.kind === 'answer') for (const card of turn.cards) dealt.add(card);
  }
  assert.equal(dealt.size, 28);
  const durations: number[] = [];
  let bytes = 0;
  for (let i = 0; i < 50; i++) {
    queries = 0;
    const start = performance.now();
    const response = await send('inbox', players[i % 8]);
    const payload = await response.arrayBuffer();
    durations.push(performance.now() - start);
    assert.equal(queries, budget.inboxQueries);
    bytes = Math.max(bytes, payload.byteLength);
  }
  assert.ok(bytes <= budget.inboxBytes);
  assert.ok(pool.totalCount <= 2);
  assert.equal(pool.waitingCount, 0);
  t.diagnostic(
    `Largest inbox ${bytes} bytes. Local p95 ${durations.sort((a, b) => a - b)[47].toFixed(2)} ms`,
  );
});
