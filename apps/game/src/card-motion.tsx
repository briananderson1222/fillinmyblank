import { actionTarget } from './action-target';
import { useEffect, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Easing,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Result } from '@fimb/contracts';
import { usePreferences } from './feedback/preferences';
import { BotFace, type Bot } from './matching/cast';
import { CardFace, Crown } from './crown';
import { useBrowserReveal } from './browser-reveal';
import * as timeline from './reveal-timeline';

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
  const settled = useRef(!enabled);
  useEffect(() => {
    if (settled.current) return;
    if (!enabled) {
      settled.current = true;
      progress.setValue(1);
      return;
    }
    const animation = Animated.timing(progress, {
      toValue: 1,
      duration,
      easing: Easing.linear,
      useNativeDriver: Platform.OS !== 'web',
    });
    animation.start(({ finished }) => {
      // Cleanup can interrupt an entrance before Strict Mode restarts the effect.
      if (finished) settled.current = true;
    });
    return () => animation.stop();
  }, [enabled, duration, progress]);
  return progress;
}

function Sentence({ prompt, card }: { prompt: string; card?: string }) {
  const [before, after] = prompt.split('____');
  return (
    <Text style={s.sentence}>
      {before}
      <Text style={card ? s.fill : s.blank}>{card ?? '____'}</Text>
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

// A single anticipatory hop when a ballot becomes available. No winner yet.
export function JudgeCue({ reduce, width }: { reduce: boolean; width: number }) {
  const cue = useEntrance(!reduce, 620);
  const inputRange = [0, 0.18, 0.46, 0.69, 0.85, 1];
  const translateY = cue.interpolate({ inputRange, outputRange: [0, 2, -width * 0.13, 1, -2, 0] });
  const rotate = cue.interpolate({
    inputRange,
    outputRange: ['0deg', '-9deg', '11deg', '-5deg', '2deg', '0deg'],
  });
  const scaleY = cue.interpolate({ inputRange, outputRange: [1, 0.83, 1.12, 0.9, 1.04, 1] });
  return (
    <Animated.View
      pointerEvents="none"
      aria-hidden
      style={!reduce && { transform: [{ translateY }, { rotate }, { scaleY }] }}
    >
      <Crown width={width} />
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
      style={[s.badge, { backgroundColor: ink, transform: [{ scale }, { rotate }] }]}
    >
      <Text style={[s.initial, { color: mint }]}>✓</Text>
    </Animated.View>
  );
}

export function Reaction({ picked, reduce }: { picked: boolean; reduce: boolean }) {
  const progress = useEntrance(!reduce, 340);
  const inputRange = [0, 0.44, 0.75, 1];
  const translateY = progress.interpolate({ inputRange, outputRange: [6, -6, 1, 0] });
  const rotate = progress.interpolate({
    inputRange,
    outputRange: ['9deg', '-7deg', '3deg', '0deg'],
  });
  return (
    <Animated.View
      pointerEvents="none"
      aria-hidden
      style={!reduce && { transform: [{ translateY }, { rotate }] }}
    >
      <CardFace laughing={picked} />
    </Animated.View>
  );
}

// A horizontal pull previews a card. Leave vertical drags to the scroll view
// and the system edge to back navigation. No gesture can submit a move.
function usePull(enabled: boolean, reduce: boolean, preview: () => void) {
  const [pull] = useState(() => new Animated.Value(0));
  useEffect(() => () => pull.stopAnimation(), [pull]);
  function reset() {
    if (reduce) pull.setValue(0);
    else
      Animated.spring(pull, {
        toValue: 0,
        speed: 26,
        bounciness: 6,
        useNativeDriver: Platform.OS !== 'web',
      }).start();
  }
  // RN Web dispatches a click after a mouse drag, even if the
  // responder took over from the Pressable. Keep keyboard clicks intact.
  const dragged = useRef(false);
  const pan = PanResponder.create({
    onStartShouldSetPanResponderCapture: () => {
      dragged.current = false;
      return false;
    },
    onPanResponderGrant: () => {
      dragged.current = true;
    },
    onMoveShouldSetPanResponderCapture: (_, g) =>
      enabled &&
      g.numberActiveTouches === 1 &&
      Math.abs(g.dx) >= 10 &&
      Math.abs(g.dx) > Math.abs(g.dy) * 2,
    onPanResponderMove: (_, { dx }) => {
      if (!reduce) pull.setValue(Math.max(-24, Math.min(24, dx * 0.45)));
    },
    onPanResponderRelease: (_, { dx, dy }) => {
      reset();
      if (enabled && Math.abs(dx) >= 28 && Math.abs(dx) > Math.abs(dy) * 1.5) preview();
    },
    onPanResponderTerminate: reset,
  });
  return { pull, dragged, handlers: pan.panHandlers };
}

// Keep the same press target mounted through taps, keyboard selection and Undo.
export function useLift(selected: boolean, reduce: boolean) {
  const [level] = useState(() => new Animated.Value(selected ? 1 : 0));
  const previous = useRef(selected);
  useEffect(() => {
    const toValue = selected ? 1 : 0;
    const changed = previous.current !== selected;
    previous.current = selected;
    if (reduce || !changed) {
      level.setValue(toValue);
      return;
    }
    const lift = Animated.spring(level, {
      toValue,
      speed: 32,
      bounciness: 7,
      useNativeDriver: Platform.OS !== 'web',
    });
    lift.start();
    return () => lift.stop();
  }, [selected, reduce, level]);
  return level;
}

export function Choice({
  title,
  index,
  selected,
  reduce = true,
  disabled,
  onPress,
  onPreview,
  prompt,
}: {
  title: string;
  index: number;
  selected: boolean;
  reduce?: boolean;
  disabled: boolean;
  onPress: () => void;
  onPreview?: () => void;
  prompt?: boolean;
}) {
  const { pull, dragged, handlers } = usePull(!disabled && !!onPreview, reduce, () =>
    onPreview?.(),
  );
  const lift = useLift(selected, reduce);
  const delay = Math.min(index, 6) * 0.07;
  // After this card settles, every output is clamped. On web, stop scheduling
  // frames there and rescale the stops to keep the original 490 ms deal cadence.
  const end = delay + 0.58;
  const finish = Platform.OS === 'web' && onPreview ? end : 1;
  const deal = useEntrance(!reduce, 490 * finish);
  const inputRange = [delay / finish, (delay + 0.4) / finish, end / finish];
  const translateY = deal.interpolate({
    inputRange,
    outputRange: [25, -2, 0],
    extrapolate: 'clamp',
  });
  const rotate = deal.interpolate({
    inputRange,
    outputRange: index % 2 ? ['-5deg', '0.6deg', '0deg'] : ['5deg', '-0.6deg', '0deg'],
    extrapolate: 'clamp',
  });
  const lean = pull.interpolate({ inputRange: [-24, 24], outputRange: ['-3deg', '3deg'] });
  const raise = lift.interpolate({ inputRange: [0, 1], outputRange: [0, -3] });
  const scale = lift.interpolate({ inputRange: [0, 0.45, 1], outputRange: [1, 0.975, 1.008] });
  const opacity = deal.interpolate({
    inputRange: [delay / finish, (delay + 0.32) / finish],
    outputRange: [0, 1],
    extrapolate: 'clamp',
  });
  return (
    <Animated.View
      {...(onPreview && handlers)}
      style={
        !reduce && {
          opacity,
          transform: [
            { translateX: pull },
            { translateY: Animated.add(translateY, raise) },
            { rotate },
            { rotateZ: lean },
            { scale },
          ],
        }
      }
    >
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={title}
        accessibilityHint={selected ? 'Activate again to clear your pick.' : 'Preview this card.'}
        accessibilityState={{ selected, disabled }}
        aria-pressed={Platform.OS === 'web' ? selected : undefined}
        disabled={disabled}
        onPress={({ nativeEvent }) => {
          if (
            Platform.OS === 'web' &&
            dragged.current &&
            'detail' in nativeEvent &&
            nativeEvent.detail
          )
            return;
          onPress();
        }}
        style={({ pressed }) => [
          s.choice,
          prompt && s.promptChoice,
          selected && s.selected,
          pressed && s.pressed,
        ]}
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
                  ? ink
                  : ['#ffe294', '#ffb8a7', '#b4efe0', '#d8d2ff'][index % 4],
                transform: selected ? undefined : [{ rotate: index % 2 ? '5deg' : '-5deg' }],
              },
            ]}
          >
            <Text style={[s.initial, selected && { color: mint }]}>
              {selected ? '✓' : 'ABCDEFG'[index]}
            </Text>
          </View>
        )}
        <Text style={prompt ? s.promptText : s.choiceText}>{title}</Text>
      </Pressable>
    </Animated.View>
  );
}

