import { matchingCommand, type MatchingCommand, type MatchingView } from '@fimb/contracts';
import {
  emptyMatching,
  match,
  type MatchingPolicy,
  type MatchingState,
  type Random,
  RuleError,
} from '@fimb/engine';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool, PoolClient } from 'pg';
import type { GameEvent } from '../events.ts';
import { SocialError } from '../social/model.ts';
import { turnEvents } from './events.ts';

type Edit = (state: MatchingState, client?: PoolClient) => Promise<MatchingView>;
export interface MatchingStore {
  edit(work: Edit, readOnly?: boolean): Promise<MatchingView>;
}
export function postgresMatching(pool: Pool, countQuery?: () => void): MatchingStore {
  return {
    async edit(work, readOnly) {
      const client = await pool.connect();
      const query = (sql: string, args?: string[]) => {
        countQuery?.();
        return client.query<{ state: MatchingState }>(sql, args);
      };
      async function apply(lock: boolean) {
        const {
          rows: [{ state }],
        } = await query(
          lock
            ? 'SELECT state FROM matching_pilot WHERE singleton FOR UPDATE'
            : 'SELECT state FROM matching_pilot WHERE singleton',
        );
        const before = JSON.stringify(state);
        const result = await work(state, client);
        const after = JSON.stringify(state);
        if (before !== after) {
          // A refresh can discover an expiry or an unpaused queue. Discard this
          // speculative deal and authorize again against the locked snapshot.
          if (!lock) return;
          await query('UPDATE matching_pilot SET state=$1 WHERE singleton', [after]);
        }
        return result;
      }
      try {
        if (readOnly) {
          const view = await apply(false);
          if (view) return view;
        }
        await query('BEGIN');
        try {
          const view = await apply(true);
          if (!view) throw new Error('Missing matching state');
          await query('COMMIT');
          return view;
        } catch (error) {
          await query('ROLLBACK');
          throw error;
        }
      } finally {
        client.release();
      }
    },
  };
}

export function memoryMatching(seed = emptyMatching()): MatchingStore {
  let state = structuredClone(seed);
  let tail = Promise.resolve();
  return {
    edit(work) {
      const request = tail.then(async () => {
        const next = structuredClone(state);
        const result = await work(next);
        state = next;
        return structuredClone(result);
      });
      tail = request.then(
        () => {},
        () => {},
      );
      return request;
    },
  };
}

interface Access {
  actor: string;
  invited: readonly string[];
  blocked: MatchingPolicy['blocked'];
  queue?: 'available' | 'paused';
}
interface Options {
  store: MatchingStore;
  // Read-only lookup of a session, the entire small allowlist and blocks. Mutations
  // resolve under lock. A refresh that finds work repeats this lookup under lock.
  // Use the supplied transaction client for SQL. No network calls or nested pool leases.
  access: (token: string, client?: PoolClient) => Promise<Access | undefined>;
  // Insert into the local outbox on the supplied transaction. Never deliver here.
  record?: (events: GameEvent[], client?: PoolClient) => Promise<void>;
  clock?: () => number;
  random?: Random;
}
class Denied extends Error {
  readonly status: 401 | 403;
  constructor(status: 401 | 403) {
    super('Matching unavailable.');
    this.status = status;
  }
}
export function matchingService({
  store,
  access,
  record,
  clock = Date.now,
  random = {
    id: () => crypto.randomUUID(),
    index: (max: number) => Math.floor(Math.random() * max),
  },
}: Options) {
  return (token: string, command?: MatchingCommand) =>
    store.edit(async (state, client) => {
      const policy = await access(token, client);
      if (!policy) throw new Denied(401);
      if (!policy.invited.includes(policy.actor)) throw new Denied(403);
      const now = clock();
      const events = record ? turnEvents(state, policy.actor, command, now) : [];
      const result = match(
        state,
        { ...policy, queue: policy.queue ?? 'closed' },
        policy.actor,
        command,
        random,
        now,
      );
      if (events.length) await record?.(events, client);
      return result;
    }, !command);
}

// A full ten-hand feed plus an eight-person party can exceed the inbox byte budget.
// Only page over the caller's current games. A stale cursor returns the first page.
function page(view: MatchingView, cursor?: string) {
  const start = Math.max(
    0,
    view.games.findIndex((game) => game.circleId === cursor),
  );
  const { games, ...summary } = view;
  // Moves can return a page starting at the bot table. Carry one route back
  // to a live hand, without including card data or growing the page limit.
  if (view.access === 'members' && view.quick) {
    const rest = games.filter((g) => g.mode === 'quick' && !g.solo && g.circleId !== cursor);
    summary.nextQuick = (
      rest.find((g) => {
        const { turn } = g.inbox.seats[0];
        return turn.kind === 'judge' || (turn.kind === 'collect' && turn.canJudge);
      }) ?? rest.find((g) => g.inbox.seats[0].turn.kind === 'answer')
    )?.circleId;
  }
  const bytes = (value: unknown) => new TextEncoder().encode(JSON.stringify(value)).length;
  let remaining = 6144 - bytes({ ...summary, games: [], nextCursor: games[0]?.circleId });
  const result: MatchingView = { ...summary, games: [] };
  for (const game of games.slice(start)) {
    remaining -= bytes(game) + 1;
    if (remaining < 0 && result.games.length) {
      result.nextCursor = game.circleId;
      break;
    }
    result.games.push(game);
  }
  return result;
}

export function matchingRouter(options: Options) {
  return matchRoutes(matchingService(options));
}

export function matchRoutes(run: ReturnType<typeof matchingService>) {
  const app = new Hono();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 2048 }));
  app.onError((error, c) => {
    if (error instanceof Denied || error instanceof SocialError)
      return c.json({ error: error.message }, error.status);
    if (error instanceof RuleError) return c.json({ error: error.message }, 409);
    return c.json({ error: 'Something went wrong on our end. Try again in a moment.' }, 500);
  });
  app.on(['GET', 'POST'], '/', async (c) => {
    const token = /^Bearer (\S+)$/i.exec(c.req.header('Authorization') ?? '')?.[1];
    if (!token) throw new Denied(401);
    let command: MatchingCommand | undefined;
    if (c.req.method === 'POST') {
      const parsed = matchingCommand.safeParse(await c.req.json().catch(() => null));
      if (!parsed.success) return c.json({ error: 'Check the party code or action.' }, 400);
      command = parsed.data;
    }
    const view = await run(token, command);
    return c.json(
      page(
        view,
        c.req.query('cursor') ??
          (view.access && (command?.kind === 'move' || command?.kind === 'rematch')
            ? command.circleId
            : command?.kind === 'startBots' || command?.kind === 'rematchBots'
              ? view.solo?.circleId
              : undefined),
      ),
    );
  });
  return app;
}
