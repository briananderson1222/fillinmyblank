import { Pressable, StyleSheet, Text, View } from 'react-native';
import { ink, mint, paper } from '../card-motion';
import { CardFace, Crown } from '../crown';
import type { Feature } from './features';
import { cast, Lineup } from '../matching/cast';

const links = [
  ['highlights', 'Winning moments', 'Moments'],
  ['shop', 'Shop', 'Shop & gifts'],
  ['activity', 'Activity & reminders', 'Activity'],
] as const;

export function Extras({
  open,
  matching,
  bots,
}: {
  open: (page: Feature) => void;
  matching?: boolean;
  bots?: boolean;
}) {
  return (
    <View style={styles.tools}>
      {matching && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={bots ? 'Play with bots' : 'Quick play & parties'}
          onPress={() => open('matching')}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <View style={styles.icon} aria-hidden>
            {bots ? <Lineup bots={cast.slice(0, 2)} size={34} /> : <CardFace laughing width={40} />}
          </View>
          <Text style={styles.label}>{bots ? 'Bots' : 'Quick play'}</Text>
        </Pressable>
      )}
      {links.map(([id, title, label]) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityLabel={title}
          accessibilityHint={id === 'shop' ? 'Daily gifts and collectibles' : undefined}
          onPress={() => open(id)}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <View style={styles.icon} aria-hidden>
            {id === 'highlights' ? (
              <Crown width={38} />
            ) : id === 'shop' ? (
              <View style={styles.bag}>
                <View style={styles.handle} />
                <View style={styles.ribbon} />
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
  tools: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    padding: 4,
    backgroundColor: '#203746',
    borderRadius: 20,
  },
  tile: {
    flexGrow: 1,
    flexBasis: 68,
    minWidth: 68,
    paddingVertical: 10,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    gap: 4,
  },
  label: { maxWidth: '100%', textAlign: 'center', color: paper, fontWeight: '800', fontSize: 14 },
  icon: { width: 62, height: 40, alignItems: 'center', justifyContent: 'center' },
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
  ribbon: { position: 'absolute', width: 8, top: 0, bottom: 0, backgroundColor: paper },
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
