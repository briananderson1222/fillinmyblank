import { actionTarget } from '../action-target';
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
import { Poster } from './Poster';
import type { ExportImage } from './image';
import { useDismissOnBack } from '../feedback/back';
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

type Props = {
  circleId: string;
  playerId: string;
  request: HighlightsRequest;
  setSharing?: (allow: boolean) => Promise<void>;
};

// Mount in a scrolling surface with a stable authenticated request callback.
export function Highlights({ playerId, circleId, request, setSharing }: Props) {
  return (
    <History
      key={`${playerId}/${circleId}`}
      circleId={circleId}
      request={request}
      setSharing={setSharing}
    />
  );
}

function History({ circleId, request, setSharing }: Omit<Props, 'playerId'>) {
  const client = useMemo(() => highlightsClient(circleId, request), [circleId, request]);
  const [rounds, setRounds] = useState<Highlight[]>([]);
  const [selected, select] = useState<string>();
  const [favoritesOnly, filter] = useState(false);
  const [card, setCard] = useState<ShareCard>();
  const [busy, setBusy] = useState(true);
  const [failed, fail] = useState(false);
  const version = useRef(0);
  const [consent, setConsent] = useState(false);
  const [warning, warn] = useState('');
  const poster = useRef<ExportImage>(null);
  const [ready, setReady] = useState(false);
  useDismissOnBack(!!card && !busy, () => setCard(undefined));
  const load = useCallback(() => {
    const current = ++version.current;
    setCard(undefined);
    setRounds([]);
    fail(false);
    setBusy(true);
    client.history().then(
      (items) => {
        if (current !== version.current) return;
        setRounds(items.rounds);
        setConsent(!!items.myConsent);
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
  const visible = favoritesOnly ? rounds.filter((r) => r.favorite) : rounds;
  const round = visible.find((r) => r.roundId === selected) ?? visible[0];
  async function run(action: () => Promise<Highlight | ShareCard | undefined>) {
    if (busy) return;
    const current = version.current;
    warn('');
    setBusy(true);
    try {
      const result = await action();
      if (current !== version.current || !result) return;
      if ('redacted' in result) {
        if (card?.redacted !== result.redacted) setReady(false);
        else if (card.redacted)
          warn('This line is private right now. Refresh to check if everyone opted in.');
        setCard(result);
      } else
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
  function exportImage(download = false) {
    if (!card || !round) return;
    const current = version.current;
    return run(async () => {
      const checked = await client.preview(round, !card.redacted);
      if (current !== version.current) return;
      if (
        checked.redacted !== card.redacted ||
        (!checked.redacted &&
          !card.redacted &&
          (checked.prompt !== card.prompt || checked.card !== card.card))
      ) {
        warn('Sharing permissions changed, so we hid the line. Check the preview before sharing.');
        return { redacted: true };
      }
      try {
        const action = download ? poster.current?.download : poster.current?.share;
        if (!action) throw new Error();
        await action();
      } catch (error) {
        if (!(error instanceof Error && error.name === 'AbortError'))
          warn(
            Platform.OS === 'web'
              ? 'This browser can’t share images. Try Download PNG.'
              : 'Couldn’t open the share sheet. Try again.',
          );
      }
      return undefined;
    });
  }
  if (card && round)
    return (
      <View style={s.stack}>
        <Text style={s.title}>Share card preview</Text>
        <Poster
          key={String(card.redacted)}
          ref={poster}
          card={card}
          onReady={() => setReady(true)}
        />
        <Text style={s.label}>
          The image leaves out names and group details. You choose where to share it. Anyone who
          gets it can save a copy.
        </Text>
        {!!warning && (
          <Text style={s.label} accessibilityRole="alert">
            {warning}
          </Text>
        )}
        {round.canPreviewLine && (
          <Button
            label={card.redacted ? 'Include winning line' : 'Hide winning line'}
            disabled={busy}
            press={() => run(() => client.preview(round, card.redacted))}
          />
        )}
        <View style={s.row}>
          {(Platform.OS !== 'web' || typeof navigator.share === 'function') && (
            <Button label="Share image" disabled={busy || !ready} press={() => exportImage()} />
          )}
          {Platform.OS === 'web' && (
            <Button
              label="Download PNG"
              disabled={busy || !ready}
              press={() => exportImage(true)}
            />
          )}
          <Button label="Close preview" disabled={busy} press={() => setCard(undefined)} />
        </View>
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
        <Text style={s.title}>Winning moments</Text>
        <Button label={busy ? 'Updating…' : 'Refresh'} disabled={busy} press={load} />
      </View>
      {!!rounds.length && (
        <Button
          label={
            favoritesOnly
              ? 'Show all moments'
              : `Saved moments · ${rounds.filter((r) => r.favorite).length}`
          }
          press={() => filter(!favoritesOnly)}
          disabled={busy}
        />
      )}
      {!round && !busy && (
        <Text accessibilityLiveRegion="polite" style={s.label}>
          {failed
            ? 'Couldn’t load winning moments. Try refreshing.'
            : favoritesOnly && rounds.length
              ? 'No saved moments in this group yet.'
              : 'Winning lines show up here once a round has a winner.'}
        </Text>
      )}
      {round && (
        <>
          <Reveal key={round.roundId} round={round} />
          {[round.winner, ...round.others].some((r) => r.canReact) && (
            <Text style={s.label}>Drop one reaction on your favorite reply from this round.</Text>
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
              label={round.favorite ? '★ Saved' : '☆ Save moment'}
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
            Saved moments are just for you and stick around while this round is in recent history.
          </Text>
          {visible.length > 1 && <Text style={s.title}>Recent winners</Text>}
          {visible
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
      {setSharing && !failed && (
        <View style={[s.quote, { backgroundColor: mint }]}>
          <Text style={s.label}>
            Line sharing · {consent ? 'Allowed by you' : 'Private by default'}
          </Text>
          <Text style={{ fontSize: 15, color: ink }}>
            Let this group share winning lines from standard decks (never with names). Everyone in
            the round must opt in at the time of the win and when sharing. Turning this off stops
            future shares, but can’t recall images already saved.
          </Text>
          <Button
            label={consent ? 'Stop sharing lines' : 'Allow line sharing'}
            disabled={busy}
            press={() =>
              run(async () => {
                const current = version.current;
                await setSharing(!consent);
                if (current === version.current) load();
                return undefined;
              })
            }
          />
        </View>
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
    ...actionTarget,
    alignSelf: 'center',
    borderWidth: 2,
    borderColor: ink,
    borderRadius: 12,
    backgroundColor: '#fff',
    padding: 8,
  },
  label: { fontSize: 15, fontWeight: '800', color: ink, textAlign: 'center' },
  answer: { fontFamily: 'Slab', fontSize: 17, color: ink },
  quote: { backgroundColor: '#fff', padding: 12, gap: 8, borderRadius: 10, alignSelf: 'stretch' },
});
