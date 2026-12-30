import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar, Bounce } from './home/avatar';
import { Crown } from './crown';
import { feedback, toggle } from './feedback';
import { usePreferences } from './feedback/preferences';
import { useDismissOnBack } from './feedback/back';
import type { Inbox } from '@fimb/contracts';
import { gold, ink, mint, paper } from './card-motion';

const controls = [
  ['sound', 'Card sounds'],
  ['haptics', 'Haptic taps'],
  ['reduce', 'Always reduce motion'],
  ['diagnostics', 'Share app diagnostics'],
] as const;

export function FeedbackSettings() {
  const prefs = usePreferences();
  return (
    <View style={s.panel}>
      <Text accessibilityRole="header" style={s.title}>
        Game feedback
      </Text>
      <Text style={s.copy}>
        These settings apply to this device. We always respect your system’s reduced motion setting.
      </Text>
      {controls.map(([key, label]) => (
        <Pressable
          key={key}
          accessibilityRole="switch"
          accessibilityLabel={label}
          aria-checked={prefs[key]}
          onPress={() => toggle(key)}
          style={s.control}
        >
          <Text style={[s.tabName, { flex: 1 }]}>{label}</Text>
          <Text style={[s.state, prefs[key] && { backgroundColor: mint }]}>
            {prefs[key] ? 'On' : 'Off'}
          </Text>
        </Pressable>
      ))}
      <Text style={s.copy}>
        Optional diagnostics send launch and error categories with platform and build to the game
        service. No names, cards or error text. Switch off to stop.
      </Text>
      <Text style={s.copy}>Haptics depend on your device. Turn on a sound or tap to try it.</Text>
    </View>
  );
}

export function Guide() {
  const [panel, show] = useState<'guide' | 'settings'>();
  useDismissOnBack(!!panel, () => show(undefined));
  const open = panel === 'guide';
  const settings = panel === 'settings';
  return (
    <View>
      <View style={s.links}>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: open }}
          onPress={() => show(open ? undefined : 'guide')}
          style={s.help}
        >
          <Text style={s.link}>{open ? 'Hide instructions ↑' : 'How to play ↓'}</Text>
        </Pressable>
        <Pressable
          accessibilityRole="button"
          accessibilityState={{ expanded: settings }}
          onPress={() => show(settings ? undefined : 'settings')}
          style={s.help}
        >
          <Text style={s.link}>{settings ? 'Hide feedback ↑' : 'Game feedback ↓'}</Text>
        </Pressable>
      </View>
      {settings && <FeedbackSettings />}
      {open && (
        <View style={s.panel}>
          <Text style={s.title}>One judge per blank</Text>
          <Text style={s.copy}>
            1. Post one of three sentences. Everyone else gets four different cards. You can play
            their blanks while you wait.
          </Text>
          <Text style={s.copy}>
            2. Tap a card to see the whole joke. Change your pick as often as you like, then send it
            or pass.
          </Text>
          <Text style={s.copy}>
            3. On your blank, pick the funniest answer without seeing who sent it. The winner earns
            a star and you get fresh blanks.
          </Text>
          <Text style={s.copy}>
            With friends, share the invite code privately with 2–7 people. Take turns on your own
            schedules. Refresh games when you return. New arrivals play the next blank. Use Next
            turn or swipe left on the bottom bar to switch between ready games. Only the send button
            commits your card.
          </Text>
          <Text style={s.copy}>
            After 24 hours, two replies are enough to judge. Short a reply? You get one extra day.
            Judges have 48 hours to pick. A missed round costs no stars.
          </Text>
        </View>
      )}
    </View>
  );
}

