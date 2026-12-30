import { Pool } from 'pg';
import { migrate } from '../apps/api/src/migrate.ts';
import { readFileSync } from 'node:fs';
import type { TestContext } from 'node:test';
import { Miniflare } from 'miniflare';

export type Dispatch = (req: Request) => Promise<Response>;

export function bundledWorker(
  t: TestContext,
  connectionString: string,
  matching?: { MATCHING_PLAYERS: string; MATCHING_QUEUE: string },
  games?: { GAME_CENTER_BUNDLE_ID: string; GAME_CENTER_CERTIFICATES: string },
): Dispatch {
  const mf = new Miniflare({
    workers: [
      {
        config: {
          name: 'fimb-test',
          compatibilityDate: '2026-06-01',
          compatibilityFlags: ['nodejs_compat'],
          manifest: {
            mainModule: 'worker.js',
            modules: {
              'worker.js': {
                type: 'esm',
                contents: readFileSync('apps/api/dist/worker.js', 'utf8'),
              },
            },
          },
          env: {
            ...(games
              ? {
                  GAME_CENTER_BUNDLE_ID: {
                    type: 'text' as const,
                    value: games.GAME_CENTER_BUNDLE_ID,
                  },
                  GAME_CENTER_CERTIFICATES: {
                    type: 'text' as const,
                    value: games.GAME_CENTER_CERTIFICATES,
                  },
                }
              : {}),
            ...(matching
              ? {
                  MATCHING_PLAYERS: { type: 'text' as const, value: matching.MATCHING_PLAYERS },
                  MATCHING_QUEUE: { type: 'text' as const, value: matching.MATCHING_QUEUE },
                }
              : {}),
            HYPERDRIVE: { type: 'hyperdrive', id: 'HYPERDRIVE', dev: { connectionString } },
          },
        },
      },
    ],
  });
  t.after(() => mf.dispose());
  return async (req) => {
    const response = await mf.dispatchFetch(req.url, {
      method: req.method,
      headers: Object.fromEntries(req.headers),
      body: req.body ? await req.text() : undefined,
    });
    return new Response(response.status === 204 ? null : await response.text(), {
      headers: Object.fromEntries(response.headers),
      status: response.status,
    });
  };
}

export async function pilotDatabase(t: TestContext) {
  const connectionString = process.env.TEST_DATABASE_URL;
  if (!connectionString) throw new Error('Test database required');
  const schema = `pilot_${crypto.randomUUID().replaceAll('-', '')}`;
  const pool = new Pool({ connectionString, options: `-c search_path=${schema}`, max: 2 });
  t.after(async () => {
    try {
      await pool.query(`DROP SCHEMA IF EXISTS ${schema} CASCADE`);
    } finally {
      await pool.end();
    }
  });
  await pool.query(`CREATE SCHEMA ${schema}`);
  await migrate(pool);
  return pool;
}