// One finite timeline per confirmed result or local replay. The next hand
// remains interactive during the wind-up, jump and falling confetti.
const scraps = [
  [-72, -37, mint],
  [-54, -59, '#ff826c'],
  [-35, -72, paper],
  [-8, -63, mint],
  [20, -73, '#ff826c'],
  [39, -58, '#b4a2ff'],
  [64, -47, mint],
  [76, -22, paper],
  [-62, -12, '#b4a2ff'],
  [48, -23, '#ff826c'],
] as const;

type RevealProps = {
  look?: import('react').ReactNode;
  burst?: string[];
  result: Result;
  reduce: boolean;
  stars?: number;
  bot?: Bot;
  remark?: string;
};

function Reveal({ look, burst, result, reduce, stars, bot, remark }: RevealProps) {
  const refs = useBrowserReveal(reduce, scraps);
  // Leave settled styles underneath browser effects so they need no forwards fill.
  const progress = useEntrance(!reduce && !refs, timeline.duration);
  const { inputRange } = timeline.jump;
  const translateY = progress.interpolate({ inputRange, outputRange: timeline.jump.translateY });
  const rotate = progress.interpolate({ inputRange, outputRange: timeline.jump.rotate });
  const scale = progress.interpolate({ inputRange, outputRange: timeline.jump.scale });
  const pop = progress.interpolate(timeline.pop);
  const show = progress.interpolate(timeline.show);
  const opacity = progress.interpolate(timeline.fade);
  const flip = progress.interpolate(timeline.flip);
  return (
    <>
      <View style={s.row}>
        <View pointerEvents="none">
          <Animated.View
            ref={refs?.crown}
            aria-hidden
            style={!reduce && { transform: [{ translateY }, { rotate }, { scale }] }}
          >
            {bot ? (
              <View
                style={{ width: 84, height: 90, justifyContent: 'flex-end', alignItems: 'center' }}
              >
                <BotFace bot={bot} size={74} />
                <View
                  style={{
                    position: 'absolute',
                    top: -6,
                    right: -2,
                    transform: [{ rotate: '15deg' }],
                  }}
                >
                  <Crown width={42} />
                </View>
              </View>
            ) : (
              <Crown width={94} />
            )}
          </Animated.View>
          {!reduce &&
            scraps.map(([x, y, backgroundColor], i) => {
              const path = timeline.flight(x, y);
              const translateX = progress.interpolate(path.drift);
              const lift = progress.interpolate(path.lift);
              const spin = progress.interpolate({
                inputRange: [0, 1],
                outputRange: ['0deg', `${path.degrees}deg`],
              });
              return (
                <Animated.View
                  key={x}
                  ref={refs?.scraps[i]}
                  aria-hidden
                  style={[
                    s.scrap,
                    burst && { width: 24, height: 24, borderWidth: 0 },
                    {
                      backgroundColor: burst ? 'transparent' : backgroundColor,
                      opacity,
                      transform: [{ translateX }, { translateY: lift }, { rotate: spin }],
                    },
                  ]}
                >
                  {burst && (
                    <Text
                      allowFontScaling={false}
                      style={{ color: i % 2 ? ink : '#85265b', fontSize: 21 }}
                    >
                      {burst[i % burst.length]}
                    </Text>
                  )}
                </Animated.View>
              );
            })}
        </View>
        <View style={{ flex: 1, gap: 2 }}>
          <View style={s.row}>
            <Text style={s.overline}>LAST ROUND</Text>
            {burst && (
              <Text aria-hidden style={s.initial}>
                {burst.join(' ')}
              </Text>
            )}
            {look}
          </View>
          <Animated.View
            ref={refs?.winner}
            style={!reduce && { opacity: show, transform: [{ scale: pop }] }}
          >
            <Text style={[s.winner, bot && { fontSize: 19, lineHeight: 26 }]}>
              {result.winner} won!
            </Text>
            {remark && <Text style={s.initial}>{bot ? `“${remark}”` : remark}</Text>}
            {stars !== undefined && (
              <Text style={s.initial}>
                Your score · {stars} {stars === 1 ? 'star' : 'stars'}
              </Text>
            )}
          </Animated.View>
        </View>
      </View>
      <Animated.View
        ref={refs?.quote}
        style={[
          s.quote,
          !reduce && {
            opacity: show,
            transform: [{ perspective: timeline.perspective }, { rotateX: flip }],
          },
        ]}
      >
        <Sentence prompt={result.prompt} card={result.card} />
      </Animated.View>
    </>
  );
}

