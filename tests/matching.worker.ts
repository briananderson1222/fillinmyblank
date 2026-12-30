// Isolated Miniflare fixture only. No test identity adapter in the app.
import { matchingRouter, postgresMatching } from '../apps/api/src/matching/index.ts';
import { connect } from '../apps/api/src/pool.ts';

export default {
  async fetch(request: Request, env: { HYPERDRIVE: { connectionString: string } }) {
    const pool = connect(env.HYPERDRIVE.connectionString, 1);
    try {
      const invited = Array.from({ length: 20 }, (_, i) => `private-${i}`);
      return await matchingRouter({
        store: postgresMatching(pool),
        clock: () => Number(request.headers.get('Test-Time')),
        access: async (token) => {
          const actor = invited.find((_, i) => token === `test${i}`);
          if (actor) return { actor, invited, queue: 'available', blocked: () => false };
        },
      }).fetch(new Request('http://localhost/', request));
    } finally {
      await pool.end();
    }
  },
};
