import { StyleSheet, Text, View } from 'react-native';
import type { ShopBadge } from '@fimb/contracts';
import { gold, ink, mint, paper } from '../card-motion';

function Eyes() {
  return (
    <View style={s.eyes}>
      <View style={s.pupil} />
      <View style={s.pupil} />
    </View>
  );
}

function Pin({ badge }: { badge: ShopBadge }) {
  switch (badge.id) {
    case 'sunny':
      return (
        <View style={s.egg}>
          <View style={s.yolk}>
            <Eyes />
            <View style={s.smile} />
          </View>
        </View>
      );
    case 'owl':
      return (
        <View style={s.owl}>
          <View style={s.beak} />
          <View style={s.eye}>
            <View style={s.pupil} />
          </View>
          <View style={s.eye}>
            <View style={s.pupil} />
          </View>
        </View>
      );
    case 'double':
      return (
        <>
          <View style={[s.card, s.back]} />
          <View style={s.card}>
            <Eyes />
            <View style={s.smile} />
          </View>
        </>
      );
    default:
      return (
        <Text allowFontScaling={false} style={s.mark}>
          {badge.mark}
        </Text>
      );
  }
}

// The full ribbon appears on the player's own Rewards page. The shop supplies its own label.
export function ProfileBadge({ badge, compact = false }: { badge: ShopBadge; compact?: boolean }) {
  const pin = (
    <View
      accessible={compact}
      accessibilityLabel={compact ? badge.name : undefined}
      style={[s.stamp, { backgroundColor: badge.color }]}
    >
      <View style={s.ring}>
        <Pin badge={badge} />
      </View>
    </View>
  );
  return compact ? (
    pin
  ) : (
    <View
      accessible
      accessibilityLabel={`Equipped badge, ${badge.name}`}
      style={[s.ribbon, { backgroundColor: badge.color }]}
    >
      {pin}
      <Text style={s.name}>{badge.name}</Text>
    </View>
  );
}

const outlined = { borderWidth: 2, borderColor: ink };
const s = StyleSheet.create({
  ribbon: {
    ...outlined,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    borderRadius: 18,
    padding: 8,
  },
  name: { color: ink, fontFamily: 'Slab', fontSize: 17, flexShrink: 1 },
  stamp: {
    height: 52,
    width: 52,
    ...outlined,
    borderBottomWidth: 4,
    borderRadius: 26,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ rotate: '-10deg' }],
  },
  ring: {
    width: 40,
    height: 40,
    borderRadius: 20,
    borderWidth: 1,
    borderStyle: 'dashed',
    borderColor: ink,
    alignItems: 'center',
    justifyContent: 'center',
  },
  mark: { color: ink, fontFamily: 'Slab', fontSize: 17 },
  eyes: { flexDirection: 'row', gap: 4 },
  pupil: { backgroundColor: ink, width: 3, height: 5, borderRadius: 2 },
  smile: {
    marginTop: 1,
    width: 6,
    height: 3,
    backgroundColor: ink,
    borderBottomLeftRadius: 4,
    borderBottomRightRadius: 4,
  },
  egg: {
    ...outlined,
    width: 34,
    height: 30,
    borderRadius: 16,
    borderBottomLeftRadius: 8,
    backgroundColor: '#fff',
    alignItems: 'center',
    justifyContent: 'center',
  },
  yolk: {
    width: 21,
    height: 21,
    borderRadius: 12,
    backgroundColor: gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  owl: {
    ...outlined,
    width: 32,
    height: 30,
    borderBottomLeftRadius: 16,
    borderBottomRightRadius: 16,
    backgroundColor: '#917ae0',
    flexDirection: 'row',
    justifyContent: 'center',
    paddingTop: 3,
  },
  eye: {
    width: 14,
    height: 14,
    borderRadius: 8,
    backgroundColor: paper,
    alignItems: 'center',
    justifyContent: 'center',
  },
  beak: {
    position: 'absolute',
    top: 16,
    width: 6,
    height: 6,
    backgroundColor: gold,
    transform: [{ rotate: '45deg' }],
  },
  card: {
    ...outlined,
    width: 21,
    height: 28,
    borderRadius: 5,
    backgroundColor: paper,
    alignItems: 'center',
    justifyContent: 'center',
    transform: [{ translateX: 4 }, { rotate: '22deg' }],
  },
  back: {
    position: 'absolute',
    backgroundColor: mint,
    transform: [{ translateX: -5 }, { rotate: '-12deg' }],
  },
});
