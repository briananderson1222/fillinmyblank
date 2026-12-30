import type { HighlightViewer, Verdict } from '@fimb/engine';
import type { GameEvent } from '../events.ts';
import {
  historyLimit,
  resolveHighlights,
  type HighlightRow,
  type HighlightStore,
} from './index.ts';

// Synchronous callbacks keep the in-memory read, feedback and fact atomic.
export function memoryHighlights(
  authorize: (token: string, circleId: string) => HighlightViewer | undefined,
  enqueue: (event: GameEvent) => void,
  clock = Date.now,
) {
  const history = new Map<string, HighlightRow[]>();
  const store: HighlightStore = async (token, circleId, selection) => {
    const viewer = authorize(token, circleId);
    if (!viewer) return;
    const rows = history.get(circleId) ?? [];
    const result = resolveHighlights(circleId, viewer, rows, selection, clock());
    const row = rows.find((r) => r.verdict.roundId === selection?.roundId);
    if (result?.feedback && row) {
      if (result.event) enqueue(result.event);
      row.feedback = result.feedback;
    }
    return result?.response;
  };
  return {
    store,
    record(circleId: string, verdict: Verdict) {
      const rows = history.get(circleId) ?? [];
      if (rows.some((r) => r.verdict.roundId === verdict.roundId)) return;
      rows.unshift({
        verdict: structuredClone(verdict),
        feedback: { favorites: [], reactions: [] },
      });
      history.set(circleId, rows.slice(0, historyLimit));
    },
    leave(circleId: string, playerId: string) {
      for (const { verdict } of history.get(circleId) ?? [])
        verdict.audience = verdict.audience.filter((id) => id !== playerId);
    },
    remove: (circleId: string) => history.delete(circleId),
  };
}
