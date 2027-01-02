import { useCallback, useEffect, useEffectEvent, useRef, useState } from 'react';
import { BackHandler, Keyboard, Platform } from 'react-native';
import type { HomeFeed } from '@fimb/contracts';
import { destination, pageOf, paths, resolvePage, type Destination, type Place } from './routes';

const web = Platform.OS === 'web';
const titles: Record<Destination, string> = {
  home: 'All games',
  profile: 'Profile',
  social: 'Friends',
  daily: 'Daily Blank',
  rewards: 'Rewards',
  shop: 'Shop',
  activity: 'Activity',
  highlights: 'Winning moments',
  matching: 'Quick play',
  turn: 'Game',
};

type Entry = { place: Place; from?: Destination; index: number; group?: string };
function readLocation(feed: HomeFeed): Entry {
  const page = destination(location.pathname) ?? 'home';
  const state = history.state;
  const index = Number.isSafeInteger(state?.fimb) && state.fimb > 0 ? state.fimb : 0;
  return {
    place: resolvePage(page, feed),
    index,
    from: index ? destination(state.from) : undefined,
  };
}

function write(entry: Entry, replace: boolean) {
  // History can survive browser restarts. It only gets public paths and a depth.
  const state = { fimb: entry.index, from: entry.from && paths[entry.from] };
  const path = paths[pageOf(entry.place)];
  if (replace) history.replaceState(state, '', path);
  else history.pushState(state, '', path);
}

export function useNavigation(
  feed: HomeFeed,
  top: () => void,
  resumeMatching: boolean,
  link: Destination | undefined,
  consume: () => void,
) {
  const [screen, setScreen] = useState(() => {
    const initial: Entry = web ? readLocation(feed) : { place: 'home', index: 0 };
    if (resumeMatching) initial.place = 'matching';
    return { entry: initial, reverse: false };
  });
  const { entry, reverse } = screen;
  const current = useRef(entry);
  // Exact seats, moderation, invite and deletion screens never leave this dashboard.
  const [entries] = useState(() => new Map([[entry.index, entry]]));
  const show = useCallback(
    (next: Entry, backwards: boolean) => {
      if (!web) Keyboard.dismiss();
      current.current = next;
      entries.set(next.index, next);
      if (entries.size > 64) entries.delete(entries.keys().next().value ?? 0);
      setScreen({ entry: next, reverse: backwards });
      top();
    },
    [top, entries],
  );
  const navigate = useCallback(
    (place: Place, group?: string) => {
      const prev = current.current;
      const dest = pageOf(place);
      const last = pageOf(prev.place);
      if (place === prev.place && group === prev.group) return;
      // Cycling through hands is one visit to the table.
      const replace = dest === 'turn' && last === 'turn';
      const next = {
        place,
        group,
        index: prev.index + (replace ? 0 : 1),
        from: replace ? prev.from : last,
      };
      if (web) write(next, replace);
      show(next, false);
    },
    [show],
  );
  function home() {
    const next: Entry = { place: 'home', index: 0 };
    if (web) write(next, true);
    entries.clear();
    show(next, true);
  }
  function back() {
    const { index } = current.current;
    if (!index) return home();
    if (web) history.back();
    else show(entries.get(index - 1) ?? { place: 'home', index: 0 }, true);
  }

  const pop = useEffectEvent(() => {
    const next = readLocation(feed);
    const known = entries.get(next.index);
    const match = known && paths[pageOf(known.place)] === location.pathname;
    if (!match && paths[pageOf(next.place)] !== location.pathname) write(next, true);
    show(match ? known : next, next.index < current.current.index);
  });
  const hardware = useEffectEvent(() => {
    if (current.current.place === 'home') return false;
    back();
    return true;
  });
  useEffect(() => {
    if (web) {
      write(current.current, true);
      const listener = () => pop();
      window.addEventListener('popstate', listener);
      return () => window.removeEventListener('popstate', listener);
    }
    const listener = BackHandler.addEventListener('hardwareBackPress', () => hardware());
    return () => listener.remove();
  }, []);
  const open = useEffectEvent((target: Destination) => {
    const next = resolvePage(target, feed);
    if (next === 'home') home();
    else navigate(next);
    consume();
  });
  useEffect(() => {
    if (link) open(link);
  }, [link]);
  const title = titles[pageOf(entry.place)];
  useEffect(() => {
    if (web) document.title = title + ' · Fill in my Blank';
  }, [title]);
  const backLabel =
    !entry.from || entry.from === 'home'
      ? 'All games'
      : 'Back to ' + titles[entry.from].toLowerCase();
  return {
    place: entry.place,
    historyGroup: entry.group,
    back,
    backLabel,
    home,
    navigate,
    reverse,
  };
}
