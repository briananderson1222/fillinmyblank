import { useState } from 'react';
import { Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper, Reaction, useLift } from '../card-motion';
import { Crown } from '../crown';
import { feedback } from '../feedback';
import { Avatar, Bounce } from './avatar';
import { s } from './play';

export function Cast({ reduce }: { reduce: boolean }) {
  return (
    <View aria-hidden style={styles.cast}>
      <View style={styles.left}>
        <Avatar id="miso" size={70} />
      </View>
      <Bounce reduce={reduce}>
        <Crown width={122} />
      </Bounce>
      <View style={styles.right}>
        <Avatar id="pipkin" size={68} />
      </View>
    </View>
  );
}

const answers = ['a tiny lawyer', 'three raccoons'];

function SampleCard({
  answer,
  selected,
  reduce,
  pick,
}: {
  answer: string;
  selected: boolean;
  reduce: boolean;
  pick: () => void;
}) {
  const level = useLift(selected, reduce);
  const angle = answer === answers[0] ? '-2deg' : '2deg';
  const rotate = level.interpolate({ inputRange: [0, 1], outputRange: [angle, '0deg'] });
  const translateY = level.interpolate({ inputRange: [0, 1], outputRange: [0, -5] });
  return (
    <Animated.View style={[styles.slot, !reduce && { transform: [{ rotate }, { translateY }] }]}>
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ selected }}
        onPress={pick}
        style={({ pressed }) => [
          styles.answer,
          selected && { backgroundColor: mint },
          pressed && { opacity: 0.8 },
        ]}
      >
        <Text style={s.label}>{answer}</Text>
      </Pressable>
    </Animated.View>
  );
}

export function Sample({ reduce }: { reduce: boolean }) {
  const [pick, setPick] = useState<string>();
  return (
    <View style={styles.deck}>
      <View style={styles.back} />
      <View style={styles.front}>
        <View style={styles.masthead}>
          <View style={styles.rule} />
          <Reaction key={pick ?? 'empty'} picked={!!pick} reduce={reduce} />
          <View style={styles.rule} />
        </View>
        <Bounce key={pick ?? 'empty'} reduce={!pick || reduce}>
          <Text accessibilityLiveRegion="polite" style={styles.sentence}>
            My plus-one is{'\n'}
            <Text style={styles.fill}>{pick ?? '____'}</Text>.
          </Text>
        </Bounce>
        <View style={styles.perforation} />
        <Text style={styles.instruction}>
          {pick === answers[0]
            ? 'Objection? Tap again to undo.'
            : pick
              ? 'Too many paws? Tap again to undo.'
              : 'Tap a card to fill the blank'}
        </Text>
        <View style={styles.options}>
          {answers.map((answer) => (
            <SampleCard
              key={answer}
              answer={answer}
              selected={pick === answer}
              reduce={reduce}
              pick={() => {
                feedback('pick');
                setPick(pick === answer ? undefined : answer);
              }}
            />
          ))}
        </View>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  deck: { marginBottom: 6, marginHorizontal: 3 },
  back: {
    ...StyleSheet.absoluteFill,
    backgroundColor: mint,
    borderRadius: 12,
    transform: [{ rotate: '-2deg' }, { translateY: 5 }],
  },
  front: {
    backgroundColor: paper,
    borderColor: ink,
    borderWidth: 3,
    borderRadius: 12,
    paddingHorizontal: 16,
    paddingTop: 10,
    paddingBottom: 18,
    alignItems: 'center',
    gap: 10,
  },
  masthead: { flexDirection: 'row', alignItems: 'center', gap: 14 },
  rule: { height: 4, flex: 1, borderTopWidth: 1, borderBottomWidth: 1, borderColor: ink },
  perforation: {
    height: 1,
    width: '100%',
    borderColor: '#85928e',
    borderWidth: 1,
    borderStyle: 'dashed',
  },
  instruction: { fontSize: 15, fontWeight: '700', color: '#47565d' },
  cast: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'flex-end',
    marginTop: -4,
    marginBottom: -4,
  },
  left: { transform: [{ rotate: '-14deg' }], marginRight: -12, marginBottom: 10 },
  right: { transform: [{ rotate: '14deg' }], marginLeft: -12, marginBottom: 10 },
  sentence: { ...s.h2, textAlign: 'center', marginBottom: 4 },
  fill: { color: '#ae2b30', fontStyle: 'italic', textDecorationLine: 'underline' },
  options: { flexDirection: 'row', alignSelf: 'stretch', gap: 8, flexWrap: 'wrap' },
  slot: { flexGrow: 1, flexBasis: 95 },
  answer: {
    flexGrow: 1,
    minHeight: 58,
    padding: 7,
    borderWidth: 2,
    borderBottomWidth: 5,
    borderRadius: 7,
    backgroundColor: gold,
    borderColor: ink,
    justifyContent: 'center',
  },
});
