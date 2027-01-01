import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { test } from 'node:test';
import type { Pool } from 'pg';
import { gate, lifetime } from '../apps/api/src/safety/gate.ts';
import { operatorPool } from '../apps/api/src/safety/operator.ts';
import { review } from '../apps/api/src/safety/review.ts';
import { operators } from './operator-fixture.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const pg = { skip: !process.env.TEST_DATABASE_URL };
const hour = 3600000;
const checks = {
  checkedAt: Date.now(),
  overdueAppeals: 0,
  failedRevocations: 0,
  failedDeletions: 0,
  lostCases: 0,
};

test('operator stays offline without explicit opt-in and never prints database or argument errors', () => {
  const sample = 'postgres://private@127.0.0.1:1/example';
  for (const env of [
    { DATABASE_URL: sample },
    { SAFETY_DATABASE_URL: sample },
    { SAFETY_OPERATIONS: 'enabled', SAFETY_DATABASE_URL: 'private' },
    { SAFETY_OPERATIONS: 'enabled', SAFETY_DATABASE_URL: sample },
  ]) {
    if (env.SAFETY_DATABASE_URL !== sample || !env.SAFETY_OPERATIONS) {
      assert.throws(() => operatorPool(env));
    }
    const child = spawnSync(
      process.execPath,
      ['apps/api/src/safety/review.ts', 'list', 'private'],
      {
        env,
        encoding: 'utf8',
      },
    );
    assert.equal(child.status, 1);
    assert.equal(child.stdout, '');
    assert.equal(
      child.stderr,
      'Review failed. Check private configuration, grants, syntax and case status.\n',
    );
  }
  for (const url of [
    'postgres://staff@example.invalid/db',
    'postgres://staff@example.invalid/db?sslmode=require',
    'postgres://staff@example.invalid/db?sslmode=verify-full&sslmode=disable',
    'postgres://staff@127.0.0.1/db?host=example.invalid',
  ])
    assert.throws(() => operatorPool({ SAFETY_OPERATIONS: 'enabled', SAFETY_DATABASE_URL: url }));
});

test('a quiet queue requires fresh, complete support checks and no missed commitments', () => {
  const stats = {
    retained: 0,
    filed24h: 0,
    pending: 0,
    urgent: 0,
    overdue: 0,
    expired: 0,
    expiredPending: 0,
    future: 0,
  };
  const run = (value: unknown) => gate(stats, checks.checkedAt, JSON.stringify(value));
  assert.equal(run(checks).ready, true);
  for (const value of [
    undefined,
    null,
    {},
    { ...checks, extra: 'private' },
    { ...checks, checkedAt: checks.checkedAt + 1 },
    { ...checks, checkedAt: checks.checkedAt - 24 * hour },
    { ...checks, lostCases: -1 },
    { ...checks, failedDeletions: false },
  ])
    assert.deepEqual(run(value).holds, ['supportChecks']);
  for (const key of ['overdueAppeals', 'failedRevocations', 'failedDeletions', 'lostCases'])
    assert.deepEqual(run({ ...checks, [key]: 1 }).holds, [key]);
});

async function people(pool: Pool) {
  const ids = Array.from({ length: 4 }, () => crypto.randomUUID());
  await pool.query("INSERT INTO players(id,name) SELECT unnest($1::uuid[]),'Shared'", [ids]);
  return ids;
}

async function file(pool: Pool, reporter: string, subject: string, age: number, label = 'Shared') {
  return (
    await pool.query(
      `INSERT INTO safety_reports(reporter,subject,kind,reason,filed,evidence)
      VALUES ($1,$2,'profile','unsafe',$3,$4) RETURNING id`,
      [reporter, subject, Date.now() - age * hour, label],
    )
  ).rows[0].id;
}

