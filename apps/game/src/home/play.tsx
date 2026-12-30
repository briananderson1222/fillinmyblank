import { useState } from 'react';
import { Platform, Pressable, StyleSheet, Text, View } from 'react-native';
import { feedback } from '../feedback';
import { useDismissOnBack } from '../feedback/back';
import type { Inbox, Move } from '@fimb/contracts';
import { Choice, Preview, WinningLine, ink, mint, gold, paper } from '../card-motion';

export function Button({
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
      android_ripple={{ color: '#1427361a' }}
      style={({ pressed }) => [
        s.button,
        {
          backgroundColor: color,
          ...(pressed && !disabled ? { borderBottomWidth: 2, marginTop: 3 } : {}),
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
type Draft = { pick?: number; save: (pick?: number) => void };

function Hand({
  seat,
  play,
  busy,
  sending,
  reduce,
  draft,
}: {
  draft?: Draft;
  seat: Seat;
  play: (m: Move) => void;
  busy: boolean;
  sending: boolean;
  reduce: boolean;
}) {
  const { turn, id } = seat;
  const [pick, setPick] = useState(draft?.pick);
  const [passing, setPassing] = useState(false);
  useDismissOnBack(passing && !busy, () => setPassing(false));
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
            reduce={reduce}
            onPress={() => {
              const next = pick === index ? undefined : index;
              setPassing(false);
              setPick(next);
              feedback('pick');
              draft?.save(next);
            }}
            disabled={busy}
          />
        ))}
      </View>
      {turn.kind === 'answer' && passing ? (
        <>
          <Text accessibilityLiveRegion="polite" style={s.body}>
            A pass is final. If fewer than two friends can answer, this blank ends without a star.
          </Text>
          <Button
            title={sending ? 'Passing…' : 'Confirm pass'}
            sending={sending}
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

export function SeatPanel({
  seat,
  ready,
  play,
  pending,
  reduce,
  draft,
}: {
  draft?: Draft;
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
      {turn.kind === 'passed' && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          You passed this round.
        </Text>
      )}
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
          <Text accessibilityLiveRegion="polite" style={s.body}>
            You played “{turn.card}”. Waiting for the verdict.
          </Text>
        </>
      )}
      {(ready || turn.kind === 'judge' || turn.kind === 'answer') && (
        <Hand
          key={seat.id + turn.kind}
          seat={seat}
          draft={draft}
          busy={!!pending}
          sending={pending === seat.id}
          play={play}
          reduce={reduce}
        />
      )}
    </View>
  );
}

export const s = StyleSheet.create({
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
