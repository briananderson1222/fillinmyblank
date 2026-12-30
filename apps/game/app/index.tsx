import { createInboxCache } from '../src/inbox-cache';
import { useCallback, useEffect, useState, useRef } from 'react';
import {
  AccessibilityInfo,
  Animated,
  AppState,
  Platform,
  Pressable,
  ScrollView,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import type { Inbox, Move } from '@fimb/contracts';
import { enter, load, submit, readGuest, saveGuest, Expired } from '../src/client';
import { Crown } from '../src/crown';

const ink = '#142736',
  mint = '#63ebc1',
  gold = '#ffce46',
  paper = '#fff9eb';
function Button({
  title,
  act,
  disabled = false,
  color = mint,
}: {
  title: string;
  act: () => void;
  disabled?: boolean;
  color?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: color,
          opacity: disabled ? 0.55 : 1,
          transform: [{ translateY: pressed ? 3 : 0 }],
        },
      ]}
    >
      <Text style={s.label}>{title}</Text>
    </Pressable>
  );
}

function Seat({
  seat,
  ready,
  play,
  busy,
}: {
  seat: Inbox['seats'][number];
  ready: boolean;
  play: (m: Move) => void;
  busy: boolean;
}) {
  const { turn, id, mine, last } = seat;
  const choices =
    turn.kind === 'choose'
      ? turn.prompts
      : turn.kind === 'answer'
        ? turn.cards
        : turn.kind === 'judge'
          ? turn.answers.map((a) => a.card)
          : [];
  const [pick, setPick] = useState<number>();
  const pressed = pick !== undefined;
  const motion = useRef(new Animated.Value(1)).current;
  useEffect(() => {
    let active = true;
    AccessibilityInfo.isReduceMotionEnabled().then((reduce) => {
      if (!reduce && active) {
        motion.setValue(0);
        Animated.spring(motion, {
          toValue: 1,
          useNativeDriver: Platform.OS !== 'web',
          friction: 6,
        }).start();
      }
    });
    return () => {
      active = false;
    };
  }, [motion]);
  const send = () => {
    if (pick === undefined) return;
    if (turn.kind === 'judge') play({ kind: 'crown', seat: id, answer: turn.answers[pick].id });
    else play({ kind: turn.kind === 'choose' ? 'post' : 'play', seat: id, index: pick });
  };
  return (
    <Animated.View
      style={[
        s.seat,
        {
          backgroundColor: mine ? mint : paper,
          transform: [
            { translateY: motion.interpolate({ inputRange: [0, 1], outputRange: [16, 0] }) },
          ],
        },
      ]}
    >
      <Text style={s.kicker}>{mine ? '★   YOUR BLANK' : `${seat.owner}’s blank`}</Text>
      {last && (
        <View style={s.result}>
          <Text style={s.kicker}>{last.winner} WON</Text>
          <Text style={s.label}>{last.prompt.replace('____', last.card)}</Text>
        </View>
      )}
      {mine && turn.kind === 'choose' && (
        <Text style={s.h2}>{ready ? 'Pick a blank' : 'Invite two friends'}</Text>
      )}
      {seat.prompt && (
        <Text style={s.h2}>{seat.prompt.replace('____', pressed ? choices[pick] : '____')}</Text>
      )}
      {turn.kind === 'idle' && <Text style={s.body}>Waiting for their next blank.</Text>}
      {turn.kind === 'collect' && (
        <Text style={s.body}>
          {turn.count} of {turn.total} replies in. Come back later to judge.
        </Text>
      )}
      {turn.kind === 'sent' && (
        <Text style={s.body}>You played “{turn.card}”. Waiting for the verdict.</Text>
      )}
      {ready &&
        choices.map((title, index) => (
          <Button
            key={turn.kind === 'judge' ? turn.answers[index].id : title}
            title={title}
            color={pick === index ? gold : '#ffffff'}
            act={() => setPick(index)}
            disabled={busy}
          />
        ))}
      {ready && choices.length > 0 && (
        <Button
          title={
            turn.kind === 'choose'
              ? 'Post my blank'
              : turn.kind === 'judge'
                ? 'Crown a winner'
                : 'Send my card'
          }
          color={gold}
          disabled={busy || !pressed}
          act={send}
        />
      )}
    </Animated.View>
  );
}

