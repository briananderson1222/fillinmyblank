import { createInboxCache } from '../src/inbox-cache';
import { type ComponentRef, useCallback, useEffect, useState, useRef } from 'react';
import {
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
import { Guide, PracticeGuide } from '../src/guide';
import { practice, enter, load, submit, readGuest, saveGuest, Expired } from '../src/client';
import { Crown } from '../src/crown';
import {
  Choice,
  Preview,
  WinningLine,
  useReducedMotion,
  ink,
  mint,
  gold,
  paper,
} from '../src/card-motion';

function Button({
  title,
  act,
  disabled = false,
  color = mint,
  sending = false,
}: {
  title: string;
  act: () => void;
  disabled?: boolean;
  color?: string;
  sending?: boolean;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      aria-busy={sending}
      onPress={act}
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: color,
          opacity: disabled && !sending ? 0.55 : pressed ? 0.8 : 1,
        },
      ]}
    >
      <Text accessibilityLiveRegion="polite" style={s.label}>
        {title}
      </Text>
    </Pressable>
  );
}

type Seat = Inbox['seats'][number];

function Hand({
  seat,
  play,
  busy,
  sending,
  reduce,
}: {
  seat: Seat;
  play: (m: Move) => void;
  busy: boolean;
  sending: boolean;
  reduce: boolean;
}) {
  const { turn, id } = seat;
  const [pick, setPick] = useState<number>();
  const [passing, setPassing] = useState(false);
  if (turn.kind !== 'choose' && turn.kind !== 'answer' && turn.kind !== 'judge') return null;
  const choices =
    turn.kind === 'choose'
      ? turn.prompts
      : turn.kind === 'answer'
        ? turn.cards
        : turn.answers.map((a) => a.card);
  const [action, inProgress] = {
    choose: ['Post my blank', 'Posting…'],
    judge: ['Crown a winner', 'Crowning…'],
    answer: ['Send my card', 'Sending…'],
  }[turn.kind];
  const send = () => {
    if (pick === undefined) return;
    if (turn.kind === 'judge') play({ kind: 'crown', seat: id, answer: turn.answers[pick].id });
    else play({ kind: turn.kind === 'choose' ? 'post' : 'play', seat: id, index: pick });
  };
  return (
    <>
      {seat.prompt && (
        <View accessibilityLiveRegion="polite">
          <Preview
            key={pick ?? 'blank'}
            prompt={seat.prompt}
            card={pick === undefined ? undefined : choices[pick]}
            reduce={reduce}
          />
        </View>
      )}
      {turn.kind !== 'choose' && (
        <Text style={s.kicker}>{turn.kind === 'judge' ? 'PICK A WINNER' : 'PLAY A CARD'}</Text>
      )}
      <View style={{ gap: 10 }}>
        {choices.map((title, index) => (
          <Choice
            key={turn.kind === 'judge' ? turn.answers[index].id : title}
            title={title}
            index={index}
            selected={pick === index}
            onPress={() => setPick(pick === index ? undefined : index)}
            disabled={busy}
          />
        ))}
      </View>
      {turn.kind === 'answer' && passing ? (
        <>
          <Text style={s.body}>
            A pass is final. If fewer than two friends can answer, this blank ends without a star.
          </Text>
          <Button
            title="Confirm pass"
            disabled={busy}
            color={gold}
            act={() => play({ kind: 'pass', seat: id })}
          />
          <Button title="Keep playing" disabled={busy} act={() => setPassing(false)} />
        </>
      ) : (
        <>
          <Button
            title={sending ? inProgress : action}
            color={gold}
            disabled={busy || pick === undefined}
            sending={sending}
            act={send}
          />
          {turn.kind === 'answer' && (
            <Button title="Pass this round" disabled={busy} act={() => setPassing(true)} />
          )}
        </>
      )}
    </>
  );
}

function SeatPanel({
  seat,
  ready,
  play,
  pending,
  reduce,
}: {
  seat: Seat;
  ready: boolean;
  play: (m: Move) => void;
  pending?: string;
  reduce: boolean;
}) {
  const { turn, mine, last } = seat;
  return (
    <View style={[s.seat, { backgroundColor: mine ? mint : paper }]}>
      <View>
        <Text style={s.kicker}>
          {mine
            ? '★   YOUR BLANK'
            : `${seat.owner.replace(' · BOT', '')}’s blank${seat.owner.includes(' · BOT') ? '   /   BOT' : ''}`}
        </Text>
        <View accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : 'none'} aria-atomic>
          {last && <WinningLine key={seat.id} result={last} reduce={reduce} />}
        </View>
      </View>
      {mine && turn.kind === 'choose' && (
        <Text style={s.h2}>{ready ? 'Pick a blank' : 'Invite two friends'}</Text>
      )}
      {turn.kind === 'idle' && <Text style={s.body}>Waiting for their next blank.</Text>}
      {turn.kind === 'passed' && <Text style={s.body}>You passed this round.</Text>}
      {turn.kind === 'expired' && (
        <>
          <Text style={s.body}>This blank ended without a star.</Text>
          <Button
            title="Deal fresh blanks"
            disabled={!!pending}
            color={gold}
            act={() => play({ kind: 'renew', seat: seat.id })}
          />
        </>
      )}
      {turn.kind === 'collect' && (
        <>
          <Text style={s.h2}>{seat.prompt}</Text>
          <Text style={s.body}>
            {turn.count} of {turn.total} replies in. Judge once everyone responds or after 24 hours
            with two cards. If short, friends get one extra day.
          </Text>
        </>
      )}
      {turn.kind === 'sent' && (
        <>
          <Text style={s.h2}>{seat.prompt}</Text>
          <Text style={s.body}>You played “{turn.card}”. Waiting for the verdict.</Text>
        </>
      )}
      {ready && (
        <Hand
          key={seat.id + turn.kind}
          seat={seat}
          busy={!!pending}
          sending={pending === seat.id}
          play={play}
          reduce={reduce}
        />
      )}
    </View>
  );
}

