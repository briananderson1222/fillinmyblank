import { TableLook } from '../shop/skins';
import { canJudge } from './feed';
import { actionTarget } from '../action-target';
import { useContext, useEffect, useState } from 'react';
import {
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
  useWindowDimensions,
} from 'react-native';
import { FoldPreview, SymbolIcon } from './system';
import { BotFace, botFor, lineFor, type Bot } from '../matching/cast';
import { Bounce } from './avatar';
import { Crown } from '../crown';
import { feedback } from '../feedback';
import { useDismissOnBack } from '../feedback/back';
import type { Inbox, Move } from '@fimb/contracts';
import {
  Choice,
  Preview,
  Reaction,
  WinningLine,
  JudgeCue,
  useEntrance,
  ink,
  mint,
  gold,
  paper,
} from '../card-motion';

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
          ...(pressed && !disabled ? { borderBottomWidth: 2, paddingTop: 13 } : {}),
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

export function Tool({
  label,
  symbol,
  fallback,
  act,
  disabled = false,
  color = mint,
  expanded,
  caption,
  start,
}: {
  label: string;
  symbol?: string;
  fallback?: string;
  start?: boolean;
  act: () => void;
  disabled?: boolean;
  color?: string;
  expanded?: boolean;
  caption?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={label}
      accessibilityState={{ disabled }}
      aria-expanded={expanded}
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [
        s.tool,
        start && { alignSelf: 'flex-start' },
        (pressed || disabled) && { opacity: 0.55 },
      ]}
    >
      {symbol && (
        <SymbolIcon name={symbol} size={18} color={color}>
          {fallback ? (
            <Text aria-hidden style={{ color, fontSize: 18, fontWeight: '700' }}>
              {fallback}
            </Text>
          ) : null}
        </SymbolIcon>
      )}
      <Text accessibilityLiveRegion="polite" style={[s.toolLabel, { color }]}>
        {caption ?? label}
      </Text>
    </Pressable>
  );
}

type Seat = Inbox['seats'][number];
type Draft = { pick?: number; save: (pick?: number) => void };

function TableLink({
  label,
  disabled,
  act,
}: {
  label: string;
  disabled: boolean;
  act: () => void;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [table.link, (pressed || disabled) && { opacity: 0.6 }]}
    >
      <Text style={table.linkText}>{label}</Text>
    </Pressable>
  );
}

function PendingNotice() {
  const [slow, setSlow] = useState(false);
  useEffect(() => {
    const timer = setTimeout(() => setSlow(true), 2500);
    return () => clearTimeout(timer);
  }, []);
  return slow ? (
    <Text accessibilityLiveRegion="polite" style={s.light}>
      Still sending…
    </Text>
  ) : null;
}

