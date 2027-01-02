import { type ComponentRef, createRef, useLayoutEffect, useRef, useState } from 'react';
import type { View } from 'react-native';
import { duration, fade, flight, flip, jump, perspective, pop, show } from './reveal-timeline';

type Host = ComponentRef<typeof View>;
const supported = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';

function frames(offsets: number[], transform: (i: number) => string, alpha?: typeof fade) {
  const motion: { offset: number; transform?: string; opacity?: number }[] = offsets.map(
    (offset, i) => ({ offset, transform: transform(i) }),
  );
  // Opacity and transform have independent stops within the same effect.
  alpha?.inputRange.forEach((offset, i) => {
    motion.push({ offset, opacity: alpha.outputRange[i] });
  });
  return motion.sort((a, b) => a.offset - b.offset);
}

function at({ inputRange, outputRange }: typeof fade, t: number) {
  const end = inputRange.findIndex((offset, i) => i > 0 && offset >= t);
  const start = end - 1;
  const fraction = (t - inputRange[start]) / (inputRange[end] - inputRange[start]);
  return outputRange[start] + fraction * (outputRange[end] - outputRange[start]);
}

function scrapFrames(x: number, y: number) {
  const { drift, lift, degrees } = flight(x, y);
  // CSS interpolates the whole transform list. Split at every change of velocity.
  const stops = [...new Set([...drift.inputRange, ...lift.inputRange])];
  return frames(
    stops,
    (i) => {
      const t = stops[i];
      return `translateX(${at(drift, t)}px) translateY(${at(lift, t)}px) rotate(${degrees * t}deg)`;
    },
    fade,
  );
}

export function useBrowserReveal(
  reduce: boolean,
  scraps: readonly (readonly [number, number, string])[],
) {
  const [refs] = useState(() =>
    supported
      ? {
          crown: createRef<Host>(),
          winner: createRef<Host>(),
          quote: createRef<Host>(),
          scraps: scraps.map(() => createRef<Host>()),
        }
      : undefined,
  );
  const settled = useRef(reduce);
  useLayoutEffect(() => {
    if (reduce) settled.current = true;
    if (!refs || settled.current) return;
    const running: Animation[] = [];
    function play(node: Host | null, keyframes: Keyframe[]) {
      if (node instanceof Element) running.push(node.animate(keyframes, duration));
    }
    play(
      refs.crown.current,
      frames(
        jump.inputRange,
        (i) =>
          `translateY(${jump.translateY[i]}px) rotate(${jump.rotate[i]}) scale(${jump.scale[i]})`,
      ),
    );
    play(
      refs.winner.current,
      frames(pop.inputRange, (i) => `scale(${pop.outputRange[i]})`, show),
    );
    play(
      refs.quote.current,
      frames(
        flip.inputRange,
        (i) => `perspective(${perspective}px) rotateX(${flip.outputRange[i]})`,
        show,
      ),
    );
    for (const [i, [x, y]] of scraps.entries()) play(refs.scraps[i].current, scrapFrames(x, y));
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [reduce, refs, scraps]);
  return refs;
}
