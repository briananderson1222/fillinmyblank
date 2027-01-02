import type { MatchGame, MatchingView } from '@fimb/contracts';
import { canJudge } from '../home/feed';

function priority(game: MatchGame) {
  if (game.inbox.seats.some(canJudge)) return 0;
  if (game.inbox.seats.some((s) => s.turn.kind === 'answer')) return 1;
  if (game.inbox.seats.some((s) => s.turn.kind === 'choose')) return 2;
  return 3;
}

export function lobbyTurns(view: MatchingView) {
  const games = view.games.filter((g) => !g.solo).sort((a, b) => priority(a) - priority(b));
  const quick = games.filter((g) => g.mode === 'quick');
  const next =
    view.nextQuick && !quick.some((g) => g.circleId === view.nextQuick)
      ? view.nextQuick
      : undefined;
  const waiting =
    view.quick && !next && quick.length && quick.every((g) => priority(g) === 3)
      ? quick[0]
      : undefined;
  return { games, next, waiting };
}

// The last result may come from someone else's table. Only the judge's
// current server offer can target the previous group. No seat is reserved.
export function rematchSeat(view: MatchingView, game: MatchGame) {
  const seat = game.inbox.seats[0];
  if (
    view.access === 'members' &&
    view.queue === 'available' &&
    game.circleId === view.quick?.circleId &&
    game.mode === 'quick' &&
    game.rematch &&
    !game.solo &&
    !game.bots.length &&
    seat.mine &&
    seat.turn.kind === 'choose'
  )
    return seat.id;
}
