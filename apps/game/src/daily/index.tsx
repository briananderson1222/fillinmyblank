import type { DailyFeed, DailyMove, DailyRound } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Choice, Preview, gold, ink, mint, paper, useReducedMotion } from '../card-motion';
import { feedback } from '../feedback';
import { Crown } from '../crown';
import { Button } from '../home/play';

export interface DailyClient {
  load(): Promise<DailyFeed>;
  submit(move: DailyMove): Promise<DailyRound>;
}

// Bind the home client's authenticated request once per active session.
export function dailyClient(
  request: <T>(path: string, body?: DailyMove) => Promise<T>,
): DailyClient {
  return {
    load: () => request<DailyFeed>('/v1/daily?live=1'),
    submit: (move) => request<DailyRound>('/v1/daily/moves?live=1', move),
  };
}

type Props = { onPlayed?: () => void; sessionId: string; client: DailyClient; onBack?: () => void };
export function DailyScreen(props: Props) {
  return <DailyPage key={props.sessionId} {...props} />;
}

function DailyPage({ client, onBack, onPlayed }: Props) {
  const [feed, setFeed] = useState<DailyFeed>();
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(true);
  const pending = useRef(false);
  const version = useRef(0);
  const reduce = useReducedMotion();
  const run = useCallback(
    async (move?: DailyMove) => {
      if (pending.current) return;
      pending.current = true;
      const request = ++version.current;
      setBusy(true);
      setError('');
      try {
        if (move) {
          const update = await client.submit(move);
          if (version.current !== request) return;
          feedback('confirmed');
          onPlayed?.();
          setFeed((old) => {
            if (old?.today.id === update.id) return { ...old, today: update };
            if (old?.ballot?.id === update.id) return { ...old, ballot: update };
            return old;
          });
        } else {
          const next = await client.load();
          if (version.current === request) setFeed(next);
        }
      } catch (cause) {
        if (version.current !== request) return;
        // Reconcile a changed ballot once. Never resubmit anyone's vote.
        setFeed(undefined);
        setError('Couldn’t load the latest round. Refresh to check what went through.');
        if (
          move &&
          cause instanceof Error &&
          cause.message === 'Daily changed. Refresh to continue.'
        ) {
          const latest = await client.load().catch(() => undefined);
          if (latest && version.current === request) {
            setFeed(latest);
            setError('The round changed. Check the updated cards before choosing again.');
          }
        }
      } finally {
        if (version.current === request) {
          setBusy(false);
          pending.current = false;
        }
      }
    },
    [client, onPlayed],
  );

  useEffect(() => {
    setFeed(undefined);
    void run();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    return () => {
      subscription.remove();
      version.current++;
      pending.current = false;
    };
  }, [run]);

  return (
    <View style={s.content}>
      <View style={s.nav}>
        {onBack ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Back to rewards"
            style={s.link}
            onPress={onBack}
          >
            <Text style={s.linkText}>‹ Back to rewards</Text>
          </Pressable>
        ) : (
          <Text accessibilityRole="header" style={s.title}>
            Daily Blank
          </Text>
        )}
        <Pressable
          accessibilityRole="button"
          disabled={busy}
          style={s.link}
          onPress={() => void run()}
        >
          <Text style={s.linkText}>{busy ? 'Updating…' : 'Refresh'}</Text>
        </Pressable>
      </View>
      {onBack && (
        <Text accessibilityRole="header" style={s.title}>
          Daily Blank
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.intro}>
          {error}
        </Text>
      )}
      {feed &&
        (['today', 'ballot', 'result'] as const).map((slot) => {
          const round = feed[slot];
          if (!round || round.turn.kind === 'missed') return null;
          return (
            <Panel
              key={`${round.id}-${round.turn.kind}-${round.turn.kind === 'vote' ? round.turn.cards.length : ''}`}
              round={round}
              busy={busy}
              reduce={reduce}
              run={run}
              title={
                {
                  today: 'Today’s blank',
                  ballot: 'Yesterday’s vote',
                  result: 'Latest results',
                }[slot]
              }
            />
          );
        })}
    </View>
  );
}

const notes = {
  entered: 'You’re in! Voting opens as soon as three different answers are in. Refresh to check.',
  voted: 'Vote’s in! Democracy has had stranger days. Leaders appear after enough votes.',
  withdrawn: 'This blank was pulled.',
  missed: 'You didn’t enter this round.',
  full: 'Today’s round is full. Even the folding chairs are taken. Try tomorrow’s blank.',
  unranked: 'Too few answers or votes to rank this round.',
};