function Hand({
  seat,
  play,
  busy,
  sending,
  reduce,
  draft,
  split,
  practice,
  opponent,
}: {
  practice: boolean;
  opponent?: Bot;
  split: boolean;
  draft?: Draft;
  seat: Seat;
  play: (m: Move) => void;
  busy: boolean;
  sending: boolean;
  reduce: boolean;
}) {
  const { turn, id } = seat;
  const [pick, setPick] = useState(draft?.pick);
  const showLine = useContext(FoldPreview);
  useEffect(() => {
    if (!showLine) return;
    const prompt = turn.kind === 'choose' && pick !== undefined ? turn.prompts[pick] : seat.prompt;
    const card =
      pick === undefined
        ? undefined
        : turn.kind === 'answer'
          ? turn.cards[pick]
          : turn.kind === 'judge'
            ? turn.answers[pick]?.card
            : undefined;
    showLine(prompt ? { prompt, card } : undefined);
    return () => showLine();
  }, [showLine, pick, turn, seat.prompt]);
  const [passing, setPassing] = useState(false);
  useDismissOnBack(passing && !busy, () => setPassing(false));
  if (turn.kind !== 'choose' && turn.kind !== 'answer' && turn.kind !== 'judge') return null;
  const choices =
    turn.kind === 'choose'
      ? turn.prompts
      : turn.kind === 'answer'
        ? turn.cards
        : turn.answers.map((a) => a.card);
  const [heading, action, inProgress] = {
    choose: ['Pick a blank', 'Post my blank', 'Posting…'],
    judge: ['Pick a winner', 'Crown a winner', 'Crowning…'],
    answer: ['Play a card', 'Send my card', 'Sending…'],
  }[turn.kind];
  const selected = pick === undefined ? undefined : choices[pick];
  const send = () => {
    if (busy || pick === undefined || !selected) return;
    if (turn.kind === 'judge') play({ kind: 'crown', seat: id, answer: turn.answers[pick].id });
    else play({ kind: turn.kind === 'choose' ? 'post' : 'play', seat: id, index: pick });
  };
  function preview(next?: number) {
    if (busy) return;
    setPassing(false);
    setPick(next);
    feedback('pick');
    draft?.save(next);
  }
  const locked = !selected || (busy && !sending);
  const judge = turn.kind === 'judge';
  function hint() {
    if (turn.kind === 'judge') {
      const deadline = turn.closesAt
        ? ` · Judge by ${new Date(turn.closesAt).toLocaleString(undefined, { weekday: 'short', hour: 'numeric', minute: '2-digit' })}`
        : '';
      return `${choices.length} anonymous replies${deadline}`;
    }
    if (opponent)
      return selected
        ? `Win a star if ${opponent.name} picks your card.`
        : `“${lineFor(opponent.hints, id)}”`;
    if (practice && turn.kind === 'choose')
      return selected
        ? 'Post it to see the bots’ replies.'
        : 'You judge. The bots answer right away.';
    if (!selected) return 'Tap or slide a card to try it';
    return turn.kind === 'choose'
      ? 'Ready to post. Last chance to look wise.'
      : 'Only you can see your cards';
  }
  if (!choices.length || (judge && choices.length < 2)) {
    return <Text style={s.light}>The deck drew a blank. Refresh in a bit for cards.</Text>;
  }
  // Keep both panes mounted when a fold or rotation changes the layout.
  // Changing only the direction preserves the focused card, pick and pass state.
  const choosing = turn.kind === 'choose';
  return (
    <View style={[table.column, split && table.split]}>
      <View style={[table.column, split && table.pane]}>
        <View style={[table.header, !!seat.last && { marginTop: 8 }]}>
          <Text
            accessibilityRole="header"
            style={[table.heading, opponent && !split && { fontSize: 22 }]}
          >
            {opponent ? `Make ${opponent.name} laugh` : heading}
          </Text>
          <View style={table.face}>
            {opponent ? (
              <Bounce key={pick ?? 'ready'} reduce={reduce}>
                <BotFace bot={opponent} size={64} />
              </Bounce>
            ) : (
              <Reaction
                key={sending ? 'pending' : (pick ?? 'blank')}
                picked={!!selected && !sending}
                reduce={reduce}
              />
            )}
          </View>
        </View>
        {!showLine && (seat.prompt || (split && choosing)) && (
          <View style={table.stack}>
            <View
              style={[table.sheet, split && table.openSheet]}
              accessibilityLiveRegion="polite"
              aria-atomic
            >
              {choosing && !selected ? (
                <View aria-hidden style={table.cardBack}>
                  <Crown width={88} />
                  <View style={table.blank} />
                </View>
              ) : (
                <Preview
                  key={pick ?? 'blank'}
                  prompt={(choosing ? selected : seat.prompt) ?? '____'}
                  card={choosing ? undefined : selected}
                  reduce={reduce}
                />
              )}
            </View>
          </View>
        )}
        <View style={table.caption}>
          <Text style={table.hint}>{hint()}</Text>
          {selected && !passing && <TableLink label="Undo" disabled={busy} act={() => preview()} />}
        </View>
      </View>
      <View style={[table.column, split && table.pane]}>
        <View style={table.cards}>
          {choices.map((title, index) => (
            <Choice
              key={judge ? turn.answers[index].id : title}
              title={title}
              index={index}
              prompt={turn.kind === 'choose'}
              selected={pick === index}
              reduce={reduce}
              onPress={() => preview(pick === index ? undefined : index)}
              onPreview={() => preview(index)}
              disabled={busy}
            />
          ))}
        </View>
        {turn.kind === 'answer' && passing ? (
          <View style={table.confirm}>
            <Text accessibilityLiveRegion="polite" style={s.body}>
              {practice
                ? 'Skip this hand? You’ll get new cards and won’t earn a star this round.'
                : 'Passing is final. If fewer than two friends reply, this round wraps up with no star.'}
            </Text>
            <View style={s.actionRow}>
              <Button
                title={sending ? 'Passing…' : 'Confirm pass'}
                sending={sending}
                disabled={busy}
                color={gold}
                act={() => play({ kind: 'pass', seat: id })}
              />
              <Tool
                label="Keep playing"
                symbol="arrow.uturn.backward"
                fallback="↩"
                color={ink}
                disabled={busy}
                act={() => setPassing(false)}
              />
            </View>
          </View>
        ) : (
          <>
            <View style={s.actionRow}>
              <Pressable
                accessibilityRole="button"
                disabled={busy || !selected}
                aria-busy={sending}
                onPress={send}
                accessibilityHint={judge ? 'Crowns the winner. This pick is final.' : undefined}
                style={({ pressed }) => [
                  table.action,
                  judge && table.crownAction,
                  locked && table.locked,
                  pressed && table.pressed,
                ]}
              >
                <Text accessibilityLiveRegion="polite" style={[s.label, locked && table.muted]}>
                  {sending ? inProgress : action}
                </Text>
              </Pressable>
              {turn.kind === 'answer' && (
                <TableLink label="Pass this round" disabled={busy} act={() => setPassing(true)} />
              )}
            </View>
            {judge && draft && (
              <Text style={table.note}>Judging closes 48 hours after it starts.</Text>
            )}
          </>
        )}
      </View>
    </View>
  );
}

