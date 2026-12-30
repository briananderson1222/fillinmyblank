import { useState } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Avatar } from './home/avatar';
import { SymbolIcon } from './home/system';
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
  busy,
}: {
  box: Inbox;
  index: number;
  busy: boolean;
  select: (i: number) => void;
}) {
  const [scores, showScores] = useState(false);
  useDismissOnBack(!!box.practice && !busy && (scores || index !== 0), () =>
    scores ? showScores(false) : select(0),
  );
  if (!box.practice) return null;
  const players = box.practice.scores;
  const avatar = (i: number) => (
    <Avatar id={i === 0 ? 'sprout' : i === 1 ? 'miso' : 'pipkin'} size={32} />
  );
  return (
    <View style={s.practice}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.eyebrow}>
          OTHER GAMES
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Practice scores"
          accessibilityState={{ expanded: scores }}
          style={s.scoresButton}
          onPress={() => showScores(!scores)}
        >
          <SymbolIcon name="trophy.fill" size={17} color={gold}>
            <Text aria-hidden style={{ color: gold, fontSize: 18 }}>
              ★
            </Text>
          </SymbolIcon>
          <Text style={s.scoresLabel}>{scores ? 'Hide scores' : 'Scores'}</Text>
        </Pressable>
      </View>
      {scores && (
        <View style={s.scoreboard}>
          {players.map((player, i) => (
            <View style={s.score} key={player.name}>
              {avatar(i)}
              <Text style={[s.copy, { flex: 1 }]}>{player.bot ? player.name : 'You'}</Text>
              <Text style={s.tabName}>★ {player.stars}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={s.row}>
        {players.map((player, i) => {
          if (i === index) return null;
          const label = player.bot ? `Play ${player.name.split(' ·')[0]}` : 'My blank';
          return (
            <Pressable
              key={player.name}
              accessibilityRole="button"
              accessibilityLabel={player.bot ? `Play ${player.name}’s blank` : 'Your judging game'}
              disabled={busy}
              onPress={() => {
                feedback('pick');
                showScores(false);
                select(i);
              }}
              style={({ pressed }) => [s.tab, (pressed || busy) && { opacity: 0.65 }]}
            >
              {avatar(i)}
              <Text style={s.jump}>{label}</Text>
              <SymbolIcon name="chevron.forward" size={13}>
                <Text aria-hidden style={s.link}>
                  ›
                </Text>
              </SymbolIcon>
            </Pressable>
          );
        })}
      </View>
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
  practice: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#476070', marginTop: 6 },
  eyebrow: { color: '#c4dadb', fontSize: 12, letterSpacing: 1.2, fontWeight: '800', flexShrink: 1 },
  copy: { color: ink, fontSize: 15, lineHeight: 21 },
  row: { flexDirection: 'row', gap: 8, alignItems: 'center', justifyContent: 'space-between' },
  scoresButton: { minHeight: 46, flexDirection: 'row', alignItems: 'center', gap: 6 },
  scoresLabel: { fontSize: 14, fontWeight: '600', color: paper },
  scoreboard: { backgroundColor: paper, borderRadius: 16, padding: 12, marginBottom: 10 },
  score: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  tab: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 54,
    gap: 4,
    padding: 8,
    borderRadius: 14,
    backgroundColor: '#243f50',
  },
  jump: { color: paper, fontWeight: '700', fontSize: 15, flex: 1 },
  tabName: { color: ink, fontWeight: '900', fontSize: 16 },
});
