import type {
  ProfileRewards,
  RewardDisplay,
  SeasonRankings,
  ShopView,
  ShopCommand,
  MatchingCommand,
  MatchingView,
  HighlightAction,
  HighlightResponse,
} from '@fimb/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AppState, Text, View } from 'react-native';
import { request } from '../client';
import { paper, gold } from '../card-motion';
import { ShopScreen, ProfileBadge } from '../shop';
import { ActivityScreen } from '../activity/ActivityScreen';
import { DailyScreen, dailyClient } from '../daily';
import { Highlights } from '../highlights';
import { ProfileAwards } from '../progression/ProfileAwards';
import { MatchingLobby, MatchSafety } from '../matching';
import type { HomeFeatureProps } from './features';
import { Button, SeatPanel, s } from './play';

type Props = HomeFeatureProps;

export function Daily({ feed, token, back }: Props) {
  const client = useMemo(
    () => dailyClient((path, body) => request(path.slice('/v1/'.length), token, body)),
    [token],
  );
  return <DailyScreen sessionId={feed.profile.id} client={client} onBack={back} />;
}
export function Shop({ feed, token, back }: Props) {
  const send = useCallback(
    (command?: ShopCommand) => request<ShopView>('shop', token, command),
    [token],
  );
  return <ShopScreen token={token} playerId={feed.profile.id} request={send} onClose={back} />;
}
export function Activity({ feed, token, openGame, refresh }: Props) {
  return (
    <ActivityScreen
      playerId={feed.profile.id}
      token={token}
      request={request}
      onOpen={async (id) => {
        await refresh();
        openGame(id);
      }}
    />
  );
}

export function History({ feed, token, initialCircle }: Props) {
  const [selected, setSelected] = useState(initialCircle ?? feed.games[0]?.circleId);
  const send = useCallback(
    (path: string, body?: HighlightAction) => request<HighlightResponse>(path, token, body),
    [token],
  );
  if (!feed.games.length) return <Text style={s.light}>Join a group to see winning lines.</Text>;
  return (
    <>
      <Text style={[s.kicker, { color: gold }]}>WINNING MOMENTS</Text>
      {feed.games.map((g) => (
        <Button
          key={g.circleId}
          title={g.title}
          color={selected === g.circleId ? gold : paper}
          act={() => setSelected(g.circleId)}
        />
      ))}
      {selected && feed.games.some((g) => g.circleId === selected) && (
        <Highlights
          circleId={selected}
          playerId={feed.profile.id}
          request={send}
          setSharing={(allow) => request<void>(`groups/${selected}/sharing`, token, { allow })}
        />
      )}
    </>
  );
}

export function Awards(props: Props) {
  const [dailyPlayer, setDailyPlayer] = useState<string>();
  if (dailyPlayer === props.feed.profile.id)
    return (
      <>
        <Daily {...props} />
        <Button title="Back to rewards" act={() => setDailyPlayer(undefined)} />
      </>
    );
  return (
    <AwardsPage
      key={props.feed.profile.id}
      {...props}
      daily={() => setDailyPlayer(props.feed.profile.id)}
    />
  );
}

function AwardsPage({ token, feed, reduce, openGame, daily }: Props & { daily: () => void }) {
  const [revision, refreshed] = useState(0);
  const [profile, setProfile] = useState<ProfileRewards>();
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
              ? 'Couldn’t confirm your change. Refresh rewards to check.'
              : 'Could not load rewards. Refresh to try again.',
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
  const next = games.flatMap((g) => g.inbox.seats.map((seat) => ({ g, seat })));
  const turn =
    next.find(({ seat }) => seat.turn.kind === 'judge') ??
    next.find(({ seat }) => seat.turn.kind === 'answer');
  const play = turn
    ? {
        label: turn.seat.turn.kind === 'judge' ? 'Pick a winner →' : 'Answer a blank →',
        act: () => openGame(turn.g.circleId, turn.seat.id),
      }
    : { label: 'Open Daily Blank →', act: daily };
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
          wallet={<Wallet key={revision} token={token} />}
          play={play}
        >
          <Standings token={token} games={games} revision={revision} />
        </ProfileAwards>
      ) : error ? (
        <Text accessibilityRole="alert" style={s.light}>
          {error}
        </Text>
      ) : (
        <Text style={s.light}>Checking earned rewards…</Text>
      )}
      <Button title="Refresh rewards" disabled={pending} act={() => run()} />
    </>
  );
}

