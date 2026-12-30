import type { MatchingCommand, MatchingView, MatchGame } from '@fimb/contracts';
import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Switch, Text, TextInput, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';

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
  return (
    <Pressable
      accessibilityRole="button"
      disabled={disabled}
      onPress={act}
      style={({ pressed }) => [
        s.action,
        { backgroundColor: primary ? gold : mint, opacity: disabled ? 0.5 : pressed ? 0.8 : 1 },
      ]}
    >
      <Text style={s.label}>{title}</Text>
    </Pressable>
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

export function MatchingLobby({ view, busy, send, refresh, open, feedback }: Props) {
  const [code, setCode] = useState('');
  const [botFill, setBotFill] = useState(false);
  const { quick, party, queue } = view;
  return (
    <View style={s.stack}>
      <Text accessibilityLiveRegion="polite" style={s.body}>
        {busy ? 'Updating games…' : (feedback ?? 'Invite-only playtest')}
      </Text>
      <Action title="Refresh games" act={() => refresh()} disabled={busy} />
      {view.games.map((game) => {
        const seat = game.inbox.seats[0];
        const title =
          game.mode === 'party'
            ? 'Private party'
            : seat.mine
              ? 'Your blank'
              : `${seat.owner}’s blank`;
        const waiting = game.waiting || seat.turn.kind === 'collect' || seat.turn.kind === 'sent';
        return (
          <Panel key={game.circleId} title={title}>
            <Text style={s.body}>
              {game.people} {game.people === 1 ? 'person' : 'people'}
              {game.bots.length ? ` + ${game.bots.join(', ')}` : ''}
            </Text>
            {game.waiting ? (
              <Text style={s.body}>Waiting for a match. Your blank is saved for 24 hours.</Text>
            ) : game.mode === 'quick' && seat.prompt ? (
              <Text style={s.body}>{seat.prompt}</Text>
            ) : null}
            <Action
              title={
                game.mode === 'party'
                  ? 'Open party'
                  : seat.turn.kind === 'judge'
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
              {quick.botFill ? 'Bot fill is on.' : 'People only.'} Matched through{' '}
              {new Date(quick.expiresAt).toLocaleString()}.
            </Text>
            {quick.latest && (
              <Text style={s.body}>
                {quick.latest.winner} won! {quick.latest.prompt.replace('____', quick.latest.card)}
              </Text>
            )}
            <Text style={s.body}>Leaving cancels your quick play rounds.</Text>
            <Action
              title="Leave quick play"
              act={() => send({ kind: 'leave', circleId: quick.circleId })}
              disabled={busy}
            />
          </>
        ) : queue === 'available' ? (
          <>
            <Text style={s.body}>
              Judge one blank and answer up to ten at once. We’ll keep filling open spots for seven
              days. Leave any time.
            </Text>
            <Text style={s.body}>
              Allow computer replies if needed? Pip likes odd characters. Dot likes food and
              everyday disasters.
            </Text>
            <Switch
              accessibilityLabel="Allow bot fill"
              value={botFill}
              onValueChange={setBotFill}
              disabled={busy}
            />
            <Action
              title={botFill ? 'Join with bot fill' : 'Join people only'}
              act={() => send({ kind: 'optIn', botFill })}
              disabled={busy}
              primary
            />
          </>
        ) : null}
      </Panel>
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
        ) : (
          <>
            <Text style={s.body}>Invite up to seven other testers for 24 hours. People only.</Text>
            <Action
              title="Create party"
              act={() => send({ kind: 'createParty' })}
              disabled={busy}
            />
            <TextInput
              accessibilityLabel="Party code"
              autoCapitalize="characters"
              autoCorrect={false}
              placeholder="12-character party code"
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
          </>
        )}
      </Panel>
    </View>
  );
}

// Keep the roster separate from ballots. No action ever references an answer.
export function MatchSafety({
  game,
  send,
  busy,
}: { game: MatchGame } & Pick<Props, 'send' | 'busy'>) {
  const [selected, setSelected] = useState<string>();
  const target = game.others.find((x) => x.member === selected);
  if (!game.others.length) return null;
  return (
    <Panel title="Player safety">
      {game.others.map((x) => (
        <Action key={x.member} title={x.name} disabled={busy} act={() => setSelected(x.member)} />
      ))}
      {target && (
        <>
          <Text style={s.body}>
            Blocking {target.name} ends shared rounds and may remove you from this party. Reports
            are saved for review.
          </Text>
          <Action
            title={`Block ${target.name}`}
            disabled={busy}
            act={() => send({ kind: 'block', circleId: game.circleId, member: target.member })}
          />
          {(['harassment', 'cheating', 'unsafe'] as const).map((reason) => (
            <Action
              key={reason}
              title={`Report ${reason} behavior`}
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
  heading: { fontSize: 22, fontWeight: '900', color: ink },
  body: { fontSize: 16, color: ink },
  label: { fontSize: 16, fontWeight: '800', color: ink },
  action: {
    minHeight: 48,
    padding: 12,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 12,
  },
  input: {
    minHeight: 48,
    padding: 10,
    borderRadius: 10,
    borderWidth: 2,
    borderColor: ink,
    color: ink,
    fontSize: 16,
  },
});
