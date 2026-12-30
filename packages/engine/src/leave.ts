import type { Circle } from './index.ts';

// Keep submitted cards in the shuffled ballot. Removing one would identify its author.
// Rejoining never restores a hand or access to results from a previous membership.
export function leave(state: Circle, id: string, now: number) {
  const player = state.players.find((p) => p.id === id);
  if (!player) return;
  // Older snapshots only recorded the display name.
  for (const seat of state.seats) {
    if (!seat.lastWinner && seat.last?.winner === player.name && seat.lastAudience?.includes(id))
      seat.lastWinner = id;
  }
  state.players = state.players.filter((p) => p.id !== id);
  state.seats = state.seats.filter((seat) => seat.owner !== id);
  for (const seat of state.seats) {
    seat.lastAudience = seat.lastAudience?.filter((p) => p !== id);
    const entry = seat.entries.find((e) => e.player === id && !e.departed);
    if (!entry) continue;
    entry.departed = player.name;
    if (!entry.answer && !entry.passed) {
      entry.passed = true;
      if (
        seat.ballotAt !== undefined &&
        seat.ballotAt > now &&
        seat.entries.every((e) => e.answer || e.passed)
      )
        seat.ballotAt = now;
    }
  }
}

// The shuffled answer and its opaque ballot ID must stay exactly where they
// were. No hand, player key, score or subsequent win event survives erasure.
export function erasePlayer(
  state: Circle,
  id: string,
  now: number,
  label: 'Deleted player' | 'Removed player' = 'Deleted player',
) {
  leave(state, id, now);
  for (const seat of state.seats) {
    seat.lastAudience = seat.lastAudience?.filter((p) => p !== id);
    const orphaned =
      seat.last &&
      !seat.lastWinner &&
      !state.players.some((p) => p.name === seat.last?.winner && seat.lastAudience?.includes(p.id));
    if (
      seat.lastWinner === id ||
      (orphaned && label === 'Deleted player' && seat.last?.winner !== 'Removed player')
    ) {
      if (seat.last) seat.last.winner = label;
      delete seat.lastWinner;
    }
    for (const entry of seat.entries) {
      if (entry.player !== id) continue;
      entry.player = '';
      entry.cards = [];
      entry.departed = label;
    }
  }
}
