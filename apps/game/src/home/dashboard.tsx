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
import { Crown } from '../crown';
import { Guide } from '../guide';
import { Button, SeatPanel, s } from './play';
import { features, type Feature } from './features';
import { type Seat, type Target, turns } from './feed';
import type { useSession } from './use-session';

type Place =
  'home' | 'profile' | 'delete' | Feature | { circleId: string; seatId?: string; safety?: true };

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
}: {
  title: string;
  detail: string;
  act: () => void;
  quiet?: boolean;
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

function Spotlight({ target, act }: { target: Target; act: () => void }) {
  const { game, seat } = target;
  return (
    <Pressable
      accessibilityRole="button"
      onPress={act}
      style={({ pressed }) => [styles.row, styles.spotlight, pressed && styles.pressed]}
    >
      <View style={styles.copy}>
        <Text style={s.kicker}>YOU’RE THE JUDGE</Text>
        <Text style={s.h2}>{summary(seat, game)} →</Text>
        <Text style={s.body}>
          {game.title}
          {seat.turn.kind === 'judge' && ` · ${seat.turn.answers.length} answers`}
        </Text>
      </View>
      <Crown width={80} />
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
  function reset() {
    Animated.spring(drag, { toValue: 0, speed: 24, bounciness: 0, useNativeDriver: true }).start();
  }
  // Keep the system's left-edge convention. Never intercept vertical scrolling
  // or commit the action under the finger when a page is dismissed.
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
}: {
  feed: HomeFeed;
  token: string;
  session: ReturnType<typeof useSession>;
  reduce: boolean;
  top: () => void;
}) {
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
  const needsFriends = feed.games.some((g) => g.inbox.invite && g.inbox.seats.length < 3);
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
  const safety = typeof place === 'object' && place.safety;
  const key =
    typeof place === 'string' ? place : JSON.stringify([place.circleId, safety || seat?.id]);
  const round = seat?.id;
  useEffect(() => {
    if (round) top();
  }, [round, top]);
  return (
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
        (game && safety ? (
          <GroupControls game={game} session={session} back={back} />
        ) : game && seat ? (
          <>
            <Section title={`${game.title} · ★ ${game.inbox.stars}`} />
            <SeatPanel
              seat={seat}
              ready={game.inbox.seats.length >= 3}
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
            {!!game.inbox.invite && (
              <Button title="Profile & invitations" act={() => navigate('profile')} />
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
          <Text style={[s.h2, { color: paper }]}>{feed.profile.name}</Text>
          <Button title="Friends & requests" act={() => navigate('social')} />
          {feed.pilot && <Button title="Rewards & standings" act={() => navigate('rewards')} />}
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
              style={styles.profile}
            >
              <Text style={[styles.title, { color: paper }]}>{feed.profile.name}</Text>
              <Text style={styles.link}>Profile & invites →</Text>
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
          {judging.map(({ game, seat }, index) =>
            index === 0 ? (
              <Spotlight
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
          {hands.length > 0 && <Section title={`PLAY A CARD · ${hands.length}`} />}
          {hands.map(({ game, seat }) => (
            <Row
              key={JSON.stringify([game.circleId, seat.id])}
              title={`${seat.owner} · ${game.title}`}
              detail={summary(seat, game)}
              act={() => openSeat(game, seat)}
            />
          ))}
          {needsFriends && <Button title="Invite friends →" act={() => navigate('profile')} />}
          {!judging.length && !hands.length && !needsFriends && (
            <View style={[s.seat, { backgroundColor: mint }]}>
              <Text style={s.h2}>{!feed.games.length ? 'No groups yet' : 'All caught up.'}</Text>
              <Text style={s.body}>
                {!feed.games.length
                  ? 'Have a code? Open Profile & invites to join a group.'
                  : 'Come back when your friends have played.'}
              </Text>
            </View>
          )}
          {results.length > 0 && <Section title="LAST ROUND" />}
          {results.map(
            ({ game, seat }) =>
              seat.last && (
                <Row
                  key={JSON.stringify([game.circleId, seat.id])}
                  title={`★ ${seat.last.winner} won · ${game.title}`}
                  detail={seat.last.prompt.replace('____', seat.last.card)}
                  act={() => openSeat(game, seat)}
                />
              ),
          )}
          {feed.games.length > 0 && <Section title="YOUR GROUPS" />}
          {feed.games.map((game) => {
            const mine = game.inbox.seats.find((s) => s.mine);
            return (
              <Row
                quiet
                key={game.circleId}
                title={game.title}
                detail={
                  pending.has(game.circleId)
                    ? 'Sending…'
                    : mine?.turn.kind === 'collect'
                      ? summary(mine, game)
                      : `${game.inbox.seats.length} ${game.inbox.seats.length === 1 ? 'player' : 'players'} · ★ ${game.inbox.stars}`
                }
                act={() => openGame(game.circleId)}
              />
            );
          })}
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
          <Section title="MORE TO PLAY & EXPLORE" />
          {Object.entries(features)
            .filter(
              ([id]) =>
                id === 'social' || (feed.pilot && (id !== 'matching' || feed.pilot.matching)),
            )
            .map(
              ([id, entry]) =>
                entry && (
                  <Button key={id} title={entry.title} act={() => navigate(id as Feature)} />
                ),
            )}
        </>
      )}
      {place !== 'home' && place !== 'delete' && !Screen && (
        <Button
          title={operation === 'refresh' ? 'Refreshing…' : 'Refresh games'}
          disabled={busy}
          act={() => refresh(true)}
        />
      )}
      {place === 'home' && (
        <>
          <Button
            title={operation === 'practice' ? 'Dealing…' : 'Practice with 2 bots →'}
            act={session.soloGame}
            disabled={busy}
            color={gold}
          />
          <Guide />
        </>
      )}
    </Arrival>
  );
}

const styles = StyleSheet.create({
  stack: { gap: 12 },
  profile: { flex: 1, minHeight: 48, justifyContent: 'center', gap: 4 },
  section: { color: gold, marginTop: 10 },
  row: { flexDirection: 'row', alignItems: 'center', minHeight: 48, gap: 10 },
  spotlight: { backgroundColor: mint, borderRadius: 20, padding: 18 },
  copy: { flex: 1, gap: 5 },
  title: { fontWeight: '900', color: ink, fontSize: 17 },
  link: { fontWeight: '800', color: mint, fontSize: 15 },
  quiet: { borderBottomColor: '#476070', borderBottomWidth: 1, paddingVertical: 10 },
  card: { backgroundColor: paper, borderRadius: 16, padding: 14 },
  pressed: { opacity: 0.82, transform: [{ translateY: 2 }] },
});
