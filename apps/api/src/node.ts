import { serve } from '@hono/node-server';
import { connect } from './pool.ts';
import { api } from './http.ts';
import { postgres } from './postgres.ts';
import { Memory } from './store.ts';

const connectionString = process.env.DATABASE_URL;
const local = process.env.NODE_ENV !== 'production';
if (!local && !connectionString) throw new Error('Production requires DATABASE_URL');
const pool = connectionString
  ? connect(connectionString, Number(process.env.DB_POOL_MAX ?? 4))
  : undefined;
const app = api(pool ? postgres(pool) : new Memory(), local);
const server = serve(
  {
    fetch: app.fetch,
    hostname: local ? '127.0.0.1' : '0.0.0.0',
    port: Number(process.env.PORT ?? 8787),
  },
  ({ port }) => console.log('API listening', port, pool ? 'Postgres' : 'temporary memory'),
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => server.close(() => pool?.end()));