// No network polling. Stop the local clock while the app is backgrounded.
function Deadline({ label, at }: { label: string; at: number }) {
  const [now, setNow] = useState(Date.now);
  useEffect(() => {
    let timer: ReturnType<typeof setTimeout>;
    function tick() {
      const time = Date.now();
      setNow(time);
      if (time < at) timer = setTimeout(tick, (at - time) % 60000 || 60000);
    }
    if (AppState.currentState !== 'background') tick();
    const sub = AppState.addEventListener('change', (state) => {
      clearTimeout(timer);
      if (state === 'active') tick();
    });
    return () => {
      clearTimeout(timer);
      sub.remove();
    };
  }, [at]);
  const minutes = Math.ceil((at - now) / 60000);
  return (
    <Text style={s.deadline}>
      {minutes <= 0
        ? 'Refresh for the latest round'
        : `${label} in ${minutes >= 60 ? `${Math.floor(minutes / 60)}h ` : ''}${minutes % 60}m`}
    </Text>
  );
}

function Panel({
  round,
  title,
  run,
  busy,
  reduce,
}: {
  round: DailyRound;
  title: string;
  run: (move: DailyMove) => void;
  busy: boolean;
  reduce: boolean;
}) {
  const [pick, setPick] = useState<string>();
  const { turn, prompt } = round;
  const cards = 'cards' in turn ? turn.cards : [];
  const selected = cards.find((c) => c.id === pick);
  const card = turn.kind === 'entered' || turn.kind === 'voted' ? turn.card : selected?.text;
  const result =
    turn.kind === 'results' ? turn : turn.kind === 'voted' ? turn.provisional : undefined;
  const deadline =
    turn.kind === 'enter' || turn.kind === 'entered'
      ? 'Entries close'
      : turn.kind === 'vote'
        ? 'Voting ends'
        : turn.kind === 'voted'
          ? 'Final results'
          : undefined;
  return (
    <View style={[s.panel, turn.kind === 'results' && { backgroundColor: gold }]}>
      <View style={s.nav}>
        <Text accessibilityRole="header" style={s.label}>
          {title}
        </Text>
        {deadline && <Deadline label={deadline} at={round.closesAt} />}
      </View>
      {result ? (
        <>
          {turn.kind === 'results' && <Crown width={56} />}
          <Text accessibilityLiveRegion="polite" style={s.body}>
            {turn.kind === 'voted'
              ? 'Vote’s in! Leading so far'
              : result.winners.length === 1
                ? 'Winning line'
                : 'Tied for first'}
          </Text>
          {result.winners.map((text) => (
            <Preview key={text} prompt={prompt ?? ''} card={text} reduce={reduce} />
          ))}
          {result.mine && (
            <Text style={s.body}>
              Your pick · {result.mine.card}
              {'\n'}Crowd percentile · {result.mine.percentile} / 100
            </Text>
          )}
          {result.unplaced && (
            <Text style={s.body}>
              Your pick · {result.unplaced}
              {'\n'}Too few people saw it to rank it.
            </Text>
          )}
        </>
      ) : (
        <>
          {prompt && <Preview key={card} prompt={prompt} card={card} reduce={reduce} />}
          {turn.kind === 'enter' || turn.kind === 'vote' ? (
            <>
              <Text accessibilityLiveRegion="polite" style={s.body}>
                {turn.kind === 'enter'
                  ? 'Play a card for 2 Laugh Coins. Vote once three different answers are in.'
                  : `You’re in! You played “${turn.card}”. Now pick your favorite reply.`}
              </Text>
              {cards.map((c, index) => (
                <Choice
                  key={c.id}
                  title={c.text}
                  index={index}
                  selected={pick === c.id}
                  disabled={busy}
                  reduce={reduce}
                  onPress={() => {
                    feedback('pick');
                    setPick(pick === c.id ? undefined : c.id);
                  }}
                />
              ))}
              <Button
                title={turn.kind === 'enter' ? 'Lock in my pick' : 'Vote for this one'}
                disabled={!selected || busy}
                act={() =>
                  selected &&
                  run(
                    turn.kind === 'vote'
                      ? {
                          round: round.id,
                          kind: 'vote',
                          card: selected.id,
                          ballotSize: cards.length,
                        }
                      : { round: round.id, kind: 'enter', card: selected.id },
                  )
                }
              />
            </>
          ) : (
            <Text accessibilityLiveRegion="polite" style={s.body}>
              {turn.kind !== 'results' && notes[turn.kind]}
            </Text>
          )}
        </>
      )}
    </View>
  );
}

const s = StyleSheet.create({
  content: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    gap: 8,
    paddingBottom: 6,
  },
  nav: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' },
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 },
  linkText: { fontSize: 16, color: mint, fontWeight: '900' },
  title: { fontFamily: 'Slab', fontSize: 25, color: paper, alignSelf: 'center' },
  intro: { color: paper, fontSize: 16, lineHeight: 23 },
  panel: {
    backgroundColor: paper,
    borderRadius: 18,
    borderBottomWidth: 5,
    borderColor: mint,
    padding: 11,
    gap: 7,
  },
  body: { fontSize: 15, lineHeight: 20, color: ink, fontWeight: '600' },
  label: { fontSize: 17, fontWeight: '900', color: ink },
  deadline: { fontSize: 14, fontWeight: '700', color: '#31545c', alignSelf: 'center' },
});