// A real reply fills its own slot once. Refreshes leave existing replies still.
function ReplyMark({ reduce }: { reduce: boolean }) {
  const t = useEntrance(!reduce, 270);
  const inputRange = [0, 0.64, 1];
  const scaleX = t.interpolate({ inputRange, outputRange: [0.12, 1.03, 1] });
  const scaleY = t.interpolate({ inputRange, outputRange: [0.75, 1.26, 1] });
  return (
    <Animated.View
      style={[
        table.slot,
        { backgroundColor: mint },
        !reduce && { transform: [{ scaleX }, { scaleY }] },
      ]}
    />
  );
}

type Practice = { box: Inbox; select: (index: number) => void; persistent?: boolean };

function turnLabel(seat: Seat, practice?: Practice, opponent?: Bot) {
  if (opponent) return `${opponent.name.toUpperCase()} · BOT JUDGE`;
  if (!seat.mine) return `${seat.owner}’s blank`;
  if (canJudge(seat)) return 'READY TO JUDGE';
  if (practice && !practice.persistent)
    return `SOLO PRACTICE · ${practice.box.seats.length - 1} BOTS`;
  return 'YOUR BLANK';
}

function PracticeScore({ score, reduce }: { score: number; reduce: boolean }) {
  const hatTrick = score > 0 && score % 3 === 0;
  const goal = score + 3 - (score % 3);
  return (
    <Bounce key={score} reduce={reduce || !score}>
      <Text
        accessibilityLabel={
          hatTrick ? `Hat trick! ${score} stars` : `Practice goal: ${score} of ${goal} stars`
        }
        style={{ color: gold, fontWeight: '800', fontSize: 14 }}
      >
        {hatTrick ? `★ ${score} · Hat trick!` : `★ ${score}/${goal}`}
      </Text>
    </Bounce>
  );
}

