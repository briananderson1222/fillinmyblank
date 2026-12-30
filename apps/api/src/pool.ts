import { Pool } from 'pg';
export function connect(url: string, max = 4) {
  if (!Number.isInteger(max) || max < 1 || max > 32) throw new Error('Invalid DB_POOL_MAX');
  const pool = new Pool({
    connectionString: url,
    max,
    idleTimeoutMillis: 10000,
    connectionTimeoutMillis: 5000,
    query_timeout: 8000,
  });
  pool.on('error', (err) => {
    // pg-cloudflare can finish a pending read after pool.end() closed its socket.
    if (pool.ended && err instanceof TypeError && err.message === 'This socket has been closed.')
      return;
    console.error('Idle Postgres connection failed', err.name);
  });
  return pool;
}
