import { actionTarget } from '../action-target';
import { QuickPlayLink, SaveSeat } from '../identity';
import { GroupControls } from '../safety';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import {
  Animated,
  AppState,
  BackHandler,
  Keyboard,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { HomeFeed, HomeGame } from '@fimb/contracts';
import { gold, ink, mint, paper, useEntrance, JudgeCue } from '../card-motion';
import { DeleteAccount } from '../social/Privacy';
import { useActivityPush } from '../activity/push';
import { pastedInvite } from '../social/Invites';
import { ProfileEditor, GroupEditor } from '../social/Profile';
import { SymbolIcon } from './system';
import { Navigation } from './navigation';
import { Avatar, AvatarPicker, Bounce, Portrait, portraitDetails, type useAvatar } from './avatar';
import { PortraitEditor } from './portrait/editor';
import { restorePortrait } from './portrait/store';
import { Cast } from './welcome';
import { CardFace, Crown } from '../crown';
import { Extras } from './shortcuts';
import { BotStart } from '../matching/BotStart';
import { Guide } from '../guide';
import { Button, SeatPanel, Tool, s } from './play';
import { features, type Feature } from './features';
import { type Seat, type Target, canJudge, turns, nextTurn, waitingOn } from './feed';
import type { useSession } from './use-session';

const shortcuts = ['social', 'daily', 'rewards'] as const;

type Place =
  | 'home'
  | 'profile'
  | 'delete'
  | Feature
  | { circleId: string; seatId?: string; safety?: true; invites?: true };

function Section({ title }: { title: string }) {
  return (
    <Text accessibilityRole="header" style={[s.kicker, styles.section]}>
      {title}
    </Text>
  );
}

// Keep the next turn visible without mounting dozens of offscreen cards.
function Stack<T>({
  items,
  limit,
  label,
  children,
}: {
  items: readonly T[];
  limit: number;
  label: string;
  children: (item: T) => ReactNode;
}) {
  const [all, setAll] = useState(false);
  if (!items.length) return null;
  return (
    <>
      {(all ? items : items.slice(0, limit)).map(children)}
      {items.length > limit && (
        <Pressable
          accessibilityRole="button"
          aria-expanded={all}
          onPress={() => setAll(!all)}
          style={({ pressed }) => [styles.expand, pressed && styles.pressed]}
        >
          <Text style={styles.link}>
            {all ? `Show fewer ${label} ↑` : `Show all ${items.length} ${label} ↓`}
          </Text>
        </Pressable>
      )}
    </>
  );
}

function Row({
  title,
  detail,
  act,
  quiet = false,
  art,
}: {
  title: string;
  detail: string;
  act: () => void;
  quiet?: boolean;
  art?: ReactNode;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={act}
      style={({ pressed }) => [styles.row, styles.entry, pressed && styles.pressed]}
    >
      {art}
      <View style={styles.copy}>
        <Text style={styles.title}>{title}</Text>
        <Text style={quiet ? styles.meta : s.light}>{detail}</Text>
      </View>
      <SymbolIcon name="chevron.forward" size={15} color={quiet ? '#9ebbc7' : mint}>
        <Text aria-hidden style={[styles.link, { fontSize: 22 }]}>
          ›
        </Text>
      </SymbolIcon>
    </Pressable>
  );
}

const draftKey = (game: HomeGame, seat: Seat) =>
  JSON.stringify([game.circleId, seat.id, seat.turn.kind]);

function summary(seat: Seat, game: HomeGame) {
  const turn = seat.turn;
  switch (turn.kind) {
    case 'judge':
      return 'Pick a winner';
    case 'choose':
      return game.inbox.seats.length >= 3 ? 'Pick your next blank' : 'Waiting for friends';
    case 'expired':
      return 'Deal fresh blanks';
    case 'collect':
      if (turn.canJudge) return `Judge ${turn.count} replies`;
      return `${turn.count} of ${turn.total} replies in`;
    case 'sent':
      return 'Waiting on the judge';
    case 'passed':
      return 'You passed';
    case 'answer':
      return seat.prompt ?? 'Play a card';
    case 'idle':
      return 'Waiting for a blank';
  }
}

function Spotlight({ target, act, reduce }: { target: Target; act: () => void; reduce: boolean }) {
  const { game, seat } = target;
  const answering = seat.turn.kind === 'answer';
  const ballot = canJudge(seat);
  return (
    <Pressable
      accessibilityRole="button"
      onPress={act}
      style={({ pressed }) => [
        styles.row,
        styles.spotlight,
        ballot && styles.ballot,
        pressed && styles.pressed,
      ]}
    >
      <View style={styles.copy}>
        <Text accessibilityLiveRegion="polite" style={styles.badge}>
          {ballot ? 'READY TO JUDGE' : answering ? 'YOUR TURN' : 'YOUR BLANK'}
        </Text>
        <Text style={s.h2}>{answering ? 'Play a card' : summary(seat, game)} →</Text>
        <Text style={s.body}>
          {answering ? `${seat.owner} · ${game.title}` : game.title}
          {seat.turn.kind === 'judge' && ` · ${seat.turn.answers.length} answers`}
        </Text>
      </View>
      {ballot ? (
        <JudgeCue reduce={reduce} width={82} />
      ) : (
        <Bounce reduce={reduce}>
          <CardFace laughing={!answering} width={72} />
        </Bounce>
      )}
    </Pressable>
  );
}

function Arrival({
  reduce,
  children,
  onBack,
}: {
  reduce: boolean;
  children: ReactNode;
  onBack?: () => void;
}) {
  const [drag] = useState(() => new Animated.Value(0));
  useEffect(() => () => drag.stopAnimation(), [drag]);
  function reset() {
    if (reduce) drag.setValue(0);
    else
      Animated.spring(drag, {
        toValue: 0,
        speed: 24,
        bounciness: 0,
        useNativeDriver: true,
      }).start();
  }
  // Reserve the left edge for iOS back. Swipes only navigate, never send a card.
  const edge =
    Platform.OS === 'ios' && onBack
      ? PanResponder.create({
          onMoveShouldSetPanResponderCapture: (_, g) =>
            g.numberActiveTouches === 1 && g.x0 <= 28 && g.dx > 12 && g.dx > Math.abs(g.dy) * 2,
          onPanResponderMove: (_, g) => {
            if (!reduce) drag.setValue(Math.max(0, g.dx));
          },
          onPanResponderRelease: (_, g) => {
            if (g.dx >= 100 || (g.dx > 36 && g.vx > 0.55)) onBack();
            else reset();
          },
          onPanResponderTerminate: reset,
        })
      : undefined;
  const progress = useEntrance(!reduce, 180);
  const translateY = progress.interpolate({ inputRange: [0, 0.7, 1], outputRange: [10, -1, 0] });
  return (
    <Animated.View
      {...edge?.panHandlers}
      onAccessibilityEscape={onBack}
      style={[styles.stack, !reduce && { transform: [{ translateY }, { translateX: drag }] }]}
    >
      {children}
    </Animated.View>
  );
}

// The table owns horizontal drags on cards. Only the navigation bar
// may recognize a swipe to the next seat.
function TurnBar({
  advance,
  ballots,
  judge,
}: {
  advance: () => void;
  ballots: number;
  judge: () => void;
}) {
  const swipe =
    Platform.OS === 'web'
      ? undefined
      : PanResponder.create({
          onMoveShouldSetPanResponderCapture: (_, g) =>
            g.numberActiveTouches === 1 && g.dx < -16 && -g.dx > Math.abs(g.dy) * 2,
          onPanResponderRelease: (_, g) => {
            if (-g.dx > Math.abs(g.dy) * 2 && (g.dx <= -96 || (g.dx < -36 && g.vx < -0.55)))
              advance();
          },
        });
  return (
    <View style={styles.bar} {...swipe?.panHandlers}>
      <View style={[styles.dock, { flexWrap: 'wrap' }]}>
        {ballots > 0 && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={`${ballots} ${ballots === 1 ? 'blank' : 'blanks'} ready to judge`}
            onPress={judge}
            style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
          >
            <Crown width={30} />
            <Text accessibilityLiveRegion="polite" style={[styles.link, { color: gold }]}>
              {ballots} to judge
            </Text>
          </Pressable>
        )}
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Next turn"
          onPress={advance}
          style={({ pressed }) => [styles.tool, pressed && styles.pressed]}
        >
          <Text style={styles.link}>Next turn</Text>
          <SymbolIcon name="arrow.right.circle.fill">
            <Text style={styles.link}>→</Text>
          </SymbolIcon>
        </Pressable>
      </View>
    </View>
  );
}

