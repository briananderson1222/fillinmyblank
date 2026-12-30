import type { GameMode } from '@fimb/contracts';

// Internal facts derived from committed turns. Never accept these as client input.
// One fact per beneficiary. Retries must reuse the original event ID.
export interface GameEvent {
  id: string;
  kind: 'answered' | 'judged' | 'won' | 'reaction_received' | 'daily_completed' | 'turn_ready';
  playerId: string;
  mode: GameMode | 'daily' | 'practice';
  occurredAt: number;
  circleId?: string;
  roundId: string;
  automated: boolean;
}
