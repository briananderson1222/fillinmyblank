import type { MatchingCommand } from '@fimb/contracts';
import type { MatchingState } from '@fimb/engine';
import type { GameEvent } from '../events.ts';

// Capture the old round before a verdict replaces its seat. Only persist these
// after match() accepts the move. Games with any computer replies are unranked.
export function turnEvents(
  state: MatchingState,
  actor: string,
  action: MatchingCommand | undefined,
  occurredAt: number,
): GameEvent[] {
  if (action?.kind !== 'move') return [];
  const quick = state.quick.find((q) => q.id === action.circleId);
  if (quick?.bots.length) return [];
  const room = quick ?? state.parties.find((p) => p.id === action.circleId);
  const { move } = action;
  const seat = room?.circle.seats.find((s) => s.id === move.seat);
  if (!seat || !room) return [];
  function fact(kind: GameEvent['kind'], playerId: string): GameEvent {
    return {
      id: `matching/${move.seat}/${kind}/${playerId}`,
      kind,
      playerId,
      mode: quick ? 'quick' : 'party',
      circleId: room?.id,
      roundId: move.seat,
      occurredAt,
      automated: false,
    };
  }
  if (move.kind === 'play') return [fact('answered', actor)];
  if (move.kind === 'crown') {
    const winner = seat.entries.find((e) => e.answer?.id === move.answer);
    if (winner) return [fact('judged', actor), fact('won', winner.player)];
  }
  return [];
}
