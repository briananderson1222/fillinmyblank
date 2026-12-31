import { Animated, StyleSheet, Text, View } from 'react-native';
import { gold, mint, paper, useEntrance } from '../card-motion';

export const frames = {
  classic: { name: 'Classic', art: null, color: mint, accent: gold },
  tide: { name: 'High Tide', art: require('./tide.png'), color: '#087c86', accent: mint },
  orbit: { name: 'Starstruck', art: require('./orbit.png'), color: '#403063', accent: '#c0b2ff' },
  encore: { name: 'Encore', art: require('./encore.png'), color: '#911e40', accent: gold },
};
export type Frame = keyof typeof frames;
export function palette(frame: Frame, tint?: import('./image').ImageProps['tint']) {
  if (frame !== 'classic' || !tint) return frames[frame];
  const color = { ripple: '#87e3ff', eclipse: '#c0b2ff', sundae: '#ff9479' }[tint];
  return { ...frames.classic, color, accent: paper };
}

// Only this transparent layer moves. It sits above the finished PNG or
// native capture target, so even a mid-animation export is complete.
export function Flourish({ frame }: { frame: Exclude<Frame, 'classic'> }) {
  const progress = useEntrance(true, frame === 'encore' ? 850 : 1100);
  return (
    <View aria-hidden testID="postcard-motion" pointerEvents="none" style={s.scene}>
      {[0, 1, 2, 3, 4, 5].map((i) => {
        const side = i % 2 ? 1 : -1;
        const offset = i * 0.08;
        const timing = {
          inputRange: [offset, offset + 0.15, offset + 0.34, offset + 0.6],
          extrapolate: 'clamp' as const,
        };
        const opacity = progress.interpolate({ ...timing, outputRange: [0, 1, 1, 0] });
        const scale = progress.interpolate({ ...timing, outputRange: [0.3, 1.2, 0.9, 0.4] });
        const travel = progress.interpolate({
          ...timing,
          outputRange: [0, 0.18, 0.56, 1],
        });
        const transform =
          frame === 'orbit'
            ? [
                { translateX: Animated.multiply(travel, -78) },
                { translateY: Animated.multiply(travel, 40) },
              ]
            : frame === 'tide'
              ? [
                  { translateY: Animated.multiply(travel, -48) },
                  { translateX: Animated.multiply(travel, side * 14) },
                ]
              : [
                  {
                    rotate: travel.interpolate({
                      inputRange: [0, 1],
                      outputRange: ['-35deg', '55deg'],
                    }),
                  },
                ];
        return (
          <Animated.View
            key={i}
            style={{
              position: 'absolute',
              left: `${48 + side * (18 + Math.floor(i / 2) * 9)}%`,
              top:
                frame === 'tide' ? '70%' : frame === 'orbit' ? `${8 + i * 8}%` : `${56 - i * 7}%`,
              opacity,
              transform: [...transform, { scale }],
            }}
          >
            {frame === 'tide' ? (
              <View style={s.bubble} />
            ) : (
              <>
                {frame === 'orbit' && <View style={s.tail} />}
                <Text allowFontScaling={false} style={s.spark}>
                  ✦
                </Text>
              </>
            )}
          </Animated.View>
        );
      })}
    </View>
  );
}
const s = StyleSheet.create({
  scene: {
    position: 'absolute',
    top: 0,
    left: 0,
    width: '100%',
    aspectRatio: 2,
    overflow: 'hidden',
  },
  spark: { fontSize: 28, color: paper, lineHeight: 32 },
  bubble: {
    width: 14,
    height: 14,
    borderRadius: 7,
    borderWidth: 2,
    borderColor: paper,
    backgroundColor: mint,
  },
  tail: {
    position: 'absolute',
    width: 48,
    height: 4,
    borderRadius: 2,
    backgroundColor: gold,
    left: 10,
    top: 3,
    transform: [{ rotate: '-27deg' }],
  },
});
