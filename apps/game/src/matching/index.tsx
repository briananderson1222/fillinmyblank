import type { MatchingCommand, MatchingView, MatchGame } from '@fimb/contracts';
import { useState, type ReactNode } from 'react';
import { StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { BotRoster } from './cast';
import { BotCard } from './Bots';
export { BotSeats } from './Bots';
import { canJudge } from '../home/feed';
import { Button, Tool } from '../home/play';
import { gold, ink, paper } from '../card-motion';

type Props = {
  view: MatchingView;
  busy: boolean;
  send: (action: MatchingCommand) => void;
  refresh: (cursor?: string) => void;
  open: (game: MatchGame) => void;
  feedback?: string;
};
function Action({
  title,
  act,
  disabled,
  primary,
}: {
  title: string;
  act: () => void;
  disabled: boolean;
  primary?: boolean;
}) {
  return primary ? (
    <Button title={title} color={gold} act={act} disabled={disabled} />
  ) : (
    <Tool start label={title} color="#104e55" act={act} disabled={disabled} />
  );
}

function Panel({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={s.panel}>
      <Text accessibilityRole="header" style={s.heading}>
        {title}
      </Text>
      {children}
    </View>
  );
}

// Unmount the switch while enrolled so each new ticket starts people-only.
function QuickOptIn({ indexed, busy, send }: { indexed: boolean } & Pick<Props, 'busy' | 'send'>) {
  const [botFill, setBotFill] = useState(false);
  return (
    <>
      <Text style={s.body}>
        Join for 7 days with a temporary name at each table. No invites or chat. Leave, block or
        report anytime. If a ballot waits 15 minutes, another player can judge.
      </Text>
      <Text style={s.body}>
        Judge one blank and answer up to {indexed ? '3' : '10'} others at a time.
      </Text>
      <Text style={s.body}>
        Let bots fill empty seats? You might play only bots. Bot rounds are unranked.
      </Text>
      <Switch
        accessibilityLabel="Allow bot fill"
        value={botFill}
        onValueChange={setBotFill}
        disabled={busy}
      />
      <Action
        title={botFill ? 'Join (bots OK)' : 'Join (humans only)'}
        act={() => send({ kind: 'optIn', botFill })}
        disabled={busy}
        primary
      />
    </>
  );
}

export function MatchingLobby({ view, busy, send, refresh, open, feedback }: Props) {
  const [code, setCode] = useState('');
  const [showRivals, setRivals] = useState(false);
  const priority = (game: MatchGame) =>
    game.inbox.seats.some(canJudge)
      ? 0
      : game.inbox.seats.some((s) => s.turn.kind === 'answer')
        ? 1
        : game.waiting
          ? 3
          : 2;
  const { quick, party, queue, solo } = view;
  const botGame = view.games.find((g) => g.solo);
  const paused = view.access === 'members' && queue === 'paused';
  return (
    <View style={s.stack}>
      {(busy || feedback) && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {busy ? 'Updating games…' : feedback}
        </Text>
      )}
      {view.games
        .filter((game) => !game.solo)
        .sort((a, b) => priority(a) - priority(b))
        .map((game) => {
          const seat = game.inbox.seats[0];
          const title =
            game.relief === 'covering'
              ? 'Stand-in judge'
              : game.mode === 'party'
                ? 'Private party'
                : seat.mine
                  ? 'Your blank'
                  : `${seat.owner}’s blank`;
          const waiting =
            game.waiting ||
            (seat.turn.kind === 'collect' && !seat.turn.canJudge) ||
            seat.turn.kind === 'sent';
          return (
            <Panel key={game.circleId} title={title}>
              <Text style={s.body}>
                {game.people} {game.people === 1 ? 'person' : 'people'}
                {game.bots.length ? ` + ${game.bots.join(', ')}` : ''}
              </Text>
              <BotRoster names={game.bots} />
              {game.relief === 'waiting' && (
                <Text style={s.body}>A stand-in is judging this blank.</Text>
              )}
              {game.waiting ? (
                <Text style={s.body}>Looking for players! We’ll hold your blank for 24 hours.</Text>
              ) : game.mode === 'quick' && seat.prompt ? (
                <Text style={s.body}>{seat.prompt}</Text>
              ) : null}
              <Action
                title={
                  game.mode === 'party'
                    ? 'Open party'
                    : seat.turn.kind === 'judge' ||
                        (seat.turn.kind === 'collect' && seat.turn.canJudge)
                      ? 'Choose a winner'
                      : seat.turn.kind === 'answer'
                        ? 'Play a card'
                        : seat.turn.kind === 'choose'
                          ? 'Pick a blank'
                          : 'View game'
                }
                act={() => open(game)}
                disabled={
                  busy ||
                  (game.mode === 'quick' && seat.turn.kind === 'choose' && queue !== 'available')
                }
                primary={!waiting}
              />
            </Panel>
          );
        })}
      {view.nextCursor && (
        <Action title="More games" act={() => refresh(view.nextCursor)} disabled={busy} />
      )}
      {view.access !== 'bots' && (
        <>
          <Panel title="Quick play">
            {queue !== 'available' && (
              <Text style={s.body}>
                {queue === 'paused'
                  ? 'Matching is paused. You can finish existing games.'
                  : 'Quick play is closed.'}
              </Text>
            )}
            {quick ? (
              <>
                <Text style={s.body}>
                  {quick.botFill ? 'Bot fill is on.' : 'People only.'} Opted in until{' '}
                  {new Date(quick.expiresAt).toLocaleString()}.
                </Text>
                {quick.latest && (
                  <View style={{ flexDirection: 'row', alignItems: 'center', gap: 6 }}>
                    {quick.botFill && <BotRoster names={[quick.latest.winner]} />}
                    <Text style={[s.body, { flexShrink: 1 }]}>
                      {quick.latest.winner} won!{' '}
                      {quick.latest.prompt.replace('____', quick.latest.card)}
                    </Text>
                  </View>
                )}
                {!!quick.rivals?.length && (
                  <>
                    <Tool
                      start
                      color="#104e55"
                      label="Last table"
                      expanded={showRivals}
                      disabled={busy}
                      act={() => setRivals(!showRivals)}
                    />
                    {showRivals && (
                      <>
                        <Text style={s.body}>
                          Wins at shared tables. Favorite someone privately. If they pick you too,
                          we’ll try to seat you together. Picks reset when you stop playing
                          together.
                        </Text>
                        {quick.rivals.map((r) => (
                          <View key={r.member} style={s.join}>
                            <Text style={s.label}>
                              You {r.wins} · {r.name} {r.losses}
                            </Text>
                            <Tool
                              color="#104e55"
                              start
                              label={(r.favorite ? 'Unfavorite ' : 'Favorite ') + r.name}
                              caption={r.favorite ? '★ Favorite' : '☆ Favorite'}
                              disabled={busy}
                              act={() =>
                                send({ kind: 'favorite', member: r.member, value: !r.favorite })
                              }
                            />
                          </View>
                        ))}
                      </>
                    )}
                  </>
                )}
                <Text style={s.body}>Leaving cancels your quick play rounds.</Text>
                <Action
                  title="Leave quick play"
                  act={() => send({ kind: 'leave', circleId: quick.circleId })}
                  disabled={busy}
                />
              </>
            ) : queue === 'available' ? (
              <QuickOptIn indexed={view.access === 'members'} busy={busy} send={send} />
            ) : null}
          </Panel>
        </>
      )}
      {solo && (
        <BotCard
          solo={solo}
          busy={busy}
          start={(botCount) => send({ kind: 'startBots', botCount })}
          resume={() => (botGame ? open(botGame) : refresh(solo.circleId))}
        />
      )}
      {view.access !== 'bots' && (
        <>
          <Panel title="Private party">
            {party ? (
              <>
                {party.code && (
                  <Text selectable style={s.label}>
                    Party code {party.code}
                  </Text>
                )}
                <Text style={s.body}>Ends {new Date(party.expiresAt).toLocaleString()}.</Text>
                <Action
                  title={party.code ? 'End party for everyone' : 'Leave party'}
                  act={() => send({ kind: 'leave', circleId: party.circleId })}
                  disabled={busy}
                />
              </>
            ) : paused ? (
              <Text style={s.body}>New parties are paused.</Text>
            ) : (
              <>
                <Text style={s.body}>
                  Host a 24-hour party for up to 8 people. Keep your code private.
                </Text>
                <Action
                  title="Create party"
                  act={() => send({ kind: 'createParty' })}
                  disabled={busy}
                />
                <View style={s.join}>
                  <TextInput
                    accessibilityLabel="Party code"
                    autoCapitalize="characters"
                    autoCorrect={false}
                    maxLength={12}
                    placeholder="12-character code"
                    style={s.input}
                    value={code}
                    editable={!busy}
                    onChangeText={setCode}
                  />
                  <Action
                    title="Join party"
                    disabled={busy || !/^[a-f0-9]{12}$/i.test(code.trim())}
                    act={() => {
                      send({ kind: 'joinParty', code: code.trim() });
                      setCode('');
                    }}
                  />
                </View>
              </>
            )}
          </Panel>
          {!!view.blocked?.length && (
            <Panel title="Blocked players">
              <Text style={s.body}>
                We hide blocked players’ names and show a short code instead. Unblocking won’t bring
                back old games.
              </Text>
              {view.blocked.map((block) => (
                <Action
                  key={block}
                  title={`Unblock ${block.slice(-6)}`}
                  disabled={busy}
                  act={() => send({ kind: 'unblock', block })}
                />
              ))}
              {view.moreBlocks && (
                <Action
                  title="More blocked players"
                  disabled={busy}
                  act={() => send({ kind: 'moreBlocks', after: view.blocked?.at(-1) ?? '' })}
                />
              )}
            </Panel>
          )}
        </>
      )}
      <Action title="Refresh games" act={() => refresh()} disabled={busy} />
    </View>
  );
}

