import { defaultBotCount, maxBotCount, minBotCount } from '@fimb/contracts/bots';
import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { feedback } from '../feedback';
import { cast, Lineup } from './cast';
import { Bounce } from '../home/avatar';
import { SymbolIcon } from '../home/system';

export function BotStart({
  play,
  busy,
  dealing = false,
  practice = false,
  instant,
  reduce = true,
}: {
  play: (botCount: number) => void;
  busy: boolean;
  dealing?: boolean;
  practice?: boolean;
  instant?: (count: number) => void;
  reduce?: boolean;
}) {
  const [count, setCount] = useState<number>(defaultBotCount);
  const action = practice ? 'Practice' : 'Play';
  const color = practice ? mint : ink;

  function step(delta: 1 | -1) {
    const add = delta > 0;
    const disabled = busy || (add ? count >= maxBotCount : count <= minBotCount);
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={add ? 'Add a bot' : 'Remove a bot'}
        disabled={disabled}
        onPress={() => {
          setCount((n) => Math.max(minBotCount, Math.min(maxBotCount, n + delta)));
          feedback('pick');
        }}
        style={({ pressed }) => [styles.step, (disabled || pressed) && styles.dim]}
      >
        <SymbolIcon name={add ? 'plus' : 'minus'} size={17} color={mint}>
          <Text aria-hidden allowFontScaling={false} style={styles.sign}>
            {add ? '+' : '−'}
          </Text>
        </SymbolIcon>
      </Pressable>
    );
  }

  return (
    <View style={{ alignItems: 'center', gap: 4 }}>
      {instant && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={dealing ? 'Dealing cards' : 'Play now with bots'}
          disabled={busy}
          onPress={() => instant(count)}
          style={({ pressed }) => [
            styles.play,
            styles.primary,
            { gap: 6, paddingVertical: 6, flexWrap: 'wrap' },
            (pressed || busy) && styles.dim,
          ]}
        >
          <Bounce key={count} reduce={reduce}>
            <Lineup bots={cast.slice(0, count)} size={count > 4 ? 29 : 36} />
          </Bounce>
          <View style={{ flexShrink: 1 }}>
            <Text style={{ color: ink, fontWeight: '900', fontSize: 20 }}>
              {dealing ? 'Dealing…' : 'Play now →'}
            </Text>
            <Text style={{ color: ink, fontWeight: '600' }}>Answer Pip · Bot judge</Text>
          </View>
        </Pressable>
      )}
      {!instant && (
        <Bounce key={count} reduce={reduce}>
          <Lineup bots={cast.slice(0, count)} size={36} />
        </Bounce>
      )}
      <View style={styles.row}>
        <View style={styles.stepper}>
          {step(-1)}
          <Text accessibilityLiveRegion="polite" style={styles.count}>
            {count} bots
          </Text>
          {step(1)}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={dealing ? 'Dealing…' : `${action} with ${count} bots`}
          disabled={busy}
          onPress={() => play(count)}
          style={({ pressed }) => [
            styles.play,
            !practice && styles.primary,
            pressed && !busy && { transform: [{ translateY: 2 }, { scale: 0.97 }] },
            (pressed || busy) && styles.dim,
          ]}
        >
          <SymbolIcon name="play.fill" color={color} size={14}>
            <Text aria-hidden allowFontScaling={false} style={{ color }}>
              ▶
            </Text>
          </SymbolIcon>
          <Text style={[styles.label, { color }]}>
            {dealing && !instant ? 'Dealing…' : instant ? 'Judge first' : action}
          </Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  stepper: {
    flexDirection: 'row',
    maxWidth: '100%',
    alignItems: 'center',
    backgroundColor: '#243f50',
    borderRadius: 24,
  },
  count: {
    fontWeight: '700',
    fontSize: 15,
    textAlign: 'center',
    color: paper,
    flexShrink: 1,
    fontVariant: ['tabular-nums'],
  },
  step: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center' },
  sign: { fontSize: 22, color: mint, fontWeight: '700' },
  play: {
    flexDirection: 'row',
    gap: 6,
    minHeight: 48,
    maxWidth: '100%',
    paddingHorizontal: 8,
    alignItems: 'center',
    justifyContent: 'center',
  },
  primary: {
    borderBottomColor: '#c8821c',
    backgroundColor: gold,
    borderRadius: 16,
    paddingHorizontal: 14,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderColor: ink,
  },
  label: { fontSize: 16, fontWeight: '800', flexShrink: 1 },
  dim: { opacity: 0.5 },
});
