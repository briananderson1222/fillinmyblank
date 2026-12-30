import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AccessibilityInfo,
  AppState,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import type { Highlight, HighlightReply, Reaction, ShareCard } from '@fimb/contracts';
import { gold, ink, mint, paper, Preview, useReducedMotion } from '../card-motion';
import { Crown } from '../crown';
import { highlightsClient, type HighlightsRequest } from './client';

const faces: Record<Reaction, string> = {
  hilarious: '😂',
  dead: '💀',
  brilliant: '🤯',
  ridiculous: '😭',
  legendary: '👑',
};
const reactions = Object.keys(faces) as Reaction[];

function Button({
  label,
  press,
  disabled,
  title = label,
}: {
  label: string;
  press: () => void;
  disabled?: boolean;
  title?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      disabled={disabled}
      style={({ pressed }) => [s.button, { opacity: disabled || pressed ? 0.6 : 1 }]}
      onPress={press}
    >
      <Text style={s.label}>{title}</Text>
    </Pressable>
  );
}

function Reactions({
  reply,
  busy,
  react,
}: {
  reply: HighlightReply;
  busy: boolean;
  react: (reaction: Reaction) => void;
}) {
  return (
    <View style={s.row}>
      {reactions.map((kind) => {
        const count = reply.counts[kind] ?? 0;
        const title = `${faces[kind]}${count ? ` ${count}` : ''}`;
        if (reply.canReact)
          return (
            <Button
              key={kind}
              title={title}
              label={`React ${kind} to ${reply.author}, ${count} so far`}
              disabled={busy}
              press={() => react(kind)}
            />
          );
        return count ? (
          <Text
            key={kind}
            style={s.label}
            accessibilityLabel={`${count} ${kind}${reply.mine === kind ? ', including you' : ''}`}
          >
            {title}
            {reply.mine === kind ? ' · You' : ''}
          </Text>
        ) : null;
      })}
    </View>
  );
}

function Reveal({ round }: { round: Highlight }) {
  const reduce = useReducedMotion();
  const [play, replay] = useState(0);
  const { winner, prompt } = round;
  const line = `${winner.author} won! ${prompt.replace('____', () => winner.card)}`;
  useEffect(() => {
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(line);
  }, [line]);
  return (
    <View style={s.hero} accessibilityLiveRegion="polite">
      <Crown width={66} />
      <Text style={s.title}>
        {winner.author}
        {winner.automated ? ' · Bot' : ''} won!
      </Text>
      <View style={s.quote}>
        <Preview key={`${reduce}-${play}`} reduce={reduce} prompt={prompt} card={winner.card} />
      </View>
      {!reduce && <Button label="Replay reveal" press={() => replay(play + 1)} />}
    </View>
  );
}

function Card({ card }: { card: ShareCard }) {
  return (
    <View style={[s.hero, { backgroundColor: mint }]}>
      <Text style={s.label}>FILL IN MY BLANK</Text>
      <Crown width={84} />
      <View style={s.quote}>
        {card.redacted ? (
          <Text style={s.title}>This punchline stays in the group.</Text>
        ) : (
          <Preview reduce prompt={card.prompt} card={card.card} />
        )}
      </View>
    </View>
  );
}

type Props = { circleId: string; playerId: string; request: HighlightsRequest };

// Mount in a scrolling surface with a stable authenticated request callback.
export function Highlights({ playerId, circleId, request }: Props) {
  return <History key={`${playerId}/${circleId}`} circleId={circleId} request={request} />;
}