export function WinningLine(props: RevealProps) {
  const { result, reduce } = props;
  const [replay, setReplay] = useState(0);
  const line = `${result.winner} won! ${result.prompt.replace('____', () => result.card)}`;
  useEffect(() => {
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(line);
  }, [line]);
  return (
    <View style={s.result}>
      <Reveal key={replay} {...props} />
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
    left: 43,
    top: 42,
    width: 7,
    height: 12,
    borderRadius: 2,
    borderWidth: 1.5,
    borderColor: ink,
  },
  sentence: { fontFamily: 'Slab', fontSize: 20, lineHeight: 27, color: ink },
  blank: { color: '#0b806b' },
  fill: { color: '#056353', backgroundColor: '#bbf6df' },
  choice: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    minHeight: 50,
    borderColor: ink,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderBottomColor: '#091a28',
    borderRadius: 14,
    paddingHorizontal: 12,
    paddingVertical: 8,
    backgroundColor: paper,
  },
  selected: { backgroundColor: mint, borderBottomColor: '#118471' },
  promptChoice: { minHeight: 60, paddingVertical: 9 },
  promptText: { fontFamily: 'Slab', color: ink, fontSize: 17, lineHeight: 24, flex: 1 },
  pressed: { borderBottomWidth: 2, marginTop: 2 },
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
  quote: {
    backgroundColor: paper,
    borderRadius: 10,
    padding: 12,
    borderWidth: 2,
    borderColor: ink,
  },
  replay: { ...actionTarget, alignSelf: 'center', alignItems: 'center', marginVertical: -6 },
});
