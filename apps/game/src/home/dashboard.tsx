import { TableLook } from '../shop/skins';
import { winBurst } from '../shop/sets';
import { UsageNotice } from '../UsageNotice';
import { actionTarget } from '../action-target';
import { QuickPlayLink, SaveSeat } from '../identity';
import { GroupControls } from '../safety';
import { memo, useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import {
  Animated,
  AppState,
  PanResponder,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  TextInput,
  View,
} from 'react-native';
import type { HomeFeed, HomeGame, TableStyle } from '@fimb/contracts';
import { gold, ink, mint, paper, useEntrance, JudgeCue } from '../card-motion';
import { DeleteAccount } from '../social/Privacy';
import { useActivityPush } from '../activity/push';
import { pastedInvite } from '../social/Invites';
import { ProfileEditor, GroupEditor } from '../social/Profile';
import { SymbolIcon } from './system';
import { Navigation } from './navigation';
import { AvatarPicker, Bounce, Portrait, portraitDetails, type useAvatar } from './avatar';
import { PortraitEditor } from './portrait/editor';
import { restorePortrait } from './portrait/store';
import { Cast } from './welcome';
import { CardFace, Crown } from '../crown';
import { Extras } from './shortcuts';
import { BotStart } from '../matching/BotStart';
import { Guide } from '../guide';
import { Button, SeatPanel, Tool, s } from './play';
import { features } from './features';
import { useNavigation } from './use-navigation';
import type { Destination } from './routes';
import { type Seat, type Target, canJudge, turns, nextTurn, waitingOn } from './feed';
import type { useSession } from './use-session';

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

// Feed reads replace the seat objects. Keep only what the row shows and where it opens.
const HomeRow = memo(function HomeRow({
  circleId,
  seatId,
  openGame,
  title,
  detail,
  reduce,
  companion,
  frame,
  crown,
  face,
  quiet,
}: TableStyle & {
  circleId: string;
  seatId?: string;
  openGame: (circleId: string, seatId?: string) => void;
  title: string;
  detail: string;
  reduce: boolean;
  crown?: boolean;
  face?: 'giggle' | 'peek';
  quiet?: boolean;
}) {
  return (
    <Row
      title={title}
      detail={detail}
      quiet={quiet}
      act={() => openGame(circleId, seatId)}
      art={
        crown ? (
          <Crown width={36} />
        ) : face ? (
          <CardFace laughing={face === 'giggle'} width={36} />
        ) : (
          <TableLook look={{ companion, frame }} reduce={reduce} />
        )
      }
    />
  );
});

const seatIdFor = (seat: Seat) => (seat.mine ? undefined : seat.id);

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
        <Text style={s.h2}>{answering ? 'Play a card' : summary(seat, game)}</Text>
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
  reverse,
}: {
  reduce: boolean;
  children: ReactNode;
  onBack?: () => void;
  reverse: boolean;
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
  const progress = useEntrance(!reduce, reverse ? 165 : 210);
  const slide = progress.interpolate({
    inputRange: [0, 0.45, 1],
    outputRange: reverse ? [-26, -5, 0] : [38, 8, 0],
  });
  const opacity = progress.interpolate({ inputRange: [0, 0.65, 1], outputRange: [0.4, 1, 1] });
  return (
    <Animated.View
      {...edge?.panHandlers}
      onAccessibilityEscape={onBack}
      testID="page-transition"
      style={[
        styles.stack,
        !reduce && { opacity, transform: [{ translateX: Animated.add(slide, drag) }] },
      ]}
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
    <View style={styles.turnBar} {...swipe?.panHandlers}>
      <View style={styles.turnActions}>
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
  link,
  consume,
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
  link: Destination | undefined;
  consume: () => void;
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
  const { place, historyGroup, navigate, back, backLabel, home, reverse } = useNavigation(
    feed,
    top,
    !!(resumeMatching && owner && feed.pilot?.matching && !feed.pilot.bots),
    link,
    consume,
  );
  const needsLink = place === 'matching' && feed.quickPlayRequiresLink;
  // Only a deliberate tap can deal. A deep link, back or reload just opens the lobby.
  const instant = useRef(false);
  const consumeInstant = useCallback(() => {
    const requested = instant.current;
    instant.current = false;
    return requested;
  }, []);
  useEffect(() => {
    if (place !== 'matching' || needsLink) instant.current = false;
  }, [place, needsLink]);
  useEffect(() => {
    setMatchingGuest(needsLink ? feed.profile.id : undefined);
  }, [needsLink, feed.profile.id, setMatchingGuest]);
  // Only keep reversible picks for the rounds still present on this page.
  const [drafts] = useState(() => new Map<string, number>());
  useEffect(() => {
    const visible = new Set(feed.games.flatMap((g) => g.inbox.seats.map((s) => draftKey(g, s))));
    for (const key of drafts.keys()) if (!visible.has(key)) drafts.delete(key);
  }, [drafts, feed]);
  const { pending, operation, busy, play, refresh, markOverride } = session;
  // Daily returns the updated round. Recheck the guest, but reuse fresh games until
  // the usual expiry. Opening Rewards or Shop settles the entry and reads the wallet.
  const sync = useCallback(() => refresh(place !== 'daily'), [place, refresh]);
  useActivityPush(feed.pilot && !session.demo ? token : undefined, () => navigate('activity'));
  const openGame = useCallback(
    (circleId: string, seatId?: string) => {
      navigate({ circleId, seatId });
    },
    [navigate],
  );
  function openSeat(game: HomeGame, seat: Seat) {
    openGame(game.circleId, seatIdFor(seat));
  }
  function rowProps(game: HomeGame, seat: Seat, look?: TableStyle, fallback?: 'giggle' | 'peek') {
    return {
      circleId: game.circleId,
      seatId: seatIdFor(seat),
      openGame,
      reduce,
      // A shared but empty look intentionally has no card face.
      face: look ? undefined : fallback,
      companion: look?.companion,
      frame: look?.frame,
    };
  }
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
  const { autoRefresh, cancelAutomatic, offlineCheck } = session;
  const collecting = waiting.some(
    ({ game, seat }) => game.mode === 'friends' && seat.mine && seat.turn.kind === 'collect',
  );
  const watching =
    place === 'home' && collecting
      ? 'home'
      : game?.mode === 'friends' &&
          !invites &&
          !safety &&
          (seat?.turn.kind === 'collect' || seat?.turn.kind === 'sent')
        ? key
        : undefined;
  // An alert pauses the schedule. Clearing it does not begin a new visit.
  const attempts = useRef(0);
  useEffect(() => {
    if (watching) attempts.current = 0;
  }, [watching]);
  useEffect(() => {
    const delays = [5000, 15000, 35000];
    const remaining = delays.length - attempts.current;
    if (!watching || !remaining) return;
    const check = () => {
      if (AppState.currentState !== 'active') return;
      attempts.current++;
      void autoRefresh(true);
    };
    if (session.error) {
      if (!offlineCheck || !attempts.current) return;
      // The browser can reconnect between the failed request and this effect.
      if (navigator.onLine) return check();
      const online = (event: Event) => {
        if (!event.isTrusted || !navigator.onLine) return;
        window.removeEventListener('online', online);
        check();
      };
      window.addEventListener('online', online);
      return () => window.removeEventListener('online', online);
    }
    const timers = delays.slice(0, remaining).map((delay) => setTimeout(check, delay));
    return () => timers.forEach(clearTimeout);
  }, [watching, autoRefresh, session.error, offlineCheck]);
  // The page-wide check stays useful while moving between hands.
  const playing = place === 'home' || (!!seat && !safety && !invites);
  useEffect(() => {
    if (!playing) cancelAutomatic();
  }, [playing, cancelAutomatic]);
  const round = seat?.id;
  useEffect(() => {
    if (round) top();
  }, [round, top]);
  const next = nextTurn(ready, pending, game && seat ? { game, seat } : undefined);
  const otherBallots = ballots.filter((target) => target.seat !== seat);
  const advance = next && !operation ? () => openSeat(next.game, next.seat) : undefined;
  const expand = playing || place === 'matching';
  const extras = feed.pilot && <Extras open={navigate} {...feed.pilot} />;
  const [snapshot, setSnapshot] = useState<{
    profile: HomeFeed['profile'];
    wallet: HomeFeed['wallet'];
  }>();
  const onWallet = useCallback<import('../shop').ReportWallet>(
    (shop, command) => {
      markOverride(feed.profile);
      setSnapshot({
        profile: feed.profile,
        wallet: {
          balance: shop.balance,
          giftDay: shop.gift && !shop.gift.claimed ? shop.gift.day : undefined,
          burstDay: shop.gift?.claimed ? shop.gift.day : undefined,
          pieces: shop.owned,
        },
      });
      if (command?.kind !== 'equip') return;
      // A private pin appears only in Rewards. Recheck the account and cache age,
      // but force a read for shared styles or any disagreement with Home.
      const pin =
        command.itemId === null
          ? command.slot === 'equipped'
          : shop.badges.some((badge) => badge.id === command.itemId && !badge.slot);
      const unchanged =
        shop.avatar === (feed.profile.companion ?? null) &&
        shop.cardBack === (feed.profile.frame ?? null);
      void refresh(!(pin && shop.equipped === command.itemId && unchanged), 'equip');
    },
    [feed.profile, markOverride, refresh],
  );
  const wallet = snapshot?.profile === feed.profile ? snapshot.wallet : feed.wallet;
  const tabs = feed.pilot ? (['daily', 'rewards', 'shop'] as const) : (['social'] as const);
  const [recap, setRecap] = useState<{ profile: HomeFeed['profile']; ready: boolean }>();
  const onRecap = useCallback(
    (ready: boolean) => {
      markOverride(feed.profile);
      setRecap({ profile: feed.profile, ready });
    },
    [feed.profile, markOverride],
  );
  const earned = recap?.profile === feed.profile ? recap.ready : feed.rewardsReady;
  const atTable = !!(feed.pilot && game && seat && !safety && !invites);
  const showTabs = atTable || (typeof place === 'string' && place !== 'delete' && !needsLink);
  const turnBar =
    game && seat && !safety && !invites && advance ? (
      <TurnBar
        advance={advance}
        ballots={otherBallots.length}
        judge={() => {
          const target = otherBallots[0];
          if (target) openSeat(target.game, target.seat);
        }}
      />
    ) : undefined;
  const dock = showTabs ? (
    <View style={rail ? styles.rail : styles.bar}>
      <View style={[styles.dock, rail && styles.vertical]}>
        <Pressable
          accessibilityRole="button"
          style={({ pressed }) => [
            styles.tab,
            (place === 'home' || atTable) && styles.go,
            rail && styles.sideTab,
            pressed && styles.pressed,
          ]}
          disabled={!!operation}
          accessibilityState={{ selected: place === 'home' || atTable }}
          accessibilityLabel={place !== 'home' ? 'Play' : next ? 'Play next' : 'Groups'}
          onPress={place !== 'home' ? home : (advance ?? (() => navigate('profile')))}
        >
          <SymbolIcon name="play.fill" color={place === 'home' || atTable ? ink : mint}>
            <Text style={[styles.glyph, { color: place === 'home' || atTable ? ink : mint }]}>
              ▶
            </Text>
          </SymbolIcon>
          {(atTable ? otherBallots : ballots).length > 0 && <View aria-hidden style={styles.dot} />}
          <Text style={[styles.tabText, place !== 'home' && !atTable && { color: paper }]}>
            {place !== 'home' ? 'Play' : next ? 'Play next' : 'Groups'}
          </Text>
        </Pressable>
        {tabs.map((id) => {
          const selected = place === id;
          const gift = id === 'shop' && !!wallet?.giftDay;
          const reward = id === 'rewards' && earned;
          const color = selected ? ink : id === 'daily' ? mint : id === 'shop' ? '#ff987f' : gold;
          return (
            <Pressable
              key={id}
              accessibilityRole="button"
              accessibilityLabel={features[id]?.title}
              accessibilityHint={gift ? 'Daily gift ready' : reward ? 'New rewards' : undefined}
              accessibilityState={{ selected }}
              onPress={() => navigate(id)}
              style={({ pressed }) => [
                styles.tab,
                selected && styles.go,
                rail && styles.sideTab,
                pressed && styles.pressed,
              ]}
            >
              <SymbolIcon
                name={
                  id === 'daily'
                    ? 'sun.max.fill'
                    : id === 'shop'
                      ? 'bag.fill'
                      : id === 'social'
                        ? 'person.2.fill'
                        : 'trophy.fill'
                }
                color={color}
              >
                {id === 'shop' ? (
                  <View
                    aria-hidden
                    style={{
                      width: 23,
                      height: 19,
                      marginVertical: 4,
                      backgroundColor: color,
                      borderRadius: 4,
                      alignItems: 'center',
                    }}
                  >
                    <View
                      style={{
                        borderColor: color,
                        borderWidth: 2,
                        borderRadius: 7,
                        position: 'absolute',
                        top: -5,
                        width: 12,
                        height: 9,
                      }}
                    />
                    <Text
                      allowFontScaling={false}
                      style={{ color: selected ? mint : ink, fontWeight: '900' }}
                    >
                      ★
                    </Text>
                  </View>
                ) : id === 'rewards' ? (
                  <Crown width={29} />
                ) : (
                  <Text style={[styles.glyph, { color }]}>{id === 'social' ? '☺' : '☀︎'}</Text>
                )}
              </SymbolIcon>
              {reward && <View testID="reward-ready" aria-hidden style={styles.dot} />}
              {gift && <View testID="gift-ready" aria-hidden style={styles.dot} />}
              <Text style={[styles.tabText, !selected && { color: paper }]}>
                {id === 'social'
                  ? 'Friends'
                  : id === 'daily'
                    ? 'Daily'
                    : id === 'shop'
                      ? 'Shop'
                      : 'Rewards'}
              </Text>
            </Pressable>
          );
        })}
      </View>
    </View>
  ) : (
    turnBar
  );
  return frame(
    <Arrival
      key={key}
      reverse={reverse}
      reduce={reduce}
      onBack={place !== 'home' && !busy ? back : undefined}
    >
      {needsLink && <QuickPlayLink session={session} />}
      {Screen && !needsLink && (
        <Screen
          onWallet={onWallet}
          equipDisabled={busy}
          onRecap={onRecap}
          initialCircle={historyGroup}
          consumeInstant={consumeInstant}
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
              back={home}
            />
          </View>
        ) : game && safety ? (
          <GroupControls game={game} session={session} back={home} />
        ) : game && seat ? (
          <>
            <SeatPanel
              seat={seat}
              ready={game.inbox.seats.length >= 3}
              players={game.inbox.seats.length}
              burst={winBurst(feed.profile.frame, wallet?.pieces, wallet?.burstDay)}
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
            {atTable && turnBar}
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
                  art={
                    seat.turn.kind !== 'judge' && <TableLook reduce={reduce} look={other.look} />
                  }
                  key={other.id}
                  title={other.mine ? 'Your blank' : other.owner}
                  detail={summary(other, game)}
                  act={() => openSeat(game, other)}
                  quiet={other.turn.kind !== 'answer' && !other.mine}
                />
              )}
            </Stack>
            <View style={styles.tools}>
              {feed.pilot && game.mode === 'friends' && (
                <Tool
                  label={
                    game.inbox.sharingStyle
                      ? 'Hide sidekick & frame here'
                      : 'Show sidekick & frame here'
                  }
                  symbol={game.inbox.sharingStyle ? 'eye.slash' : 'eye'}
                  fallback="✦"
                  disabled={busy}
                  act={() =>
                    session.edit(`groups/${game.circleId}/style`, {
                      allow: !game.inbox.sharingStyle,
                    })
                  }
                />
              )}
              {game.mode === 'friends' && seat.last && seat.turn.kind !== 'judge' && (
                <Tool
                  label="Add a friend by code"
                  symbol="person.badge.plus"
                  fallback="+"
                  disabled={busy}
                  act={() => navigate('social', game.circleId)}
                />
              )}
              {feed.pilot && seat.last && (
                <Tool
                  label="See winning moments"
                  symbol="crown.fill"
                  fallback="★"
                  act={() => navigate('highlights', game.circleId)}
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
        <DeleteAccount session={session} name={feed.profile.name} cancel={back} />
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
            back={home}
            join={<JoinGroup session={session} joined={home} />}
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
                  <HomeRow
                    key={draftKey(game, seat)}
                    {...rowProps(game, seat, seat.look, seat.mine ? 'giggle' : 'peek')}
                    crown={canJudge(seat)}
                    title={seat.mine ? summary(seat, game) : `${seat.owner} · ${game.title}`}
                    detail={seat.mine ? game.title : summary(seat, game)}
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
                      ? 'Start a group or paste an invite code. Three raccoons in a coat still count as one player.'
                      : short
                        ? `${short.title} needs ${short.inbox.seats.length === 1 ? 'two more players' : 'one more player'}.`
                        : setup
                          ? 'Ask the host to invite friends. Play starts with 3 people.'
                          : 'No turns waiting. Your next round can start right here.'}
                  </Text>
                  {feed.pilot?.matching && (
                    <View style={{ gap: 4 }}>
                      <Button
                        title={feed.pilot.bots ? 'Play now with bots →' : 'Find players →'}
                        color={gold}
                        disabled={busy}
                        act={() => {
                          instant.current = !!feed.pilot?.bots;
                          navigate('matching');
                        }}
                      />
                      <Text style={s.body}>
                        {feed.pilot.bots
                          ? 'Your bot table saves its own score. No waiting or invites.'
                          : feed.quickPlayRequiresLink
                            ? 'Connect to play with people, or practice with bots below.'
                            : 'Choose Quick Play or a private party. Bots are always labeled.'}
                      </Text>
                    </View>
                  )}
                  {!feed.games.length && (
                    <Button
                      title="Create or join →"
                      act={() => navigate('profile')}
                      color={feed.pilot?.matching ? paper : gold}
                    />
                  )}
                  {short && (
                    <Button
                      title="Invite friends →"
                      color={feed.pilot?.matching ? paper : gold}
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
                    <HomeRow
                      key={JSON.stringify([game.circleId, seat.id])}
                      {...rowProps(game, seat, seat.last.look, 'giggle')}
                      title={`★ ${seat.last.winner} won · ${game.title}`}
                      detail={seat.last.prompt.replace('____', seat.last.card)}
                    />
                  )
                }
              </Stack>
              {waiting.length > 0 && <Section title="WAITING ON FRIENDS" />}
              <Stack items={waiting} limit={2} label="updates">
                {({ game, seat }) => (
                  <HomeRow
                    key={draftKey(game, seat)}
                    {...rowProps(game, seat, seat.look)}
                    quiet
                    title={`${seat.mine ? 'Your blank' : `${seat.owner}’s blank`} · ${game.title}`}
                    detail={summary(seat, game)}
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
                reduce={reduce}
                practice
                play={session.soloGame}
                busy={busy}
                dealing={operation === 'practice'}
              />
              <UsageNotice />
              <Guide reduce={reduce} />
            </View>
          </View>
        </>
      )}
    </Arrival>,
    dock,
    expand,
    <Navigation
      player={
        showTabs && place !== 'home' && place !== 'profile'
          ? {
              profile: { ...feed.profile, avatar: avatar.value },
              photo: owner ? photo : undefined,
              open: () => navigate('profile'),
            }
          : undefined
      }
      wallet={
        feed.pilot && place !== 'shop' && place !== 'delete' && !safety && !invites && wallet
          ? { balance: wallet.balance, open: () => navigate('shop') }
          : undefined
      }
      photo={place === 'home' && owner ? photo : undefined}
      profile={place === 'home' ? { ...feed.profile, avatar: avatar.value } : undefined}
      backLabel={backLabel}
      action={place === 'home' ? () => navigate('profile') : back}
      title={
        place === 'profile'
          ? 'Profile & invites'
          : place === 'shop'
            ? 'Shop'
            : game && seat && !invites && !safety
              ? `${game.title} · ★ ${game.inbox.stars}`
              : undefined
      }
      refresh={!Screen && place !== 'delete' ? () => refresh(true) : undefined}
      busy={!Screen && place !== 'delete' && busy}
      refreshing={operation === 'refresh'}
      wide={wide && expand}
    />,
    rail && showTabs,
  );
}

const styles = StyleSheet.create({
  stack: { gap: 8 },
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
  turnBar: { alignSelf: 'center', maxWidth: '100%', backgroundColor: '#203746', borderRadius: 19 },
  bar: { backgroundColor: '#203746', borderTopColor: '#476070', borderTopWidth: 1 },
  turnActions: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 4,
  },
  dock: {
    flexDirection: 'row',
    flexWrap: 'wrap',
    justifyContent: 'center',
    gap: 4,
    alignItems: 'center',
    width: '100%',
    maxWidth: 510,
    alignSelf: 'center',
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  tab: {
    flexGrow: 1,
    flexBasis: 'auto',
    minWidth: 48,
    maxWidth: '100%',
    minHeight: 54,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 1,
  },
  go: { backgroundColor: mint, borderRadius: 16 },
  dot: {
    position: 'absolute',
    right: 7,
    top: 5,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: ink,
    backgroundColor: '#ff765f',
  },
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
  vertical: { flexDirection: 'column', flexWrap: 'nowrap', paddingHorizontal: 6, gap: 4 },
  sideTab: { flexGrow: 0, minHeight: 62, width: '100%' },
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
    padding: 12,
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
