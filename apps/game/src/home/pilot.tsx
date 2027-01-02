import type {
  ProfileRewards,
  RewardDisplay,
  SeasonRankings,
  ShopProducts,
  ShopView,
  ShopCommand,
  MatchingCommand,
  MatchingView,
  HighlightAction,
  HighlightResponse,
} from '@fimb/contracts';
import {
  createRef,
  type RefObject,
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from 'react';
import { AppState, Pressable, StyleSheet, Text, View } from 'react-native';
import { request } from '../client';
import { demoToken } from '../review';
import { defaultBotCount } from '@fimb/contracts/bots';
import { canJudge, turns } from './feed';
import { paper, gold, ink } from '../card-motion';
import { ShopScreen, ProfileBadge, ShopAvatar, CardBack } from '../shop';
import { ActivityScreen } from '../activity/ActivityScreen';
import { DailyScreen, dailyClient } from '../daily';
import { Highlights } from '../highlights';
import { ProfileAwards } from '../progression/ProfileAwards';
import { Goals, CupSummary } from '../progression/Goals';
import { BotRoster } from '../matching/cast';
import { BotSeats, MatchingLobby, MatchSafety } from '../matching';
import type { HomeFeatureProps } from './features';
import { usePanelMounted } from './use-panel-mounted';
import { Button, SeatPanel, Tool, s } from './play';

type Props = HomeFeatureProps;

export function Daily({
  feed,
  token,
  refresh,
  returnToRewards,
}: Props & { returnToRewards?: () => void }) {
  const client = useMemo(
    () => dailyClient((path, body) => request(path.slice('/v1/'.length), token, body)),
    [token],
  );
  return (
    <DailyScreen
      onPlayed={refresh}
      sessionId={feed.profile.id}
      client={client}
      onBack={returnToRewards}
    />
  );
}
export function Shop({ feed, onWallet, equipDisabled, token, portrait, visit }: Props) {
  const send = useCallback(
    (command?: ShopCommand) => request<ShopView>('shop', token, command),
    [token],
  );
  return (
    <ShopScreen
      onWallet={onWallet}
      equipDisabled={equipDisabled}
      visit={visit}
      portrait={portrait && { ...portrait, profile: feed.profile }}
      token={demoToken(token) ? undefined : token}
      playerId={feed.profile.id}
      request={send}
    />
  );
}
export function Activity({ feed, token, openGame, refresh }: Props) {
  const mounted = usePanelMounted();
  return (
    <ActivityScreen
      playerId={feed.profile.id}
      token={token}
      request={request}
      onOpen={async (id) => {
        await refresh();
        if (mounted.current) openGame(id);
      }}
    />
  );
}

function Filters({
  options,
  selected,
  select,
}: {
  options: { id: string; title: string }[];
  selected?: string;
  select: (id: string) => void;
}) {
  return (
    <View style={filterStyles.list}>
      {options.map(({ id, title }) => (
        <Pressable
          key={id}
          accessibilityRole="button"
          accessibilityState={{ selected: selected === id }}
          onPress={() => select(id)}
          style={({ pressed }) => [filterStyles.target, pressed && { opacity: 0.7 }]}
        >
          <Text style={[filterStyles.pill, selected === id && { backgroundColor: gold }]}>
            {title}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}
const filterStyles = StyleSheet.create({
  list: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  target: { minHeight: 48, minWidth: 48, maxWidth: '100%', justifyContent: 'center' },
  pill: {
    color: ink,
    backgroundColor: paper,
    fontSize: 15,
    fontWeight: '700',
    borderWidth: 1.5,
    borderColor: ink,
    overflow: 'hidden',
    textAlign: 'center',
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 18,
  },
});

export function History({ feed, token, initialCircle }: Props) {
  const [selected, setSelected] = useState(initialCircle ?? feed.games[0]?.circleId);
  const send = useCallback(
    (path: string, body?: HighlightAction) =>
      request<HighlightResponse | ShopProducts>(path, token, body),
    [token],
  );
  if (!feed.games.length) return <Text style={s.light}>Join a group to see winning lines.</Text>;
  return (
    <>
      <Text style={[s.kicker, { color: gold }]}>WINNING MOMENTS</Text>
      <Filters
        options={feed.games.map(({ circleId, title }) => ({ id: circleId, title }))}
        selected={selected}
        select={setSelected}
      />
      {selected && feed.games.some((g) => g.circleId === selected) && (
        <Highlights
          tint={feed.profile.frame}
          circleId={selected}
          playerId={feed.profile.id}
          request={send}
          setSharing={(allow) => request<void>(`groups/${selected}/sharing`, token, { allow })}
        />
      )}
    </>
  );
}

export function Awards({ token, onRecap, onWallet, feed, reduce, openGame, visit }: Props) {
  const [revision, refreshed] = useState(0);
  const wallet = useMemo(
    () => ({ token, onWallet, revision, last: createRef<BalanceRead>() }),
    [token, onWallet, revision],
  );
  const [profile, setProfile] = useState<ProfileRewards>();
  const hasRecap = profile && !!profile.recap;
  useEffect(() => {
    if (hasRecap !== undefined) onRecap?.(hasRecap);
  }, [hasRecap, onRecap]);
  const [error, setError] = useState('');
  const [pending, setPending] = useState(false);
  const busy = useRef(false);
  const generation = useRef(0);
  const run = useCallback(
    async (change?: RewardDisplay) => {
      if (busy.current) return;
      const version = ++generation.current;
      busy.current = true;
      setPending(true);
      setError('');
      try {
        if (change) {
          await request('rewards/display', token, change);
          if (version === generation.current)
            setProfile(
              (prev) =>
                prev &&
                (change.kind === 'dismiss'
                  ? { ...prev, recap: undefined }
                  : { ...prev, featured: change.id }),
            );
        } else {
          const next = await request<ProfileRewards>('rewards', token);
          if (version === generation.current) {
            setProfile(next);
            refreshed((v) => v + 1);
          }
        }
      } catch {
        if (version === generation.current) {
          if (!change) setProfile(undefined);
          setError(
            change
              ? 'Couldn’t save that change. Refresh rewards to check.'
              : 'Couldn’t load your rewards. Refresh to try again.',
          );
        }
      } finally {
        if (version === generation.current) {
          busy.current = false;
          setPending(false);
        }
      }
    },
    [token],
  );
  useEffect(() => {
    setProfile(undefined);
    void run();
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') void run();
    });
    return () => {
      subscription.remove();
      generation.current++;
      busy.current = false;
    };
  }, [run]);

  const games = feed.games.filter((g) => g.mode === 'friends');
  return (
    <>
      <Text style={[s.h2, { color: paper }]}>{feed.profile.name} · Rewards</Text>
      {profile ? (
        <ProfileAwards
          rewards={profile}
          reduce={reduce}
          save={run}
          error={error}
          pending={pending}
          goals={(openCup) => (
            <GoalList
              wallet={wallet}
              visit={visit}
              games={games}
              openGame={openGame}
              profile={profile}
              openCup={openCup}
            />
          )}
          standings={(weekly) => (
            <Standings token={token} games={games} revision={revision} weekly={weekly} />
          )}
        />
      ) : error ? (
        <Text accessibilityRole="alert" style={s.light}>
          {error}
        </Text>
      ) : (
        <Text style={s.light}>Loading your rewards…</Text>
      )}
      <Tool
        label="Refresh rewards"
        symbol="arrow.clockwise"
        fallback="↻"
        disabled={pending}
        act={() => run()}
      />
    </>
  );
}

type BalanceRead = { balance: number; started: number; tick: number };
type WalletVisit = Pick<Props, 'token' | 'onWallet'> & {
  revision: number;
  last: RefObject<BalanceRead | null>;
};

function coins(balance: number) {
  return `${balance} Laugh Coin${balance === 1 ? '' : 's'}`;
}

// The profile read settles challenge payouts first. A wallet outage shouldn't hide ribbons.
function GoalList({
  wallet,
  visit,
  openGame,
  games,
  profile,
  openCup,
}: Pick<Props, 'visit' | 'openGame'> & {
  wallet: WalletVisit;
  games: Props['feed']['games'];
  profile: ProfileRewards;
  openCup: () => void;
}) {
  const [shop, setShop] = useState<ShopView | null>();
  const [preview, setPreview] = useState<number>();
  useLayoutEffect(() => {
    let active = true;
    const { token, onWallet, last } = wallet;
    const started = Date.now();
    const tick = performance.now();
    const prior = last.current;
    // Each return still checks the session and settles another reward batch.
    // Consume the preview so a failed or interrupted read cannot pass it on.
    last.current = null;
    const remaining =
      prior && started >= prior.started
        ? Math.min(
            15_000 - Math.max(started - prior.started, tick - prior.tick),
            (Math.floor(prior.started / 86_400_000) + 1) * 86_400_000 - started,
          )
        : 0;
    setShop(undefined);
    setPreview(remaining > 0 ? prior?.balance : undefined);
    const expiry = remaining > 0 ? setTimeout(() => setPreview(undefined), remaining) : undefined;
    request<ShopView>('shop', token)
      .then((result) => {
        if (active) {
          last.current = { balance: result.balance, started, tick };
          setShop(result);
          onWallet?.(result);
        }
      })
      .catch(() => {
        if (active) setShop(null);
      })
      .finally(() => clearTimeout(expiry));
    return () => {
      clearTimeout(expiry);
      active = false;
    };
  }, [wallet]);
  const badge = shop?.badges.find((b) => b.id === shop.equipped);
  const next = shop?.badges
    .filter((b) => !shop.owned.includes(b.id))
    .sort((a, b) => a.price - b.price)[0];
  const { judging, hands } = turns(games);
  const judge = judging[0];
  const answer = hands[0];
  const invite = { label: 'Find friends →', act: () => visit?.('social') };
  return (
    <>
      <Text style={shop ? s.label : s.body}>
        {shop
          ? coins(shop.balance)
          : shop === null
            ? 'Couldn’t load your coin balance. Refresh to try again.'
            : preview !== undefined
              ? `Last balance · ${coins(preview)} · Checking…`
              : 'Loading balance…'}
      </Text>
      <Goals
        rewards={profile}
        shop={shop}
        daily={() => visit?.('daily')}
        gift={() => visit?.('shop')}
        answer={
          answer
            ? {
                label: 'Answer a blank →',
                act: () => openGame(answer.game.circleId, answer.seat.id),
              }
            : invite
        }
        judge={
          judge
            ? {
                label: canJudge(judge.seat) ? 'Pick a winner →' : 'Post a blank →',
                act: () => openGame(judge.game.circleId, judge.seat.id),
              }
            : answer ||
                profile.challenges.some((c) => c.period === 'daily' && c.progress === c.target)
              ? invite
              : undefined
        }
        openCup={openCup}
      />
      {shop && (
        <>
          {(shop.avatar || shop.cardBack) && (
            <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12 }}>
              <ShopAvatar id={shop.avatar} />
              <CardBack id={shop.cardBack} />
            </View>
          )}
          {badge && <ProfileBadge badge={badge} />}
          <Text style={s.body}>
            {next
              ? shop.balance >= next.price
                ? `You can afford ${next.name} · ${next.price} coins`
                : `${next.price - shop.balance} more for ${next.name} · ${next.price} coins`
              : 'Collection complete!'}
          </Text>
          {visit && (!shop.gift || shop.gift.claimed) && (
            <Tool
              label="Visit shop"
              symbol="gift"
              color={ink}
              fallback="★"
              act={() => visit('shop')}
            />
          )}
        </>
      )}
    </>
  );
}

function Standings({
  token,
  games,
  revision,
  weekly,
}: {
  token: string;
  games: Props['feed']['games'];
  revision: number;
  weekly: boolean;
}) {
  const [scope, select] = useState(weekly ? 'weekly' : 'friends');
  const scopes = [
    { id: 'friends', title: 'Friends' },
    { id: 'weekly', title: 'Weekly cup' },
    { id: '', title: 'Global top 20 (anonymous)' },
    ...games.map((g) => ({ id: g.circleId, title: g.title })),
  ];
  const current = scopes.some((entry) => entry.id === scope) ? scope : 'friends';
  return (
    <>
      <Text accessibilityRole="header" style={s.kicker}>
        {current === 'weekly' ? 'FRIENDS · WEEKLY CUP' : 'MONTHLY STANDINGS'}
      </Text>
      <Filters options={scopes} selected={current} select={select} />
      <RankingRows key={`${revision}/${current}`} token={token} current={current} />
    </>
  );
}

function RankingRows({ token, current }: { token: string; current: string }) {
  const [board, setBoard] = useState<SeasonRankings | null>();
  useEffect(() => {
    let active = true;
    setBoard(undefined);
    request<SeasonRankings>(current ? `rewards/rankings/${current}` : 'rewards/rankings', token)
      .then((result) => {
        if (active) setBoard(result);
      })
      .catch(() => {
        if (active) setBoard(null);
      });
    return () => {
      active = false;
    };
  }, [token, current]);
  return (
    <>
      {board === null ? (
        <Text accessibilityRole="alert" style={s.body}>
          Couldn’t load standings right now. Refresh rewards or pick another board.
        </Text>
      ) : !board ? (
        <Text style={s.body}>Counting stars. Carry the one…</Text>
      ) : (
        <>
          {board.race ? (
            <CupSummary board={board} />
          ) : (
            <Text style={s.label}>
              {board.season} ·{' '}
              {current === 'friends' ? 'Friends top 20' : current ? 'Group' : 'Season'}
            </Text>
          )}
          {!board.entries.length && (
            <Text style={s.body}>
              No scores this {board.race ? 'week' : 'month'} yet. First place is wide open.
            </Text>
          )}
          {board.entries.map((e, i) => (
            <Text
              key={[i, e.rank, e.score].join('/')}
              style={[s.body, e.mine && { fontWeight: '900' }]}
            >
              #{e.rank} · {e.mine ? 'You' : (e.name ?? 'Player')} · {e.score}{' '}
              {e.score === 1 ? 'point' : 'points'}
            </Text>
          ))}
          {board.race ? (
            <Text style={s.body}>
              Ties share a place. New event Monday at midnight UTC. Daily XP caps apply. The cup is
              for bragging rights. Earn coins by crowning winners in Goals.
            </Text>
          ) : (
            <Text style={s.body}>
              How points work: +50 for a win, +15 for judging, and +5 when someone reacts to your
              card (once per round). Answers stay private, and boards reset on the 1st of each month
              at midnight UTC.
            </Text>
          )}
        </>
      )}
    </>
  );
}

export function Matches(props: Props) {
  return <SessionMatches key={props.feed.profile.id} {...props} />;
}
function SessionMatches({ token, reduce, refresh, visit, consumeInstant }: Props) {
  const refreshGroups = useRef(refresh);
  useEffect(() => {
    refreshGroups.current = refresh;
  }, [refresh]);
  const [botSeat, choose] = useState(0);
  const [repeat, setRepeat] = useState<string>();
  const [reset, setReset] = useState(false);
  const [view, setView] = useState<MatchingView>();
  const [selected, setSelected] = useState<string>();
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState<string>();
  const busy = useRef(false);
  const send = useCallback(
    async (command?: MatchingCommand, cursor?: string, focus = false) => {
      if (busy.current) return;
      busy.current = true;
      setPending(
        command?.kind === 'move'
          ? command.move.seat
          : command?.kind === 'rematch'
            ? command.seat
            : 'request',
      );
      setFeedback('');
      try {
        const next = await request<MatchingView>(
          cursor ? `matching?cursor=${encodeURIComponent(cursor)}` : 'matching',
          token,
          command,
        );
        setView(next);
        setReset(false);
        if (focus && cursor && next.games.some((g) => g.circleId === cursor)) {
          setSelected(cursor);
          setRepeat(undefined);
        } else if (
          command?.kind === 'startBots' ||
          command?.kind === 'rematchBots' ||
          (cursor && cursor === next.solo?.circleId)
        ) {
          setSelected(next.solo?.circleId);
          if (command) {
            const seats = next.games.find((g) => g.solo)?.inbox.seats;
            const answer = seats?.findIndex((s) => !s.mine && s.turn.kind === 'answer') ?? -1;
            choose(focus && answer > 0 && seats && !canJudge(seats[0]) ? answer : 0);
          }
        } else setSelected((id) => (next.games.some((g) => g.circleId === id) ? id : undefined));
        if (command?.kind === 'block') {
          setFeedback('Player blocked.');
          if (next.access === 'members')
            void refreshGroups
              .current()
              .catch(() => setFeedback('Player blocked. Refresh your groups.'));
        }
        if (command?.kind === 'unblock') setFeedback('Block removed.');
        if (command?.kind === 'report') setFeedback('Report saved.');
      } catch (e) {
        setFeedback(e instanceof Error ? e.message : 'Please refresh.');
      } finally {
        busy.current = false;
        setPending(undefined);
      }
    },
    [token],
  );
  useEffect(() => {
    if (consumeInstant?.()) {
      // startBots resumes an existing table, including its original hand.
      void send({ kind: 'startBots', botCount: defaultBotCount }, undefined, true);
    } else void send();
  }, [send, consumeInstant]);
  const game = view?.games.find((g) => g.circleId === selected);
  const waiting =
    game &&
    game.mode === 'quick' &&
    !game.solo &&
    game.inbox.seats.every(
      (seat) => !canJudge(seat) && !['answer', 'choose'].includes(seat.turn.kind),
    );
  const watch =
    waiting &&
    view?.access === 'members' &&
    view.queue === 'available' &&
    !view.nextQuick &&
    !feedback
      ? game.inbox.seats[0].id
      : undefined;
  // Check only an open waiting round. A move, backgrounding or navigation
  // must not leave an idle worker or an unbounded refresh loop.
  useEffect(() => {
    if (!watch || !selected) return;
    const timers = [15000, 35000, 65000].map((ms) =>
      setTimeout(() => {
        if (AppState.currentState === 'active') void send(undefined, selected);
      }, ms),
    );
    const cancel = () => timers.forEach(clearTimeout);
    const listener = AppState.addEventListener('change', (state) => {
      if (state !== 'active') cancel();
    });
    return () => {
      listener.remove();
      cancel();
    };
  }, [send, watch, selected]);
  if (!view)
    return (
      <>
        <Text style={s.light}>{feedback || 'Loading games…'}</Text>
        <Tool
          label="Refresh lobby"
          symbol="arrow.clockwise"
          fallback="↻"
          disabled={!!pending}
          act={() => send()}
        />
      </>
    );
  if (!game)
    return (
      <View style={[s.seat, { backgroundColor: paper, padding: 8 }]}>
        <MatchingLobby
          view={view}
          busy={!!pending}
          feedback={feedback}
          refresh={(cursor) => send(undefined, cursor)}
          send={(c) => send(c)}
          open={(g, rematchSeat) => {
            setSelected(g.circleId);
            setRepeat(rematchSeat);
          }}
        />
      </View>
    );
  return (
    <>
      <Tool
        label="Lobby"
        symbol="chevron.backward"
        fallback="←"
        start
        disabled={!!pending}
        act={() => {
          setSelected(undefined);
          setReset(false);
          if (
            [view.party, view.quick].some(
              (room) => room && !view.games.some((g) => g.circleId === room.circleId),
            )
          )
            void send();
        }}
      />
      <Text style={s.light}>
        {game.title} ·{' '}
        {game.solo ? (
          `${game.bots.length} bots · Unranked`
        ) : (
          <>
            {game.people} human player{game.people === 1 ? '' : 's'}
            {game.bots.length ? ` + ${game.bots.join(', ')} · Unranked` : ''}
          </>
        )}
      </Text>
      {!game.solo && <BotRoster names={game.bots} />}
      {game.relief && (
        <Text style={s.light}>
          {game.relief === 'covering'
            ? 'The original judge is away. Pick a winner within five minutes.'
            : 'A stand-in has five minutes to pick the winner.'}
        </Text>
      )}
      {view.nextQuick && view.nextQuick !== selected && (waiting || game.solo) && (
        <Button
          color={gold}
          title="Next quick turn"
          disabled={!!pending}
          act={() => send(undefined, view.nextQuick, true)}
        />
      )}
      {waiting && view.solo && !view.nextQuick && (
        <>
          <Text style={s.light}>
            Your place is safe. Play a separate, unranked bot game while you wait.
          </Text>
          <Button
            title={view.solo.circleId ? 'Resume bots while waiting' : 'Play bots while waiting'}
            disabled={!!pending}
            act={() =>
              view.solo?.circleId
                ? send(undefined, view.solo.circleId, true)
                : send({ kind: 'startBots', botCount: defaultBotCount })
            }
          />
        </>
      )}
      {game.solo && view.quick && !view.nextQuick && (
        <Tool
          label="Check quick play"
          start
          act={() => send(undefined, view.quick?.circleId, true)}
          disabled={!!pending}
        />
      )}
      {game.mode === 'party' && game.inbox.seats.some((seat) => seat.last) && visit && (
        <Tool
          label="Add a friend by code"
          start
          disabled={!!pending}
          act={() => visit('social', game.circleId)}
        />
      )}
      {feedback && (
        <Text accessibilityLiveRegion="polite" style={s.light}>
          {feedback}
        </Text>
      )}
      {game.solo && (
        <>
          <Text accessibilityLiveRegion="polite" style={s.light}>
            Bot Level {view.solo?.level} · {view.solo?.wins} wins · {view.solo?.rounds} rounds
          </Text>
          <BotSeats game={game} selected={botSeat} choose={choose} busy={!!pending} />
        </>
      )}
      {game.rematch && (
        <Button
          title={
            repeat === game.inbox.seats[0].id
              ? 'Rematch on · Use regular queue'
              : 'Rematch this group'
          }
          disabled={!!pending}
          act={() =>
            setRepeat(repeat === game.inbox.seats[0].id ? undefined : game.inbox.seats[0].id)
          }
        />
      )}
      {repeat === game.inbox.seats[0].id &&
      !game.rematch &&
      game.inbox.seats[0].turn.kind === 'choose' ? (
        <>
          <Text accessibilityLiveRegion="polite" style={s.light}>
            This group isn’t available for a rematch. Refresh to check again or choose the regular
            queue.
          </Text>
          <Tool label="Use regular queue" disabled={!!pending} act={() => setRepeat(undefined)} />
        </>
      ) : game.waiting ? (
        <Text style={s.light}>Your blank is waiting for a match.</Text>
      ) : (
        game.inbox.seats
          .filter((_, i) => !game.solo || i === botSeat)
          .map((seat) =>
            !game.solo &&
            view.access === 'members' &&
            view.queue === 'paused' &&
            seat.turn.kind === 'choose' ? (
              <Text style={s.light} key={seat.id}>
                New blanks are paused.
              </Text>
            ) : (
              <SeatPanel
                key={seat.id}
                practice={
                  game.solo ? { box: game.inbox, select: choose, persistent: true } : undefined
                }
                quickBots={game.bots}
                seat={seat}
                ready={game.mode === 'quick' || game.people >= 3}
                players={game.people}
                reduce={reduce}
                pending={pending}
                play={(move) =>
                  send(
                    move.kind === 'post' && move.seat === repeat
                      ? {
                          kind: 'rematch',
                          circleId: game.circleId,
                          seat: move.seat,
                          index: move.index,
                        }
                      : { kind: 'move', circleId: game.circleId, move },
                  )
                }
              />
            ),
          )
      )}
      <View style={s.actionRow}>
        <Tool
          label="Refresh match"
          symbol="arrow.clockwise"
          fallback="↻"
          disabled={!!pending}
          act={() => send(undefined, game.circleId)}
        />
        {game.solo && !reset && (
          <>
            <Tool
              label="Rematch bots"
              symbol="repeat"
              fallback="↔"
              disabled={!!pending}
              act={() => setReset(true)}
            />
            <Tool
              label="End bot table"
              symbol="rectangle.portrait.and.arrow.right"
              fallback="×"
              color="#ffc1b3"
              disabled={!!pending}
              act={() => send({ kind: 'leave', circleId: game.circleId })}
            />
          </>
        )}
      </View>
      {game.solo && reset && (
        <>
          <Text style={s.light}>
            Play the same {game.bots.length} bots with fresh blanks and reset scores? Your overall
            bot stats stay.
          </Text>
          <View style={s.actionRow}>
            <Button
              title="Deal rematch"
              disabled={!!pending}
              act={() => send({ kind: 'rematchBots', circleId: game.circleId })}
            />
            <Tool label="Keep playing" disabled={!!pending} act={() => setReset(false)} />
          </View>
        </>
      )}
      <MatchSafety
        shared={view.access === 'members'}
        game={game}
        send={(c) => send(c)}
        busy={!!pending}
      />
    </>
  );
}
