import type { DailyFeed, DailyMove, DailyRound } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';

import { Choice, Preview, gold, ink, mint, paper, useReducedMotion } from '../card-motion';
import { Crown } from '../crown';

export interface DailyClient {
  load(): Promise<DailyFeed>;
  submit(move: DailyMove): Promise<DailyRound>;
}

// Bind the home client's authenticated request once per active session.
export function dailyClient(
  request: <T>(path: string, body?: DailyMove) => Promise<T>,
): DailyClient {
  return {
    load: () => request<DailyFeed>('/v1/daily'),
    submit: (move) => request<DailyRound>('/v1/daily/moves', move),
  };
}

type Props = { sessionId: string; client: DailyClient; onBack?: () => void };
export function DailyScreen(props: Props) {
  return <DailyPage key={props.sessionId} {...props} />;
}

function DailyPage({ client, onBack }: Props) {
  const [feed, setFeed] = useState<DailyFeed>();
  const [error, setError] = useState(false);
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
      setError(false);
      try {
        if (move) {
          const update = await client.submit(move);
          const slot = move.kind === 'enter' ? 'today' : 'ballot';
          if (version.current === request)
            setFeed((old) =>
              old && old[slot]?.id === update.id ? { ...old, [slot]: update } : old,
            );
        } else {
          const next = await client.load();
          if (version.current === request) setFeed(next);
        }
      } catch {
        if (version.current === request) {
          setFeed(undefined);
          setError(true);
        }
      } finally {
        if (version.current === request) {
          setBusy(false);
          pending.current = false;
        }
      }
    },
    [client],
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
          <View />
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
      <Text accessibilityRole="header" style={s.title}>
        Daily Blank
      </Text>
      <Text style={s.intro}>
        Drop a card today, vote on your favorites tomorrow, and see who won the day after.
      </Text>
      {error && (
        <Text accessibilityRole="alert" style={s.intro}>
          Couldn’t load today’s Daily Blank. Hit refresh to check what went through.
        </Text>
      )}
      {feed && (
        <>
          <Text style={s.intro}>
            Today’s round closes {new Date(feed.today.closesAt).toLocaleString()}
          </Text>
          {(['today', 'ballot', 'result'] as const).map((slot) => {
            const round = feed[slot];
            if (!round) return null;
            return (
              <Panel
                key={`${round.id}-${round.turn.kind}`}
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
        </>
      )}
    </View>
  );
}

const notes = {
  entered: 'You’re in! Come back tomorrow to vote.',
  voted: 'Vote’s in! Check back tomorrow for the winners.',
  withdrawn: 'Today’s blank was pulled. Check back tomorrow for a fresh one.',
  missed:
    'You missed yesterday’s round, so voting is closed for this one. Jump into today’s blank to vote tomorrow!',
  full: 'Today’s Daily Blank hit its player limit. Catch tomorrow’s fresh round!',
  unranked: 'Not enough votes came in to rank this round.',
};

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
  const card = turn.kind === 'entered' ? turn.card : selected?.text;
  return (
    <View style={[s.panel, turn.kind === 'results' && { backgroundColor: gold }]}>
      <Text accessibilityRole="header" style={s.label}>
        {title}
      </Text>
      {turn.kind === 'results' ? (
        <>
          <Crown width={56} />
          <Text style={s.body}>
            {turn.winners.length === 1 ? 'Winning line' : 'Tied for first'}
          </Text>
          {turn.winners.map((text) => (
            <Preview key={text} prompt={prompt ?? ''} card={text} reduce={reduce} />
          ))}
          {turn.mine && (
            <Text style={s.body}>
              Your pick · {turn.mine.card}
              {'\n'}Crowd rank · {turn.mine.percentile} / 100 percentile
            </Text>
          )}
        </>
      ) : (
        <>
          {prompt && <Preview key={card} prompt={prompt} card={card} reduce={reduce} />}
          {turn.kind === 'enter' || turn.kind === 'vote' ? (
            <>
              <Text style={s.body}>
                {turn.kind === 'enter'
                  ? 'Tap a card to try it out.'
                  : 'Pick the funniest reply. Names stay hidden.'}
              </Text>
              {cards.map((c, index) => (
                <Choice
                  key={c.id}
                  title={c.text}
                  index={index}
                  selected={pick === c.id}
                  disabled={busy}
                  onPress={() => setPick(pick === c.id ? undefined : c.id)}
                />
              ))}
              <Pressable
                accessibilityRole="button"
                disabled={!selected || busy}
                accessibilityState={{ disabled: !selected || busy }}
                style={({ pressed }) => [
                  s.confirm,
                  { opacity: !selected || busy ? 0.5 : pressed ? 0.8 : 1 },
                ]}
                onPress={() =>
                  selected && run({ round: round.id, kind: turn.kind, card: selected.id })
                }
              >
                <Text style={s.label}>
                  {turn.kind === 'enter' ? 'Lock in my pick' : 'Vote for this one'}
                </Text>
              </Pressable>
            </>
          ) : (
            <Text accessibilityLiveRegion="polite" style={s.body}>
              {notes[turn.kind]}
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

    gap: 12,
    paddingBottom: 40,
  },
  nav: { flexDirection: 'row', justifyContent: 'space-between', flexWrap: 'wrap' },
  link: { minHeight: 48, justifyContent: 'center', paddingHorizontal: 6 },
  linkText: { fontSize: 16, color: mint, fontWeight: '900' },
  title: { fontFamily: 'Slab', fontSize: 31, color: paper },
  intro: { color: paper, fontSize: 16, lineHeight: 23 },
  panel: {
    backgroundColor: paper,
    borderRadius: 18,
    borderBottomWidth: 5,
    borderColor: mint,
    padding: 14,
    gap: 12,
  },
  body: { fontSize: 16, lineHeight: 23, color: ink, fontWeight: '600' },
  label: { fontSize: 17, fontWeight: '900', color: ink },
  confirm: {
    backgroundColor: mint,
    borderRadius: 14,
    borderColor: ink,
    borderWidth: 2,
    borderBottomWidth: 4,
    minHeight: 54,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
  },
});
