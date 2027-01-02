import assert from 'node:assert/strict';
import { createHash, randomUUID } from 'node:crypto';
import { readdir, readFile } from 'node:fs/promises';
import { test } from 'node:test';
import { Pool } from 'pg';
import type { HomeFeed, Inbox } from '@fimb/contracts';
import { empty, join, playTurn, startPractice } from '@fimb/engine';
import { api } from '../apps/api/src/http.ts';
import { migrate } from '../apps/api/src/migrate.ts';
import { postgres } from '../apps/api/src/postgres.ts';

const connectionString = process.env.TEST_DATABASE_URL;
test(
  'upgrade original guests, dealt hands and separate practice through every pilot migration',
  { skip: !connectionString },
  async (t) => {
    if (!connectionString) throw new Error('Test database required');
    const schema = `old_${randomUUID().replaceAll('-', '')}`;
    const pool = new Pool({
      connectionString,
      options: `-c search_path=${schema} -c statement_timeout=5000`,
      max: 2,
    });
    t.after(async () => {
      try {
        await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
      } finally {
        await pool.end();
      }
    });
    await pool.query(`CREATE SCHEMA ${schema}`);
    const name = '001_circles.sql';
    const sql = await readFile(new URL(`../apps/api/migrations/${name}`, import.meta.url), 'utf8');
    const digest = (s: string) => createHash('sha256').update(s).digest('hex');
    await pool.query(
      'CREATE TABLE schema_migrations (name text PRIMARY KEY, digest text NOT NULL)',
    );
    await pool.query(sql);
    await pool.query('INSERT INTO schema_migrations VALUES ($1,$2)', [name, digest(sql)]);
    const now = Date.now();
    const random = { id: () => randomUUID(), index: () => 0 };
    async function seed(practice: boolean) {
      const state = empty();
      const invite = randomUUID();
      for (const name of practice ? ['Solo'] : ['North', 'East', 'West'])
        join(state, randomUUID(), name, random);
      const guest = state.players[0];
      const token = randomUUID() + randomUUID();
      if (practice) startPractice(state, random, 2);
      else
        playTurn(
          state,
          state.players[1].id,
          { kind: 'post', seat: state.seats[1].id, index: 0 },
          random,
          now,
        );
      await pool.query('INSERT INTO circles (invite,state) VALUES ($1,$2)', [invite, state]);
      for (const player of state.players) {
        if (state.bots?.includes(player.id)) continue;
        await pool.query('INSERT INTO sessions (digest,player,invite) VALUES ($1,$2,$3)', [
          digest(player === guest ? token : randomUUID()),
          player.id,
          invite,
        ]);
      }
      return { token, state, guest };
    }
    const friends = await seed(false);
    const practice = await seed(true);
    const migrations = new URL('../apps/api/migrations/', import.meta.url);
    for (const file of (await readdir(migrations)).sort()) {
      if (!file.endsWith('.sql') || file <= name || file >= '240') continue;
      if (file === '210_identities.sql')
        await pool.query("INSERT INTO identities VALUES ($1,'email','synthetic')", [
          friends.guest.id,
        ]);
      const source = await readFile(new URL(file, migrations), 'utf8');
      await pool.query(source);
      await pool.query('INSERT INTO schema_migrations VALUES ($1,$2)', [file, digest(source)]);
    }
    await pool.query(
      `INSERT INTO activity_events(event_key,round_key,player,mode,kind,happened)
       SELECT k,k,$1,'daily','daily_completed',0 FROM unnest(ARRAY['retry','settled']) k`,
      [friends.guest.id],
    );
    await pool.query(`INSERT INTO activity_outbox(job_key,source,channel,epoch,due,lease,attempts)
      VALUES ('event:retry','retry','event',0,60000,2,2),
             ('event:settled','settled','event',0,2000,1,1),
             ('notice','retry','digest',0,90000,0,0)`);
    const prepare = await readFile(
      new URL('../ops/prepare-activity-dispatch.sql', migrations),
      'utf8',
    );
    await pool.query(prepare);
    await pool.query(prepare);
    const staged = await pool.query(
      'SELECT count(*)::int AS n FROM activity_outbox WHERE event_player=$1',
      [friends.guest.id],
    );
    assert.equal(staged.rows[0].n, 2);
    const build = await readFile(new URL('../ops/index-activity-dispatch.sql', migrations), 'utf8');
    const index = async () =>
      (await pool.query("SELECT 'activity_player_dispatch'::regclass::oid AS id")).rows[0].id;
    // Leave a gap and make any attempt to fill it fail. A bad index must
    // abort before doing the backfill, even if the transaction rolls back.
    await pool.query("UPDATE activity_outbox SET event_player=NULL WHERE source='retry'");
    await pool.query(
      'ALTER TABLE activity_outbox ADD CONSTRAINT no_backfill CHECK (event_player IS NULL) NOT VALID',
    );
    await pool.query(build.replace("channel='event'", "channel<>'event'"));
    const wrong = await index();
    await assert.rejects(migrate(pool), /Invalid or unexpected activity_player_dispatch/);
    assert.equal(await index(), wrong);
    await pool.query('DROP INDEX CONCURRENTLY activity_player_dispatch');
    await pool.query(build);
    const prepared = await index();
    await assert.rejects(migrate(pool), { code: '23514', constraint: 'no_backfill' });
    await pool.query('ALTER TABLE activity_outbox DROP CONSTRAINT no_backfill');
    // The old drain can settle a job and the old writer can add another between phases.
    await pool.query("UPDATE activity_outbox SET due=NULL WHERE source='settled'");
    await pool.query('SELECT activity_append($1)', [
      JSON.stringify([
        {
          event_key: 'late',
          round_key: 'late',
          player: friends.guest.id,
          mode: 'daily',
          kind: 'daily_completed',
          happened: 10000,
        },
      ]),
    ]);
    const reader = await pool.connect();
    try {
      // A schema change on the backfill source must fail fast too.
      await reader.query('BEGIN');
      await reader.query('LOCK TABLE activity_events IN ACCESS EXCLUSIVE MODE');
      await assert.rejects(migrate(pool), { code: '55P03' });
      await reader.query('ROLLBACK');
      await reader.query('BEGIN');
      await reader.query('SELECT FROM activity_outbox LIMIT 1 FOR UPDATE');
      await assert.rejects(migrate(pool), { code: '55P03' });
      await reader.query('ROLLBACK');
      await reader.query('BEGIN');
      await reader.query('SELECT FROM activity_outbox LIMIT 1');
      await migrate(pool);
    } finally {
      await reader.query('ROLLBACK');
      reader.release();
    }
    await migrate(pool);
    assert.equal(await index(), prepared);
    const jobs = await pool.query(
      'SELECT job_key,event_player,due::int,lease,attempts FROM activity_outbox ORDER BY job_key',
    );
    assert.deepEqual(jobs.rows, [
      { job_key: 'event:late', event_player: friends.guest.id, due: 10000, lease: 0, attempts: 0 },
      { job_key: 'event:retry', event_player: friends.guest.id, due: 60000, lease: 2, attempts: 2 },
      { job_key: 'event:settled', event_player: null, due: null, lease: 1, attempts: 1 },
      { job_key: 'notice', event_player: null, due: 90000, lease: 0, attempts: 0 },
    ]);
    const replay = await pool.query(
      "UPDATE activity_outbox SET due=0 WHERE source='settled' RETURNING event_player",
    );
    assert.equal(replay.rows[0].event_player, friends.guest.id);
    assert.deepEqual(
      (
        await pool.query('SELECT provider, verified_until FROM sessions WHERE player=$1', [
          practice.guest.id,
        ])
      ).rows,
      [{ provider: null, verified_until: null }],
    );
    const app = api(postgres(pool), false, () => now);
    async function get<T>(path: string, token: string) {
      const r = await app.request(`/v1/${path}`, { headers: { authorization: `Bearer ${token}` } });
      assert.equal(r.status, 200);
      assert.equal(r.headers.get('cache-control'), 'no-store');
      return (await r.json()) as T;
    }
    const old = await get<Inbox>('inbox', friends.token);
    const seat = friends.state.seats[1];
    assert.equal(old.seats[1].id, seat.id);
    assert.deepEqual(old.seats[1].turn, {
      kind: 'answer',
      cards: seat.entries.find((e) => e.player === friends.guest.id)?.cards,
    });
    const solo = await get<Inbox>('inbox', practice.token);
    assert.equal(solo.invite, '');
    assert.equal(solo.practice?.scores.length, 3);
    const home = await get<HomeFeed>('home', friends.token);
    assert.equal(home.profile.id, friends.guest.id);
    assert.equal(home.profile.provider, 'email');
    assert.deepEqual(home.profile.providers, ['email']);
    assert.equal(home.profile.linkUntil, undefined);
    assert.equal(home.games.length, 1);
    assert.deepEqual(home.games[0].inbox, old);
    assert.notEqual(home.games[0].circleId, old.invite);
  },
);
