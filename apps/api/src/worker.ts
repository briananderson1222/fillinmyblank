import { Hono as QuickHono } from 'hono/quick';
import { api, publicApi } from './http.ts';
import { httpsOrigin } from './identity/providers.ts';
import { pilot, type PilotSettings } from './pilot.ts';
import { connect } from './pool.ts';

type Bindings = PilotSettings & { HYPERDRIVE?: { connectionString: string } };

// Only the unconfigured, store-free routes can outlive a request.
const fallback = api();

export default {
  async fetch(request: Request, env: Bindings) {
    const url = env.HYPERDRIVE?.connectionString;
    if (!url || new URL(request.url).pathname === '/health') return fallback.fetch(request);
    if (request.method === 'OPTIONS') {
      const origin = httpsOrigin(env.IDENTITY_WEB_ORIGIN);
      return (origin ? publicApi(false, origin, QuickHono) : fallback).fetch(request);
    }
    // The pilot captures this invocation's pool and settings. Use Hono's quick
    // preset for a single dispatch instead of compiling the full route table.
    const pool = connect(url, 1);
    try {
      return await pilot(pool, env, false, Date.now, QuickHono).fetch(request);
    } finally {
      await pool.end();
    }
  },
};
