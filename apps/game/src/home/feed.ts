import type { HomeFeed, HomeGame, Inbox, Profile } from '@fimb/contracts';

export type Snapshot = Inbox | HomeFeed;
export type Seat = Inbox['seats'][number];

export function updateGame(feed: HomeFeed, circleId: string, inbox: Inbox): HomeFeed {
  return {
    ...feed,
    games: feed.games.map((game) => (game.circleId === circleId ? { ...game, inbox } : game)),
  };
}

export function createHomeChecks() {
  // Shop and Rewards overrides follow the profile object across moves. The next
  // server read must replace that object even if the server data hasn't changed.
  const overrides = new WeakSet<HomeFeed['profile']>();
  const canReuse = (feed: HomeFeed, played: ReadonlySet<string>) =>
    !played.size && !overrides.has(feed.profile);
  return {
    canReuse,
    markOverride(profile: HomeFeed['profile']) {
      overrides.add(profile);
    },
    withProfile(displayed: HomeFeed, saved: Profile) {
      const { profile } = displayed;
      if (saved?.id !== profile.id || !saved.name || overrides.has(profile)) return;
      // Group nicknames stay fixed. Keep Home-only styles and sign-in details.
      return {
        ...displayed,
        profile: { ...profile, name: saved.name, ...(saved.avatar && { avatar: saved.avatar }) },
      };
    },
    snapshot(displayed: HomeFeed, fresh: HomeFeed, played: ReadonlySet<string>) {
      if (!canReuse(displayed, played)) return fresh;
      // Compare the entire bounded JSON page. A different key order just costs a render.
      return JSON.stringify(displayed) === JSON.stringify(fresh) ? displayed : fresh;
    },
  };
}

// Keep the server's membership list, but never roll back a circle played during the read.
export function mergeCheck(
  latest: HomeFeed,
  read: HomeFeed,
  played: ReadonlySet<string>,
): HomeFeed {
  if (latest.profile.id !== read.profile.id) return latest;
  return {
    ...read,
    games: read.games.map((game) =>
      played.has(game.circleId)
        ? (latest.games.find((item) => item.circleId === game.circleId) ?? game)
        : game,
    ),
  };
}

export type Target = { game: HomeGame; seat: Seat };

// A new prompt and an expired round are turns, but neither has replies to judge.
export function canJudge({ turn }: Seat) {
  return turn.kind === 'judge' || (turn.kind === 'collect' && turn.canJudge === true);
}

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
        canJudge(seat) ||
        kind === 'expired' ||
        (kind === 'choose' && game.inbox.seats.length >= 3)
      )
        judging.push(target);
    }
  }
  const priority = ({ seat }: Target) =>
    seat.turn.kind === 'judge' ? 2 : seat.turn.kind === 'collect' ? 1 : 0;
  judging.sort((a, b) => priority(b) - priority(a));
  return { judging, hands, results };
}

// Pending circles still have the previous snapshot. Keep them out of shortcuts
// until the server confirms or rejects the move.
export function nextTurn(ready: Target[], pending: ReadonlyMap<string, string>, current?: Target) {
  const index = ready.findIndex(
    ({ game, seat }) => game.circleId === current?.game.circleId && seat.id === current.seat.id,
  );
  for (let step = 1; step <= ready.length; step++) {
    const i = (index + step) % ready.length;
    if (i !== index && !pending.has(ready[i].game.circleId)) return ready[i];
  }
}

export function waitingOn(games: HomeGame[]) {
  return games.flatMap((game) =>
    game.inbox.seats
      .filter(
        ({ turn }) =>
          (turn.kind === 'collect' && !turn.canJudge) ||
          turn.kind === 'sent' ||
          turn.kind === 'passed',
      )
      .map((seat) => ({ game, seat })),
  );
}
