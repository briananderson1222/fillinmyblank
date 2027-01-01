import { ReviewPassword } from './identity/Demo';
import { demoPlayer } from './review';
import { actionTarget } from './action-target';
import { available, enabled, subscribe, toggleUsage } from './usage';
import { useEffect, useState, useSyncExternalStore } from 'react';
import {
  Modal,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Switch,
  Text,
  View,
} from 'react-native';
import { SafeAreaProvider, SafeAreaView } from 'react-native-safe-area-context';
import { Tool, s as shared } from './home/play';
import { BotFace, botFor } from './matching/cast';
import { Avatar } from './home/avatar';
import { SymbolIcon } from './home/system';
import { feedback, toggle } from './feedback';
import { RatingForm } from './feedback/rating';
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
  const usage = useSyncExternalStore(subscribe, enabled, enabled);
  return (
    <View style={s.panel}>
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
        Diagnostics share launches, error types, device type and app version. Names, cards and error
        details stay private.
      </Text>
      {available && (
        <>
          <Pressable
            accessibilityRole="switch"
            accessibilityLabel="Share web analytics"
            aria-checked={usage}
            onPress={toggleUsage}
            style={s.control}
          >
            <Text style={[s.tabName, { flex: 1 }]}>Share web analytics</Text>
            <View
              aria-hidden
              style={[s.track, usage && { backgroundColor: '#13806c', alignItems: 'flex-end' }]}
            >
              <View style={s.thumb} />
            </View>
          </Pressable>
          <Text style={s.copy}>
            Let Google Analytics count visits to the game home page using a random browser ID for 30
            days. Google receives browser and network information. No names or cards. Turn off here
            at any time.
          </Text>
        </>
      )}
      <Text style={s.copy}>
        Settings stay on this device. We also respect your system’s Reduce Motion setting.
      </Text>
    </View>
  );
}