test(
  'individual grants separate triage, decisions, remedies and erasure and protect the audit',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const { roles, triage, reviewer, remedies, retention } = await operators(t, pool);
    const [a, b] = await people(pool);
    const key = await file(pool, a, b, 1);
    await assert.rejects(review(pool, ['list']), /Restricted login/);
    for (const args of [
      ['list', key, key],
      ['dismiss', key],
      ['prune'],
      ['remove', '*', '--apply'],
      ['ban', key, '--apply'],
    ])
      await assert.rejects(review(remedies, args));
    for (const args of [
      ['show', key],
      ['dismiss', key, '--apply'],
      ['receipt', key],
      ['prune', '--apply'],
    ])
      await assert.rejects(review(triage, args));
    for (const sql of [
      'SELECT subject FROM safety_reports',
      'SELECT evidence FROM safety_reports',
      'SELECT reviewer FROM safety_reviews',
    ])
      await assert.rejects(triage.query(sql), { code: '42501' });
    await assert.rejects(review(retention, ['list']));
    await assert.rejects(review(reviewer, ['reset-profile', key, '--apply']), { code: '42501' });
    await assert.rejects(review(remedies, ['prune', '--apply']));
    assert.deepEqual(await review(reviewer, ['receipt', key]), []);
    await review(reviewer, ['dismiss', key, '--apply']);
    const [receipt] = await review(remedies, ['receipt', key]);
    assert.deepEqual(Object.keys(receipt).sort(), ['decided', 'decision', 'mine']);
    assert.equal(receipt.mine, false);
    assert.deepEqual(await review(remedies, ['appeal', key]), []);
    assert.equal(receipt.decision, 'dismiss');
    assert.equal((await review(reviewer, ['receipt', key]))[0].mine, true);
    for (const sql of [
      "UPDATE safety_reviews SET decision='remove'",
      'DELETE FROM safety_reviews',
      'TRUNCATE safety_reviews',
      "INSERT INTO safety_reviews(decision,reviewer) VALUES ('dismiss','forged')",
      "UPDATE safety_reports SET evidence='forged'",
      'SELECT recovery FROM sessions',
      'SELECT digest FROM sessions',
    ])
      await assert.rejects(remedies.query(sql), { code: '42501' });
    await pool.query(`GRANT UPDATE(decision) ON safety_reviews TO ${roles.reviewer}`);
    await assert.rejects(review(reviewer, ['list']), /Restricted login/);
    await pool.query(`REVOKE UPDATE(decision) ON safety_reviews FROM ${roles.reviewer};
    REVOKE SELECT ON safety_reports FROM ${roles.triage};
    REVOKE SELECT(id,kind,reason,filed) ON safety_reports FROM ${roles.triage}`);
    await assert.rejects(review(triage, ['list']), /Restricted login/);
  },
);

test(
  'repeat context survives renames, resists repeated filings and never links namesakes',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const { reviewer, remedies, triage } = await operators(t, pool);
    const [a, b, c, d] = await people(pool);
    const first = await file(pool, a, b, 6);
    await review(remedies, ['reset-profile', first, '--apply']);
    assert.deepEqual(await review(remedies, ['appeal', first]), []);
    assert.deepEqual(await review(reviewer, ['show', first]), []);
    const [appeal] = await review(reviewer, ['appeal', first]);
    assert.equal(appeal.evidence, 'Shared');
    assert.equal(appeal.remedies, 1);
    await file(pool, a, b, 5);
    await file(pool, c, b, 4);
    await file(pool, d, b, 800);
    await file(pool, b, d, 3);
    await review(reviewer, ['dismiss', await file(pool, d, b, 2), '--apply']);
    const key = await file(pool, a, b, 1, 'Changed\u001b\u202e');
    const [view] = await review(reviewer, ['show', key]);
    assert.deepEqual(view, {
      id: key,
      kind: 'profile',
      reason: 'unsafe',
      filed: view.filed,
      evidence: 'Changed��',
      reporters: 2,
      remedies: 1,
    });
    assert.equal((await review(triage, ['urgent'])).length, 5);
    await assert.rejects(review(remedies, ['reset-profile', key, '--apply']));
    assert.deepEqual((await pool.query('SELECT name FROM players WHERE id=$1', [b])).rows, [
      { name: 'Player' },
    ]);
    await pool.query('DELETE FROM players WHERE id=$1', [a]);
    assert.deepEqual(await review(reviewer, ['show', key]), []);
    assert.deepEqual(await review(reviewer, ['receipt', first]), []);
    assert.deepEqual(await review(reviewer, ['appeal', first]), []);
  },
);

