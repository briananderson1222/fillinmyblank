import type { DailyFeed, DailyMove, DailyRound } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { AppState, Pressable, ScrollView, StyleSheet, Text, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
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

type Props = { sessionId: string; client: DailyClient; onBack: () => void };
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
    <SafeAreaView style={s.root}>
      <ScrollView contentContainerStyle={s.content}>
        <View style={s.nav}>
          <Pressable accessibilityRole="button" style={s.link} onPress={onBack}>
            <Text style={s.linkText}>‹ Home</Text>
          </Pressable>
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
        <Text style={s.intro}>One entry today. One vote tomorrow. Results the day after.</Text>
        {error && (
          <Text accessibilityRole="alert" style={s.intro}>
            We couldn’t confirm your daily status. Refresh to see what went through.
          </Text>
        )}
        {feed && (
          <>
            <Text style={s.intro}>
              Next round · {new Date(feed.today.closesAt).toLocaleString()}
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
      </ScrollView>
    </SafeAreaView>
  );
}

const notes = {
  entered: 'Entry saved. Come back tomorrow to vote.',
  voted: 'Vote saved. Results arrive tomorrow.',
  withdrawn: 'This blank was withdrawn.',
  missed: 'Only yesterday’s entrants can vote.',
  full: 'Today’s competition is full.',
  unranked: 'Too few different answers or votes to rank this blank.',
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
              Your entry · {turn.mine.card}
              {'\n'}Percentile · {turn.mine.percentile} / 100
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
                  ? 'Try a card in the blank.'
                  : 'Pick your favorite anonymous reply.'}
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
                  {turn.kind === 'enter' ? 'Submit my entry' : 'Cast my vote'}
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
  root: { flex: 1, backgroundColor: ink },
  content: {
    width: '100%',
    maxWidth: 560,
    alignSelf: 'center',
    padding: 16,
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