export function Guide({
  demo,
  recover,
  busy,
  reduce,
}: {
  reduce: boolean;
  demo?: (password: string) => void;
  recover?: () => void;
  busy?: boolean;
}) {
  const [panel, show] = useState<'demo' | 'guide' | 'settings' | 'rating'>();
  // Handle Escape even while the web modal is being presented.
  useEffect(() => {
    if (!panel || Platform.OS !== 'web') return;
    const handleEscape = (event: KeyboardEvent) => {
      if (event.key === 'Escape') show(undefined);
    };
    document.addEventListener('keydown', handleEscape);
    return () => document.removeEventListener('keydown', handleEscape);
  }, [panel]);
  const close = () => show(undefined);
  const ios = Platform.OS === 'ios';
  const settings = panel === 'settings';
  return (
    <View style={shared.actionRow}>
      <Tool
        label="How to play"
        symbol="questionmark.circle"
        fallback="?"
        color="#c4dadb"
        act={() => show('guide')}
      />
      <Tool
        label="Settings"
        symbol="gearshape"
        fallback="⚙︎"
        color="#c4dadb"
        act={() => show('settings')}
      />
      <Modal
        visible={!!panel}
        animationType={reduce || Platform.OS === 'web' ? 'none' : ios ? 'slide' : 'fade'}
        presentationStyle={ios ? 'pageSheet' : 'overFullScreen'}
        allowSwipeDismissal={ios}
        transparent={!ios}
        onRequestClose={close}
      >
        <SafeAreaProvider>
          <SafeAreaView style={[s.overlay, ios && { backgroundColor: paper }]}>
            {!ios && (
              <Pressable accessible={false} style={StyleSheet.absoluteFill} onPress={close} />
            )}
            <View
              accessibilityViewIsModal
              onAccessibilityEscape={close}
              style={[s.sheet, ios && { flex: 1 }]}
            >
              <View style={s.bar}>
                <Text accessibilityRole="header" style={s.title}>
                  {panel === 'demo'
                    ? 'Store review'
                    : panel === 'rating'
                      ? 'Feedback'
                      : settings
                        ? 'Settings'
                        : 'How to play'}
                </Text>
                <Tool label="Done" color="#11544c" act={close} />
              </View>
              <ScrollView
                key={panel}
                keyboardShouldPersistTaps="handled"
                automaticallyAdjustKeyboardInsets
                contentContainerStyle={{ paddingBottom: 16 }}
              >
                {panel === 'demo' && demo ? (
                  <ReviewPassword
                    busy={!!busy}
                    submit={(password) => {
                      close();
                      demo(password);
                    }}
                  />
                ) : panel === 'rating' ? (
                  <RatingForm back={() => show('settings')} />
                ) : settings ? (
                  <>
                    <FeedbackSettings />
                    {!demoPlayer() && (
                      <Tool
                        label="Give feedback"
                        symbol="bubble.left"
                        color="#11544c"
                        act={() => show('rating')}
                      />
                    )}
                    {demo && (
                      <Tool
                        label="Store review"
                        color={ink}
                        act={() => show('demo')}
                        disabled={busy}
                      />
                    )}
                    {recover && (
                      <Tool
                        label="Recover guest profile"
                        symbol="key.horizontal"
                        color={ink}
                        act={() => {
                          close();
                          recover();
                        }}
                        disabled={busy}
                      />
                    )}
                  </>
                ) : (
                  <View style={s.panel}>
                    <Text style={s.title}>Everyone gets to judge</Text>
                    <Text style={s.copy}>
                      Pick a blank for your friends. While they overthink it, fill in theirs.
                    </Text>
                    <Text style={s.title}>Play your worst card</Text>
                    <Text style={s.copy}>
                      Tap a card to try it out. Send the one that makes you snort, or pass. Take
                      your next turn whenever you like.
                    </Text>
                    <Text style={s.title}>Crown a winner</Text>
                    <Text style={s.copy}>
                      Only you judge your blank. Names stay hidden until you pick a winner. They get
                      a star. You get three fresh blanks and absolutely no oversight.
                    </Text>
                    <Text style={s.title}>When can I judge?</Text>
                    <Text style={s.copy}>
                      Once everyone answers or passes, or early with 3 replies. After 24 hours, 2
                      replies are enough. With fewer replies, friends get another day. You have 48
                      hours to judge.
                    </Text>
                  </View>
                )}
              </ScrollView>
            </View>
          </SafeAreaView>
        </SafeAreaProvider>
      </Modal>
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
  const avatar = (i: number) => {
    const bot = players[i].bot && botFor(players[i].name);
    return bot ? <BotFace bot={bot} size={42} /> : <Avatar id="sprout" size={42} />;
  };
  return (
    <View style={s.practice}>
      <View style={s.row}>
        <Text accessibilityRole="header" style={s.eyebrow}>
          {index ? 'SWITCH BLANKS' : 'PLAY FOR A STAR'}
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
          <Text style={s.copy}>Win a bot’s vote for a star. Three stars make a hat trick.</Text>
          {players.map((player, i) => (
            <View style={s.score} key={player.name}>
              {avatar(i)}
              <View style={{ flex: 1 }}>
                <Text style={s.tabName}>{player.bot ? player.name : 'You'}</Text>
                {player.bot && <Text style={s.copy}>{botFor(player.name)?.taste}</Text>}
              </View>
              <Text style={s.tabName}>★ {player.stars}</Text>
            </View>
          ))}
        </View>
      )}
      <View style={s.tabs}>
        {players.map((player, i) => {
          if (i === index) return null;
          const label = player.bot
            ? player.name.split(' ·')[0]
            : box.seats[i].turn.kind === 'judge'
              ? 'Judge now'
              : 'My blank';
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
  overlay: {
    flex: 1,
    backgroundColor: 'rgba(5, 15, 22, 0.65)',
    justifyContent: Platform.OS === 'android' ? 'flex-end' : 'center',
    alignItems: 'center',
  },
  sheet: {
    maxHeight: '100%',
    width: '100%',
    maxWidth: 540,
    flexShrink: 1,
    backgroundColor: paper,
    borderRadius: 22,
    paddingHorizontal: 6,
  },
  bar: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderColor: '#a5b2b4',
    paddingHorizontal: 16,
    paddingVertical: 6,
    flexWrap: 'wrap',
  },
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
  score: { flexDirection: 'row', alignItems: 'center', gap: 8, minHeight: 56 },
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