export function PracticeGuide({
  box,
  index,
  select,
  reduce,
}: {
  box: Inbox;
  index: number;
  reduce: boolean;
  select: (i: number) => void;
}) {
  useDismissOnBack(!!box.practice && index !== 0, () => select(0));
  if (!box.practice) return null;
  const seat = box.seats[index];
  const other = box.seats.findIndex((s) => !s.mine && !s.last);
  const title = seat.mine
    ? seat.turn.kind === 'judge'
      ? 'Crown a winner'
      : seat.last
        ? 'Your next blank is ready'
        : 'Start with a blank'
    : 'Make the bot laugh';
  const tip = seat.mine
    ? seat.turn.kind === 'judge'
      ? 'Both bots answered. Tap each card to preview the joke, then crown your favorite.'
      : seat.last
        ? 'A star for the winner! Choose another blank or switch to a bot’s game above.'
        : 'Pick a sentence below and post it. Pip and Dot will answer right away.'
    : seat.last
      ? 'The bot judged your card against the other bot’s. Try the next hand or switch games.'
      : 'Pick one of four cards. The bot judges both replies anonymously and deals again.';
  return (
    <View style={s.panel}>
      <Text style={s.eyebrow}>SOLO PRACTICE / 2 BOTS</Text>
      <View style={s.row}>
        {box.practice.scores.map((score, i) => (
          <Pressable
            key={score.name}
            accessibilityRole="button"
            accessibilityState={{ selected: index === i }}
            accessibilityLabel={score.bot ? `Play ${score.name}` : 'Your judging game'}
            onPress={() => {
              if (index !== i) {
                feedback('pick');
                select(i);
              }
            }}
            style={[s.tab, index === i && s.on]}
          >
            <Avatar id={i === 0 ? 'sprout' : i === 1 ? 'miso' : 'pipkin'} size={36} />
            <Text style={s.tabName}>{score.bot ? score.name.split(' ·')[0] : 'You'}</Text>
            <Text style={s.score}>★ {score.stars}</Text>
          </Pressable>
        ))}
      </View>
      {seat.last?.winner === box.name && (
        <View style={[s.row, { alignItems: 'center' }]}>
          <Bounce reduce={reduce}>
            <Crown width={70} />
          </Bounce>
          <Text style={[s.title, { flex: 1 }]}>You won a practice star!</Text>
        </View>
      )}
      <Text style={s.title}>{title}</Text>
      <Text accessibilityLiveRegion="polite" style={s.copy}>
        {tip}
      </Text>
      {seat.mine && seat.last && other >= 0 && (
        <Pressable accessibilityRole="button" style={s.next} onPress={() => select(other)}>
          <Text style={s.tabName}>Answer {box.seats[other].owner.split(' ·')[0]}’s blank →</Text>
        </Pressable>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  links: { flexDirection: 'row', justifyContent: 'space-evenly', flexWrap: 'wrap', columnGap: 12 },
  control: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 8 },
  state: {
    color: ink,
    fontWeight: '900',
    backgroundColor: '#eeeae3',
    borderRadius: 12,
    paddingVertical: 6,
    minWidth: 52,
    textAlign: 'center',
  },
  help: { minHeight: 48, justifyContent: 'center', alignItems: 'center' },
  link: { fontWeight: '800', color: mint, fontSize: 16 },
  panel: { backgroundColor: paper, borderRadius: 18, padding: 16, gap: 10 },
  title: { fontFamily: 'Slab', fontSize: 19, color: ink },
  eyebrow: { color: ink, fontSize: 12, letterSpacing: 1.5, fontWeight: '900' },
  copy: { color: ink, fontSize: 15, lineHeight: 21 },
  row: { flexDirection: 'row', gap: 8 },
  tab: {
    flex: 1,
    backgroundColor: '#eeeae3',
    borderColor: ink,
    borderWidth: 2,
    borderBottomWidth: 4,
    borderRadius: 12,
    alignItems: 'center',
    paddingVertical: 9,
  },
  on: { backgroundColor: gold },
  score: { fontSize: 14, fontWeight: '700', color: ink },
  tabName: { color: ink, fontWeight: '900', fontSize: 16 },
  next: {
    minHeight: 48,
    backgroundColor: mint,
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
