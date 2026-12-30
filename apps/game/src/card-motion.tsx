import { useEffect, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Result } from '@fimb/contracts';
import { usePreferences } from './feedback/preferences';
import { Crown } from './crown';

export const ink = '#142736',
  mint = '#63ebc1',
  gold = '#ffce46',
  paper = '#fff9eb';

export function useReducedMotion() {
  const prefs = usePreferences();
  const [reduce, setReduce] = useState(true);
  useEffect(() => {
    let awaitingInitialValue = true;
    const listener = AccessibilityInfo.addEventListener('reduceMotionChanged', (value) => {
      awaitingInitialValue = false;
      setReduce(value);
    });
    AccessibilityInfo.isReduceMotionEnabled()
      .then((value) => {
        if (awaitingInitialValue) setReduce(value);
      })
      .catch(() => {});
    return () => {
      awaitingInitialValue = false;
      listener?.remove();
    };
  }, []);
  return reduce || prefs.reduce;
}

// A new pick or replay mounts at zero. Disabling motion settles it immediately.
export function useEntrance(enabled: boolean, duration: number) {
  const [progress] = useState(() => new Animated.Value(enabled ? 0 : 1));
  useEffect(() => {
    if (!enabled) {
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: Easing.linear,
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start();
    return () => animation.stop();
  }, [enabled, duration, progress]);
  return progress;
}

function Sentence({ prompt, card }: { prompt: string; card?: string }) {
  const [before, after] = prompt.split('____');
  return (
    <Text style={s.sentence}>
      {before}
      <Text style={s.fill}>{card ?? '____'}</Text>
      {after}
    </Text>
  );
}

export function Preview({
  prompt,
  card,
  reduce,
}: {
  prompt: string;
  card?: string;
  reduce: boolean;
}) {
  const progress = useEntrance(!reduce && !!card, 260);
  const inputRange = [0, 0.6, 1];
  const scale = progress.interpolate({ inputRange, outputRange: [0.96, 1.015, 1] });
  const translateY = progress.interpolate({ inputRange, outputRange: [9, -2, 0] });
  return (
    <Animated.View style={!reduce && card ? { transform: [{ translateY }, { scale }] } : undefined}>
      <Sentence prompt={prompt} card={card} />
    </Animated.View>
  );
}

function CheckStamp() {
  const progress = useEntrance(true, 220);
  const inputRange = [0, 0.56, 0.8, 1];
  const scale = progress.interpolate({ inputRange, outputRange: [1.48, 0.86, 1.07, 1] });
  const rotate = progress.interpolate({
    inputRange,
    outputRange: ['-22deg', '8deg', '-3deg', '0deg'],
  });
  return (
    <Animated.View
      aria-hidden
      style={[s.badge, { backgroundColor: mint, transform: [{ scale }, { rotate }] }]}
    >
      <Text style={s.initial}>✓</Text>
    </Animated.View>
  );
}

export function Choice({
  title,
  index,
  selected,
  reduce = true,
  disabled,
  onPress,
}: {
  title: string;
  index: number;
  selected: boolean;
  reduce?: boolean;
  disabled: boolean;
  onPress: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={title}
      accessibilityHint={selected ? 'Activate again to clear your pick.' : undefined}
      accessibilityState={{ selected, disabled }}
      aria-pressed={Platform.OS === 'web' ? selected : undefined}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.choice, selected && s.selected, pressed && { opacity: 0.8 }]}
    >
      {selected && !reduce ? (
        <CheckStamp />
      ) : (
        <View
          aria-hidden
          style={[
            s.badge,
            {
              backgroundColor: selected
                ? mint
                : ['#ffe294', '#ffb8a7', '#b4efe0', '#d8d2ff'][index % 4],
              transform: reduce
                ? undefined
                : [{ rotate: selected ? '0deg' : index % 2 ? '5deg' : '-5deg' }],
            },
          ]}
        >
          <Text style={s.initial}>{selected ? '✓' : 'ABCDEFG'[index]}</Text>
        </View>
      )}
      <Text style={[s.choiceText, selected && { color: paper }]}>{title}</Text>
    </Pressable>
  );
}

// One native timeline drives the crown and the paper scraps around its rim.
const scraps = [
  [-36, -30, mint],
  [-17, -43, '#ff826c'],
  [7, -46, paper],
  [30, -35, mint],
  [40, -9, '#b4a2ff'],
] as const;

