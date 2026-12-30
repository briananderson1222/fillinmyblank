import { actionTarget } from './action-target';
import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Switch, Text, View } from 'react-native';
import { Tool, s as shared } from './home/play';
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
        Sound &amp; settings
      </Text>
      <Text style={s.copy}>
        Saved on this device only. We’ll also follow your device’s Reduce Motion setting.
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
          {Platform.OS === 'web' ? (
            <View
              aria-hidden
              style={[
                s.track,
                prefs[key] && { backgroundColor: '#13806c', alignItems: 'flex-end' },
              ]}
            >
              <View style={s.thumb} />
            </View>
          ) : (
            <View pointerEvents="none" aria-hidden>
              <Switch value={prefs[key]} accessible={false} trackColor={{ true: '#13806c' }} />
            </View>
          )}
        </Pressable>
      ))}
      <Text style={s.copy}>
        Optional diagnostics send basic app launch and error types (plus device type and app
        version) so we can fix bugs. Never includes names, cards, or error details. Turn off
        anytime.
      </Text>
      <Text style={s.copy}>
        Haptics depend on your device. Toggle sounds or taps on to test them out.
      </Text>
    </View>
  );
}

export function Guide({ recover, busy }: { recover?: () => void; busy?: boolean }) {
  const [panel, show] = useState<'guide' | 'settings'>();
  useDismissOnBack(!!panel, () => show(undefined));
  const open = panel === 'guide';
  const settings = panel === 'settings';
  return (
    <View>
      <View style={shared.actionRow}>
        <Tool
          label="How to play"
          symbol="questionmark.circle"
          fallback="?"
          expanded={open}
          color={open ? mint : '#c4dadb'}
          act={() => show(open ? undefined : 'guide')}
        />
        <Tool
          label="Settings"
          symbol="gearshape"
          fallback="⚙︎"
          expanded={settings}
          color={settings ? mint : '#c4dadb'}
          act={() => show(settings ? undefined : 'settings')}
        />
      </View>
      {settings && (
        <>
          {recover && (
            <Tool
              label="Recover guest profile"
              symbol="key.horizontal"
              act={recover}
              disabled={busy}
            />
          )}
          <FeedbackSettings />
        </>
      )}
      {open && (
        <View style={s.panel}>
          <Text style={s.title}>Everyone gets to judge</Text>
          <Text style={s.copy}>
            1. Pick a blank to share with 2–7 friends. You can answer theirs while you wait.
          </Text>
          <Text style={s.copy}>
            2. Tap a card to try it in the sentence. Send your favorite or pass.
          </Text>
          <Text style={s.copy}>
            3. Read the replies to your blank without names. Crown the funniest one. The winner gets
            a star and you get three new blanks to choose from.
          </Text>
          <Text style={s.copy}>
            Tap Next turn or swipe left on the bottom bar to switch games. New friends join on the
            next blank.
          </Text>
          <Text style={s.copy}>
            Judge as soon as everyone plays or passes, or close early with 3 replies. After 24
            hours, 2 replies are enough. Fewer than 2? Friends get another day. Judging lasts up to
            48 hours.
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
  const avatar = (i: number) =>
    players[i].bot ? (
      <View aria-hidden style={[s.initial, { backgroundColor: i % 2 ? gold : mint }]}>
        <Text style={s.tabName}>{players[i].name[0]}</Text>
      </View>
    ) : (
      <Avatar id="sprout" size={32} />
    );
  return (
    <View style={s.practice}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.eyebrow}>
          OTHER BLANKS
        </Text>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Practice scores"
          aria-expanded={scores}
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
      <View style={s.tabs}>
        {players.map((player, i) => {
          if (i === index) return null;
          const label = player.bot ? player.name.split(' ·')[0] : 'My blank';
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
  track: { width: 46, padding: 3, borderRadius: 14, backgroundColor: '#677f8d' },
  thumb: { width: 22, height: 22, borderRadius: 11, backgroundColor: 'white' },
  control: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 8 },
  link: { fontWeight: '800', color: mint, fontSize: 16 },
  panel: { backgroundColor: paper, borderRadius: 18, padding: 16, gap: 10 },
  title: { fontFamily: 'Slab', fontSize: 19, color: ink },
  practice: { borderTopWidth: StyleSheet.hairlineWidth, borderColor: '#476070', marginTop: 6 },
  eyebrow: { color: '#c4dadb', fontSize: 12, letterSpacing: 1.2, fontWeight: '800', flexShrink: 1 },
  copy: { color: ink, fontSize: 15, lineHeight: 21 },
  row: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    gap: 8,
    alignItems: 'center',
    justifyContent: 'space-between',
  },
  scoresButton: {
    ...actionTarget,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
  },
  scoresLabel: { fontSize: 14, fontWeight: '600', color: paper, flexShrink: 1 },
  scoreboard: { backgroundColor: paper, borderRadius: 16, padding: 12, marginBottom: 10 },
  score: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 40 },
  initial: {
    minWidth: 30,
    minHeight: 30,
    justifyContent: 'center',
    alignItems: 'center',
    borderRadius: 15,
  },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  tab: {
    flexBasis: 132,
    flexGrow: 1,
    maxWidth: 190,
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
