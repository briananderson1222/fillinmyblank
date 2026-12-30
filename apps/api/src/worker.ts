import { connect } from './pool.ts';
import { api } from './http.ts';
import { pilot, type PilotSettings } from './pilot.ts';

type Bindings = PilotSettings & { HYPERDRIVE?: { connectionString: string } };
export default {
  async fetch(request: Request, env: Bindings) {
    const url = env.HYPERDRIVE?.connectionString;
    if (!url || new URL(request.url).pathname === '/health') return api().fetch(request);
    // Request-scoped pg client. Hyperdrive owns the upstream pool.
    const pool = connect(url, 1);
    try {
      return await pilot(pool, env).fetch(request);
    } finally {
      await pool.end();
    }
  },
};