function Trophy({ reduce }: { reduce: boolean }) {
  const progress = useEntrance(!reduce, 620);
  const inputRange = [0, 0.32, 0.58, 0.8, 1];
  const translateY = progress.interpolate({ inputRange, outputRange: [5, -9, 1, -3, 0] });
  const rotate = progress.interpolate({
    inputRange,
    outputRange: ['-16deg', '9deg', '-4deg', '2deg', '0deg'],
  });
  const scale = progress.interpolate({ inputRange, outputRange: [0.6, 1.12, 0.95, 1.04, 1] });
  const opacity = progress.interpolate({
    inputRange: [0, 0.12, 0.24, 0.65, 1],
    outputRange: [0, 0, 1, 1, 0],
  });
  return (
    <View pointerEvents="none">
      <Animated.View
        aria-hidden
        style={reduce ? undefined : { transform: [{ translateY }, { rotate }, { scale }] }}
      >
        <Crown width={76} />
      </Animated.View>
      {!reduce &&
        scraps.map(([x, y, backgroundColor]) => {
          const translateX = progress.interpolate({
            inputRange: [0, 0.12, 0.56, 1],
            outputRange: [0, 0, x, x * 1.1],
          });
          const lift = progress.interpolate({
            inputRange: [0, 0.12, 0.5, 1],
            outputRange: [0, 0, y, y + 19],
          });
          const spin = progress.interpolate({
            inputRange: [0, 1],
            outputRange: ['0deg', x > 0 ? '230deg' : '-210deg'],
          });
          return (
            <Animated.View
              key={x}
              aria-hidden
              style={[
                s.scrap,
                {
                  backgroundColor,
                  opacity,
                  transform: [{ translateX }, { translateY: lift }, { rotate: spin }],
                },
              ]}
            />
          );
        })}
    </View>
  );
}

export function WinningLine({ result, reduce }: { result: Result; reduce: boolean }) {
  const [replay, setReplay] = useState(0);
  const line = `${result.winner} won! ${result.prompt.replace('____', () => result.card)}`;
  useEffect(() => {
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(line);
  }, [line]);
  return (
    <View style={s.result}>
      <View style={s.row}>
        <Trophy key={replay} reduce={reduce} />
        <View style={{ flex: 1 }}>
          <Text style={s.overline}>LAST ROUND</Text>
          <Text style={s.winner}>{result.winner} won!</Text>
        </View>
      </View>
      <View style={s.quote}>
        <Sentence prompt={result.prompt} card={result.card} />
      </View>
      {!reduce && (
        <Pressable
          accessibilityRole="button"
          onPress={() => setReplay((n) => n + 1)}
          style={({ pressed }) => [s.replay, pressed && { opacity: 0.65 }]}
        >
          <Text style={s.initial}>↻ Replay reveal</Text>
        </Pressable>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  scrap: {
    position: 'absolute',
    left: 35,
    top: 31,
    width: 7,
    height: 12,
    borderRadius: 2,
    borderWidth: 1.5,
    borderColor: ink,
  },
  sentence: { fontFamily: 'Slab', fontSize: 21, lineHeight: 30, color: ink },
  fill: { color: '#066857' },
  choice: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    minHeight: 56,
    borderColor: ink,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 10,
    backgroundColor: '#fff',
  },
  selected: { backgroundColor: ink },
  choiceText: { fontSize: 16, fontWeight: '800', color: ink, flex: 1 },
  badge: {
    minWidth: 28,
    minHeight: 28,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 8,
    borderWidth: 1.5,
    borderColor: ink,
  },
  initial: { fontSize: 14, fontWeight: '900', color: ink },
  result: {
    marginTop: 14,
    backgroundColor: gold,
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 16,
    padding: 10,
    gap: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', gap: 8 },
  overline: { color: ink, fontWeight: '900', fontSize: 11, letterSpacing: 1.4 },
  winner: { fontFamily: 'Slab', fontSize: 22, lineHeight: 30, color: ink },
  quote: { backgroundColor: paper, borderRadius: 10, padding: 12 },
  replay: { minHeight: 44, justifyContent: 'center', alignItems: 'center', marginVertical: -6 },
});