// Practice keeps the player in the first seat. Switch only on a tap, never
// moving a player away from a verdict or submitting a card along the way.
function SwitchRole({ box, select, seat, busy }: Practice & { seat: Seat; busy: boolean }) {
  const { seats } = box;
  const readyToJudge = seats[0].turn.kind === 'judge';
  if (seat.mine && readyToJudge) return null;
  if (!seat.last && !readyToJudge) return null;
  let nextIndex = 0;
  if (seat.mine) {
    nextIndex = seats.findIndex((other) => other.owner === seat.last?.winner);
  } else if (!readyToJudge) {
    nextIndex = (seats.findIndex((other) => other.id === seat.id) + 1) % seats.length;
  }
  const next = seats[nextIndex];
  if (!next) return null;
  const target = botFor(next.owner);
  return (
    <Pressable
      accessibilityRole="button"
      disabled={busy}
      onPress={() => {
        feedback('pick');
        select(nextIndex);
      }}
      style={({ pressed }) => [table.swap, (pressed || busy) && { opacity: 0.65 }]}
    >
      {target ? <BotFace bot={target} size={36} /> : <Crown width={34} />}
      <Text style={table.linkText}>
        {target
          ? `Answer ${target.name}’s blank`
          : readyToJudge
            ? 'Judge my blank'
            : 'Post my own blank'}{' '}
        →
      </Text>
    </Pressable>
  );
}