test(
  'gate and bounded retention cover the backlog, unsafe SLA, cursor ties, erasure and retries',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const { triage, retention, reviewer, remedies } = await operators(t, pool);
    const [a, b] = await people(pool);
    const status = () => review(triage, ['gate'], JSON.stringify(checks));
    assert.equal((await status()).ready, true);
    const urgent = await file(pool, a, b, 4);
    assert.deepEqual((await status()).holds, ['overdue']);
    await review(reviewer, ['dismiss', urgent, '--apply']);
    const old = await file(pool, a, b, 800);
    assert.deepEqual(await review(reviewer, ['show', old]), []);
    await assert.rejects(review(remedies, ['reset-profile', old, '--apply']));
    await assert.rejects(review(reviewer, ['dismiss', old, '--apply']));
    await pool.query(
      `WITH actors AS (INSERT INTO players(id,name)
      SELECT gen_random_uuid(),'Synthetic' FROM generate_series(1,500) RETURNING id)
      INSERT INTO safety_reports(reporter,subject,kind,reason,filed,evidence)
      SELECT id,$1::uuid,'profile','spam',$2::bigint,'Shared' FROM actors
      UNION ALL SELECT id,$1::uuid,'profile','name',$3::bigint,'Shared' FROM actors`,
      [b, Date.now() - lifetime - 1, Date.now() - 1],
    );
    const stats = await status();
    assert.equal(stats.filed24h, 501);
    assert.equal(stats.pending, 1001);
    assert.equal(stats.expiredPending, 501);
    assert.deepEqual(stats.holds, ['capacity', 'overdue', 'retention']);
    assert.deepEqual(await review(retention, ['preview']), { expired: 501, unresolved: 501 });
    for (const deleted of [500, 1, 0])
      assert.deepEqual(await review(retention, ['prune', '--apply']), {
        deleted,
        unresolved: deleted,
      });
    assert.deepEqual((await status()).holds, ['capacity']);
    assert.deepEqual(await review(triage, ['urgent']), []);
    const page = await review(triage, ['list']);
    const more = await review(triage, ['list', page[24].id]);
    assert.equal(page.length, 25);
    assert.equal(more.length, 25);
    assert.equal(new Set([...page, ...more].map((r) => r.id)).size, 50);
    await pool.query('DELETE FROM players WHERE id=$1', [b]);
    assert.equal((await status()).retained, 0);
    const [c, d] = await people(pool);
    const future = await file(pool, c, d, -1);
    assert.deepEqual((await status()).holds, ['clock']);
    assert.deepEqual(await review(reviewer, ['show', future]), []);
    await assert.rejects(review(remedies, ['reset-profile', future, '--apply']));
  },
);

test(
  'portal references retain case permissions, deadlines and independent appeal review',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const { reviewer, triage, remedies, retention, roles } = await operators(t, pool);
    const [a, b] = await people(pool);
    const key = await file(pool, a, b, 2);
    const later = await file(pool, a, b, 1);
    const ref = (id: string) =>
      createHash('sha256').update(`safety:${id}`).digest('hex').slice(0, 24);
    const input = ref(key);
    const old = await file(pool, a, b, 721);
    const future = await file(pool, a, b, -1);
    for (const invalid of [
      ref(old),
      ref(future),
      ref(crypto.randomUUID()),
      'A'.repeat(24),
      input.slice(1),
      `${input}0`,
    ]) {
      await assert.rejects(review(reviewer, ['show', invalid]));
      await assert.rejects(review(reviewer, ['dismiss', invalid, '--apply']));
    }
    await assert.rejects(review(retention, ['show', input]), /Restricted login/);
    await assert.rejects(review(triage, ['show', input]), { code: '42501' });
    await assert.rejects(review(reviewer, ['reset-profile', input, '--apply']), { code: '42501' });
    await assert.rejects(review(remedies, ['reset-profile', input]));
    assert.equal((await pool.query('SELECT FROM safety_reviews')).rowCount, 0);
    for (const queue of ['list', 'urgent']) {
      const page = await review(triage, [queue, input]);
      assert.equal(page[0].id, later);
      assert.deepEqual(page, await review(triage, [queue, key]));
    }
    const [details] = await review(reviewer, ['show', input]);
    assert.equal(details.id, input);
    assert.ok(!JSON.stringify(details).includes(key));
    assert.deepEqual(await review(remedies, ['reset-profile', input, '--apply']), {
      decision: 'reset-profile',
    });
    assert.deepEqual(await review(remedies, ['appeal', input]), []);
    const [appeal] = await review(reviewer, ['appeal', input]);
    assert.equal(appeal.id, input);
    assert.equal(appeal.remedies, 1);
    assert.deepEqual(
      await review(reviewer, ['receipt', input]),
      await review(reviewer, ['receipt', key]),
    );
    await assert.rejects(review(reviewer, ['dismiss', input, '--apply']));
    await pool.query('DELETE FROM players WHERE id=$1', [a]);
    await assert.rejects(review(reviewer, ['receipt', input]), /Unavailable/);
    // Simulate a non-unique lookup with a duplicate projection in this
    // disposable schema. A cursor must never silently choose the first row.
    const [c, d] = await people(pool);
    const ambiguous = ref(await file(pool, c, d, 1));
    await pool.query(`ALTER TABLE safety_reports RENAME TO filings;
      CREATE VIEW safety_reports AS SELECT id,kind,reason,filed FROM filings
        UNION ALL SELECT id,kind,reason,filed FROM filings;
      GRANT SELECT ON safety_reports TO ${roles.triage}`);
    await assert.rejects(review(triage, ['list', ambiguous]), /Unavailable/);
  },
);

