import { useDismissOnBack } from '../feedback/back';
import { useBrowserPreview } from './browser-motion';
import { preview } from './timeline';
import { sets } from './sets';
import type { ShopBadge, ShopView } from '@fimb/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper, useEntrance } from '../card-motion';
import { Swatch } from './skins';

export function Balance({ view, reduce }: { view: ShopView; reduce: boolean }) {
  const credit = view.gift?.credited && view.gift.claimed ? view.gift.coins : 0;
  const [pending, setPending] = useState(credit);
  const counting = pending > 0;
  useEffect(() => {
    if (!counting) return;
    if (reduce || !credit) {
      setPending(0);
      return;
    }
    const timers = Array.from({ length: credit }, (_, i) =>
      setTimeout(() => setPending(credit - i - 1), 550 + i * 90),
    );
    return () => timers.forEach(clearTimeout);
  }, [counting, credit, reduce]);
  const total = view.balance - (reduce ? 0 : pending);
  return (
    <Text style={s.balance}>
      {total} Laugh Coin{total === 1 ? '' : 's'}
    </Text>
  );
}

export function Showcase({
  item,
  children,
  small,
  reduce,
}: {
  item: ShopBadge;
  children: ReactNode;
  small: boolean;
  reduce: boolean;
}) {
  const scale = small ? 1.4 : 1.93;
  const parts = useBrowserPreview(reduce, scale);
  const t = useEntrance(!reduce && !parts, preview.duration);
  const { inputRange } = preview;
  return (
    <View
      aria-hidden
      pointerEvents="none"
      style={[s.stage, { height: small ? 104 : 148, backgroundColor: item.color }]}
    >
      {[0, 15, 30, 45, 60, 75, 90, 105, 120, 135, 150, 165].map((angle) => (
        <View key={angle} style={[s.ray, { transform: [{ rotate: `${angle}deg` }] }]} />
      ))}
      <View style={s.shadow} />
      <Text allowFontScaling={false} style={s.spark}>
        ✦
      </Text>
      <Text allowFontScaling={false} style={[s.spark, { left: '72%', top: '10%', fontSize: 21 }]}>
        ✦
      </Text>
      <Animated.View
        ref={parts?.[0].ref}
        style={{
          transform: [
            {
              scale: t.interpolate({
                inputRange,
                outputRange: preview.zoom(scale),
              }),
            },
            { rotate: t.interpolate({ inputRange, outputRange: preview.tilt }) },
          ],
        }}
      >
        <Swatch item={item} />
      </Animated.View>
      {children && (
        <Animated.View
          ref={parts?.[1].ref}
          style={[
            s.fit,
            !reduce && {
              transform: [
                { translateX: t.interpolate({ inputRange, outputRange: preview.slide }) },
                { rotate: t.interpolate({ inputRange, outputRange: preview.turn }) },
              ],
            },
          ]}
        >
          {children}
        </Animated.View>
      )}
    </View>
  );
}

export function Collections({
  view,
  choose,
  busy,
}: {
  busy: boolean;
  view: ShopView;
  choose: (item: ShopBadge) => void;
}) {
  const [expanded, setExpanded] = useState(false);
  useDismissOnBack(expanded, () => setExpanded(false));
  const season = Math.floor((Number(view.gift?.day.slice(5, 7) ?? 1) - 1) / 3);
  const ordered = [...sets.slice(season), ...sets.slice(0, season)];
  return (
    <View>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded }}
        onPress={() => setExpanded(!expanded)}
        style={[s.summary, { alignSelf: 'flex-start', columnGap: 14 }]}
      >
        <Text style={s.set}>
          ✦ {ordered[0]?.[0]} ·{' '}
          {ordered[0]?.slice(1).filter((id) => view.owned.includes(id)).length}/2
        </Text>
        <Text style={s.more}>
          {expanded ? 'Close' : 'Win effects'} {expanded ? '−' : '+'}
        </Text>
      </Pressable>
      {expanded && (
        <>
          <Text style={s.note}>
            Collect both pieces, then wear the card back for a burst on your wins. The featured set
            changes each season. All sets stay available.
          </Text>
          {ordered.map(([name, back, piece]) => {
            const items = view.badges.filter((b) => b.id === back || b.id === piece);
            const missing = items.find((b) => !view.owned.includes(b.id));
            const target = missing ?? items.find((b) => b.id === back);
            return (
              target && (
                <Pressable
                  key={name}
                  accessibilityRole="button"
                  disabled={busy}
                  onPress={() => choose(target)}
                  style={s.summary}
                >
                  <View style={{ flex: 1 }}>
                    <Text style={s.set}>{name}</Text>
                    <Text style={s.note}>{items.map((b) => b.name).join(' + ')}</Text>
                  </View>
                  <Text style={s.more}>
                    {missing ? 'Preview ›' : view.cardBack === back ? '✓ Active' : 'Wear ›'}
                  </Text>
                </Pressable>
              )
            );
          })}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  balance: { fontFamily: 'Slab', color: ink, fontSize: 18, maxWidth: '100%' },
  stage: { alignItems: 'center', justifyContent: 'center', overflow: 'hidden' },
  ray: { width: 18, height: 560, position: 'absolute', backgroundColor: '#ffffff38' },
  spark: { position: 'absolute', left: '16%', top: '29%', fontSize: 32, color: paper },
  shadow: {
    position: 'absolute',
    bottom: '6%',
    backgroundColor: '#14273640',
    borderRadius: 100,
    width: 96,
    height: 10,
  },
  fit: {
    position: 'absolute',
    bottom: 8,
    right: 8,
    padding: 7,
    borderRadius: 40,
    backgroundColor: paper,
    borderColor: ink,
    borderWidth: 2,
  },
  summary: {
    minHeight: 48,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    gap: 6,
    paddingHorizontal: 6,
    paddingVertical: 4,
  },
  set: { color: gold, fontWeight: '900', fontSize: 15 },
  more: { color: mint, fontWeight: '800', fontSize: 14 },
  note: { color: paper, fontSize: 14 },
});
