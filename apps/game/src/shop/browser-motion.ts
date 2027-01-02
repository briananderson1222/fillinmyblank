import { type ComponentRef, createRef, useLayoutEffect, useRef, useState } from 'react';
import type { View } from 'react-native';
import { flight, gift, preview } from './timeline';

const supported = typeof Element !== 'undefined' && typeof Element.prototype.animate === 'function';

function useEntranceEffects(
  reduce: boolean,
  size: number,
  duration: number,
  frames: () => Keyframe[][],
) {
  // Each item or credited gift has its own mount. A resize or reduced motion
  // settles that mount permanently, even if the original settings return.
  const [initial] = useState(() => ({
    size,
    parts: supported
      ? frames().map((keyframes) => ({
          ref: createRef<ComponentRef<typeof View>>(),
          keyframes,
        }))
      : undefined,
  }));
  const settled = useRef(false);
  useLayoutEffect(() => {
    if (reduce || initial.size !== size) settled.current = true;
    if (!initial.parts || settled.current) return;
    const running: Animation[] = [];
    for (const { ref, keyframes } of initial.parts) {
      if (ref.current instanceof Element) running.push(ref.current.animate(keyframes, duration));
    }
    return () => {
      for (const animation of running) animation.cancel();
    };
  }, [initial, size, reduce, duration]);
  return initial.parts;
}

export function useBrowserGift(reduce: boolean, coins: number) {
  return useEntranceEffects(reduce, coins, gift.duration, () => [
    gift.inputRange.map((offset, i) => ({
      offset,
      transform: `translateY(${gift.lift[i]}px) translateX(${gift.slide[i]}px) rotate(${gift.tilt[i]})`,
    })),
    ...Array.from({ length: coins }, (_, n) => {
      const { x, y } = flight(n, coins);
      return gift.inputRange.map((offset, i) => ({
        offset,
        opacity: gift.opacity[i],
        transform: `translateX(${x[i]}px) translateY(${y[i]}px) scale(${gift.scale[i]})`,
      }));
    }),
  ]);
}

export function useBrowserPreview(reduce: boolean, scale: number) {
  const zoom = preview.zoom(scale);
  return useEntranceEffects(reduce, scale, preview.duration, () => [
    preview.inputRange.map((offset, i) => ({
      offset,
      transform: `scale(${zoom[i]}) rotate(${preview.tilt[i]})`,
    })),
    preview.inputRange.map((offset, i) => ({
      offset,
      transform: `translateX(${preview.slide[i]}px) rotate(${preview.turn[i]})`,
    })),
  ]);
}
