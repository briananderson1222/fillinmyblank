import { type ComponentRef, useLayoutEffect, useRef } from 'react';
import { Animated, Platform, StyleSheet, View } from 'react-native';
import { gold, ink, mint, paper, useEntrance } from '../card-motion';
import type { TableStyle, ShopBadge } from '@fimb/contracts';
import { ProfileBadge } from './badge';

type Props = { id: string | null };

export function ShopAvatar({ id }: Props) {
  if (!id) return null;
  const cat = id === 'miso',
    sun = id === 'sunny',
    pip = id === 'pipkin';
  const backgroundColor = cat ? '#ff9479' : pip ? '#c0b2ff' : sun ? gold : mint;
  return (
    <View style={s.frame} accessible accessibilityLabel={id}>
      {sun && <View style={[s.rays, { backgroundColor }]} />}
      {!sun &&
        [-1, 1].map((side) => (
          <View
            key={side}
            style={[
              s.ear,
              {
                backgroundColor,
                transform: [
                  { translateX: side * (cat ? 13 : 8) },
                  { rotate: `${side * (cat ? 45 : 32)}deg` },
                ],
              },
              cat ? s.cat : pip ? s.bunny : s.leaf,
            ]}
          />
        ))}
      <View style={[s.head, { backgroundColor }, sun && s.sun]}>
        <View style={s.shine} />
        {cat && <View style={s.stripes} />}
        <View style={s.eyes}>
          <View style={s.eye}>
            <View style={s.glint} />
          </View>
          <View style={[s.eye, sun && s.wink]}>{!sun && <View style={s.glint} />}</View>
        </View>
        <View style={[s.mouth, cat && s.nose]} />
        {pip && <View style={s.tooth} />}
        {[-1, 1].map((side) => (
          <View key={side} style={[s.blush, { transform: [{ translateX: side * 13 }] }]} />
        ))}
      </View>
    </View>
  );
}

export function CardBack({ id }: Props) {
  if (!id) return null;
  const night = id === 'eclipse',
    cherry = id === 'sundae';
  return (
    <View
      style={s.frame}
      accessible
      accessibilityLabel={night ? 'Midnight sun' : cherry ? 'Cherry on top' : 'Pool party'}
    >
      <View style={[s.back, { backgroundColor: night ? '#c0b2ff' : cherry ? '#ff9479' : mint }]}>
        <View style={[s.inset, night && { backgroundColor: ink }]}>
          <View style={[s.disc, { backgroundColor: cherry ? paper : gold }]} />
          {night ? (
            <View style={s.eclipse} />
          ) : cherry ? (
            <View style={s.cherry} />
          ) : (
            <View style={s.pool} />
          )}
        </View>
      </View>
    </View>
  );
}
export function TableLook({ look, reduce }: { look?: TableStyle; reduce: boolean }) {
  if (!look?.frame && !look?.companion) return null;
  return (
    <View
      aria-hidden
      style={{
        width: look.frame && look.companion ? 58 : 40,
        height: 43,
        flexDirection: 'row',
        alignItems: 'center',
        justifyContent: 'center',
      }}
    >
      {look.frame && (
        <View style={{ transform: [{ scale: 0.62 }, { rotate: '-9deg' }] }}>
          <CardBack id={look.frame} />
        </View>
      )}
      {look.companion && (
        <Sidekick key={look.companion} id={look.companion} reduce={reduce} inset={!!look.frame} />
      )}
    </View>
  );
}

type SidekickProps = { id: string; reduce: boolean; inset: boolean };
const duration = 480;
const inputRange = [0, 0.32, 0.58, 0.84, 1];
const translateY = [0, -7, 1, -3, 0];
const rotate = ['0deg', '12deg', '-6deg', '3deg', '0deg'];
const scale = 0.64;
const Sidekick =
  Platform.OS === 'web' &&
  typeof Element !== 'undefined' &&
  typeof Element.prototype.animate === 'function'
    ? BrowserSidekick
    : AnimatedSidekick;

// Both timelines interpolate linearly between the same poses.
const poses = inputRange.map((offset, i) => ({
  offset,
  transform: `translateY(${translateY[i]}px) scale(${scale}) rotate(${rotate[i]})`,
}));

function BrowserSidekick({ id, reduce, inset }: SidekickProps) {
  const node = useRef<ComponentRef<typeof View>>(null);
  const settled = useRef(reduce);
  useLayoutEffect(() => {
    if (reduce) settled.current = true;
    if (settled.current || !(node.current instanceof Element)) return;
    const entrance = node.current.animate(poses, duration);
    return () => entrance.cancel();
  }, [reduce]);
  return (
    <View ref={node} style={{ marginLeft: inset ? -34 : 0, transform: [{ scale }] }}>
      <ShopAvatar id={id} />
    </View>
  );
}

