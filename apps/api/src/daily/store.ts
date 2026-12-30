import { DailyConflict, type DailyEntry, type DailyState, dayMs } from '@fimb/engine';
import type { DailyRound } from '@fimb/contracts';
import type { Pool, PoolClient } from 'pg';
import type { GameEvent } from '../events.ts';

type Row = { state: DailyState; mine?: DailyEntry };
type Edit = (row: Row) => { entry: DailyEntry; view: DailyRound; fact?: GameEvent };
export interface DailyStore {
  read(actor: string, start: number, create: () => DailyState): Promise<Row[]>;
  edit(actor: string, round: string, edit: Edit): Promise<DailyRound>;
}

export class DailyMemory implements DailyStore {
  private rounds = new Map<number, { state: DailyState; entries: Map<string, DailyEntry> }>();
  readonly facts: GameEvent[] = [];
  async read(actor: string, start: number, create: () => DailyState) {
    if (!this.rounds.has(start)) this.rounds.set(start, { state: create(), entries: new Map() });
    const rows: Row[] = [];
    for (const [date, row] of this.rounds) {
      if (date < start - 2 * dayMs) this.rounds.delete(date);
      else if (date <= start) rows.push({ state: row.state, mine: row.entries.get(actor) });
    }
    return structuredClone(rows);
  }
  async edit(actor: string, round: string, edit: Edit) {
    const current = [...this.rounds.values()].find((row) => row.state.id === round);
    if (!current) throw new DailyConflict();
    const state = structuredClone(current.state);
    const { entry, view, fact } = edit({ state, mine: current.entries.get(actor) });
    current.state = state;
    current.entries.set(actor, entry);
    if (fact) this.facts.push(fact);
    return view;
  }
}

const select = `SELECT r.state, CASE WHEN e.card_id IS NOT NULL THEN
  json_build_object('card', e.card_id, 'voted', e.voted) END AS mine
  FROM daily_rounds r LEFT JOIN daily_entries e
    ON e.round_id=r.id AND e.player_id=$1`;

// append writes to the shared outbox using this same transaction. Never deliver here.
export function dailyPostgres(
  pool: Pool,
  append: (tx: PoolClient, fact: GameEvent) => Promise<void>,
): DailyStore {
  return {
    async read(actor, start, create) {
      const read = async () =>
        (
          await pool.query<Row>(`${select} WHERE r.start_ms BETWEEN $2 AND $3`, [
            actor,
            start - 2 * dayMs,
            start,
          ])
        ).rows;
      const rows = await read();
      if (rows.some((row) => row.state.start === start)) return rows;
      const state = create();
      const inserted = await pool.query(
        `WITH expired AS (
           DELETE FROM daily_rounds WHERE start_ms < $4
         )
         INSERT INTO daily_rounds (id,start_ms,state) VALUES ($1,$2,$3)
         ON CONFLICT (start_ms) DO NOTHING`,
        [state.id, start, state, start - 2 * dayMs],
      );
      return inserted.rowCount ? [...rows, { state }] : read();
    },
    async edit(actor, round, edit) {
      const tx = await pool.connect();
      try {
        await tx.query('BEGIN');
        const {
          rows: [row],
        } = await tx.query<Row>(`${select} WHERE r.id=$2 FOR UPDATE OF r`, [actor, round]);
        if (!row) throw new DailyConflict();
        const { entry, view, fact } = edit(row);
        // A waiter may see a stale left join under READ COMMITTED. Check the
        // unique entry / unspent vote again before saving any aggregates.
        const write = entry.voted
          ? 'UPDATE daily_entries SET voted=true WHERE round_id=$1 AND player_id=$2 AND NOT voted AND card_id=$3'
          : 'INSERT INTO daily_entries (round_id,player_id,card_id) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING';
        const saved = await tx.query(
          `WITH changed AS (${write} RETURNING 1)
          UPDATE daily_rounds SET state=$4 WHERE id=$1 AND EXISTS (SELECT FROM changed)`,
          [round, actor, entry.card, row.state],
        );
        if (!saved.rowCount) throw new DailyConflict();
        if (fact) await append(tx, fact);
        await tx.query('COMMIT');
        return view;
      } catch (error) {
        await tx.query('ROLLBACK');
        throw error;
      } finally {
        tx.release();
      }
    },
  };
}
