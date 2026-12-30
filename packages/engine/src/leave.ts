import type { Circle } from './index.ts';

// Keep submitted cards in the shuffled ballot. Removing one would identify its author.
// Rejoining never restores a hand or access to results from a previous membership.
export function leave(state: Circle, id: string, now: number) {
  const player = state.players.find((p) => p.id === id);
  if (!player) return;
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