function JoinGroup({
  session,
  joined,
}: {
  session: ReturnType<typeof useSession>;
  joined: () => void;
}) {
  const [invite, setInvite] = useState('');
  return (
    <>
      <TextInput
        style={s.field}
        placeholder="Paste an invite code"
        editable={!session.busy}
        placeholderTextColor="#54636c"
        accessibilityLabel="Invite code"
        autoCapitalize="none"
        autoCorrect={false}
        value={invite}
        onChangeText={setInvite}
      />
      {!!invite.trim() && !pastedInvite(invite) && (
        <Text accessibilityLiveRegion="polite" style={s.light}>
          That doesn’t look like a valid invite link or code.
        </Text>
      )}
      <Button
        title={session.operation === 'join' ? 'Joining…' : 'Join group →'}
        disabled={session.busy || !pastedInvite(invite)}
        act={() => session.join(pastedInvite(invite), joined)}
      />
    </>
  );
}

export function Dashboard({
  resumeMatching,
  setMatchingGuest,
  feed,
  token,
  session,
  reduce,
  top,
  frame,
  wide,
  rail,
  avatar,
}: {
  resumeMatching: boolean;
  setMatchingGuest: (id?: string) => void;
  feed: HomeFeed;
  token: string;
  session: ReturnType<typeof useSession>;
  reduce: boolean;
  top: () => void;
  wide: boolean;
  rail: boolean;
  frame: (
    content: ReactNode,
    dock?: ReactNode,
    expand?: boolean,
    header?: ReactNode,
    side?: boolean,
  ) => ReactNode;
  avatar: ReturnType<typeof useAvatar>;
}) {
  const owner = feed.profile.provider ? feed.profile.id : undefined;
  const [photo, setPhoto] = useState<string>();
  useEffect(() => setPhoto(restorePortrait(owner)), [owner]);
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [historyGroup, setHistoryGroup] = useState<string>();
  const [place, setPlace] = useState<Place>(
    resumeMatching && owner && feed.pilot?.matching && !feed.pilot.bots ? 'matching' : 'home',
  );
  const needsLink = place === 'matching' && feed.quickPlayRequiresLink;
  useEffect(() => {
    setMatchingGuest(needsLink ? feed.profile.id : undefined);
  }, [needsLink, feed.profile.id, setMatchingGuest]);
  // Only keep reversible picks for the rounds still present on this page.
  const [drafts] = useState(() => new Map<string, number>());
  useEffect(() => {
    const visible = new Set(feed.games.flatMap((g) => g.inbox.seats.map((s) => draftKey(g, s))));
    for (const key of drafts.keys()) if (!visible.has(key)) drafts.delete(key);
  }, [drafts, feed]);
  const { pending, operation, busy, play, refresh } = session;
  const sync = useCallback(() => refresh(true), [refresh]);
  function navigate(next: Place) {
    if (Platform.OS !== 'web') Keyboard.dismiss();
    if (next !== 'highlights') setHistoryGroup(undefined);
    setPlace(next);
    top();
  }
  useActivityPush(feed.pilot ? token : undefined, () => navigate('activity'));
  function openGame(circleId: string, seatId?: string) {
    navigate({ circleId, seatId });
  }
  function openSeat(game: HomeGame, seat: Seat) {
    openGame(game.circleId, seat.mine ? undefined : seat.id);
  }
  const back = () => navigate('home');
  useEffect(() => {
    if (place === 'home') return;
    const subscription = BackHandler.addEventListener('hardwareBackPress', () => {
      setPlace('home');
      top();
      return true;
    });
    return () => subscription.remove();
  }, [place, top]);

  const { judging, hands, results } = turns(feed.games);
  const waiting = waitingOn(feed.games);
  const ready = [...judging, ...hands];
  const available = ready.filter(({ game }) => !pending.has(game.circleId));
  const [first, ...remaining] = available;
  const ballots = available.filter(({ seat }) => canJudge(seat));
  const short = feed.games.find(
    (g) => g.mode === 'friends' && g.inbox.seats.length < 3 && g.inbox.seats[0]?.mine,
  );
  const setup = feed.games.find((g) => g.mode === 'friends' && g.inbox.seats.length < 3);
  const game =
    typeof place === 'object' ? feed.games.find((g) => g.circleId === place.circleId) : undefined;
  const seat =
    typeof place === 'object'
      ? game?.inbox.seats.find((s) => (place.seatId ? s.id === place.seatId : s.mine))
      : undefined;
  const Screen =
    typeof place === 'string' && place !== 'home' && place !== 'profile' && place !== 'delete'
      ? features[place]?.Screen
      : undefined;
  const invites = typeof place === 'object' && place.invites;
  const safety = typeof place === 'object' && place.safety;
  const key =
    typeof place === 'string' ? place : JSON.stringify([place.circleId, safety, invites, seat?.id]);
  // One bounded refresh schedule per visit. A new reply must not restart the timers.
  const collecting = waiting.some(
    ({ game, seat }) => game.mode === 'friends' && seat.mine && seat.turn.kind === 'collect',
  );
  const watching =
    place === 'home' && collecting && !session.error
      ? 'home'
      : game?.mode === 'friends' &&
          !invites &&
          !safety &&
          !session.error &&
          (seat?.turn.kind === 'collect' || seat?.turn.kind === 'sent')
        ? key
        : undefined;
  useEffect(() => {
    if (!watching) return;
    const timers = [5000, 15000, 35000].map((delay) =>
      setTimeout(() => {
        if (AppState.currentState === 'active') void refresh(true);
      }, delay),
    );
    return () => timers.forEach(clearTimeout);
  }, [watching, refresh]);
  const round = seat?.id;
  useEffect(() => {
    if (round) top();
  }, [round, top]);
  const next = nextTurn(ready, pending, game && seat ? { game, seat } : undefined);
  const otherBallots = ballots.filter((target) => target.seat !== seat);
  const advance = next && !operation ? () => openSeat(next.game, next.seat) : undefined;
  const expand = place === 'home' || (!!seat && !safety && !invites) || place === 'matching';
  const extras = feed.pilot && <Extras open={navigate} {...feed.pilot} />;
  const dock =
    place === 'home' ? (
      <View style={rail ? styles.rail : styles.bar}>
        <View style={[styles.dock, rail && styles.vertical]}>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [
              styles.tab,
              styles.go,
              rail && styles.sideTab,
              pressed && styles.pressed,
            ]}
            disabled={!!operation}
            accessibilityLabel={next ? 'Play next' : 'Groups'}
            onPress={advance ?? (() => navigate('profile'))}
          >
            <SymbolIcon name={next ? 'play.fill' : 'person.2.badge.plus.fill'} color={ink}>
              <Text style={[styles.glyph, { color: ink }]}>{next ? '→' : '+'}</Text>
            </SymbolIcon>
            <Text style={styles.tabText}>{next ? 'Play next' : 'Groups'}</Text>
          </Pressable>
          {shortcuts.map((id) => {
            if (!feed.pilot && id !== 'social') return null;
            const item = features[id];
            if (!item) return null;
            return (
              <Pressable
                key={id}
                accessibilityRole="button"
                accessibilityLabel={item.title}
                onPress={() => navigate(id)}
                style={({ pressed }) => [
                  styles.tab,
                  rail && styles.sideTab,
                  pressed && styles.pressed,
                ]}
              >
                {id === 'social' ? (
                  <View style={{ flexDirection: 'row' }}>
                    <Avatar id="miso" size={28} />
                    <View style={{ marginLeft: -5 }}>
                      <Avatar id="sprout" size={28} />
                    </View>
                  </View>
                ) : (
                  <SymbolIcon
                    name={id === 'daily' ? 'sun.max.fill' : 'trophy.fill'}
                    color={id === 'daily' ? mint : gold}
                  >
                    <Text style={[styles.glyph, { color: id === 'daily' ? mint : gold }]}>
                      {id === 'daily' ? '☀︎' : '★'}
                    </Text>
                  </SymbolIcon>
                )}
                <Text style={[styles.tabText, { color: paper }]}>
                  {id === 'social' ? 'Friends' : id === 'daily' ? 'Daily' : 'Rewards'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
    ) : game && seat && !safety && !invites && advance ? (
      <TurnBar
        advance={advance}
        ballots={otherBallots.length}
        judge={() => {
          const target = otherBallots[0];
          if (target) openSeat(target.game, target.seat);
        }}
      />
    ) : undefined;
  return frame(
    <Arrival key={key} reduce={reduce} onBack={place !== 'home' && !busy ? back : undefined}>
      {needsLink && <QuickPlayLink session={session} />}
      {Screen && !needsLink && (
        <Screen
          initialCircle={historyGroup}
          visit={navigate}
          portrait={place === 'shop' ? { id: avatar.value, photo } : undefined}
          feed={feed}
          token={token}
          reduce={reduce}
          refresh={sync}
          back={back}
          openGame={openGame}
        />
      )}
      {typeof place === 'object' &&
        (game && invites ? (
          <View style={[s.seat, { backgroundColor: paper }]}>
            <Text style={s.h2}>{game.title}</Text>
            <Text style={s.body}>
              Share privately with friends. Anyone who joins jumps in on the next blank.
            </Text>
            <GroupEditor
              showCode
              session={session}
              id={game.circleId}
              owner={game.inbox.seats[0]?.mine}
              invite={game.inbox.invite}
              back={back}
            />
          </View>
        ) : game && safety ? (
          <GroupControls game={game} session={session} back={back} />
        ) : game && seat ? (
          <>
            <SeatPanel
              seat={seat}
              ready={game.inbox.seats.length >= 3}
              players={game.inbox.seats.length}
              stars={game.inbox.stars}
              reduce={reduce}
              draft={{
                pick: drafts.get(draftKey(game, seat)),
                save: (pick) => {
                  if (pick === undefined) drafts.delete(draftKey(game, seat));
                  else drafts.set(draftKey(game, seat), pick);
                },
              }}
              pending={operation ?? pending.get(game.circleId)}
              play={(move) => play(move, game.circleId)}
            />
            {game.mode === 'friends' &&
              seat.turn.kind === 'sent' &&
              session.offerSave &&
              feed.pilot &&
              !feed.profile.provider && <SaveSeat session={session} />}
            <Stack
              items={game.inbox.seats
                .filter((s) => s.id !== seat.id)
                .sort(
                  (a, b) => Number(b.turn.kind === 'answer') - Number(a.turn.kind === 'answer'),
                )}
              limit={2}
              label="turns"
            >
              {(other) => (
                <Row
                  key={other.id}
                  title={other.mine ? 'Your blank' : other.owner}
                  detail={summary(other, game)}
                  act={() => openSeat(game, other)}
                  quiet={other.turn.kind !== 'answer' && !other.mine}
                />
              )}
            </Stack>
            <View style={styles.tools}>
              {feed.pilot && seat.last && (
                <Tool
                  label="See winning moments"
                  symbol="crown.fill"
                  fallback="★"
                  act={() => {
                    setHistoryGroup(game.circleId);
                    navigate('highlights');
                  }}
                />
              )}
              {game.mode === 'friends' && (
                <Tool
                  label="Group safety"
                  symbol="shield.lefthalf.filled"
                  fallback="◇"
                  act={() => navigate({ circleId: game.circleId, safety: true })}
                />
              )}
              {game.mode === 'friends' && game.inbox.seats[0]?.mine && (
                <Tool
                  label="Invite friends"
                  symbol="person.badge.plus"
                  fallback="+"
                  act={() => navigate({ circleId: game.circleId, invites: true })}
                />
              )}
            </View>
          </>
        ) : (
          <Text accessibilityLiveRegion="polite" style={s.light}>
            This round wrapped up. Pick another game from your list.
          </Text>
        ))}
      {place === 'delete' && (
        <DeleteAccount
          session={session}
          name={feed.profile.name}
          cancel={() => navigate('profile')}
        />
      )}
      {place === 'profile' && (
        <>
          <View style={styles.identity}>
            <Portrait photo={photo} profile={feed.profile} id={avatar.value} size={64} />
            <Text
              accessibilityRole="header"
              style={[s.h2, { color: paper, flexGrow: 1, flexBasis: 78, flexShrink: 1 }]}
            >
              {feed.profile.name}
            </Text>
            <Tool
              label="Save avatar"
              caption={
                savingAvatar
                  ? 'Saving…'
                  : avatar.serverId === avatar.value
                    ? 'Avatar saved!'
                    : 'Save avatar'
              }
              symbol={avatar.serverId === avatar.value ? 'checkmark.circle.fill' : 'checkmark'}
              fallback="✓"
              disabled={busy || avatar.serverId === avatar.value}
              act={async () => {
                setSavingAvatar(true);
                try {
                  await session.edit('profile', { avatar: avatar.value }, 'PATCH');
                } finally {
                  setSavingAvatar(false);
                }
              }}
            />
          </View>
          {owner && (
            <PortraitEditor
              key={owner}
              owner={owner}
              photo={photo}
              change={setPhoto}
              disabled={busy}
            />
          )}
          <AvatarPicker
            value={avatar.value}
            choose={avatar.choose}
            reduce={reduce}
            disabled={busy}
          />
          {feed.pilot && (
            <View style={s.actionRow}>
              <Tool
                label="Style your avatar"
                symbol="paintpalette"
                fallback="✦"
                act={() => navigate('shop')}
              />
              <Text style={styles.meta}>
                {portraitDetails(feed.profile) || 'Add a sidekick or frame with Laugh Coins.'}
              </Text>
            </View>
          )}
          {avatar.failed && (
            <Text style={styles.meta} accessibilityLiveRegion="polite">
              Couldn’t save your avatar. You’ll still see it this visit.
            </Text>
          )}
          <ProfileEditor
            session={session}
            token={token}
            feed={feed}
            back={back}
            join={<JoinGroup session={session} joined={back} />}
            openGame={openGame}
            safety={(circleId) => navigate({ circleId, safety: true })}
            remove={() => navigate('delete')}
          />
        </>
      )}
      {place === 'home' && (
        <>
          {avatar.failed && (
            <Text accessibilityRole="alert" style={s.light}>
              Couldn’t save your avatar. You’ll still see it this visit.
            </Text>
          )}
          <View style={wide ? styles.columns : styles.stack}>
            <View style={[styles.stack, wide && { flex: 1.2 }]}>
              {first && (
                <Spotlight
                  key={draftKey(first.game, first.seat)}
                  target={first}
                  reduce={reduce}
                  act={() => openSeat(first.game, first.seat)}
                />
              )}
              {remaining.length > 0 && <Section title={`UP NEXT · ${remaining.length}`} />}
              <Stack items={remaining} limit={3} label="turns">
                {({ game, seat }) => (
                  <Row
                    key={draftKey(game, seat)}
                    art={
                      canJudge(seat) ? (
                        <Crown width={36} />
                      ) : (
                        <CardFace laughing={seat.mine} width={36} />
                      )
                    }
                    title={seat.mine ? summary(seat, game) : `${seat.owner} · ${game.title}`}
                    detail={seat.mine ? game.title : summary(seat, game)}
                    act={() => openSeat(game, seat)}
                  />
                )}
              </Stack>
              {!first && pending.size > 0 && (
                <Text accessibilityLiveRegion="polite" style={s.light}>
                  Sending…
                </Text>
              )}
              {!first && !pending.size && (
                <View style={[s.seat, { backgroundColor: mint }]}>
                  <Cast reduce={reduce} />
                  <Text style={s.h2}>
                    {!feed.games.length
                      ? 'No groups yet'
                      : short
                        ? 'Save them a seat'
                        : setup
                          ? 'Almost ready'
                          : 'All caught up'}
                  </Text>
                  <Text style={s.body}>
                    {!feed.games.length
                      ? 'Start a group with friends or paste an invite code.'
                      : short
                        ? `${short.title} needs ${short.inbox.seats.length === 1 ? 'two more players' : 'one more player'}.`
                        : setup
                          ? 'Ask the host to invite friends. Play starts with 3 people.'
                          : 'You’re caught up. Refresh when you come back.'}
                  </Text>
                  {!feed.games.length && (
                    <Button title="Create or join →" act={() => navigate('profile')} color={gold} />
                  )}
                  {short && (
                    <Button
                      title="Invite friends →"
                      color={gold}
                      act={() => navigate({ circleId: short.circleId, invites: true })}
                    />
                  )}
                </View>
              )}
              {!wide && extras}
              {results.length > 0 && <Section title="WINNING LINES" />}
              <Stack items={results} limit={1} label="wins">
                {({ game, seat }) =>
                  seat.last && (
                    <Row
                      key={JSON.stringify([game.circleId, seat.id])}
                      art={<CardFace laughing width={36} />}
                      title={`★ ${seat.last.winner} won · ${game.title}`}
                      detail={seat.last.prompt.replace('____', seat.last.card)}
                      act={() => openSeat(game, seat)}
                    />
                  )
                }
              </Stack>
              {waiting.length > 0 && <Section title="WAITING ON FRIENDS" />}
              <Stack items={waiting} limit={2} label="updates">
                {({ game, seat }) => (
                  <Row
                    key={draftKey(game, seat)}
                    quiet
                    title={`${seat.mine ? 'Your blank' : `${seat.owner}’s blank`} · ${game.title}`}
                    detail={summary(seat, game)}
                    act={() => openSeat(game, seat)}
                  />
                )}
              </Stack>
            </View>
            <View style={[styles.stack, wide && { flex: 1 }]}>
              {wide && extras}
              {!!feed.games.length && (
                <View style={styles.sectionBar}>
                  <Section title="YOUR GROUPS" />
                  <Tool
                    label="Create or join a group"
                    caption="Create or join"
                    symbol="plus.circle.fill"
                    fallback="⊕"
                    act={() => navigate('profile')}
                  />
                </View>
              )}
              {short && !!first && (
                <Tool
                  label="Invite friends"
                  caption={`Invite friends to ${short.title}`}
                  symbol="person.badge.plus"
                  fallback="+"
                  act={() => navigate({ circleId: short.circleId, invites: true })}
                />
              )}
              <Stack items={feed.games} limit={3} label="groups">
                {(game) => (
                  <Row
                    quiet
                    art={
                      ballots.some((target) => target.game === game) ? (
                        <Crown width={32} />
                      ) : undefined
                    }
                    key={game.circleId}
                    title={game.title}
                    detail={
                      pending.has(game.circleId)
                        ? 'Sending…'
                        : `${game.inbox.seats.length} ${game.inbox.seats.length === 1 ? 'player' : 'players'} · ★ ${game.inbox.stars}`
                    }
                    act={() => openGame(game.circleId)}
                  />
                )}
              </Stack>
              {(session.previous || !!feed.nextCursor) && (
                <View style={s.actionRow}>
                  {session.previous && (
                    <Tool
                      label="Previous groups"
                      caption="Previous"
                      symbol="arrow.left"
                      fallback="←"
                      disabled={busy}
                      act={() => {
                        session.page();
                        top();
                      }}
                    />
                  )}
                  {!!feed.nextCursor && (
                    <Tool
                      label="More groups"
                      symbol="arrow.right"
                      fallback="→"
                      disabled={busy}
                      act={() => {
                        session.page(feed.nextCursor);
                        top();
                      }}
                    />
                  )}
                </View>
              )}
              <BotStart
                practice
                play={session.soloGame}
                busy={busy}
                dealing={operation === 'practice'}
              />
              <Guide reduce={reduce} />
            </View>
          </View>
        </>
      )}
    </Arrival>,
    dock,
    expand,
    <Navigation
      photo={place === 'home' && owner ? photo : undefined}
      profile={place === 'home' ? { ...feed.profile, avatar: avatar.value } : undefined}
      action={place === 'home' ? () => navigate('profile') : back}
      title={
        place === 'profile'
          ? 'Profile & invites'
          : game && seat && !invites && !safety
            ? `${game.title} · ★ ${game.inbox.stars}`
            : undefined
      }
      refresh={!Screen && place !== 'delete' ? () => refresh(true) : undefined}
      busy={!Screen && place !== 'delete' && busy}
      refreshing={operation === 'refresh'}
      wide={wide && expand}
    />,
    rail && place === 'home',
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  tools: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    columnGap: 20,
    justifyContent: 'center',
    borderTopWidth: StyleSheet.hairlineWidth,
    borderColor: '#476070',
  },
  tool: {
    ...actionTarget,
    alignItems: 'center',
    flexDirection: 'row',
    gap: 6,
    paddingHorizontal: 12,
  },
  columns: { flexDirection: 'row', gap: 34 },
  expand: {
    alignSelf: 'center',
    maxWidth: '100%',
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
  },
  badge: {
    ...s.kicker,
    fontSize: 11,
    borderRadius: 7,
    color: paper,
    backgroundColor: ink,
    paddingHorizontal: 8,
    paddingVertical: 5,
    overflow: 'hidden',
    alignSelf: 'flex-start',
  },
  bar: { backgroundColor: '#203746', borderTopColor: '#476070', borderTopWidth: 1 },
  dock: {
    flexDirection: 'row',
    justifyContent: 'center',
    gap: 4,
    alignItems: 'center',
    width: '100%',
    maxWidth: 510,
    alignSelf: 'center',
    paddingHorizontal: 10,
    paddingVertical: 8,
  },
  tab: { flex: 1, minHeight: 60, alignItems: 'center', justifyContent: 'center', gap: 1 },
  go: { backgroundColor: mint, borderRadius: 16, flex: 1.25 },
  glyph: { fontSize: 23, fontWeight: '900', lineHeight: 28 },
  tabText: { fontSize: 13, fontWeight: '900', textAlign: 'center', color: ink },
  identity: { flexDirection: 'row', flexWrap: 'wrap', gap: 10, alignItems: 'center' },
  rail: {
    alignSelf: 'center',
    width: 78,
    backgroundColor: '#203746',
    borderRadius: 26,
    marginRight: 4,
    overflow: 'hidden',
  },
  vertical: { flexDirection: 'column', paddingHorizontal: 6, gap: 4 },
  sideTab: { flex: 0, minHeight: 62, width: '100%' },
  section: { color: gold, marginTop: 6 },
  sectionBar: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    alignItems: 'center',
    justifyContent: 'space-between',
    columnGap: 8,
  },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
  ballot: { backgroundColor: gold, borderBottomColor: '#be7e18' },
  spotlight: {
    backgroundColor: mint,
    borderRadius: 20,
    padding: 16,
    borderBottomWidth: 5,
    borderBottomColor: '#229e81',
  },
  copy: { flex: 1, gap: 5 },
  title: { fontWeight: '800', color: paper, fontSize: 17 },
  meta: { fontSize: 14, lineHeight: 20, color: '#c4dadb' },
  link: { fontWeight: '800', color: mint, fontSize: 15, flexShrink: 1 },
  entry: {
    borderBottomColor: '#476070',
    borderBottomWidth: StyleSheet.hairlineWidth,
    paddingVertical: 8,
  },
  pressed: { opacity: 0.82, transform: [{ translateY: 2 }] },
});
