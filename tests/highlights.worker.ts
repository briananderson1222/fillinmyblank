import { highlightsRouter } from '../apps/api/src/highlights/index.ts';
import { connect } from '../apps/api/src/pool.ts';
import { database } from './highlights.fixture.ts';

export default {
  async fetch(request: Request, env: { HYPERDRIVE: { connectionString: string } }) {
    const pool = connect(env.HYPERDRIVE.connectionString, 1);
    try {
      return await highlightsRouter(database(pool)).fetch(request);
    } finally {
      await pool.end();
    }
  },
};