function History({ circleId, request }: Omit<Props, 'playerId'>) {
  const client = useMemo(() => highlightsClient(circleId, request), [circleId, request]);
  const [rounds, setRounds] = useState<Highlight[]>([]);
  const [selected, select] = useState<string>();
  const [card, setCard] = useState<ShareCard>();
  const [busy, setBusy] = useState(true);
  const [failed, fail] = useState(false);
  const version = useRef(0);
  const load = useCallback(() => {
    const current = ++version.current;
    setCard(undefined);
    setRounds([]);
    fail(false);
    setBusy(true);
    client.read().then(
      (items) => {
        if (current !== version.current) return;
        setRounds(items);
        setBusy(false);
      },
      () => {
        if (current !== version.current) return;
        fail(true);
        setBusy(false);
      },
    );
  }, [client]);
  useEffect(() => {
    if (AppState.currentState !== 'background') load();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') load();
      else {
        version.current++;
        setRounds([]);
        setCard(undefined);
      }
    });
    return () => {
      version.current++;
      subscription?.remove();
    };
  }, [load]);
  const round = rounds.find((r) => r.roundId === selected) ?? rounds[0];
  async function run(action: () => Promise<Highlight | ShareCard | undefined>) {
    if (busy) return;
    const current = version.current;
    setBusy(true);
    try {
      const result = await action();
      if (current !== version.current || !result) return;
      if ('redacted' in result) setCard(result);
      else
        setRounds((items) =>
          items.map((item) => (item.roundId === result.roundId ? result : item)),
        );
    } catch {
      if (current === version.current) {
        setRounds([]);
        setCard(undefined);
        fail(true);
      }
    } finally {
      if (current === version.current) setBusy(false);
    }
  }
  if (card && round)
    return (
      <View style={s.stack}>
        <Text style={s.title}>Share card preview</Text>
        <Card card={card} />
        <Text style={s.label}>Preview only. Nothing is sent. Names stay private.</Text>
        {round.canPreviewLine && (
          <Button
            label={card.redacted ? 'Include winning line' : 'Hide winning line'}
            disabled={busy}
            press={() => run(() => client.preview(round, card.redacted))}
          />
        )}
        <Button label="Close preview" disabled={busy} press={() => setCard(undefined)} />
      </View>
    );
  const feedback = (reply: HighlightReply) => (
    <Reactions
      reply={reply}
      busy={busy}
      react={(reaction) =>
        run(() => client.change(round, { kind: 'react', answer: reply.id, reaction }))
      }
    />
  );
  return (
    <View style={s.stack}>
      <View style={s.row}>
        <Text style={s.title}>Highlights</Text>
        <Button label={busy ? 'Updating…' : 'Refresh highlights'} disabled={busy} press={load} />
      </View>
      {!round && !busy && (
        <Text accessibilityLiveRegion="polite" style={s.label}>
          {failed
            ? 'Highlights unavailable. Try refreshing.'
            : 'Winning lines appear here after a verdict.'}
        </Text>
      )}
      {round && (
        <>
          <Reveal key={round.roundId} round={round} />
          {[round.winner, ...round.others].some((r) => r.canReact) && (
            <Text style={s.label}>One reaction per round. Pick a reply.</Text>
          )}
          {feedback(round.winner)}
          {round.others.map((reply) => (
            <View style={s.quote} key={reply.id}>
              <Text style={s.label}>
                {reply.author}
                {reply.automated ? ' · Bot' : ''}
              </Text>
              <Text style={s.answer}>{reply.card}</Text>
              {feedback(reply)}
            </View>
          ))}
          <View style={s.row}>
            <Button
              label={round.favorite ? '★ Remove favorite' : '☆ Favorite moment'}
              disabled={busy}
              press={() =>
                run(() => client.change(round, { kind: 'favorite', saved: !round.favorite }))
              }
            />
            <Button
              label="Preview share card"
              disabled={busy}
              press={() => run(() => client.preview(round))}
            />
          </View>
          <Text style={s.label}>
            Favorites are private and stay while the round is in recent history.
          </Text>
          {rounds.length > 1 && <Text style={s.title}>Recent winners</Text>}
          {rounds
            .filter((item) => item !== round)
            .map((item) => (
              <Button
                key={item.roundId}
                disabled={busy}
                label={`${item.favorite ? '★ ' : ''}${item.winner.author} · ${item.winner.card}`}
                press={() => select(item.roundId)}
              />
            ))}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  stack: { backgroundColor: paper, padding: 12, borderRadius: 18, gap: 12 },
  hero: {
    backgroundColor: gold,
    padding: 12,
    gap: 8,
    borderRadius: 16,
    alignItems: 'center',
    borderWidth: 2,
    borderColor: ink,
  },
  title: { fontFamily: 'Slab', color: ink, fontSize: 22, textAlign: 'center', flexShrink: 1 },
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 6 },
  button: {
    borderWidth: 2,
    borderColor: ink,
    borderRadius: 12,
    backgroundColor: '#fff',
    padding: 8,
    minWidth: 44,
    minHeight: 44,
    justifyContent: 'center',
    flexShrink: 1,
  },
  label: { fontSize: 15, fontWeight: '800', color: ink, textAlign: 'center' },
  answer: { fontFamily: 'Slab', fontSize: 17, color: ink },
  quote: { backgroundColor: '#fff', padding: 12, gap: 8, borderRadius: 10, alignSelf: 'stretch' },
});
