import { CommunityRules } from '../safety/CommunityRules';
import { actionTarget } from '../action-target';
import type { HomeFeed } from '@fimb/contracts';
import { GameConnections } from '../game-services/GameConnections';
import { Connections, linked } from '../identity';
import { useDismissOnBack } from '../feedback/back';
import { ShareInvite } from './Invites';
import { InlineAction } from './InlineAction';
import { SymbolIcon } from '../home/system';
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

function Disclosure({ expanded, light = false }: { expanded: boolean; light?: boolean }) {
  return (
    <View
      aria-hidden
      style={[styles.arrow, light && { borderColor: mint }, expanded && styles.open]}
    />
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
        accessibilityHint={
          linked(session) ? 'Name, sign-in & security' : 'Name, recovery & security'
        }
        aria-expanded={account}
        disabled={session.busy}
        onPress={() => toggle('account')}
        style={({ pressed }) => [styles.account, pressed && styles.pressed]}
      >
        <Lock />
        <Text style={[styles.heading, { flexShrink: 1 }]}>Account &amp; privacy</Text>
        <Disclosure expanded={account} light />
      </Pressable>
      {account && (
        <Account
          key={feed.profile.name}
          session={session}
          name={feed.profile.name}
          supportRef={feed.supportRef}
          token={token}
          remove={remove}
        />
      )}
      <View style={styles.section}>
        <Text accessibilityRole="header" style={[s.kicker, { color: gold }]}>
          GROUPS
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
                aria-expanded={active}
                disabled={session.busy}
                onPress={() => toggle(action)}
                style={({ pressed }) => [
                  styles.action,
                  active && styles.active,
                  pressed && styles.pressed,
                ]}
              >
                <SymbolIcon
                  name={create ? 'plus' : 'arrow.turn.down.right'}
                  color={active ? ink : mint}
                  size={17}
                >
                  <Text aria-hidden style={[styles.actionLabel, active && { color: ink }]}>
                    {create ? '+' : '↳'}
                  </Text>
                </SymbolIcon>
                <Text style={[styles.actionLabel, active && { color: ink }]}>
                  {create ? 'New' : 'Join'}
                </Text>
              </Pressable>
            );
          })}
        </View>
      </View>
      {selected === 'join' && <View style={styles.form}>{join}</View>}
      {selected === 'create' && (
        <View style={styles.form}>
          <TextInput
            style={s.field}
            value={title}
            onChangeText={setTitle}
            placeholder="Group name"
            placeholderTextColor="#54636c"
            accessibilityLabel="Group name"
            returnKeyType="done"
            autoCapitalize="words"
            maxLength={48}
            editable={!session.busy}
          />
          <CommunityRules busy={session.busy}>
            {(agreed) => (
              <Button
                title="Create private group"
                color={gold}
                disabled={session.busy || !agreed || !title.trim()}
                act={() => session.edit('groups', { title: title.trim() }, 'POST', back)}
              />
            )}
          </CommunityRules>
        </View>
      )}
      {feed.games.map(({ circleId, title, inbox, mode }) => {
        const expanded = selected === circleId;
        const size = inbox.seats.length;
        const owner = !!inbox.seats[0]?.mine;
        return (
          <View key={circleId} style={expanded ? styles.group : styles.collapsed}>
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
                <Text style={[styles.heading, expanded && { color: ink }]}>{title}</Text>
                <Text style={expanded ? styles.meta : styles.summary}>
                  {size === 1 ? '1 player' : `${size} players`} · ★ {inbox.stars}
                  {owner ? ' · Host' : ''}
                </Text>
              </View>
              <Disclosure expanded={expanded} light={!expanded} />
            </Pressable>
            {expanded && (
              <View style={styles.details}>
                <Button title="Open group →" act={() => openGame(circleId)} />
                <GroupEditor
                  session={session}
                  id={circleId}
                  owner={owner}
                  invite={inbox.invite}
                  back={back}
                  showCode
                  safety={mode === 'friends' ? () => safety(circleId) : undefined}
                />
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
  supportRef,
  token,
  remove,
}: Pick<Details, 'session' | 'token' | 'remove'> & { name: string; supportRef?: string }) {
  const [nickname, setNickname] = useState(name);
  return (
    <>
      <View style={styles.form}>
        <Text style={styles.summary}>Your new nickname only appears in new groups.</Text>
        <TextInput
          style={s.field}
          value={nickname}
          returnKeyType="done"
          onChangeText={setNickname}
          accessibilityLabel="Profile name"
          maxLength={20}
          editable={!session.busy}
        />
        {nickname.trim() !== name && (
          <CommunityRules busy={session.busy}>
            {(agreed) => (
              <Button
                title="Save profile name"
                disabled={session.busy || !agreed || !nickname.trim()}
                act={() => session.edit('profile', { name: nickname.trim() }, 'PATCH')}
              />
            )}
          </CommunityRules>
        )}
      </View>
      <Connections key={token} session={session} />
      {!session.demo && linked(session) && <GameConnections token={token} busy={session.busy} />}
      {!session.demo && !linked(session) && <Recovery session={session} token={token} />}
      {supportRef && (
        <View style={styles.form}>
          <Text style={styles.summary}>Support reference</Text>
          <Text selectable style={styles.heading}>
            {supportRef}
          </Text>
          <Text style={styles.summary}>
            Share this with support to find your profile. Keep sign-in and recovery codes private.
          </Text>
        </View>
      )}
      <View style={styles.section}>
        <PrivacyLink compact />
        <InlineAction
          title="Delete account"
          icon="trash"
          disabled={session.busy}
          tone="coral"
          act={remove}
        />
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  account: {
    ...actionTarget,
    flexDirection: 'row',
    gap: 6,
    alignItems: 'center',
    minHeight: 54,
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
  arrow: {
    width: 10,
    height: 10,
    marginRight: 5,
    borderColor: '#54636c',
    borderTopWidth: 2,
    borderRightWidth: 2,
    transform: [{ rotate: '45deg' }],
  },
  open: { transform: [{ rotate: '135deg' }] },
  section: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    flexWrap: 'wrap',
    columnGap: 8,
  },
  actions: { flexDirection: 'row', flexWrap: 'wrap', maxWidth: '100%', columnGap: 6 },
  action: {
    flexDirection: 'row',
    gap: 4,
    maxWidth: '100%',
    borderRadius: 11,
    minHeight: 48,
    alignItems: 'center',
    justifyContent: 'center',
    padding: 6,
  },
  actionLabel: { flexShrink: 1, fontSize: 16, fontWeight: '700', color: mint, textAlign: 'center' },
  active: { backgroundColor: mint },
  form: { padding: 12, borderRadius: 16, backgroundColor: '#243e50', gap: 10 },
  collapsed: { borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: '#374f60' },
  group: { borderRadius: 16, backgroundColor: paper },
  row: { padding: 8, flexDirection: 'row', alignItems: 'center', gap: 12, minHeight: 62 },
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
});

export function Recovery({ session, token }: Pick<Controls, 'session'> & { token: string }) {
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
        Keep this one-time code private. Making a new one replaces any old code, and using it signs
        out this device.
      </Text>
      {code ? (
        <View style={[s.seat, { backgroundColor: paper }]}>
          <Text selectable style={s.body}>
            {code}
          </Text>
          <InlineAction title="Hide code" icon="eye.slash" act={() => setCode('')} />
        </View>
      ) : (
        <InlineAction
          disabled={saving || session.busy}
          title="Create recovery code"
          icon="key"
          tone="light"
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
  showCode,
  safety,
}: Controls & {
  id: string;
  owner: boolean;
  invite: string;
  showCode?: boolean;
  safety?: () => void;
}) {
  const [confirm, setConfirm] = useState(false);
  const path = `groups/${encodeURIComponent(id)}`;
  return (
    <>
      {owner &&
        !confirm &&
        (invite ? (
          <>
            <ShareInvite key={invite} code={invite} busy={session.busy} showCode={showCode} />
            <Text style={styles.meta}>
              Replacing or revoking cancels this invite for anyone who hasn’t joined yet.
            </Text>
            <View style={styles.actions}>
              <InlineAction
                title="Replace"
                label="Replace invite"
                icon="arrow.triangle.2.circlepath"
                disabled={session.busy}
                act={() => session.edit(`${path}/invite`)}
              />
              <InlineAction
                title="Revoke"
                label="Revoke invite"
                tone="danger"
                disabled={session.busy}
                act={() => session.edit(`${path}/invite`, undefined, 'DELETE')}
              />
            </View>
          </>
        ) : (
          <>
            <Text style={styles.meta}>Invite links last 7 days.</Text>
            <Button
              title="Create invite"
              color={gold}
              disabled={session.busy}
              act={() => session.edit(`${path}/invite`)}
            />
          </>
        ))}
      {confirm ? (
        <>
          <Text style={s.body}>
            Leaving removes you from the group and clears your score here. Any cards you already
            sent stay anonymous until the judge picks a winner.
          </Text>
          <View style={styles.actions}>
            <Button
              title="Confirm leave"
              disabled={session.busy}
              color={gold}
              act={() => session.edit(path, undefined, 'DELETE', back)}
            />
            <InlineAction
              title="Stay in group"
              act={() => setConfirm(false)}
              disabled={session.busy}
            />
          </View>
        </>
      ) : (
        <View style={styles.actions}>
          {safety && (
            <InlineAction title="Group safety" icon="shield" disabled={session.busy} act={safety} />
          )}
          <InlineAction
            title="Leave group"
            disabled={session.busy}
            tone="danger"
            act={() => setConfirm(true)}
          />
        </View>
      )}
    </>
  );
}
