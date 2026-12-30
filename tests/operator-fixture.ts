import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { Pool } from 'pg';

// Emulate independently authenticated principals only inside the disposable
// PG17 test cluster. No LOGIN, passwords, global fixed names or persistent grants.
export async function operators(t: TestContext, owner: Pool) {
  const schema = (await owner.query('SELECT current_schema() AS name')).rows[0].name;
  assertTestSchema(schema);
  const groups = ['triage', 'reviewer', 'remedies', 'upgrade', 'retention'] as const;
  const roles = Object.fromEntries(groups.map((group) => [group, `${schema}_${group}`]));
  const pools: Pool[] = [];
  const names = Object.values(roles).join(',');
  const connectionString = process.env.TEST_DATABASE_URL;
  t.after(async () => {
    await Promise.all(pools.map((pool) => pool.end()));
    const admin = new Pool({ connectionString, max: 1 });
    try {
      // pilotDatabase drops its schema before this cleanup.
      await admin.query(`DROP ROLE IF EXISTS ${names}`);
    } finally {
      await admin.end();
    }
  });
  const grants = readFileSync('apps/api/ops/safety-grants.sql', 'utf8').replace(
    /:"(\w+)"/g,
    (_, group) => roles[group],
  );
  await owner.query(`${groups.map((group) => `CREATE ROLE ${roles[group]} NOLOGIN;`).join('\n')}
    GRANT USAGE ON SCHEMA ${schema} TO ${names};
    GRANT ${roles.reviewer} TO ${roles.remedies};
    ${grants}`);
  function login(group: (typeof groups)[number]) {
    const pool = new Pool({
      connectionString,
      max: 2,
      options: `-c search_path=${schema}`,
      onConnect: async (client) => {
        await client.query(`SET SESSION AUTHORIZATION ${roles[group]}`);
      },
    });
    pools.push(pool);
    return pool;
  }
  return {
    roles,
    triage: login('triage'),
    reviewer: login('reviewer'),
    remedies: login('remedies'),
    upgrade: login('upgrade'),
    retention: login('retention'),
  };
}

function assertTestSchema(schema: string) {
  if (!/^pilot_[a-f0-9]{32}$/.test(schema)) throw new Error('Disposable pilot schema required');
}
