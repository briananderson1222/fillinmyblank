import { useState } from 'react';
import { Text, View } from 'react-native';
import type { ContactReport, GroupSafety, HomeGame } from '@fimb/contracts';
import { gold, paper } from '../card-motion';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';

const reasons: Record<ContactReport['reason'], string> = {
  name: 'Offensive name',
  harassment: 'Harassment',
  spam: 'Spam',
  unsafe: 'Other safety concern',
};

export function ReportOptions({
  busy,
  send,
  cancel,
}: {
  busy: boolean;
  send: (reason: ContactReport['reason']) => void;
  cancel: () => void;
}) {
  return (
    <>
      <Text style={s.body}>
        Choose a reason to send a private report. A reviewer can see the reported name. Reporting
        doesn’t block the player.
      </Text>
      {(Object.keys(reasons) as ContactReport['reason'][]).map((reason) => (
        <Button key={reason} disabled={busy} title={reasons[reason]} act={() => send(reason)} />
      ))}
      <Button disabled={busy} title="Cancel" color={paper} act={cancel} />
    </>
  );
}

export function ConfirmBlock({
  busy,
  confirm,
  cancel,
}: {
  busy: boolean;
  confirm: () => void;
  cancel: () => void;
}) {
  return (
    <>
      <Text style={s.body}>
        Blocking ends the friendship. You’ll leave shared groups and lose those scores. In groups
        you own, they’ll be removed and the invite will stop working. Unblocking won’t restore
        seats.
      </Text>
      <Button disabled={busy} title="Confirm block" color={gold} act={confirm} />
      <Button disabled={busy} title="Cancel" color={paper} act={cancel} />
    </>
  );
}

export function GroupControls({
  game,
  session,
  back,
}: {
  game: HomeGame;
  session: ReturnType<typeof useSession>;
  back: () => void;
}) {
  const [selected, setSelected] = useState<string>();
  const [step, setStep] = useState<'report' | 'remove' | 'block' | 'title'>();
  const [sent, setSent] = useState(false);
  const { busy } = session;
  const { seats } = game.inbox;
  const seat = seats.find((s) => s.id === selected && !s.mine);
  function cancel() {
    setStep(undefined);
    setSelected(undefined);
    setSent(false);
  }
  function submit(body: GroupSafety) {
    void session.edit(`groups/${game.circleId}/safety`, body, 'POST', () => {
      if (body.action === 'remove' || body.action === 'block') back();
      else {
        setStep(undefined);
        setSent(true);
      }
    });
  }
  return (
    <View style={[s.seat, { backgroundColor: paper }]}>
      <Text style={s.kicker}>GROUP SAFETY</Text>
      <Text accessibilityRole="header" style={s.h2}>
        {game.title}
      </Text>
      {sent && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          Report sent for private review.
        </Text>
      )}
      {step === 'title' ? (
        <>
          <Text style={s.body}>Send this group title for private review?</Text>
          <Button
            disabled={busy}
            title="Send title report"
            act={() => submit({ action: 'reportTitle' })}
          />
          <Button disabled={busy} title="Cancel" color={paper} act={cancel} />
        </>
      ) : selected && !seat ? (
        <>
          <Text style={s.body}>That round has changed. Select a player again.</Text>
          <Button title="Show players" act={cancel} />
        </>
      ) : seat ? (
        <>
          <Text style={s.h2}>{seat.owner}</Text>
          {step === 'report' ? (
            <ReportOptions
              busy={busy}
              cancel={cancel}
              send={(reason) => submit({ action: 'report', seat: seat.id, reason })}
            />
          ) : step === 'block' ? (
            <ConfirmBlock
              busy={busy}
              cancel={cancel}
              confirm={() => submit({ action: 'block', seat: seat.id })}
            />
          ) : step === 'remove' ? (
            <>
              <Text style={s.body}>
                Remove this player and their score? This cancels the invite and prevents this
                account from rejoining, even with a new code. Submitted cards stay anonymous.
              </Text>
              <Button
                disabled={busy}
                title="Confirm removal"
                color={gold}
                act={() => submit({ action: 'remove', seat: seat.id })}
              />
              <Button disabled={busy} title="Cancel" color={paper} act={cancel} />
            </>
          ) : (
            <>
              {!sent && <Button title="Report player" act={() => setStep('report')} />}
              <Button title="Block player" act={() => setStep('block')} />
              {seats[0]?.mine && (
                <Button title="Remove from group" color={gold} act={() => setStep('remove')} />
              )}
              <Button title="Show players" color={paper} act={cancel} />
            </>
          )}
        </>
      ) : (
        <>
          <Text style={s.body}>
            {seats.length === 1
              ? 'You’re the only player in this group.'
              : 'Choose a player to report or block. Only the owner can remove someone.'}
          </Text>
          {seats
            .filter((s) => !s.mine)
            .map((s) => (
              <Button
                key={s.id}
                title={s.owner}
                act={() => {
                  setSent(false);
                  setSelected(s.id);
                }}
              />
            ))}
          {game.canReportTitle && !sent && (
            <Button title="Report group title" color={paper} act={() => setStep('title')} />
          )}
        </>
      )}
    </View>
  );
}
