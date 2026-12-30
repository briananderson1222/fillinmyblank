import type { HomeFeed } from '@fimb/contracts';
import { turns } from './feed';

export const paths = {
  home: '/',
  profile: '/profile',
  social: '/friends',
  daily: '/daily',
  rewards: '/rewards',
  shop: '/shop',
  activity: '/activity',
  highlights: '/moments',
  matching: '/play',
  turn: '/turn',
} as const;
export type Destination = keyof typeof paths;
export type Place =
  | Exclude<Destination, 'turn'>
  | 'delete'
  | { circleId: string; seatId?: string; safety?: true; invites?: true };

export function destination(path: string) {
  return (Object.keys(paths) as Destination[]).find((name) => paths[name] === path);
}

// Only exact, public destinations. Invitation capabilities have their own handler.
export function linkedPage(url: string, origin: string) {
  if (url.startsWith(origin + '/')) return destination(url.slice(origin.length));
}

export function pageOf(place: Place): Destination {
  if (typeof place === 'object') return place.safety || place.invites ? 'profile' : 'turn';
  return place === 'delete' ? 'profile' : place;
}

export function resolvePage(page: Destination, feed: HomeFeed): Place {
  if (page === 'home' || page === 'profile' || page === 'social') return page;
  if (page === 'turn') {
    const { judging, hands } = turns(feed.games);
    const target = judging[0] ?? hands[0];
    return target
      ? { circleId: target.game.circleId, seatId: target.seat.mine ? undefined : target.seat.id }
      : 'home';
  }
  if (!feed.pilot || (page === 'matching' && !feed.pilot.matching)) return 'home';
  return page;
}
