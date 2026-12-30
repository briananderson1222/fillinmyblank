import type { HighlightViewer } from '@fimb/engine';
import type { Pool } from 'pg';
import { postgresHighlights } from '../apps/api/src/highlights/postgres.ts';

// Synthetic sessions only, including both directions of a block and a
// replacement player with a departed participant's display name.
export function stable(name: string) {
  const index = ['Judge', 'Winner', 'Runner', 'Pass', 'Late', 'Replacement', 'Bot'].indexOf(name);
  return `00000000-0000-4000-8000-00000000000${index}`;
}
export function viewer(token: string): HighlightViewer | undefined {
  const members = ['Judge', 'Winner', 'Runner', 'Pass', 'Late', 'Replacement', 'Bot'];
  const [name, flag] = token.split('/');
  if (!members.includes(name)) return;
  const visible = new Map(
    members.map((m) => [
      stable(m),
      { name: m === 'Replacement' ? 'Winner' : m, automated: m === 'Bot' },
    ]),
  );
  if (flag === 'blocked') visible.delete(stable('Winner'));
  if (flag === 'blocking') visible.delete(stable('Runner'));
  if (flag === 'left') visible.delete(stable(name));
  return { playerId: stable(name), visible, sharingAllowed: flag === 'consent' };
}

export function database(pool: Pool) {
  return postgresHighlights(
    pool,
    async (_, token) => viewer(token),
    async (tx, event) => {
      await tx.query('INSERT INTO test_highlight_events VALUES ($1, $2, $3)', [
        event.id,
        event.circleId,
        event,
      ]);
    },
    () => 123,
  );
}
