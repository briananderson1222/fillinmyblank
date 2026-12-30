import type { HomeFeed } from '@fimb/contracts';
import { Connections, linked } from '../identity';
import { useDismissOnBack } from '../feedback/back';
import { ShareInvite } from './Invites';
import { PrivacyLink } from './Privacy';
import { useState, type ReactNode } from 'react';
import { Keyboard, Pressable, StyleSheet, Text, TextInput, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { request } from '../client';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';

type Controls = { session: ReturnType<typeof useSession>; back: () => void };
type Details = Controls & {
  feed: HomeFeed;
  token: string;
  join: ReactNode;
  remove: () => void;
  openGame: (id: string) => void;
  safety: (id: string) => void;
};

function Lock() {
  return (
    <View aria-hidden style={styles.lock}>
      <View style={styles.shackle} />
      <View style={styles.bolt}>
        <View style={styles.keyhole} />
      </View>
    </View>
  );
}

export function ProfileEditor({
  session,
  token,
  feed,
  back,
  join,
  remove,
  openGame,
  safety,
}: Details) {
  const [selected, select] = useState<string>();
  const [title, setTitle] = useState('');
  const account = selected === 'account';
  function toggle(key: string) {
    Keyboard.dismiss();
    select(selected === key ? undefined : key);
  }
  useDismissOnBack(!!selected && !session.busy, () => select(undefined));
  return (
    <>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel="Account & privacy"
        accessibilityState={{ expanded: account }}
        disabled={session.busy}
        onPress={() => toggle('account')}
        style={({ pressed }) => [styles.account, pressed && styles.pressed]}
      >
        <Lock />
        <View style={{ flex: 1 }}>
          <Text style={styles.heading}>Account &amp; privacy</Text>
          <Text style={styles.summary}>
            {linked(session) ? 'Name, sign-in & security' : 'Name, recovery & security'}
          </Text>
        </View>
        <Text style={styles.arrow}>{account ? '−' : '+'}</Text>
      </Pressable>
      {account && (
        <Account
          key={feed.profile.name}
          session={session}
          name={feed.profile.name}
          token={token}
          remove={remove}
        />
      )}
      <Text accessibilityRole="header" style={[s.kicker, styles.section]}>
        GROUPS &amp; INVITES
      </Text>
      <View style={styles.actions}>
        {(['create', 'join'] as const).map((action) => {
          const create = action === 'create';
          const active = selected === action;
          const label = create ? 'New group' : 'Join with code';
          return (
            <Pressable
              key={action}
              accessibilityRole="button"
              accessibilityLabel={label}
              accessibilityState={{ expanded: active }}
              disabled={session.busy}
              onPress={() => toggle(action)}
              style={({ pressed }) => [
                styles.action,
                { backgroundColor: active ? gold : create ? mint : paper },
                pressed && styles.pressed,
              ]}
            >
              <Text aria-hidden style={styles.symbol}>
                {active ? '−' : create ? '+' : '↗'}
              </Text>
              <Text style={[s.label, { flexShrink: 1 }]}>{label}</Text>
            </Pressable>
          );
        })}
      </View>
      {selected === 'join' && join}
      {selected === 'create' && (
        <>
          <TextInput
            style={s.field}
            value={title}
            onChangeText={setTitle}
            placeholder="Group name"
            accessibilityLabel="Group name"
            maxLength={48}
            editable={!session.busy}
          />
          <Button
            title="Create private group"
            color={gold}
            disabled={session.busy || !title.trim()}
            act={() => session.edit('groups', { title: title.trim() }, 'POST', back)}
          />
        </>
      )}
      {feed.games.map(({ circleId, title, inbox, mode }) => {
        const expanded = selected === circleId;
        const size = inbox.seats.length;
        const owner = !!inbox.seats[0]?.mine;
        return (
          <View key={circleId} style={styles.group}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={`Manage ${title}`}
              accessibilityHint={`${size} players, ${inbox.stars} stars`}
              accessibilityState={{ expanded }}
              disabled={session.busy}
              onPress={() => toggle(circleId)}
              style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            >
              <View aria-hidden style={styles.cards}>
                <View style={styles.backCard} />
                <View style={styles.frontCard}>
                  <Text allowFontScaling={false} style={s.label}>
                    {size}
                  </Text>
                </View>
              </View>
              <View style={{ flex: 1 }}>
                <Text style={[styles.heading, { color: ink }]}>{title}</Text>
                <Text style={styles.meta}>
                  {size === 1 ? '1 player' : `${size} players`} · ★ {inbox.stars}
                  {owner ? ' · Host' : ''}
                </Text>
              </View>
              <Text style={[styles.arrow, { color: ink }]}>{expanded ? '−' : '+'}</Text>
            </Pressable>
            {expanded && (
              <View style={styles.details}>
                <Button title="Open group →" act={() => openGame(circleId)} />
                {owner && !!inbox.invite && (
                  <Text selectable style={s.body}>
                    Invite code{'\n'}
                    {inbox.invite}
                  </Text>
                )}
                <GroupEditor
                  session={session}
                  id={circleId}
                  owner={owner}
                  invite={inbox.invite}
                  back={back}
                />
                {mode === 'friends' && (
                  <Button title="Group safety" color={paper} act={() => safety(circleId)} />
                )}
              </View>
            )}
          </View>
        );
      })}
    </>
  );
}

function Account({
  session,
  name,
  token,
  remove,
}: Pick<Details, 'session' | 'token' | 'remove'> & { name: string }) {
  const [nickname, setNickname] = useState(name);
  return (
    <>
      <Text style={s.light}>Your name changes for new groups only.</Text>
      <TextInput
        style={s.field}
        value={nickname}
        onChangeText={setNickname}
        accessibilityLabel="Profile name"
        maxLength={20}
        editable={!session.busy}
      />
      <Button
        title="Save profile name"
        color={paper}
        disabled={session.busy || !nickname.trim() || name === nickname.trim()}
        act={() => session.edit('profile', { name: nickname.trim() }, 'PATCH')}
      />
      <Connections key={linked(session) ?? 'guest'} session={session} />
      {!linked(session) && <Recovery session={session} token={token} />}
      <PrivacyLink />
      <Pressable
        accessibilityRole="button"
        disabled={session.busy}
        onPress={remove}
        style={({ pressed }) => [styles.remove, pressed && styles.pressed]}
      >
        <Text style={[s.label, { color: '#ffac97' }]}>Delete account</Text>
      </Pressable>
    </>
  );
}

const styles = StyleSheet.create({
  account: {
    flexDirection: 'row',
    gap: 12,
    alignItems: 'center',
    padding: 14,
    borderRadius: 16,
    backgroundColor: '#243e50',
  },
  pressed: { opacity: 0.75 },
  lock: { width: 32, alignItems: 'center', transform: [{ rotate: '-8deg' }] },
  shackle: {
    width: 19,
    height: 17,
    borderTopLeftRadius: 10,
    borderTopRightRadius: 10,
    borderWidth: 3,
    borderColor: gold,
    marginBottom: -5,
  },
  bolt: {
    width: 28,
    height: 20,
    borderRadius: 6,
    backgroundColor: gold,
    alignItems: 'center',
    justifyContent: 'center',
  },
  keyhole: { width: 6, height: 9, borderRadius: 4, backgroundColor: ink },
  heading: { fontSize: 17, fontWeight: '900', color: paper },
  summary: { color: '#cedfe8', fontSize: 14, marginTop: 3 },
  arrow: { fontSize: 23, color: mint, fontWeight: '900' },
  section: { color: gold, marginTop: 9 },
  actions: { flexDirection: 'row', gap: 8 },
  action: {
    flex: 1,
    flexDirection: 'row',
    gap: 6,
    borderRadius: 14,
    minHeight: 52,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 8,
  },
  symbol: { fontSize: 22, color: ink, fontWeight: '900' },
  group: { borderRadius: 16, backgroundColor: paper },
  row: { padding: 14, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 68 },
  cards: { width: 32, height: 37, alignItems: 'center', justifyContent: 'center' },
  backCard: {
    position: 'absolute',
    width: 26,
    height: 32,
    backgroundColor: gold,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: ink,
    transform: [{ rotate: '-13deg' }, { translateX: -4 }],
  },
  frontCard: {
    width: 27,
    height: 33,
    backgroundColor: mint,
    borderRadius: 6,
    borderWidth: 2,
    borderColor: ink,
    transform: [{ rotate: '9deg' }, { translateX: 3 }],
    alignItems: 'center',
    justifyContent: 'center',
  },
  meta: { color: '#405b68', fontSize: 14, marginTop: 3, fontWeight: '600' },
  details: { padding: 12, paddingTop: 0, gap: 10 },
  remove: { justifyContent: 'center', minHeight: 48 },
});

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
      {owner && !confirm && (
        <>
          {!!invite && <ShareInvite key={invite} code={invite} busy={session.busy} />}
          <Text style={s.body}>
            {invite
              ? 'Replace or revoke to cancel this invite for everyone.'
              : 'New invites last seven days.'}
          </Text>
          <Button
            title={invite ? 'Replace invite' : 'Create invite'}
            color={invite ? paper : gold}
            disabled={session.busy}
            act={() => session.edit(`${path}/invite`)}
          />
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
        <Button
          title="Leave group"
          disabled={session.busy}
          color={paper}
          act={() => setConfirm(true)}
        />
      )}
    </>
  );
}