export function SeatPanel({
  burst,
  seat,
  ready,
  players,
  play,
  pending,
  reduce,
  draft,
  stars,
  practice,
  quickBots,
}: {
  quickBots?: string[];
  burst?: string[];
  practice?: Practice;
  draft?: Draft;
  seat: Seat;
  ready: boolean;
  players?: number;
  play: (m: Move) => void;
  pending?: string;
  reduce: boolean;
  stars?: number;
}) {
  const { turn, mine } = seat;
  // Keep the last winner and their taste out of the next anonymous ballot.
  const last =
    turn.kind === 'judge'
      ? undefined
      : practice && seat.last?.winner === practice.box.name
        ? { ...seat.last, winner: 'You' }
        : seat.last;
  const opponent = practice && !mine ? botFor(seat.owner) : undefined;
  const victor =
    last && (practice || quickBots?.includes(last.winner)) ? botFor(last.winner) : undefined;
  // The safe area, navigation and parent panel have already taken their share.
  const { fontScale } = useWindowDimensions();
  const [width, setWidth] = useState(0);
  const split = fontScale < 1.3 && width >= 620 * Math.max(1, fontScale);
  const sending = pending === seat.id;
  const active =
    (ready && turn.kind === 'choose') || turn.kind === 'judge' || turn.kind === 'answer';
  return (
    <View style={table.panel} onLayout={({ nativeEvent }) => setWidth(nativeEvent.layout.width)}>
      <View style={table.byline}>
        {canJudge(seat) && <JudgeCue reduce={reduce} width={30} />}
        <Text
          accessibilityLiveRegion="polite"
          style={[s.kicker, table.owner, canJudge(seat) && { color: gold }]}
        >
          {turnLabel(seat, practice, opponent)}
        </Text>
        <View style={table.rule} />
        {practice && <PracticeScore score={practice.box.stars} reduce={reduce} />}
      </View>
      <View
        style={[table.readable, !last && { marginBottom: -8 }]}
        accessibilityLiveRegion={Platform.OS === 'web' ? 'polite' : 'none'}
        aria-atomic
      >
        {last && (
          <WinningLine
            key={seat.id}
            look={<TableLook reduce={reduce} look={last.look} />}
            burst={seat.wonLast ? burst : undefined}
            result={last}
            reduce={reduce}
            stars={stars}
            bot={victor}
            remark={
              victor
                ? lineFor(victor.wins, seat.id)
                : opponent && last.winner === 'You'
                  ? `${opponent.name}: “${opponent.cheers}”`
                  : undefined
            }
          />
        )}
      </View>
      {practice && <SwitchRole seat={seat} {...practice} busy={!!pending} />}
      {active ? (
        <Hand
          practice={!!practice}
          opponent={opponent}
          key={seat.id + turn.kind}
          split={split}
          seat={seat}
          draft={draft}
          busy={!!pending}
          sending={sending}
          play={play}
          reduce={reduce}
        />
      ) : (
        <View style={[table.readable, table.rest]} accessibilityLiveRegion="polite">
          {turn.kind === 'choose' && (
            <>
              <Text style={s.h2}>
                {players === 1
                  ? 'Invite 2 friends'
                  : players === 2
                    ? 'Invite 1 more friend'
                    : 'Waiting for 3 players'}
              </Text>
              <Text style={s.body}>
                You can post your first blank as soon as 3 people are in the group.
              </Text>
            </>
          )}
          {turn.kind === 'idle' && (
            <Text style={s.body}>
              Waiting for their next blank. Genius takes time. So does this.
            </Text>
          )}
          {turn.kind === 'passed' && (
            <Text style={s.body}>You passed this round. A rare display of restraint.</Text>
          )}
          {turn.kind === 'expired' && (
            <>
              <Text style={s.h2}>Round closed</Text>
              <Text style={s.body}>
                Time ran out (or too few cards came in), so no star was awarded. Ready for a fresh
                batch?
              </Text>
              <Button
                title={sending ? 'Dealing…' : 'Deal fresh blanks'}
                disabled={!!pending}
                sending={sending}
                color={gold}
                act={() => play({ kind: 'renew', seat: seat.id })}
              />
            </>
          )}
          {turn.kind === 'collect' && (
            <>
              <Preview prompt={seat.prompt ?? ''} reduce />
              <View aria-hidden style={table.track}>
                {Array.from({ length: turn.total }, (_, i) => i + 1).map((slot) =>
                  slot <= turn.count ? (
                    <ReplyMark key={slot} reduce={reduce} />
                  ) : (
                    <View key={slot} style={table.slot} />
                  ),
                )}
              </View>
              <Text style={s.label}>
                {turn.count} of {turn.total} replies in
              </Text>
              {turn.canJudge ? (
                <>
                  <Text style={s.body}>Wait for the rest or close replies and pick a winner.</Text>
                  <Button
                    title={sending ? 'Closing…' : 'Judge now'}
                    color={gold}
                    disabled={!!pending}
                    sending={sending}
                    act={() => play({ kind: 'openBallot', seat: seat.id })}
                  />
                </>
              ) : (
                <Text style={s.body}>
                  {turn.total > 3
                    ? 'Judge early with 3 replies, or wait for everyone.'
                    : 'Judging opens when everyone plays or passes.'}{' '}
                  After 24 hours, 2 replies are enough.
                </Text>
              )}
            </>
          )}
          {turn.kind === 'sent' && (
            <>
              <Text style={s.kicker}>CARD SENT</Text>
              <Preview prompt={seat.prompt ?? '____'} card={turn.card} reduce={reduce} />
              <Text style={s.body}>
                Waiting on the judge. Your name stays hidden until the verdict. Act natural.
              </Text>
            </>
          )}
        </View>
      )}
      {sending && <PendingNotice />}
    </View>
  );
}

