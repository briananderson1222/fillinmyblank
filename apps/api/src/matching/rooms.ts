import type { MatchingCommand } from '@fimb/contracts';
import {
  emptyMatching,
  eraseMatching,
  type MatchingState,
  quickCleanupAt,
  RuleError,
} from '@fimb/engine';
import type { PoolClient } from 'pg';
import { random } from '../social/model.ts';

type Ticket = MatchingState['quick'][number];
type Party = MatchingState['parties'][number];
type Slot = { bucket: number; slot: number; ticket: Ticket | null };
type Row = { party: Party };

// Lock slots, including vacancies, in a stable order. Expiration and dealing
// happen on this exact snapshot. A player without a ticket reads no queue.
export async function loadRooms(
  tx: PoolClient,
  actor: string,
  command: MatchingCommand | undefined,
  now: number,
) {
  const { rows: slots } = await tx.query<Slot>(
    `
    SELECT bucket,slot,ticket FROM matching_queue WHERE bucket=coalesce(
      (SELECT bucket FROM matching_queue WHERE player=$1),
      CASE WHEN $2 THEN coalesce(
        (SELECT bucket FROM matching_queue WHERE player IS NULL ORDER BY bucket,slot LIMIT 1),
        (SELECT bucket FROM matching_queue WHERE player IS NOT NULL AND expires<=$3 ORDER BY expires LIMIT 1)
      ) END
    ) ORDER BY slot FOR UPDATE`,
    [actor, command?.kind === 'optIn', now],
  );
  const { rows: parties } = await tx.query<Row>(
    `
    SELECT party FROM matching_parties WHERE party->'refs' ? $1 OR code=$2
    ORDER BY id LIMIT 3 FOR UPDATE`,
    [actor, command?.kind === 'joinParty' ? command.code : null],
  );
  // Retire a small batch of abandoned parties on creation. No scheduler or idle reads.
  if (command?.kind === 'createParty')
    await tx.query(
      `DELETE FROM matching_parties WHERE id IN
    (SELECT id FROM matching_parties WHERE expires<=$1 ORDER BY expires,id LIMIT 8 FOR UPDATE SKIP LOCKED)`,
      [now],
    );
  return loaded(slots, parties);
}

// Both reads start in slot order. Keep that tie-break for equal expiries.
export function roomState(quick: Ticket[], parties: Party[]) {
  const state = emptyMatching();
  state.quick = quick.sort((a, b) => a.expiresAt - b.expiresAt);
  state.parties = parties;
  return state;
}

function loaded(slots: Slot[], parties: Row[]) {
  const state = roomState(
    slots.flatMap((x) => (x.ticket ? [x.ticket] : [])),
    parties.map((x) => x.party),
  );
  const before = new Map([...state.quick, ...state.parties].map((x) => [x.id, JSON.stringify(x)]));
  const changed = (x: Party | Ticket) => before.get(x.id) !== JSON.stringify(x);
  async function save(tx: PoolClient) {
    const free = slots.filter((x) => !state.quick.some((q) => q.id === x.ticket?.id));
    const updates = state.quick.filter(changed).map((ticket) => {
      const prior = free.findIndex(
        (x) => x.ticket?.circle.players[0].id === ticket.circle.players[0].id,
      );
      const row =
        slots.find((x) => x.ticket?.id === ticket.id) ?? free.splice(Math.max(0, prior), 1)[0];
      if (!row) throw new RuleError('This queue is full. Try again later.');
      return {
        bucket: row.bucket,
        slot: row.slot,
        ticket: { ...ticket, cleanupAt: quickCleanupAt(ticket) },
      };
    });
    const edits = [
      ...updates,
      ...free.filter((x) => x.ticket).map(({ bucket, slot }) => ({ bucket, slot, ticket: null })),
    ];
    if (edits.length)
      await tx.query(
        `UPDATE matching_queue q SET ticket=e.ticket,
      player=(e.ticket->'circle'->'players'->0->>'id')::uuid,expires=(e.ticket->>'expiresAt')::bigint
      FROM jsonb_to_recordset($1) AS e(bucket smallint,slot smallint,ticket jsonb)
      WHERE q.bucket=e.bucket AND q.slot=e.slot`,
        [JSON.stringify(edits)],
      );
    const gone = parties
      .filter((x) => !state.parties.some((p) => p.id === x.party.id))
      .map((x) => x.party.id);
    const writes = state.parties.filter(changed);
    if (gone.length)
      await tx.query('DELETE FROM matching_parties WHERE id=ANY($1::uuid[])', [gone]);
    if (writes.length)
      await tx.query(
        `INSERT INTO matching_parties(id,code,expires,party)
      SELECT (p->>'id')::uuid,p->>'code',(p->>'expiresAt')::bigint,p FROM jsonb_array_elements($1) p
      ON CONFLICT(id) DO UPDATE SET party=excluded.party`,
        [JSON.stringify(writes)],
      );
  }
  return { state, save };
}

// Called under the same player lock as profile deletion, even with rollout off.
// No dormant player UUIDs are kept in completed quick verdicts.
export async function eraseRooms(tx: PoolClient, actor: string, now: number) {
  const { rows: slots } = await tx.query<Slot>(
    `SELECT bucket,slot,ticket FROM matching_queue
    WHERE bucket=(SELECT bucket FROM matching_queue WHERE player=$1) ORDER BY slot FOR UPDATE`,
    [actor],
  );
  const { rows: parties } = await tx.query<Row>(
    `SELECT party FROM matching_parties
    WHERE party->'refs' ? $1 ORDER BY id FOR UPDATE`,
    [actor],
  );
  const { state, save } = loaded(slots, parties);
  eraseMatching(state, actor, random, now);
  await save(tx);
}
