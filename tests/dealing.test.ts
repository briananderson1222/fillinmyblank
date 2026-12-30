import assert from 'node:assert/strict';
import { test } from 'node:test';
import { selectPacks } from '@fimb/engine';
import { api } from '../apps/api/src/http.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { random } from '../apps/api/src/social/model.ts';
import { pilotDatabase } from './pilot-fixture.ts';
import detour from '../packages/engine/src/packs/detour.json' with { type: 'json' };
import budget from '../scripts/budgets.json' with { type: 'json' };

test(
  'private deals use current group grants and preserve cards past expiry',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    let queries = 0;
    const store = postgres(pool, () => queries++);
    let now = 100;
    const clock = () => now;
    const app = api(store, false, clock);
    const premium = selectPacks(['detour']);
    t.mock.method(random, 'index', (n: number) => {
      if (n === premium.prompts.length) return n - 1 - premium.prompts.indexOf(detour.prompts[0]);
      if (n === premium.answers.length) return n - 1 - premium.answers.indexOf(detour.answers[0]);
      return n - 1;
    });
    const owner = await hash('owner');
    const group = await store.enter({ session: owner, guest: { name: 'Owner' } }, clock);
    const id = (await store.profile(owner)).id;
    await pool.query(
      `INSERT INTO shop_receipt VALUES
 ('test','grant',$1,'detour-pack',200,false),('test','refund',$1,'club',NULL,true),
 ('test','expired',$1,'winter-pass',100,false)`,
      [id],
    );
    const join = async (name: string) =>
      store.enter({ session: await hash(name), guest: { name }, invite: group.invite }, clock);
    await join('Judge');
    await join('Third');
    const data = async () => (await store.get(owner)).circle.seats;
    const seat = (await data())[1];
    assert.equal(seat.prompts[0], detour.prompts[0]);
    const post = (token: string, seat: string, extra = {}) =>
      app.request('/v1/games/' + group.circleId + '/moves', {
        method: 'POST',
        headers: { authorization: 'Bearer ' + token, 'content-type': 'application/json' },
        body: JSON.stringify({ kind: 'post', seat, index: 0, ...extra }),
      });
    assert.equal((await post('Judge', seat.id, { eligible: ['club'] })).status, 400);
    queries = 0;
    const response = await post('Judge', seat.id);
    assert.equal(response.status, 200);
    assert.equal(queries, budget.moveQueries);
    assert.doesNotMatch(await response.text(), /detour-pack|products|eligible|transaction_id/);
    const snapshot = (await data())[1];
    assert.equal(snapshot.entries[0].cards[0], detour.answers[0]);
    now = 200;
    await join('Fourth');
    assert.ok((await data())[3].prompts.every((p) => selectPacks().prompts.includes(p)));
    assert.equal((await post('Third', (await data())[2].id)).status, 200);
    const final = await data();
    assert.ok(
      final[2].entries.every((e) => e.cards.every((card) => selectPacks().answers.includes(card))),
    );
    assert.deepEqual(final[1], snapshot);
  },
);
