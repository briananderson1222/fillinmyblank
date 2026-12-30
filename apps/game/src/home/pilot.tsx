import type {
  ProfileRewards,
  SeasonRankings,
  ShopView,
  ShopCommand,
  MatchingCommand,
  MatchingView,
  HighlightAction,
  HighlightResponse,
} from '@fimb/contracts';
import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Text, View } from 'react-native';
import { request } from '../client';
import { paper, gold } from '../card-motion';
import { ShopScreen, ProfileBadge, ShopAvatar, CardBack } from '../shop';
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
        <Highlights circleId={selected} playerId={feed.profile.id} request={send} />
      )}
    </>
  );
}

export function Awards({ token, feed }: Props) {
  const [selection, select] = useState({ scope: '' });
  const { scope } = selection;
  const [result, setResult] = useState<{
    profile: ProfileRewards;
    shop: ShopView;
    board: SeasonRankings;
  }>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let active = true;
    setResult(undefined);
    setFailed(false);
    async function load() {
      const profile = await request<ProfileRewards>('rewards', token);
      if (!active) return;
      const [shop, board] = await Promise.all([
        request<ShopView>('shop', token),
        request<SeasonRankings>(
          selection.scope ? `rewards/rankings/${selection.scope}` : 'rewards/rankings',
          token,
        ),
      ]);
      if (active) setResult({ profile, shop, board });
    }
    load().catch(() => {
      if (active) setFailed(true);
    });
    return () => {
      active = false;
    };
  }, [token, selection]);
  const badge = result?.shop.badges.find((b) => b.id === result.shop.equipped);
  return (
    <>
      <Text style={[s.h2, { color: paper }]}>{feed.profile.name} · Rewards</Text>
      {failed ? (
        <Text accessibilityRole="alert" style={s.light}>
          Could not load rewards. Try refreshing or choose a different group.
        </Text>
      ) : !result ? (
        <Text style={s.light}>Checking earned rewards…</Text>
      ) : (
        <>
          <View style={[s.seat, { backgroundColor: paper }]}>
            {(result.shop.avatar || result.shop.cardBack) && (
              <View style={{ flexDirection: 'row', justifyContent: 'center', gap: 12 }}>
                <ShopAvatar id={result.shop.avatar} />
                <CardBack id={result.shop.cardBack} />
              </View>
            )}
            {badge && <ProfileBadge badge={badge} />}
            <Text style={s.label}>{result.shop.balance} Laugh Coins</Text>
          </View>
          <ProfileAwards rewards={result.profile} />
        </>
      )}
      <Button title="Refresh rewards" disabled={!result && !failed} act={() => select({ scope })} />
      <Text style={[s.kicker, { color: gold }]}>MONTHLY STANDINGS</Text>
      <Button
        color={!scope ? gold : paper}
        title="Anonymous top 20"
        act={() => select({ scope: '' })}
      />
      {feed.games.map((g) => (
        <Button
          key={g.circleId}
          color={scope === g.circleId ? gold : paper}
          title={g.title}
          act={() => select({ scope: g.circleId })}
        />
      ))}
      {result && (
        <View style={[s.seat, { backgroundColor: paper }]}>
          <Text style={s.label}>{result.board.season}</Text>
          {!result.board.entries.length && <Text style={s.body}>No scores this month yet.</Text>}
          {result.board.entries.map((e, i) => (
            <Text key={[i, e.rank, e.score].join('/')} style={s.body}>
              #{e.rank} · {e.mine ? 'You' : (e.name ?? 'Player')} · {e.score} points
            </Text>
          ))}
        </View>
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
