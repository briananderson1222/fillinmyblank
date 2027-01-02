import { useBrowserGift } from './browser-motion';
import { gift as opening, flight } from './timeline';
import { giftMark } from './sets';
import type { ShopView } from '@fimb/contracts';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { actionTarget } from '../action-target';
import { gold, ink, mint, paper, useEntrance, useReducedMotion } from '../card-motion';

type Gift = NonNullable<ShopView['gift']>;
// Mount only for a confirmed claim made while this gift was on screen.
function OpenGift({ coins, color, reduce }: { coins: number; color: string; reduce: boolean }) {
  const parts = useBrowserGift(reduce, coins);
  const t = useEntrance(!reduce && !parts, opening.duration);
  if (reduce) return <View style={[s.lid, { backgroundColor: color }, s.open]} />;
  const { inputRange } = opening;
  const lift = t.interpolate({ inputRange, outputRange: opening.lift });
  const tilt = t.interpolate({ inputRange, outputRange: opening.tilt });
  const slide = t.interpolate({ inputRange, outputRange: opening.slide });
  const opacity = t.interpolate({ inputRange, outputRange: opening.opacity });
  return (
    <>
      <Animated.View
        ref={parts?.[0].ref}
        style={[
          s.lid,
          {
            backgroundColor: color,
            transform: [{ translateY: lift }, { translateX: slide }, { rotate: tilt }],
          },
        ]}
      />
      {Array.from({ length: coins }, (_, n) => {
        const path = flight(n, coins);
        const x = t.interpolate({ inputRange, outputRange: path.x });
        const y = t.interpolate({ inputRange, outputRange: path.y });
        const scale = t.interpolate({ inputRange, outputRange: opening.scale });
        return (
          <Animated.View
            testID="gift-coin"
            ref={parts?.[n + 1]?.ref}
            key={path.dx}
            style={[
              s.coin,
              { opacity, transform: [{ translateX: x }, { translateY: y }, { scale }] },
            ]}
          >
            <Text allowFontScaling={false} style={s.star}>
              ★
            </Text>
          </Animated.View>
        );
      })}
    </>
  );
}
const weekdays = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];

