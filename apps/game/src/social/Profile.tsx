import { Connections, linked } from '../identity';
import { ShareInvite } from './Invites';
import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import { gold, paper } from '../card-motion';
import { request } from '../client';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';

type Controls = { session: ReturnType<typeof useSession>; back: () => void };
export function ProfileEditor({
  session,
  name,
  token,
  back,
}: Controls & { name: string; token: string }) {
  const [title, setTitle] = useState('');
  const [nickname, setNickname] = useState(name);
  return (
    <>
      <TextInput
        style={s.field}
        value={title}
        onChangeText={setTitle}
        placeholder="Group name"
        accessibilityLabel="Group name"
        maxLength={48}
      />
      <Button
        title="Create private group"
        color={gold}
        disabled={session.busy || !title.trim()}
        act={() => session.edit('groups', { title: title.trim() }, 'POST', back)}
      />
      <Text style={s.light}>
        Your profile name applies to new groups. Existing game names stay the same.
      </Text>
      <TextInput
        style={s.field}
        value={nickname}
        onChangeText={setNickname}
        accessibilityLabel="Profile name"
        maxLength={20}
      />
      <Button
        title="Save profile name"
        color={paper}
        disabled={session.busy || !nickname.trim() || name === nickname.trim()}
        act={() => session.edit('profile', { name: nickname.trim() }, 'PATCH')}
      />
      <Connections key={linked(session) ?? 'guest'} session={session} />
      {!linked(session) && <Recovery session={session} token={token} />}
    </>
  );
}

function Recovery({ session, token }: Pick<Controls, 'session'> & { token: string }) {
  const [code, setCode] = useState('');
  const [saving, setSaving] = useState(false);
  const [error, setError] = useState('');
  async function issue() {
    setSaving(true);
    setCode('');
    setError('');
    try {
      setCode((await request<{ code: string }>('profile/recovery', token, {}, 'POST')).code);
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Please retry.');
    } finally {
      setSaving(false);
    }
  }
  return (
    <>
      <Text style={s.light}>
        Keep this code private. Creating one replaces any earlier code. Using it once signs this
        session out.
      </Text>
      {code ? (
        <View style={[s.seat, { backgroundColor: paper }]}>
          <Text selectable style={s.body}>
            {code}
          </Text>
          <Button title="Hide code" act={() => setCode('')} />
        </View>
      ) : (
        <Button
          disabled={saving || session.busy}
          title="Create recovery code"
          color={paper}
          act={issue}
        />
      )}
      {error && (
        <Text style={s.light} accessibilityRole="alert">
          {error}
        </Text>
      )}
    </>
  );
}

export function GroupEditor({
  session,
  id,
  owner,
  invite,
  back,
}: Controls & { id: string; owner: boolean; invite: string }) {
  const [confirm, setConfirm] = useState(false);
  const path = `groups/${encodeURIComponent(id)}`;
  return (
    <>
      {owner && (
        <>
          <Text style={s.body}>A new invite lasts seven days and cancels the previous code.</Text>
          <Button
            title={invite ? 'Replace invite' : 'Create invite'}
            color={gold}
            disabled={session.busy}
            act={() => session.edit(`${path}/invite`)}
          />
          {!!invite && <ShareInvite key={invite} code={invite} busy={session.busy} />}
          {!!invite && (
            <Button
              title="Revoke invite"
              color={paper}
              disabled={session.busy}
              act={() => session.edit(`${path}/invite`, undefined, 'DELETE')}
            />
          )}
        </>
      )}
      {confirm ? (
        <>
          <Text style={s.body}>
            Leaving removes your seat and group score. Submitted cards stay anonymous until the
            verdict.
          </Text>
          <Button
            title="Confirm leave"
            disabled={session.busy}
            color={gold}
            act={() => session.edit(path, undefined, 'DELETE', back)}
          />
          <Button title="Stay in group" act={() => setConfirm(false)} />
        </>
      ) : (
        <Button title="Leave group" color={paper} act={() => setConfirm(true)} />
      )}
    </>
  );
}