// The profile read settles challenge payouts first. A wallet outage shouldn't hide ribbons.
function Wallet({ token }: { token: string }) {
  const [shop, setShop] = useState<ShopView | null>();
  useEffect(() => {
    let active = true;
    request<ShopView>('shop', token)
      .then((result) => {
        if (active) setShop(result);
      })
      .catch(() => {
        if (active) setShop(null);
      });
    return () => {
      active = false;
    };
  }, [token]);
  const badge = shop?.badges.find((b) => b.id === shop.equipped);
  return shop ? (
    <>
      {badge && <ProfileBadge badge={badge} />}
      <Text style={s.label}>{shop.balance} Laugh Coins</Text>
    </>
  ) : (
    <Text style={s.body}>
      {shop === null ? 'Balance unavailable. Refresh to try again.' : 'Checking balance…'}
    </Text>
  );
}

function Standings({
  token,
  games,
  revision,
}: {
  token: string;
  games: Props['feed']['games'];
  revision: number;
}) {
  const [scope, select] = useState('friends');
  const scopes = [
    { id: 'friends', title: 'Friends' },
    { id: '', title: 'Anonymous top 20' },
    ...games.map((g) => ({ id: g.circleId, title: g.title })),
  ];
  const current = scopes.some((entry) => entry.id === scope) ? scope : 'friends';
  return (
    <>
      <Text accessibilityRole="header" style={s.kicker}>
        MONTHLY STANDINGS
      </Text>
      {scopes.map(({ id, title }) => (
        <Button
          key={id}
          title={title}
          color={current === id ? gold : paper}
          act={() => select(id)}
        />
      ))}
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
          Couldn’t load standings. Refresh rewards or choose another board.
        </Text>
      ) : !board ? (
        <Text style={s.body}>Checking scores…</Text>
      ) : (
        <>
          <Text style={s.label}>
            {board.season} ·{' '}
            {current === 'friends' ? 'Friends top 20' : current ? 'Group' : 'Season'}
          </Text>
          {!board.entries.length && <Text style={s.body}>No scores this month yet.</Text>}
          {board.entries.map((e, i) => (
            <Text
              key={[i, e.rank, e.score].join('/')}
              style={[s.body, e.mine && { fontWeight: '900' }]}
            >
              #{e.rank} · {e.mine ? 'You' : (e.name ?? 'Player')} · {e.score} points
            </Text>
          ))}
          <Text style={s.body}>
            Win +50, judge +15, receive a reaction +5 per round. Answers stay private. Scores reset
            on the first of the month at midnight UTC.
          </Text>
        </>
      )}
    </>
  );
}

export function Matches({ token, reduce }: Props) {
  const [view, setView] = useState<MatchingView>();
  const [selected, setSelected] = useState<string>();
  const [feedback, setFeedback] = useState('');
  const [pending, setPending] = useState<string>();
  const busy = useRef(false);
  const send = useCallback(
    async (command?: MatchingCommand, cursor?: string) => {
      if (busy.current) return;
      busy.current = true;
      setPending(command?.kind === 'move' ? command.move.seat : 'request');
      setFeedback('');
      try {
        const next = await request<MatchingView>(
          cursor ? `matching?cursor=${encodeURIComponent(cursor)}` : 'matching',
          token,
          command,
        );
        setView(next);
        setSelected((id) => (next.games.some((g) => g.circleId === id) ? id : undefined));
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
    void send();
  }, [send]);
  const game = view?.games.find((g) => g.circleId === selected);
  if (!view)
    return (
      <>
        <Text style={s.light}>{feedback || 'Loading games…'}</Text>
        <Button title="Refresh lobby" disabled={!!pending} act={() => send()} />
      </>
    );
  if (!game)
    return (
      <View style={[s.seat, { backgroundColor: paper }]}>
        <MatchingLobby
          view={view}
          busy={!!pending}
          feedback={feedback}
          refresh={(cursor) => send(undefined, cursor)}
          send={(c) => send(c)}
          open={(g) => setSelected(g.circleId)}
        />
      </View>
    );
  return (
    <>
      <Button title="← Lobby" act={() => setSelected(undefined)} />
      <Text style={s.light}>
        {game.title} · {game.people} human player{game.people === 1 ? '' : 's'}
        {game.bots.length ? ` + ${game.bots.join(', ')} · Unranked` : ''}
      </Text>
      {feedback && (
        <Text accessibilityLiveRegion="polite" style={s.light}>
          {feedback}
        </Text>
      )}
      {game.waiting ? (
        <Text style={s.light}>Your blank is waiting for a match.</Text>
      ) : (
        game.inbox.seats.map((seat) => (
          <SeatPanel
            key={seat.id}
            seat={seat}
            ready={game.mode === 'quick' || game.people >= 3}
            reduce={reduce}
            pending={pending}
            play={(move) => send({ kind: 'move', circleId: game.circleId, move })}
          />
        ))
      )}
      <Button
        title="Refresh match"
        disabled={!!pending}
        act={() => send(undefined, game.circleId)}
      />
      <MatchSafety game={game} send={(c) => send(c)} busy={!!pending} />
    </>
  );
}