// Keep the roster separate from ballots. No action ever references an answer.
export function MatchSafety({
  game,
  send,
  busy,
  shared,
}: { game: MatchGame; shared?: boolean } & Pick<Props, 'send' | 'busy'>) {
  const [selected, setSelected] = useState<string>();
  const target = game.others.find((x) => x.member === selected);
  if (!game.others.length) return null;
  return (
    <Panel title="Player safety">
      <Text style={s.body}>Choose a player to report or block.</Text>
      {game.others.map((x) => (
        <Action key={x.member} title={x.name} disabled={busy} act={() => setSelected(x.member)} />
      ))}
      {target && (
        <>
          <Text style={s.body}>
            Blocking {target.name} ends shared rounds and may remove you from this party.{' '}
            {shared
              ? 'It also ends friendships. You’ll leave shared groups and lose those scores. In groups you host, they’re removed and current invites stop working. '
              : ''}
            Reports stay private and don’t automatically block anyone.
          </Text>
          <Action
            title={`Block ${target.name}`}
            disabled={busy}
            act={() => send({ kind: 'block', circleId: game.circleId, member: target.member })}
          />
          {(['harassment', 'cheating', 'unsafe'] as const).map((reason) => (
            <Action
              key={reason}
              title={
                {
                  harassment: 'Report harassment',
                  cheating: 'Report cheating',
                  unsafe: 'Report unsafe behavior',
                }[reason]
              }
              disabled={busy}
              act={() => {
                send({ kind: 'report', circleId: game.circleId, member: target.member, reason });
                setSelected(undefined);
              }}
            />
          ))}
          <Action title="Cancel" disabled={busy} act={() => setSelected(undefined)} />
        </>
      )}
    </Panel>
  );
}
const s = StyleSheet.create({
  stack: { gap: 14 },
  panel: {
    gap: 10,
    padding: 14,
    backgroundColor: paper,
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 16,
  },
  heading: { fontSize: 21, fontFamily: 'Slab', color: ink },
  body: { fontSize: 16, color: ink },
  label: { fontSize: 16, fontWeight: '800', color: ink },
  join: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  input: {
    flexGrow: 1,
    flexBasis: 150,
    maxWidth: '100%',
    minHeight: 48,
    padding: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: ink,
    color: ink,
    fontSize: 16,
  },
});
