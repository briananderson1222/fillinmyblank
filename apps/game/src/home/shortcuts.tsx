import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { CardFace, Crown } from '../crown';
import type { Feature } from './features';

function Pair() {
  return (
    <View style={styles.pair} aria-hidden>
      {[mint, gold].map((color, i) => (
        <View
          key={color}
          style={[
            styles.head,
            {
              backgroundColor: color,
              borderRadius: i ? 18 : 8,
              transform: [{ rotate: i ? '10deg' : '-10deg' }],
            },
          ]}
        >
          <View style={styles.stem} />
          <View style={styles.signal} />
          <View style={styles.eye} />
          <View style={[styles.eye, i === 1 && { height: 2 }]} />
          <View style={styles.smile} />
        </View>
      ))}
    </View>
  );
}

export function QuickPlay({ bots, open }: { bots: boolean; open: () => void }) {
  const label = bots ? 'Play with bots' : 'Quick play & parties';
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={open}
      style={({ pressed }) => [styles.quick, pressed && styles.pressed]}
    >
      {bots ? <Pair /> : <CardFace laughing width={54} />}
      <Text style={[styles.label, { flex: 1, textAlign: 'left', fontSize: 17 }]}>{label}</Text>
      <Text aria-hidden style={styles.arrow}>
        →
      </Text>
    </Pressable>
  );
}

const links = [
  ['highlights', 'Winning moments', 'Moments'],
  ['shop', 'Badge shop', 'Shop'],
  ['activity', 'Activity & reminders', 'Activity'],
] as const;

export function Extras({ open }: { open: (page: Feature) => void }) {
  return (
    <View style={styles.tools}>
      {links.map(([id, title, label]) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={title}
          onPress={() => open(id)}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <View style={styles.icon} aria-hidden>
            {id === 'highlights' ? (
              <Crown width={38} />
            ) : id === 'shop' ? (
              <View style={styles.bag}>
                <View style={styles.handle} />
                <Text allowFontScaling={false} style={styles.star}>
                  ★
                </Text>
              </View>
            ) : (
              <View style={styles.bubble}>
                <View style={styles.tail} />
                {[0, 1, 2].map((i) => (
                  <View key={i} style={styles.dot} />
                ))}
              </View>
            )}
          </View>
          <Text style={styles.label}>{label}</Text>
        </Pressable>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  quick: {
    minHeight: 68,
    paddingHorizontal: 14,
    paddingVertical: 10,
    flexDirection: 'row',
    alignItems: 'center',
    gap: 10,
    borderRadius: 16,
    backgroundColor: '#243f50',
  },
  pair: { flexDirection: 'row', alignItems: 'center', paddingTop: 6 },
  head: {
    width: 31,
    height: 28,
    borderWidth: 2,
    borderColor: ink,
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 6,
  },
  stem: { position: 'absolute', top: -7, width: 2, height: 6, backgroundColor: paper },
  signal: {
    position: 'absolute',
    top: -10,
    width: 6,
    height: 6,
    borderRadius: 3,
    backgroundColor: '#ff957b',
  },
  eye: { width: 4, height: 6, borderRadius: 3, backgroundColor: ink },
  smile: {
    position: 'absolute',
    width: 8,
    height: 3,
    bottom: 3,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
    backgroundColor: ink,
  },
  arrow: { fontWeight: '900', color: mint, fontSize: 22 },
  tools: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tile: {
    flexGrow: 1,
    flexBasis: 82,
    paddingVertical: 10,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#243f50',
    borderRadius: 16,
    gap: 4,
  },
  label: { textAlign: 'center', color: paper, fontWeight: '800', fontSize: 14 },
  icon: { width: 44, height: 40, alignItems: 'center', justifyContent: 'center' },
  bag: {
    width: 30,
    height: 24,
    marginTop: 6,
    alignItems: 'center',
    justifyContent: 'center',
    backgroundColor: '#ff967a',
    borderRadius: 5,
    transform: [{ rotate: '8deg' }],
  },
  handle: {
    position: 'absolute',
    width: 16,
    height: 11,
    top: -9,
    borderWidth: 3,
    borderColor: paper,
    borderTopLeftRadius: 9,
    borderTopRightRadius: 9,
    borderBottomWidth: 0,
  },
  star: { color: ink, fontSize: 14, fontWeight: '900' },
  bubble: {
    height: 24,
    width: 34,
    borderRadius: 12,
    marginBottom: 3,
    backgroundColor: mint,
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    gap: 3,
  },
  tail: {
    position: 'absolute',
    bottom: -4,
    left: 6,
    width: 8,
    height: 10,
    backgroundColor: mint,
    borderBottomRightRadius: 10,
  },
  dot: { width: 4, height: 4, borderRadius: 2, backgroundColor: ink },
  pressed: { opacity: 0.8, transform: [{ translateY: 2 }] },
});
