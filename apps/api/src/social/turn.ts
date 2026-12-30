import type { Move } from '@fimb/contracts';
import type { Observation } from '../activity/events.ts';
import { beforeHighlight, playTurn } from '@fimb/engine';
import type { GameEvent } from '../events.ts';
import { type Membership, random } from './model.ts';

// Derive beneficiaries from the locked snapshot. No player or event ID comes from the client.
export function turn(row: Membership, move: Move, now: number) {
  const { circle, player, mode, id: circleId } = row;
  const seat = circle.seats.find((s) => s.id === move.seat);
  const facts: GameEvent[] = [];
  const observations: Observation[] = [];
  const capture = beforeHighlight(circle, player, move, {
    mode,
    sharingAllowed: mode === 'friends' && circle.players.every((p) => p.shareLines === true),
    identify: (playerId) => ({ playerId, automated: false }),
  });
  playTurn(circle, player, move, random, now);
  const verdict = capture?.(circle, now);
  if (!seat || circle.bots) return { facts, observations, verdict };
  function observe(kind: Observation['kind'], playerId: string) {
    observations.push({
      id: [circleId, move.seat, kind, playerId].join('/'),
      kind,
      playerId,
      roundId: move.seat,
      circleId,
      mode,
      occurredAt: now,
      automated: false,
    });
  }
  if (move.kind === 'post') observe('posted', player);
  if (move.kind === 'renew' || move.kind === 'crown') {
    for (const entry of seat.entries)
      if (!entry.passed && !entry.answer && !entry.departed) observe('missed', entry.player);
    if (move.kind === 'renew' && seat.ballotAt !== undefined && seat.ballotAt <= now)
      observe('missed', player);
  }
  function emit(kind: GameEvent['kind'], playerId: string, roundId = move.seat) {
    facts.push({
      id: [circleId, roundId, kind, playerId].join('/'),
      kind,
      playerId,
      roundId,
      circleId,
      mode,
      occurredAt: now,
      automated: false,
    });
  }
  if (move.kind === 'post') for (const entry of seat.entries) emit('turn_ready', entry.player);
  if (move.kind === 'play') emit('answered', player);
  if ((move.kind === 'play' || move.kind === 'pass') && seat.ballotAt === now)
    emit('turn_ready', seat.owner);
  if (move.kind === 'crown') {
    emit('judged', player);
    const winner = seat.entries.find((e) => e.answer?.id === move.answer);
    if (winner && !winner.departed) emit('won', winner.player);
  }
  if (move.kind === 'crown' || move.kind === 'renew') {
    const next = circle.seats.find((s) => s.owner === player);
    if (next) emit('turn_ready', player, next.id);
  }
  return { facts, observations, verdict };
}
