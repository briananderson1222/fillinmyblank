import type { Rating } from '@fimb/contracts';
import { useEffect, useRef, useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { actionTarget } from '../action-target';
import { ink } from '../card-motion';
import { Button, Tool } from '../home/play';
import { origin } from '../origin';

const topics: Record<Rating['topic'], string> = {
  cards: 'Cards',
  daily: 'Daily',
  payments: 'Shop',
  other: 'Other',
  matching: 'Finding games',
  onboarding: 'Learning to play',
  stability: 'App issues',
  accessibility: 'Accessibility',
};
const levels = ['Poor', 'Fair', 'Okay', 'Good', 'Great'];

export function RatingForm({ back }: { back: () => void }) {
  const [topic, choose] = useState<string>();
  const [score, rate] = useState<number>();
  const [state, set] = useState<'edit' | 'sending' | 'failed' | 'sent'>('edit');
  const request = useRef<AbortController | null>(null);
  useEffect(
    () => () => {
      request.current?.abort();
      request.current = null;
    },
    [],
  );
  const busy = state === 'sending';
  async function send() {
    if (!topic || !score || request.current) return;
    const controller = new AbortController();
    request.current = controller;
    set('sending');
    const timer = setTimeout(() => controller.abort(), 6000);
    try {
      const response = await fetch(`${origin}/v1/feedback`, {
        method: 'POST',
        credentials: 'omit',
        redirect: 'error',
        referrerPolicy: 'no-referrer',
        signal: controller.signal,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ topic, score, platform: Platform.OS }),
      });
      if (request.current === controller) set(response.status === 204 ? 'sent' : 'failed');
    } catch {
      if (request.current === controller) set('failed');
    } finally {
      clearTimeout(timer);
      if (request.current === controller) request.current = null;
    }
  }
  function choice(label: string, selected: boolean, act: () => void, name = label) {
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        accessibilityLabel={name}
        accessibilityState={{ selected, disabled: busy }}
        disabled={busy}
        onPress={act}
        style={({ pressed }) => [
          s.chip,
          selected && { backgroundColor: ink, borderColor: ink },
          pressed && { opacity: 0.75 },
        ]}
      >
        <Text style={[s.label, { color: selected ? 'white' : ink }]}>{label}</Text>
      </Pressable>
    );
  }
  if (state === 'sent')
    return (
      <View style={s.panel}>
        <Text accessibilityLiveRegion="polite" style={s.title}>
          Thanks for your feedback!
        </Text>
        <Tool label="Back to settings" color={ink} act={back} />
      </View>
    );
  return (
    <View style={s.panel}>
      <Text style={s.title}>What are you rating?</Text>
      <View style={s.row}>
        {Object.entries(topics).map(([key, label]) =>
          choice(label, topic === key, () => choose(key)),
        )}
      </View>
      <Text style={s.title}>How was it?</Text>
      <View style={s.row}>
        {levels.map((label, i) =>
          choice(String(i + 1), score === i + 1, () => rate(i + 1), `${i + 1} of 5, ${label}`),
        )}
      </View>
      <Text accessibilityLiveRegion="polite" style={s.copy}>
        {score ? `${score} of 5 · ${levels[score - 1]}` : '1 = Poor  ·  5 = Great'}
      </Text>
      <Text style={s.copy}>Only your topic, rating and platform are sent. No name or cards.</Text>
      {state === 'failed' && (
        <Text accessibilityRole="alert" style={[s.copy, { color: '#922c20' }]}>
          Couldn’t confirm your rating. Try again later.
        </Text>
      )}
      <View style={s.row}>
        <Button
          title={busy ? 'Sending…' : 'Send rating'}
          act={send}
          disabled={!topic || !score || busy}
          sending={busy}
        />
        <Tool label="Cancel" color={ink} act={back} disabled={busy} />
      </View>
    </View>
  );
}
const s = StyleSheet.create({
  panel: { padding: 14, gap: 12 },
  title: { fontFamily: 'Slab', color: ink, fontSize: 19 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 6, alignItems: 'center' },
  chip: {
    ...actionTarget,
    alignItems: 'center',
    borderColor: '#83999e',
    borderWidth: 1,
    borderRadius: 13,
    backgroundColor: 'white',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  label: { fontSize: 15, fontWeight: '700' },
  copy: { color: ink, fontSize: 15, lineHeight: 21 },
});
