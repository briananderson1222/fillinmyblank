import { dailyMove, type DailyFeed } from '@fimb/contracts';
import {
  DailyConflict,
  dailyStart,
  dayMs,
  dailyView,
  openDaily,
  playDaily,
  type DailyDeck,
  type Random,
} from '@fimb/engine';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { DailyStore } from './store.ts';

import { releaseDeck } from './calendar.ts';
import releases from './releases.json' with { type: 'json' };

const deployedDeck = releaseDeck(releases);

export { DailyMemory, dailyPostgres, type DailyStore } from './store.ts';

interface Options {
  store: DailyStore;
  // Validate the bearer and current pilot access on every request.
  authenticate: (
    token: string,
  ) => Promise<{ playerId: string; automated: boolean; practice: boolean } | undefined>;
  deck?: DailyDeck;
  clock?: () => number;
  random?: Random;
}

export function dailyRouter({
  store,
  authenticate,
  deck = deployedDeck,
  clock = Date.now,
  random = {
    id: () => crypto.randomUUID(),
    index: (max) => Math.floor(Math.random() * max),
  },
}: Options) {
  const app = new Hono<{ Variables: { actor: string } }>();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const token = c.req.header('Authorization')?.match(/^Bearer (\S+)$/)?.[1];
    const user = token ? await authenticate(token) : undefined;
    if (!user?.playerId) return c.json({ error: 'Session not found' }, 401);
    if (user.automated !== false || user.practice !== false)
      return c.json({ error: 'Exit practice to play the Daily Blank.' }, 403);
    c.set('actor', user.playerId);
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 512 }));
  app.onError((error, c) =>
    error instanceof DailyConflict
      ? c.json({ error: 'Daily changed. Refresh to continue.' }, 409)
      : c.json({ error: 'Daily unavailable. Try again.' }, 500),
  );
  app.get('/', async (c) => {
    const actor = c.get('actor');
    const now = clock();
    const start = dailyStart(now);
    const rows = await store.read(actor, start, () => openDaily(now, deck, random));
    const view = (offset: number) => {
      const row = rows.find((r) => r.state.start === start - offset * dayMs);
      return row && dailyView(row.state, actor, row.mine, now, deck, c.req.query('live') === '1');
    };
    const today = view(0);
    if (!today) throw new DailyConflict();
    return c.json({ today, ballot: view(1), result: view(2) } satisfies DailyFeed);
  });
  app.post('/moves', async (c) => {
    const parsed = dailyMove.safeParse(await c.req.json().catch(() => null));
    if (!parsed.success) return c.json({ error: 'Invalid daily move' }, 400);
    const actor = c.get('actor');
    const move = parsed.data;
    // Older clients can only render voting in yesterday's slot.
    const live = c.req.query('live') === '1';
    if (live && move.kind === 'vote' && move.ballotSize === undefined) throw new DailyConflict();
    const view = await store.edit(actor, move.round, ({ state, mine }) => {
      const now = clock();
      const entry = playDaily(state, actor, mine, move, now, deck);
      return {
        entry,
        view: dailyView(state, actor, entry, now, deck, live),
        fact:
          move.kind === 'enter'
            ? {
                id: `daily_completed:${state.id}:${actor}`,
                kind: 'daily_completed',
                mode: 'daily',
                playerId: actor,
                roundId: state.id,
                occurredAt: now,
                automated: false,
              }
            : undefined,
      };
    });
    return c.json(view);
  });
  return app;
}