export default function Home() {
  const [game, setGame] = useState(0);
  const inPractice = useRef(false);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const [token, setToken] = useState<string | null>(null);
  const [box, setBox] = useState<Inbox>();
  const [name, setName] = useState(''),
    [invite, setInvite] = useState('');
  const [error, setError] = useState('');
  const [operation, setOperation] = useState<string>();
  const busy = !!operation;
  const reduce = useReducedMotion();
  const [cache] = useState(createInboxCache);
  useEffect(() => () => cache.clear(), [cache]);
  const pending = useRef(false);
  const run = useCallback(
    async (job: () => Promise<void>, operation = 'refresh') => {
      if (pending.current) return;
      pending.current = true;
      setOperation(operation);
      setError('');
      try {
        await job();
      } catch (e) {
        if (e instanceof Expired) {
          cache.clear();
          setToken(null);
          setBox(undefined);
          await saveGuest(null, inPractice.current);
          inPractice.current = false;
        }
        setError(e instanceof Error ? e.message : 'Please try again.');
      } finally {
        pending.current = false;
        setOperation(undefined);
      }
    },
    [cache],
  );
  const refresh = useCallback(
    (force = false) =>
      run(async () => {
        const solo = await readGuest(true);
        inPractice.current = !!solo;
        const guest = solo ?? (await readGuest());
        if (guest) {
          setToken(guest);
          const next = await cache.read(guest, () => load(guest), force);
          setBox(next);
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
  const soloGame = () =>
    run(async () => {
      const session = await practice();
      const next = await cache.read(session.token, () => load(session.token));
      await saveGuest(session.token, true);
      inPractice.current = true;
      setGame(0);
      setToken(session.token);
      setBox(next);
      scroll.current?.scrollTo({ y: 0, animated: false });
    }, 'practice');
  const exitPractice = () =>
    run(async () => {
      await saveGuest(null, true);
      inPractice.current = false;
      cache.clear();
      setGame(0);
      setBox(undefined);
      const guest = await readGuest();
      setToken(guest);
      if (guest) setBox(await cache.read(guest, () => load(guest)));
      scroll.current?.scrollTo({ y: 0, animated: false });
    });
  const start = () =>
    run(async () => {
      const session = await enter(name.trim(), invite.trim() || undefined);
      setToken(session.token);
      await saveGuest(session.token);
      setBox(await cache.read(session.token, () => load(session.token)));
    });
  return (
    <SafeAreaView style={s.screen}>
      <ScrollView ref={scroll} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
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
            <Button
              title={operation === 'practice' ? 'Dealing…' : 'Practice with 2 bots →'}
              act={soloGame}
              disabled={busy}
            />
            <Text style={[s.light, { textAlign: 'center' }]}>
              No signup. Take a turn as judge and play both bots’ blanks.
            </Text>
            <Guide />
            <Text style={[s.kicker, { color: gold }]}>PLAY WITH FRIENDS / 3–8 PLAYERS</Text>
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
        {token && !box?.practice && (
          <Button
            title={operation === 'refresh' ? 'Refreshing…' : 'Refresh games'}
            act={() => refresh(true)}
            disabled={busy}
          />
        )}
        {box && (
          <>
            {box.practice ? (
              <PracticeGuide box={box} index={game} select={setGame} />
            ) : (
              <>
                <Text style={s.light}>
                  {box.name} ★ {box.stars} · {box.seats.length} players
                </Text>
                <Text selectable style={s.light}>
                  Invite code{'\n'}
                  {box.invite}
                </Text>
                <Button
                  title="Practice with 2 bots →"
                  act={soloGame}
                  disabled={busy}
                  color={gold}
                />
              </>
            )}
            {(box.practice ? [box.seats[game]] : [...box.seats])
              .sort((a, b) => Number(b.mine) - Number(a.mine))
              .map((seat) => (
                <SeatPanel
                  key={seat.owner}
                  seat={
                    box.practice && seat.last?.winner === box.name
                      ? { ...seat, last: { ...seat.last, winner: 'You' } }
                      : seat
                  }
                  ready={box.seats.length >= 3}
                  pending={operation}
                  reduce={reduce}
                  play={(m) =>
                    run(async () => {
                      if (!token) return;
                      try {
                        const result = await submit(token, m);
                        await cache.accept(token, result);
                        setBox(result);
                        if (result.practice) scroll.current?.scrollTo({ y: 0, animated: !reduce });
                      } catch (e) {
                        cache.clear();
                        throw e;
                      }
                    }, m.seat)
                  }
                />
              ))}
            <Guide />
            {box.practice && (
              <Button title="Exit practice" act={exitPractice} disabled={busy} color={paper} />
            )}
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
  label: { fontSize: 16, fontWeight: '800', color: ink, textAlign: 'center' },
  seat: { borderRadius: 20, padding: 18, gap: 14 },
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
