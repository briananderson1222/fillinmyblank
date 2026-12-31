import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar } from './avatar';
import { ink, mint, paper } from '../card-motion';
import { CardFace, Crown } from '../crown';
import type { Feature } from './features';
import { cast, Lineup } from '../matching/cast';

const links = [
  ['highlights', 'Winning moments', 'Moments'],
  ['social', 'Friends & requests', 'Friends'],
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
          onPress={() => open(id)}
          style={({ pressed }) => [styles.tile, pressed && styles.pressed]}
        >
          <View style={styles.icon} aria-hidden>
            {id === 'highlights' ? (
              <Crown width={38} />
            ) : id === 'social' ? (
              <View style={{ flexDirection: 'row' }}>
                <Avatar id="miso" size={29} />
                <View style={{ marginLeft: -7 }}>
                  <Avatar id="sprout" size={29} />
                </View>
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
    paddingVertical: 6,
    paddingHorizontal: 2,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 16,
    gap: 4,
  },
  label: { maxWidth: '100%', textAlign: 'center', color: paper, fontWeight: '800', fontSize: 14 },
  icon: { width: 62, height: 40, alignItems: 'center', justifyContent: 'center' },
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
