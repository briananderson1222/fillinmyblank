import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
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

export function Sample({ reduce }: { reduce: boolean }) {
  const [pick, setPick] = useState<string>();
  return (
    <View style={styles.deck}>
      <View style={styles.back} />
      <View style={styles.front}>
        <Cast reduce={reduce} />
        <Text style={[s.kicker, { textAlign: 'center', fontSize: 12 }]}>
          TAP A CARD TO FILL THE BLANK
        </Text>
        <Bounce key={pick ?? 'empty'} reduce={!pick || reduce}>
          <Text accessibilityLiveRegion="polite" style={styles.sentence}>
            My plus-one is{'\n'}
            <Text style={styles.fill}>{pick ?? '____'}</Text>.
          </Text>
        </Bounce>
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
                pick === answer && { backgroundColor: gold },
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
    backgroundColor: gold,
    borderRadius: 24,
    transform: [{ rotate: '-2deg' }, { translateY: 5 }],
  },
  front: {
    backgroundColor: mint,
    borderColor: ink,
    borderWidth: 3,
    borderRadius: 24,
    padding: 14,
    alignItems: 'center',
    gap: 10,
  },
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
  fill: { color: '#11544c', textDecorationLine: 'underline' },
  options: { flexDirection: 'row', alignSelf: 'stretch', gap: 8, flexWrap: 'wrap' },
  answer: {
    flexGrow: 1,
    flexBasis: 95,
    minHeight: 58,
    padding: 7,
    borderWidth: 2,
    borderBottomWidth: 5,
    borderRadius: 13,
    backgroundColor: paper,
    borderColor: ink,
    justifyContent: 'center',
  },
});