function AnimatedSidekick({ id, reduce, inset }: SidekickProps) {
  const t = useEntrance(!reduce, duration);
  return (
    <Animated.View
      style={{
        marginLeft: inset ? -34 : 0,
        transform: [
          { translateY: t.interpolate({ inputRange, outputRange: translateY }) },
          { scale },
          { rotate: t.interpolate({ inputRange, outputRange: rotate }) },
        ],
      }}
    >
      <ShopAvatar id={id} />
    </Animated.View>
  );
}

export function Swatch({ item }: { item: ShopBadge }) {
  if (item.slot === 'avatar') return <ShopAvatar id={item.id.slice(7)} />;
  if (item.slot === 'cardBack') return <CardBack id={item.id} />;
  return <ProfileBadge compact badge={item} />;
}
const outline = { borderWidth: 2, borderColor: ink };
const s = StyleSheet.create({
  frame: { width: 56, height: 62, alignItems: 'center', justifyContent: 'center' },
  ear: { ...outline, position: 'absolute', top: 1, width: 15, height: 25, borderRadius: 10 },
  cat: { top: 13, width: 16, height: 16, borderRadius: 3 },
  bunny: { height: 31 },
  leaf: { borderTopLeftRadius: 1, borderBottomRightRadius: 1 },
  rays: {
    ...outline,
    position: 'absolute',
    width: 40,
    height: 40,
    transform: [{ rotate: '45deg' }],
    borderRadius: 4,
  },
  head: {
    ...outline,
    marginTop: 11,
    width: 47,
    height: 39,
    borderRadius: 22,
    borderBottomWidth: 4,
    alignItems: 'center',
    justifyContent: 'center',
  },
  shine: {
    position: 'absolute',
    top: 3,
    left: 7,
    backgroundColor: '#ffffff9a',
    width: 9,
    height: 3,
    borderRadius: 3,
    transform: [{ rotate: '-25deg' }],
  },
  glint: {
    width: 2,
    height: 2,
    borderRadius: 1,
    marginLeft: 1,
    marginTop: 1,
    backgroundColor: paper,
  },
  stripes: {
    position: 'absolute',
    width: 8,
    top: 0,
    height: 6,
    borderLeftWidth: 2,
    borderRightWidth: 2,
    borderColor: '#ad463b',
    borderBottomLeftRadius: 3,
    borderBottomRightRadius: 3,
  },
  tooth: {
    position: 'absolute',
    height: 4,
    width: 5,
    bottom: 6,
    backgroundColor: paper,
    borderRadius: 1,
  },
  sun: { marginTop: 0, width: 43, height: 43 },
  eyes: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  eye: { width: 5, height: 8, borderRadius: 4, backgroundColor: ink },
  wink: { height: 3, transform: [{ rotate: '-15deg' }] },
  blush: {
    position: 'absolute',
    bottom: 8,
    width: 7,
    height: 4,
    borderRadius: 3,
    backgroundColor: '#d95362',
  },
  mouth: {
    marginTop: 2,
    width: 8,
    height: 5,
    backgroundColor: ink,
    borderBottomLeftRadius: 5,
    borderBottomRightRadius: 5,
  },
  nose: { width: 5, height: 5, borderRadius: 1, transform: [{ rotate: '45deg' }] },
  back: {
    ...outline,
    borderBottomWidth: 4,
    width: 42,
    height: 56,
    borderRadius: 8,
    padding: 3,
    transform: [{ rotate: '-9deg' }],
  },
  inset: {
    flex: 1,
    ...outline,
    borderRadius: 5,
    overflow: 'hidden',
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: paper,
  },
  disc: { ...outline, width: 23, height: 23, borderRadius: 14 },
  pool: {
    ...outline,
    width: 48,
    height: 25,
    borderRadius: 12,
    backgroundColor: '#79c7ff',
    position: 'absolute',
    bottom: -7,
    transform: [{ rotate: '-17deg' }],
  },
  eclipse: {
    position: 'absolute',
    width: 18,
    height: 18,
    borderRadius: 10,
    backgroundColor: ink,
    top: 7,
    right: 0,
  },
  cherry: {
    ...outline,
    width: 11,
    height: 11,
    borderRadius: 7,
    position: 'absolute',
    top: 3,
    backgroundColor: '#f04e60',
  },
});
