import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { CardFace, Crown } from '../crown';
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

export function Sample({ reduce }: { reduce: boolean }) {
  const [pick, setPick] = useState<string>();
  return (
    <View style={styles.deck}>
      <View style={styles.back} />
      <View style={styles.front}>
        <View style={styles.masthead}>
          <View style={styles.rule} />
          <CardFace laughing={!!pick} width={70} />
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
          {pick ? 'Tap again to undo' : 'Tap a card to fill the blank'}
        </Text>
        <View style={styles.options}>
          {answers.map((answer) => (
            <Pressable
              key={answer}
              accessibilityRole="button"
              accessibilityState={{ selected: pick === answer }}
              onPress={() => {
                feedback('pick');
                setPick(pick === answer ? undefined : answer);
              }}
              style={({ pressed }) => [
                styles.answer,
                { transform: [{ rotate: answer === answers[0] ? '-2deg' : '2deg' }] },
                pick === answer && { backgroundColor: mint, transform: [{ translateY: -3 }] },
                pressed && { opacity: 0.8 },
              ]}
            >
              <Text style={s.label}>{answer}</Text>
            </Pressable>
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
  answer: {
    flexGrow: 1,
    flexBasis: 95,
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
