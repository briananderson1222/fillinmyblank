// Standalone Node entry point. No production secrets or production network required.
import { randomBytes } from 'node:crypto';
import { serve } from '@hono/node-server';
import { Pool } from 'pg';
import { migrate } from '../migrate.ts';
import type { Username } from './accounts.ts';
import { review } from './router.ts';

const url = process.env.REVIEW_DATABASE_URL;
if (
  !url ||
  process.env.DATABASE_URL ||
  new URL(url).search ||
  new URL(url).pathname !== '/fimb_review' ||
  new URL(url).username !== 'fimb_review'
)
  throw new Error('Expected a dedicated review database');
const config = {
  connectionString: url,
  max: 1,
  connectionTimeoutMillis: 3000,
  statement_timeout: 8000,
};
const admin = new Pool({ ...config, max: 2 });
// Keep the lock on a checked-out connection, independent of cleanup queries.
const lock = await admin.connect();
lock.on('error', () => process.exit(1));
const { rows } = await lock.query(`SELECT pg_try_advisory_lock(194327) AS locked FROM pg_roles
WHERE rolname=current_user AND current_user='fimb_review' AND current_database()='fimb_review'
AND NOT (rolsuper OR rolcreatedb OR rolcreaterole OR rolreplication OR rolbypassrls)`);
if (!rows[0]?.locked) throw new Error('Review database role or instance lock invalid');
const drop = async (schema: string) => {
  if (!/^demo_[a-f0-9]{32}$/.test(schema)) throw new Error('Invalid demo schema');
  await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
};
// Only one process may own this database. Clean up after an interrupted run.
for (const row of (
  await admin.query(
    "SELECT nspname FROM pg_namespace WHERE nspname ~ '^demo_[a-f0-9]{32}$' AND nspowner=current_user::regrole",
  )
).rows)
  await drop(row.nspname);

// Only two private schemas may survive logout. Mark readiness after every
// seed move. The FK removes the marker in the account deletion transaction.
async function open(username: Username) {
  const schema = username === 'apple-review' ? 'reviewer_apple' : 'reviewer_play';
  const marker = schema + '.review_ready';
  const present = (await admin.query('SELECT to_regclass($1) IS NOT NULL AS found', [marker]))
    .rows[0].found;
  const resume = present && (await admin.query('SELECT 1 FROM ' + marker + ' LIMIT 1')).rowCount;
  const reset = async () => {
    await admin.query('DROP SCHEMA IF EXISTS ' + schema + ' CASCADE');
  };
  if (!resume) {
    // Incomplete first sign-in or a deletion interrupted before cleanup.
    await reset();
    await admin.query('CREATE SCHEMA ' + schema);
  }
  const pool = new Pool({ ...config, options: '-c search_path=' + schema });
  const dispose = async (erase = false) => {
    await pool.end();
    if (erase) await reset();
  };
  try {
    await migrate(pool);
    const ready = async () => {
      await pool.query(`CREATE TABLE review_ready(player uuid PRIMARY KEY REFERENCES players(id) ON DELETE CASCADE);
        INSERT INTO review_ready SELECT player FROM identities WHERE provider='email'`);
    };
    return { pool, dispose, ready: resume ? undefined : ready };
  } catch (error) {
    await dispose();
    throw error;
  }
}
const passwords = [
  process.env.REVIEW_APPLE_PASSWORD_SHA256,
  process.env.REVIEW_PLAY_PASSWORD_SHA256,
];

const sandbox = review(
  [process.env.REVIEW_APPLE_SHA256 ?? '', process.env.REVIEW_PLAY_SHA256 ?? ''],
  async () => {
    const schema = 'demo_' + randomBytes(16).toString('hex');
    await admin.query('CREATE SCHEMA ' + schema);
    const pool = new Pool({ ...config, options: '-c search_path=' + schema });
    const dispose = async () => {
      await pool.end();
      await drop(schema);
    };
    try {
      await migrate(pool);
      return { pool, dispose };
    } catch (error) {
      await dispose();
      throw error;
    }
  },
  Date.now,
  passwords.every((p) => p === undefined)
    ? undefined
    : { open, passwords: passwords.map((p) => p ?? '') },
);
const timer = setInterval(
  () => void sandbox.sweep().catch(() => console.error('Review cleanup failed')),
  60000,
);
const server = serve({
  fetch: sandbox.app.fetch,
  port: 8791,
  hostname: process.env.REVIEW_BIND ?? '127.0.0.1',
});
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () =>
    server.close(async () => {
      clearInterval(timer);
      await sandbox.close();
      lock.release();
      await admin.end();
    }),
  );
