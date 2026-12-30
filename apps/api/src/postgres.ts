import { type Circle, empty } from '@fimb/engine';
import { eq } from 'drizzle-orm';
import { drizzle } from 'drizzle-orm/node-postgres';
import { pgTable, uuid, text, jsonb } from 'drizzle-orm/pg-core';
import type { Pool } from 'pg';
import type { Store } from './store.ts';

const circles = pgTable('circles', {
  invite: uuid().primaryKey(),
  state: jsonb().$type<Circle>().notNull(),
});
const sessions = pgTable('sessions', {
  digest: text().primaryKey(),
  player: uuid().notNull(),
  invite: uuid().notNull(),
});

export function postgres(pool: Pool, countQuery?: () => void): Store {
  const db = drizzle(pool, { logger: countQuery ? { logQuery: countQuery } : false });
  return {
    enter(key, create, work) {
      return db.transaction(async (tx) => {
        const { invite } = key;
        const state = create
          ? empty()
          : (
              await tx
                .select({ state: circles.state })
                .from(circles)
                .where(eq(circles.invite, invite))
                .for('update')
            )[0]?.state;
        if (!state) return false;
        work(state);
        if (create) await tx.insert(circles).values({ invite, state });
        else await tx.update(circles).set({ state }).where(eq(circles.invite, invite));
        await tx.insert(sessions).values(key);
        return true;
      });
    },
    async get(digest, edit) {
      const lookup = (client: Pick<typeof db, 'select'>) =>
        client
          .select({ circle: circles.state, player: sessions.player, invite: circles.invite })
          .from(sessions)
          .innerJoin(circles, eq(sessions.invite, circles.invite))
          .where(eq(sessions.digest, digest));
      if (!edit) return (await lookup(db))[0];
      return db.transaction(async (tx) => {
        const row = (await lookup(tx).for('update', { of: circles }))[0];
        if (!row) return;
        edit(row.circle, row.player);
        await tx.update(circles).set({ state: row.circle }).where(eq(circles.invite, row.invite));
        return row;
      });
    },
  };
}