const table = StyleSheet.create({
  panel: { gap: 8, width: '100%' },
  column: { gap: 7 },
  split: { flexDirection: 'row', alignItems: 'flex-start', gap: 24 },
  pane: { flexBasis: 0, flexGrow: 1, flexShrink: 1, minWidth: 0 },
  cards: { gap: 6 },
  readable: { width: '100%', maxWidth: 620, alignSelf: 'center' },
  openSheet: { minHeight: 162, justifyContent: 'center', paddingHorizontal: 22 },
  cardBack: { alignItems: 'center', gap: 12 },
  blank: { width: 84, height: 5, borderRadius: 3, backgroundColor: ink },
  byline: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  owner: { color: mint, flexShrink: 1 },
  rule: { flex: 1, backgroundColor: '#36505e', height: 2 },
  header: { flexDirection: 'row', alignItems: 'center', gap: 6, zIndex: 1, marginTop: -4 },
  heading: { flex: 1, color: paper, fontFamily: 'Slab', fontSize: 25, lineHeight: 34 },
  face: { marginRight: 8, marginBottom: -28 },
  stack: {
    borderRadius: 17,
    backgroundColor: mint,
    paddingBottom: 5,
    transform: [{ rotate: '-1deg' }],
  },
  sheet: {
    ...(Platform.OS === 'ios' && { borderCurve: 'continuous' }),
    paddingHorizontal: 16,
    paddingVertical: 13,
    backgroundColor: paper,
    borderRadius: 16,
    borderBottomWidth: 2,
    borderColor: ink,
  },
  caption: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 8,
    minHeight: 44,
    marginVertical: -6,
  },
  hint: { flex: 1, color: '#c4dadb', fontWeight: '700', fontSize: 14, lineHeight: 20 },
  swap: {
    ...actionTarget,
    alignSelf: 'center',
    flexDirection: 'row',
    gap: 8,
    alignItems: 'center',
    backgroundColor: '#243f50',
    borderRadius: 24,
    paddingLeft: 6,
    paddingRight: 14,
  },
  action: {
    ...actionTarget,
    alignSelf: 'center',
    ...(Platform.OS === 'ios' && { borderCurve: 'continuous' }),
    backgroundColor: mint,
    borderRadius: 14,
    borderColor: '#149b7f',
    borderBottomWidth: 5,
    paddingVertical: 12,
    paddingHorizontal: 22,
    minHeight: 54,
  },
  crownAction: { backgroundColor: gold, borderColor: '#c8821c' },
  locked: { backgroundColor: '#354d5c', borderColor: '#0a1b28' },
  muted: { color: '#ccdadb' },
  pressed: { borderBottomWidth: 2, paddingTop: 15 },
  link: {
    ...actionTarget,
    minWidth: 54,
    alignSelf: 'center',
    alignItems: 'center',
  },
  linkText: { flexShrink: 1, color: mint, fontSize: 16, fontWeight: '700', textAlign: 'center' },
  note: { fontSize: 14, lineHeight: 20, color: '#c4dadb', textAlign: 'center' },
  confirm: { padding: 14, borderRadius: 16, gap: 10, backgroundColor: paper },
  rest: { padding: 16, borderRadius: 16, gap: 12, backgroundColor: paper },
  track: { flexDirection: 'row', gap: 4 },
  slot: {
    flex: 1,
    backgroundColor: '#d2dfdb',
    height: 12,
    borderRadius: 6,
    borderColor: ink,
    borderWidth: 1.5,
  },
});

export const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: ink },
  page: {
    width: '100%',
    maxWidth: 490,
    alignSelf: 'center',
    padding: 21,
    gap: 16,
    paddingBottom: 12,
  },
  logo: { fontFamily: 'Slab', fontSize: 26, color: paper, marginVertical: 18, textAlign: 'center' },
  h2: { fontFamily: 'Slab', fontSize: 22, color: ink, lineHeight: 32 },
  kicker: { fontSize: 13, fontWeight: '900', color: ink, letterSpacing: 1 },
  body: { color: ink, fontSize: 16, lineHeight: 23 },
  light: { color: paper, fontSize: 15, lineHeight: 22 },
  label: { fontSize: 16, fontWeight: '800', color: ink, textAlign: 'center' },
  seat: { borderRadius: 20, padding: 18, gap: 14 },
  field: { backgroundColor: paper, borderRadius: 13, color: ink, padding: 16, fontSize: 16 },
  tool: {
    ...actionTarget,
    alignSelf: 'center',
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 4,
  },
  toolLabel: { fontSize: 15, fontWeight: '700', flexShrink: 1 },
  actionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'center',
    flexWrap: 'wrap',
    columnGap: 16,
    rowGap: 6,
  },
  button: {
    ...actionTarget,
    maxWidth: '90%',
    paddingHorizontal: 16,
    paddingVertical: 10,
    borderWidth: 2,
    borderColor: ink,
    borderRadius: 14,
    borderBottomWidth: 5,
  },
});