test(
  'matching needs its separate grant and a pending matching case, with no room or account output',
  pg,
  async (t) => {
    const pool = await pilotDatabase(t);
    const { roles, reviewer, remedies, triage } = await operators(t, pool);
    // Standalone branch fixture for the matching team's 130 contract. Use the
    // actual migrated tables once they are present in the combined checkout.
    if (!(await pool.query("SELECT to_regclass('matching_exclusions') AS name")).rows[0].name) {
      await pool.query(`
      CREATE TABLE matching_exclusions(player uuid PRIMARY KEY REFERENCES players ON DELETE CASCADE);
      ALTER TABLE safety_reports DROP CONSTRAINT safety_reports_kind_check,
        DROP CONSTRAINT safety_reports_check,
        ADD CHECK ((kind IN ('profile','match')) = (circle IS NULL));
      ALTER TABLE safety_reviews DROP CONSTRAINT safety_reviews_decision_check,
        ADD CHECK (decision IN ('dismiss','remove','reset-profile','reset-title','exclude-match'))`);
    }
    const [a, b] = await people(pool);
    const room = crypto.randomUUID();
    const key = (
      await pool.query(
        `INSERT INTO safety_reports(reporter,subject,kind,reason,filed,evidence)
       VALUES ($1,$2,'match','unsafe',$3,$4) RETURNING id`,
        [a, b, Date.now() - hour, room],
      )
    ).rows[0].id;
    const queue = await review(triage, ['urgent']);
    const view = await review(reviewer, ['show', key]);
    assert.deepEqual(view, [{ ...queue[0], evidence: null, reporters: 1, remedies: 0 }]);
    assert.doesNotMatch(
      JSON.stringify([queue, view]),
      new RegExp([a, b, room, 'Shared'].join('|')),
    );
    for (const action of ['reset-title', 'reset-profile', 'remove', 'exclude-match'])
      await assert.rejects(review(remedies, [action, key, '--apply']));
    assert.equal((await pool.query('SELECT FROM matching_exclusions')).rowCount, 0);
    await pool.query(`GRANT INSERT(player) ON matching_exclusions TO ${roles.reviewer}`);
    const other = await file(pool, a, b, 2);
    await assert.rejects(review(reviewer, ['exclude-match', other, '--apply']));
    await pool.query(`REVOKE INSERT(report,decision) ON safety_reviews FROM ${roles.reviewer}`);
    await assert.rejects(review(reviewer, ['exclude-match', key, '--apply']), { code: '42501' });
    assert.equal((await pool.query('SELECT FROM matching_exclusions')).rowCount, 0);
    await pool.query(`GRANT INSERT(report,decision) ON safety_reviews TO ${roles.reviewer}`);
    const portal = createHash('sha256').update(`safety:${key}`).digest('hex').slice(0, 24);
    await review(reviewer, ['exclude-match', portal, '--apply']);
    await assert.rejects(review(reviewer, ['exclude-match', key, '--apply']));
    assert.deepEqual((await pool.query('SELECT player FROM matching_exclusions')).rows, [
      { player: b },
    ]);
    assert.equal((await review(reviewer, ['receipt', key]))[0].decision, 'exclude-match');
    await pool.query('DELETE FROM players WHERE id=$1', [b]);
    assert.equal((await pool.query('SELECT FROM matching_exclusions')).rowCount, 0);
    assert.deepEqual(await review(reviewer, ['receipt', key]), []);
  },
);
