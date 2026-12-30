import { GroupControls } from '../safety';
import { useEffect, useState, type ReactNode } from 'react';
import {
  Animated,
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
import { gold, ink, mint, paper, useEntrance } from '../card-motion';
import { DeleteAccount, PrivacyLink } from '../social/Privacy';
import { useActivityPush } from '../activity/push';
import { pastedInvite } from '../social/Invites';
import { ProfileEditor, GroupEditor } from '../social/Profile';
import { Avatar, AvatarPicker, Bounce, type useAvatar } from './avatar';
import { Cast } from './welcome';
import { Crown } from '../crown';
import { Guide } from '../guide';
import { Button, SeatPanel, s } from './play';
import { features, type Feature } from './features';
import { type Seat, type Target, turns, nextTurn, waitingOn } from './feed';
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

function Row({
  title,
  detail,
  act,
  quiet = false,
  accent,
}: {
  title: string;
  detail: string;
  act: () => void;
  quiet?: boolean;
  accent?: string;
}) {
  return (
    <Pressable
      accessibilityRole="button"
      onPress={act}
      style={({ pressed }) => [
        styles.row,
        quiet ? styles.quiet : styles.card,
        pressed && styles.pressed,
      ]}
    >
      {accent && <View style={[styles.stripe, { backgroundColor: accent }]} />}
      <View style={styles.copy}>
        <Text style={[styles.title, quiet && { color: paper }]}>{title}</Text>
        <Text style={quiet ? s.light : s.body}>{detail}</Text>
      </View>
      <Text style={[s.h2, quiet && { color: mint }]}>›</Text>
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
      return game.inbox.seats.length >= 3 ? 'Pick your next blank' : 'Invite friends';
    case 'expired':
      return 'Deal fresh blanks';
    case 'collect':
      return `${turn.count} of ${turn.total} replies in`;
    case 'sent':
      return 'Waiting for the verdict';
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
  return (
    <Pressable
      accessibilityRole="button"
      onPress={act}
      style={({ pressed }) => [styles.row, styles.spotlight, pressed && styles.pressed]}
    >
      <View style={styles.copy}>
        <Text style={styles.badge}>YOU’RE THE JUDGE</Text>
        <Text style={s.h2}>{summary(seat, game)} →</Text>
        <Text style={s.body}>
          {game.title}
          {seat.turn.kind === 'judge' && ` · ${seat.turn.answers.length} answers`}
        </Text>
      </View>
      <Bounce reduce={reduce}>
        <Crown width={92} />
      </Bounce>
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
function TurnBar({ back, advance }: { back: () => void; advance: () => void }) {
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
      <View style={styles.dock}>
        <Button title="← Home" color={paper} act={back} />
        <View style={{ flex: 1 }}>
          <Button title="Next turn →" act={advance} />
        </View>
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
        placeholderTextColor="#54636c"
        accessibilityLabel="Invite code"
        autoCapitalize="none"
        autoCorrect={false}
        value={invite}
        onChangeText={setInvite}
      />
      {!!invite.trim() && !pastedInvite(invite) && (
        <Text accessibilityLiveRegion="polite" style={s.light}>
          Paste a valid invite link or code.
        </Text>
      )}
      <Button
        title={session.operation === 'join' ? 'Joining…' : 'Join another group →'}
        disabled={session.busy || !pastedInvite(invite)}
        act={() => session.join(pastedInvite(invite), joined)}
      />
    </>
  );
}

export function Dashboard({
  feed,
  token,
  session,
  reduce,
  top,
  frame,
  wide,
  avatar,
}: {
  feed: HomeFeed;
  token: string;
  session: ReturnType<typeof useSession>;
  reduce: boolean;
  top: () => void;
  wide: boolean;
  frame: (content: ReactNode, dock?: ReactNode, expand?: boolean) => ReactNode;
  avatar: ReturnType<typeof useAvatar>;
}) {
  const [savingAvatar, setSavingAvatar] = useState(false);
  const [historyGroup, setHistoryGroup] = useState<string>();
  const [place, setPlace] = useState<Place>('home');
  // Only keep reversible picks for the rounds still present on this page.
  const [drafts] = useState(() => new Map<string, number>());
  useEffect(() => {
    const visible = new Set(feed.games.flatMap((g) => g.inbox.seats.map((s) => draftKey(g, s))));
    for (const key of drafts.keys()) if (!visible.has(key)) drafts.delete(key);
  }, [drafts, feed]);
  const { pending, operation, busy, play, refresh } = session;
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
  const round = seat?.id;
  useEffect(() => {
    if (round) top();
  }, [round, top]);
  const next = nextTurn([...judging, ...hands], pending, game && seat ? { game, seat } : undefined);
  const advance = next && !operation ? () => openSeat(next.game, next.seat) : undefined;
  const dock =
    place === 'home' ? (
      <View style={styles.bar}>
        <View style={styles.dock}>
          <Pressable
            accessibilityRole="button"
            style={({ pressed }) => [styles.tab, styles.go, pressed && styles.pressed]}
            disabled={!!operation}
            accessibilityLabel={next ? 'Play next' : 'Groups'}
            onPress={advance ?? (() => navigate('profile'))}
          >
            <Text style={[styles.glyph, { color: ink }]}>{next ? '→' : '+'}</Text>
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
                style={({ pressed }) => [styles.tab, pressed && styles.pressed]}
              >
                {id === 'social' ? (
                  <View style={{ flexDirection: 'row' }}>
                    <Avatar id="miso" size={28} />
                    <View style={{ marginLeft: -5 }}>
                      <Avatar id="sprout" size={28} />
                    </View>
                  </View>
                ) : (
                  <Text style={[styles.glyph, { color: id === 'daily' ? mint : gold }]}>
                    {id === 'daily' ? '☀︎' : '★'}
                  </Text>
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
      <TurnBar back={back} advance={advance} />
    ) : undefined;
  return frame(
    <Arrival key={key} reduce={reduce} onBack={place !== 'home' && !busy ? back : undefined}>
      {place !== 'home' && place !== 'daily' && place !== 'shop' && (
        <Button title="← All games" color={paper} act={back} />
      )}
      {Screen && (
        <Screen
          initialCircle={historyGroup}
          feed={feed}
          token={token}
          reduce={reduce}
          refresh={() => refresh(true)}
          back={back}
          openGame={openGame}
        />
      )}
      {typeof place === 'object' &&
        (game && invites ? (
          <View style={[s.seat, { backgroundColor: paper }]}>
            <Text style={s.h2}>{game.title}</Text>
            <Text style={s.body}>
              Share only with friends. New players can answer the next blank.
            </Text>
            {!!game.inbox.invite && (
              <Text selectable style={s.body}>
                Invite code{'\n'}
                {game.inbox.invite}
              </Text>
            )}
            <GroupEditor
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
            <Section title={`${game.title} · ★ ${game.inbox.stars}`} />
            <SeatPanel
              seat={seat}
              ready={game.inbox.seats.length >= 3}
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
            {game.inbox.seats
              .filter((s) => s.id !== seat.id)
              .map((other) => (
                <Row
                  key={other.id}
                  title={other.mine ? 'Your blank' : other.owner}
                  detail={summary(other, game)}
                  act={() => openSeat(game, other)}
                  quiet={other.turn.kind !== 'answer' && !other.mine}
                />
              ))}
            {feed.pilot && seat.last && (
              <Button
                title="See winning moments"
                act={() => {
                  setHistoryGroup(game.circleId);
                  navigate('highlights');
                }}
              />
            )}
            {game.mode === 'friends' && (
              <Button
                title="Group safety"
                color={paper}
                act={() => navigate({ circleId: game.circleId, safety: true })}
              />
            )}
            {game.mode === 'friends' && game.inbox.seats[0]?.mine && (
              <Button
                title="Invite friends →"
                act={() => navigate({ circleId: game.circleId, invites: true })}
              />
            )}
          </>
        ) : (
          <Text accessibilityLiveRegion="polite" style={s.light}>
            This round is no longer available. Choose another game.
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
          <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
            {feed.profile.name}
          </Text>
          <AvatarPicker
            value={avatar.value}
            choose={avatar.choose}
            reduce={reduce}
            disabled={busy}
          />
          <Text style={s.light} accessibilityLiveRegion="polite">
            {avatar.failed
              ? 'Couldn’t save this avatar. It will last for this visit.'
              : avatar.serverId === avatar.value
                ? 'Character saved to your profile.'
                : 'Save to use this character on other devices. Ballots stay anonymous.'}
          </Text>
          <Button
            title={savingAvatar ? 'Saving character…' : 'Save character'}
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
          <Section title="CONNECTIONS" />
          <Button title="Friends & requests" act={() => navigate('social')} />
          {feed.pilot && <Button title="Rewards & standings" act={() => navigate('rewards')} />}
          <Section title="CREATE OR JOIN" />
          <JoinGroup session={session} joined={back} />
          <ProfileEditor
            key={feed.profile.name}
            session={session}
            token={token}
            name={feed.profile.name}
            back={back}
          />
          <PrivacyLink />
          <Button
            title="Delete account"
            color={paper}
            disabled={busy}
            act={() => navigate('delete')}
          />
          {!!feed.games.length && <Section title="GROUPS & INVITATIONS" />}
          {feed.games.map(({ circleId, title, inbox, mode }) => (
            <View style={[s.seat, { backgroundColor: paper }]} key={circleId}>
              <Text style={s.h2}>{title}</Text>
              <Text style={s.body}>
                {inbox.name} ★ {inbox.stars} · {inbox.seats.length}{' '}
                {inbox.seats.length === 1 ? 'player' : 'players'}
              </Text>
              {!!inbox.invite && (
                <Text selectable style={s.body}>
                  Invite code{'\n'}
                  {inbox.invite}
                </Text>
              )}
              <Button title="Open group →" act={() => openGame(circleId)} />
              {mode === 'friends' && (
                <Button
                  title="Group safety"
                  color={paper}
                  act={() => navigate({ circleId, safety: true })}
                />
              )}
              <GroupEditor
                session={session}
                id={circleId}
                owner={inbox.seats[0]?.mine}
                invite={inbox.invite}
                back={back}
              />
            </View>
          ))}
          {feed.games.some((g) => g.inbox.invite) && (
            <Text style={s.light}>
              Share invite codes privately. New friends play the next blank.
            </Text>
          )}
        </>
      )}
      {place === 'home' && (
        <>
          <View style={styles.row}>
            <Pressable
              accessibilityRole="button"
              onPress={() => navigate('profile')}
              style={[styles.row, styles.profile]}
            >
              <Avatar id={avatar.value} size={52} />
              <View style={styles.copy}>
                <Text style={[styles.title, { color: paper }]}>{feed.profile.name}</Text>
                <Text style={styles.link}>Profile & invites →</Text>
              </View>
            </Pressable>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel="Refresh games"
              disabled={busy}
              onPress={() => refresh(true)}
              style={styles.row}
            >
              <Text style={[styles.link, busy && { opacity: 0.65 }]}>
                {operation === 'refresh' ? 'Refreshing…' : '↻ Refresh'}
              </Text>
            </Pressable>
          </View>
          {avatar.failed && (
            <Text accessibilityRole="alert" style={s.light}>
              Couldn’t save this avatar. It will last for this visit.
            </Text>
          )}
          <View style={wide ? styles.columns : styles.stack}>
            <View style={[styles.stack, wide && { flex: 1.2 }]}>
              {judging.map(({ game, seat }, index) =>
                index === 0 ? (
                  <Spotlight
                    reduce={reduce}
                    key={game.circleId}
                    target={{ game, seat }}
                    act={() => openSeat(game, seat)}
                  />
                ) : (
                  <Row
                    key={game.circleId}
                    title={summary(seat, game)}
                    detail={game.title}
                    act={() => openSeat(game, seat)}
                  />
                ),
              )}
              {hands.length > 0 && <Section title={`READY TO PLAY · ${hands.length}`} />}
              {hands.map(({ game, seat }) => (
                <Row
                  key={JSON.stringify([game.circleId, seat.id])}
                  accent={mint}
                  title={`${seat.owner} · ${game.title}`}
                  detail={summary(seat, game)}
                  act={() => openSeat(game, seat)}
                />
              ))}
              {!judging.length && !hands.length && (
                <View style={[s.seat, { backgroundColor: mint }]}>
                  <Cast reduce={reduce} />
                  <Text style={s.h2}>
                    {!feed.games.length
                      ? 'No groups yet'
                      : short
                        ? 'Save them a seat'
                        : setup
                          ? 'Almost ready'
                          : 'All caught up.'}
                  </Text>
                  <Text style={s.body}>
                    {!feed.games.length
                      ? 'Make a private group, or join one with a code from a friend.'
                      : short
                        ? `${short.title} needs ${short.inbox.seats.length === 1 ? 'two more players' : 'one more player'}. Share a private invite to get started.`
                        : setup
                          ? 'The group owner can invite more friends. You can post a blank once there are three players.'
                          : 'You’re free to go. Refresh when you come back to check for new turns.'}
                  </Text>
                  {!feed.games.length && (
                    <Button
                      title="Create or join a group →"
                      act={() => navigate('profile')}
                      color={gold}
                    />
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
              {results.length > 0 && <Section title="WINNING LINES" />}
              {results.map(
                ({ game, seat }) =>
                  seat.last && (
                    <Row
                      key={JSON.stringify([game.circleId, seat.id])}
                      accent={gold}
                      title={`★ ${seat.last.winner} won · ${game.title}`}
                      detail={seat.last.prompt.replace('____', seat.last.card)}
                      act={() => openSeat(game, seat)}
                    />
                  ),
              )}
              {waiting.length > 0 && <Section title="WAITING ON FRIENDS" />}
              {waiting.map(({ game, seat }) => (
                <Row
                  key={draftKey(game, seat)}
                  quiet
                  title={`${seat.mine ? 'Your blank' : `${seat.owner}’s blank`} · ${game.title}`}
                  detail={summary(seat, game)}
                  act={() => openSeat(game, seat)}
                />
              ))}
            </View>
            <View style={[styles.stack, wide && { flex: 1 }]}>
              {!!feed.games.length && <Section title="YOUR GROUPS" />}
              {short && !!(judging.length || hands.length) && (
                <Button
                  title="Invite friends →"
                  color={gold}
                  act={() => navigate({ circleId: short.circleId, invites: true })}
                />
              )}
              {feed.games.map((game) => (
                <Row
                  quiet
                  key={game.circleId}
                  title={game.title}
                  detail={
                    pending.has(game.circleId)
                      ? 'Sending…'
                      : `${game.inbox.seats.length} ${game.inbox.seats.length === 1 ? 'player' : 'players'} · ★ ${game.inbox.stars}`
                  }
                  act={() => openGame(game.circleId)}
                />
              ))}
              {session.previous && (
                <Button
                  title="Previous groups"
                  disabled={busy}
                  act={() => {
                    session.page();
                    top();
                  }}
                />
              )}
              {!!feed.nextCursor && (
                <Button
                  title="More groups →"
                  disabled={busy}
                  act={() => {
                    session.page(feed.nextCursor);
                    top();
                  }}
                />
              )}
              {!!feed.games.length && (
                <Button
                  title="Create or join a group"
                  color={paper}
                  act={() => navigate('profile')}
                />
              )}
              <Section title="EXPLORE" />
              {Object.entries(features)
                .filter(
                  ([id]) =>
                    !shortcuts.some((shortcut) => shortcut === id) &&
                    feed.pilot &&
                    (id !== 'matching' || feed.pilot.matching),
                )
                .map(
                  ([id, entry]) =>
                    entry && (
                      <Button key={id} title={entry.title} act={() => navigate(id as Feature)} />
                    ),
                )}
              <Button
                title={operation === 'practice' ? 'Dealing…' : 'Practice with 2 bots →'}
                act={session.soloGame}
                disabled={busy}
                color={gold}
              />
              <Guide />
            </View>
          </View>
        </>
      )}
      {place !== 'home' && place !== 'delete' && !Screen && (
        <Button
          title={operation === 'refresh' ? 'Refreshing…' : 'Refresh games'}
          disabled={busy}
          act={() => refresh(true)}
        />
      )}
    </Arrival>,
    dock,
    place === 'home',
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  columns: { flexDirection: 'row', gap: 34 },
  stripe: { width: 5, borderRadius: 4, alignSelf: 'stretch' },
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
  profile: { flex: 1, minHeight: 48, justifyContent: 'center', gap: 4 },
  section: { color: gold, marginTop: 10 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
  spotlight: {
    backgroundColor: mint,
    borderRadius: 20,
    padding: 16,
    borderBottomWidth: 5,
    borderBottomColor: '#229e81',
  },
  copy: { flex: 1, gap: 5 },
  title: { fontWeight: '900', color: ink, fontSize: 17 },
  link: { fontWeight: '800', color: mint, fontSize: 15 },
  quiet: { borderBottomColor: '#476070', borderBottomWidth: 1, paddingVertical: 10 },
  card: {
    backgroundColor: paper,
    borderRadius: 16,
    padding: 14,
    borderBottomWidth: 4,
    borderBottomColor: '#d9ceba',
  },
  pressed: { opacity: 0.82, transform: [{ translateY: 2 }] },
});