function Stamps({ gift }: { gift: Gift }) {
  const today = (new Date(gift.day).getUTCDay() + 6) % 7;
  return (
    <View style={s.stamps} testID="gift-week">
      {gift.week?.map(({ coins, claimed }, i) => {
        const past = i < today && !claimed;
        const label = claimed
          ? 'claimed'
          : past
            ? 'passed'
            : `${coins} coin${coins === 1 ? '' : 's'}`;
        return (
          <View
            key={weekdays[i]}
            accessible
            accessibilityLabel={`${weekdays[i]}${i === today ? ', today' : ''}, ${label}`}
            style={[
              s.day,
              claimed && { backgroundColor: mint },
              i === today && { backgroundColor: gold },
            ]}
          >
            <Text style={s.letter} aria-hidden>
              {weekdays[i][0]}
            </Text>
            <Text style={s.value} aria-hidden>
              {claimed ? '✓' : past ? '–' : coins}
            </Text>
          </View>
        );
      })}
    </View>
  );
}
export function DailyGift({
  gift,
  busy,
  claiming,
  open,
}: {
  gift: Gift;
  busy: boolean;
  claiming: boolean;
  open: () => void;
}) {
  const reduce = useReducedMotion();
  const { claimed, theme, coins } = gift;
  const reveal = claimed && gift.credited;
  const reset = new Date(gift.resetsAt).toLocaleTimeString(undefined, {
    hour: 'numeric',
    minute: '2-digit',
  });
  const labels = {
    daily: 'Daily gift',
    weekend: 'Weekend gift',
    holiday: 'Holiday gift',
    event: 'Special delivery',
  };
  const color = { daily: mint, weekend: '#c6b2ff', holiday: '#ff967a', event: gold }[theme];
  const reward = `${coins} Laugh Coin${coins === 1 ? '' : 's'}`;
  return (
    <View style={s.wrap}>
      <View style={s.art} aria-hidden pointerEvents="none">
        <View style={[s.box, { backgroundColor: color }]}>
          <View style={s.ribbon} />
          {reveal ? (
            <OpenGift coins={Math.min(3, coins)} color={color} reduce={reduce} />
          ) : (
            <View style={[s.lid, { backgroundColor: color }, claimed && s.open]} />
          )}
          {theme === 'event' && !claimed ? (
            <View style={s.eclipse}>
              <View style={s.moon} />
            </View>
          ) : (
            <Text style={[s.mark, claimed && s.check]} allowFontScaling={false}>
              {claimed ? '✓' : theme === 'holiday' ? '✦' : '★'}
            </Text>
          )}
        </View>
      </View>
      <View style={{ flexGrow: 1, flexBasis: 85, gap: 2 }}>
        <Text style={[s.kicker, { color }]}>{labels[theme]}</Text>
        <Text style={s.title}>{gift.title}</Text>
        {claimed ? (
          <Text style={s.note} accessibilityLiveRegion="polite">
            {reveal ? reward + ' added' : 'Already claimed'} · Next gift at {reset}
          </Text>
        ) : null}
        {claimed && gift.week && (
          <Text style={s.perk}>{giftMark(gift.day)} Win confetti until reset</Text>
        )}
      </View>
      {!claimed && (
        <Pressable
          onPress={open}
          accessibilityLabel={claiming ? 'Claiming…' : `Claim ${reward}`}
          accessibilityState={{ busy: claiming }}
          accessibilityRole="button"
          disabled={busy}
          style={({ pressed }) => [s.button, (pressed || busy) && { opacity: 0.6 }]}
        >
          <Text style={s.label}>
            {claiming ? 'Claiming…' : `Claim ${coins} coin${coins === 1 ? '' : 's'}`}
          </Text>
        </Pressable>
      )}
      {gift.week && <Stamps gift={gift} />}
    </View>
  );
}
const s = StyleSheet.create({
  stamps: { width: '100%', flexDirection: 'row', gap: 4, flexWrap: 'wrap' },
  day: {
    flexGrow: 1,
    minWidth: 24,
    paddingVertical: 2,
    alignItems: 'center',
    borderRadius: 7,
    backgroundColor: '#b9cbd3',
  },
  letter: { fontSize: 11, color: ink, fontWeight: '700' },
  value: { fontSize: 14, color: ink, fontWeight: '900' },
  perk: { fontSize: 13, color: mint, fontWeight: '800' },
  wrap: {
    flexDirection: 'row',
    gap: 8,
    zIndex: 2,
    flexWrap: 'wrap',
    alignItems: 'center',
    paddingVertical: 9,
    paddingHorizontal: 10,
    backgroundColor: '#223d4d',
    borderRadius: 16,
  },
  art: { width: 49, alignItems: 'center', paddingTop: 7, transform: [{ rotate: '-9deg' }] },
  box: {
    width: 42,
    height: 38,
    borderRadius: 6,
    borderColor: ink,
    borderWidth: 2,
    alignItems: 'center',
    justifyContent: 'center',
  },
  lid: {
    position: 'absolute',
    width: 48,
    height: 12,
    top: -5,
    borderColor: ink,
    borderRadius: 4,
    borderWidth: 2,
  },
  open: { top: -16, transform: [{ translateX: -6 }, { rotate: '-16deg' }] },
  coin: {
    position: 'absolute',
    top: 2,
    width: 19,
    height: 19,
    borderRadius: 10,
    borderColor: ink,
    borderWidth: 1.5,
    backgroundColor: gold,
    alignItems: 'center',
    justifyContent: 'center',
    zIndex: 1,
  },
  star: { fontSize: 12, lineHeight: 14, color: ink, fontWeight: '900' },
  ribbon: { position: 'absolute', width: 10, top: 0, bottom: 0, backgroundColor: paper },
  eclipse: { width: 22, height: 22, borderRadius: 11, backgroundColor: paper, marginTop: 5 },
  moon: { width: 21, height: 21, borderRadius: 11, backgroundColor: ink, marginLeft: 4 },
  mark: { color: ink, fontSize: 20, marginTop: 5, fontWeight: '900' },
  check: { fontSize: 23, marginTop: 0 },
  kicker: { fontSize: 13, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  title: { fontFamily: 'Slab', color: paper, fontSize: 16 },
  button: {
    ...actionTarget,
    alignSelf: 'center',
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 7,
    borderRadius: 12,
    backgroundColor: gold,
  },
  label: { color: ink, fontWeight: '800', fontSize: 13, flexShrink: 1 },
  note: { color: paper, fontSize: 14 },
});
