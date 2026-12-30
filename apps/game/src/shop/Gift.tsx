import type { ShopView } from '@fimb/contracts';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { actionTarget } from '../action-target';
import { gold, ink, mint, paper, useReducedMotion } from '../card-motion';
import { Bounce } from '../home/avatar';

type Gift = NonNullable<ShopView['gift']>;
export function DailyGift({ gift, busy, open }: { gift: Gift; busy: boolean; open: () => void }) {
  const reduce = useReducedMotion();
  const { claimed, theme, coins } = gift;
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
      <View style={s.art} aria-hidden>
        <Bounce key={`${gift.day}-${claimed}`} reduce={reduce || !claimed}>
          <View style={[s.box, { backgroundColor: color }]}>
            <View style={s.ribbon} />
            <View style={[s.lid, { backgroundColor: color }, claimed && s.open]} />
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
        </Bounce>
      </View>
      <View style={{ flex: 1, gap: 3 }}>
        <Text style={[s.kicker, { color }]}>{labels[theme]}</Text>
        <Text style={s.title}>{gift.title}</Text>
        {claimed ? (
          <Text style={s.note} accessibilityLiveRegion="polite">
            {reward} claimed · Back tomorrow
          </Text>
        ) : (
          <Pressable
            onPress={open}
            accessibilityRole="button"
            disabled={busy}
            style={({ pressed }) => [s.button, (pressed || busy) && { opacity: 0.6 }]}
          >
            <Text style={s.label}>Claim {reward}</Text>
          </Pressable>
        )}
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  wrap: {
    flexDirection: 'row',
    gap: 14,
    alignItems: 'center',
    paddingVertical: 12,
    paddingHorizontal: 14,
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
  open: { top: -16, transform: [{ rotate: '-16deg' }, { translateX: -6 }] },
  ribbon: { position: 'absolute', width: 10, top: 0, bottom: 0, backgroundColor: paper },
  eclipse: { width: 22, height: 22, borderRadius: 11, backgroundColor: paper, marginTop: 5 },
  moon: { width: 21, height: 21, borderRadius: 11, backgroundColor: ink, marginLeft: 4 },
  mark: { color: ink, fontSize: 20, marginTop: 5, fontWeight: '900' },
  check: { fontSize: 23, marginTop: 0 },
  kicker: { fontSize: 13, fontWeight: '800', letterSpacing: 1, textTransform: 'uppercase' },
  title: { fontFamily: 'Slab', color: paper, fontSize: 18 },
  button: {
    ...actionTarget,
    alignSelf: 'flex-start',
    maxWidth: '100%',
    justifyContent: 'center',
    paddingHorizontal: 12,
    marginTop: 5,
    borderRadius: 12,
    backgroundColor: gold,
  },
  label: { color: ink, fontWeight: '800', fontSize: 15, flexShrink: 1 },
  note: { color: paper, fontSize: 14 },
});
