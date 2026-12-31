import { useState, useSyncExternalStore } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { actionTarget } from './action-target';
import { ink, mint, paper } from './card-motion';
import { chooseUsage, shouldAsk, subscribe } from './usage.web';

const answers = [
  'How often you visit.',
  'Your questionable sense of humor.',
  'That thing you did in 2017.',
];

export function UsageNotice() {
  const visible = useSyncExternalStore(subscribe, shouldAsk, () => false);
  const [details, expand] = useState(false);
  if (!visible) return null;
  return (
    <View style={styles.panel}>
      <View style={styles.column}>
        <Text style={styles.kicker}>OPTIONAL WEB ANALYTICS</Text>
        <Text accessibilityRole="header" style={styles.prompt}>
          We’d like to keep track{'\u00a0'}of{'\u00a0'}
          <Text style={{ color: mint }}>____</Text>.
        </Text>
        <View style={styles.hand}>
          {answers.map((answer, i) => (
            <View key={answer} style={styles.card}>
              <Text aria-hidden style={styles.letter}>
                {'ABC'[i]}
              </Text>
              <Text style={styles.answer}>{answer}</Text>
            </View>
          ))}
        </View>
      </View>
      <View style={styles.column}>
        <Text style={styles.punch}>Just the first one. And only if you’re cool with it.</Text>
        <Text style={styles.copy}>
          Google Analytics counts game home page visits using a random ID stored in this browser for
          30 days.
        </Text>
        <Pressable
          accessibilityRole="button"
          aria-expanded={details}
          style={actionTarget}
          onPress={() => expand(!details)}
        >
          <Text style={styles.more}>{details ? 'Hide details −' : 'What we collect & why +'}</Text>
        </Pressable>
        {details && (
          <Text style={[styles.copy, { marginBottom: 12 }]}>
            We use browser storage to keep your game going. If you allow analytics, Google receives
            the random ID, game home page URL, browser details and IP address to help us measure
            return visits. We leave out names, cards and invites. Advertising features are off.
            Change your choice in Settings under Share web analytics.
          </Text>
        )}
        <View style={styles.actions}>
          {[
            { label: 'Essential only', allow: false },
            { label: 'Allow analytics', allow: true },
          ].map(({ label, allow }) => (
            <Pressable
              key={label}
              accessibilityRole="button"
              onPress={() => chooseUsage(allow)}
              style={({ pressed }) => [styles.action, pressed && { backgroundColor: mint }]}
            >
              <Text style={styles.label}>{label}</Text>
            </Pressable>
          ))}
        </View>
      </View>
    </View>
  );
}
const styles = StyleSheet.create({
  panel: {
    width: '100%',
    maxWidth: 810,
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    gap: 16,
    alignSelf: 'center',
    borderRadius: 18,
    borderColor: '#486270',
    borderWidth: 1,
    backgroundColor: '#0d1c29',
    padding: 16,
  },
  column: { flexBasis: 330, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  kicker: { fontWeight: '800', color: mint, fontSize: 11, letterSpacing: 1.4 },
  prompt: { fontFamily: 'Slab', fontSize: 21, lineHeight: 29, color: paper, marginTop: 6 },
  hand: { gap: 5, marginTop: 12 },
  card: {
    flexDirection: 'row',
    gap: 9,
    alignItems: 'center',
    padding: 7,
    backgroundColor: paper,
    borderRadius: 8,
  },
  letter: {
    color: ink,
    fontSize: 12,
    fontWeight: '900',
    borderColor: ink,
    borderWidth: 1.5,
    borderRadius: 6,
    minWidth: 22,
    textAlign: 'center',
    lineHeight: 20,
  },
  answer: { color: ink, fontSize: 15, fontWeight: '700', flexShrink: 1 },
  punch: { fontWeight: '800', fontSize: 16, lineHeight: 22, color: paper, marginBottom: 6 },
  copy: { color: '#c4dadb', fontSize: 14, lineHeight: 20 },
  more: { color: mint, fontWeight: '700', fontSize: 14 },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: 8, alignItems: 'stretch' },
  action: {
    ...actionTarget,
    alignSelf: 'stretch',
    alignItems: 'center',
    flexBasis: 116,
    flexGrow: 1,
    paddingHorizontal: 5,
    paddingVertical: 8,
    borderRadius: 12,
    backgroundColor: paper,
  },
  label: { color: ink, fontWeight: '800', fontSize: 14, textAlign: 'center' },
});
