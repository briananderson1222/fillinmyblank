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
    const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 2 });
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
      if (!file.endsWith('.sql') || file <= name || file >= '210') continue;
      const source = await readFile(new URL(file, migrations), 'utf8');
      await pool.query(source);
      await pool.query('INSERT INTO schema_migrations VALUES ($1,$2)', [file, digest(source)]);
    }
    await pool.query("INSERT INTO identities VALUES ($1,'email','synthetic')", [friends.guest.id]);
    await migrate(pool);
    await migrate(pool);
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
