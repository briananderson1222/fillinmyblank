import type { HomeFeed, HomeGame, Inbox } from '@fimb/contracts';

export type Snapshot = Inbox | HomeFeed;
export type Seat = Inbox['seats'][number];

export function updateGame(feed: HomeFeed, circleId: string, inbox: Inbox): HomeFeed {
  return {
    ...feed,
    games: feed.games.map((game) => (game.circleId === circleId ? { ...game, inbox } : game)),
  };
}

export type Target = { game: HomeGame; seat: Seat };

export function turns(games: HomeGame[]) {
  const judging: Target[] = [];
  const hands: Target[] = [];
  const results: Target[] = [];
  for (const game of games) {
    for (const seat of game.inbox.seats) {
      const target = { game, seat };
      if (seat.last) results.push(target);
      const kind = seat.turn.kind;
      if (kind === 'answer') hands.push(target);
      if (
        kind === 'judge' ||
        kind === 'expired' ||
        (kind === 'choose' && game.inbox.seats.length >= 3)
      )
        judging.push(target);
    }
  }
  judging.sort(
    (a, b) => Number(b.seat.turn.kind === 'judge') - Number(a.seat.turn.kind === 'judge'),
  );
  return { judging, hands, results };
}