export default function Home() {
  const [token, setToken] = useState<string | null>(null);
  const [box, setBox] = useState<Inbox>();
  const [name, setName] = useState(''),
    [invite, setInvite] = useState('');
  const [error, setError] = useState(''),
    [busy, setBusy] = useState(false);
  const [cache] = useState(createInboxCache);
  useEffect(() => () => cache.clear(), [cache]);
  const pending = useRef(false);
  const run = useCallback(
    async (job: () => Promise<void>) => {
      if (pending.current) return;
      pending.current = true;
      setBusy(true);
      setError('');
      try {
        await job();
      } catch (e) {
        if (e instanceof Expired) {
          cache.clear();
          setToken(null);
          setBox(undefined);
          await saveGuest(null);
        }
        setError(e instanceof Error ? e.message : 'Please try again.');
      } finally {
        pending.current = false;
        setBusy(false);
      }
    },
    [cache],
  );
  const refresh = useCallback(
    (force = false) =>
      run(async () => {
        const guest = await readGuest();
        if (guest) {
          setToken(guest);
          setBox(await cache.read(guest, () => load(guest), force));
        }
      }),
    [run, cache],
  );
  useEffect(() => {
    refresh();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') refresh();
    });
    return () => subscription.remove();
  }, [refresh]);
  const start = () =>
    run(async () => {
      const session = await enter(name.trim(), invite.trim() || undefined);
      setToken(session.token);
      await saveGuest(session.token);
      setBox(await cache.read(session.token, () => load(session.token)));
    });
  return (
    <SafeAreaView style={s.screen}>
      <ScrollView contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Text style={s.logo}>
          FILL <Text style={{ fontStyle: 'italic', color: mint }}>in my</Text> BLANK
        </Text>
        {!token && (
          <>
            <View
              style={[
                s.seat,
                { backgroundColor: mint, flexDirection: 'row', alignItems: 'center' },
              ]}
            >
              <Text style={[s.h2, { flex: 1, fontSize: 26 }]}>
                One blank.{'\n'}Your friends.{'\n'}Any time.
              </Text>
              <Crown />
            </View>
            <Text style={s.light}>
              Start a private game or paste an invite. You’ll need at least three players.
            </Text>
            <TextInput
              style={s.field}
              placeholder="Your nickname"
              accessibilityLabel="Nickname"
              maxLength={20}
              value={name}
              onChangeText={setName}
              placeholderTextColor="#54636c"
            />
            <TextInput
              style={s.field}
              placeholder="Invite code (optional)"
              accessibilityLabel="Invite code"
              autoCapitalize="none"
              value={invite}
              onChangeText={setInvite}
              placeholderTextColor="#54636c"
            />
            <Button
              title={invite.trim() ? 'Join friends →' : 'Start a game →'}
              act={start}
              disabled={busy || !name.trim()}
              color={gold}
            />
            <Text style={s.light}>
              Guest preview · Keep this tab open. A lost guest session can’t be recovered.
            </Text>
          </>
        )}
        {error ? (
          <Text accessibilityRole="alert" style={[s.light, { color: '#ffac97' }]}>
            {error}
          </Text>
        ) : null}
        {token && (
          <Button
            title={busy ? 'Refreshing…' : 'Refresh games'}
            act={() => refresh(true)}
            disabled={busy}
          />
        )}
        {box && (
          <>
            <Text style={s.light}>
              {box.name} ★ {box.stars} · {box.seats.length} players
            </Text>
            <Text selectable style={s.light}>
              Invite code{'\n'}
              {box.invite}
            </Text>
            {[...box.seats]
              .sort((a, b) => Number(b.mine) - Number(a.mine))
              .map((seat) => (
                <Seat
                  key={seat.id + seat.turn.kind}
                  seat={seat}
                  ready={box.seats.length >= 3}
                  busy={busy}
                  play={(m) =>
                    run(async () => {
                      if (!token) return;
                      try {
                        const result = await submit(token, m);
                        await cache.accept(token, result);
                        setBox(result);
                      } catch (e) {
                        cache.clear();
                        throw e;
                      }
                    })
                  }
                />
              ))}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ink },
  page: {
    width: '100%',
    maxWidth: 490,
    alignSelf: 'center',
    padding: 21,
    gap: 16,
    paddingBottom: 64,
  },
  logo: { fontFamily: 'Slab', fontSize: 26, color: paper, marginVertical: 18, textAlign: 'center' },
  h2: { fontFamily: 'Slab', fontSize: 22, color: ink, lineHeight: 32 },
  kicker: { fontSize: 13, fontWeight: '900', color: ink, letterSpacing: 1 },
  body: { color: ink, fontSize: 16, lineHeight: 23 },
  light: { color: paper, fontSize: 15, lineHeight: 22 },
  label: { fontSize: 16, fontWeight: '800', color: ink },
  seat: { borderRadius: 20, padding: 18, gap: 14 },
  result: { backgroundColor: gold, borderRadius: 12, padding: 14, gap: 8 },
  field: { backgroundColor: paper, borderRadius: 13, color: ink, padding: 16, fontSize: 16 },
  button: {
    borderWidth: 2,
    borderColor: ink,
    padding: 14,
    borderRadius: 14,
    borderBottomWidth: 5,
    minHeight: 52,
  },
});
