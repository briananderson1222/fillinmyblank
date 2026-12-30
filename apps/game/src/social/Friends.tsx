import { ConfirmBlock, ReportOptions } from '../safety';
import type { Contact, Contacts, FriendEdit, Profile } from '@fimb/contracts';
import { useState, useEffect, useCallback } from 'react';
import { Pressable, TextInput, Text, View, StyleSheet } from 'react-native';
import { request } from '../client';
import { ink, mint, paper, gold } from '../card-motion';

const actions: Record<Contact['status'], [string, FriendEdit['action']][]> = {
  incoming: [
    ['Accept', 'accept'],
    ['Decline', 'remove'],
    ['Block', 'block'],
  ],
  outgoing: [
    ['Cancel request', 'remove'],
    ['Block', 'block'],
  ],
  friends: [
    ['Remove friend', 'remove'],
    ['Block', 'block'],
  ],
  blocked: [['Unblock', 'unblock']],
};
const titles = {
  incoming: 'Wants to be friends',
  outgoing: 'Request sent',
  friends: 'Friend',
  blocked: 'Blocked',
};
export function Friends({
  token,
  refresh: refreshHome,
}: {
  token: string;
  refresh: () => Promise<void>;
}) {
  const [confirm, setConfirm] = useState<{ player: string; action: 'report' | 'block' }>();
  const [sent, setSent] = useState(false);
  const [profile, setProfile] = useState<Profile>();
  const [page, setPage] = useState<Contacts>();
  const [id, setId] = useState('');
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const run = useCallback(async (task: () => Promise<void>) => {
    setError('');
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Could not load friends.');
    } finally {
      setBusy(false);
    }
  }, []);
  const read = useCallback(
    async (cursor?: string) => {
      const data = await request<Contacts>(
        cursor ? `friends?cursor=${encodeURIComponent(cursor)}` : 'friends',
        token,
      );
      setPage(data);
    },
    [token],
  );
  const refresh = useCallback(() => {
    return run(async () => {
      setProfile(await request<Profile>('profile', token));
      await read();
    });
  }, [token, run, read]);
  useEffect(() => {
    void refresh();
  }, [refresh]);
  function change(playerId: string, action: FriendEdit['action'], confirmed = false) {
    if (action === 'block' && !confirmed) {
      setConfirm({ player: playerId, action });
      return;
    }
    return run(async () => {
      await request('friends', token, { playerId, action } satisfies FriendEdit);
      setConfirm(undefined);
      if (action === 'block') await refreshHome();
      setId('');
      await read();
    });
  }
  function button(label: string, act: () => void, disabled = false) {
    return (
      <Pressable
        key={label}
        accessibilityRole="button"
        disabled={busy || disabled}
        onPress={act}
        style={({ pressed }) => [
          s.button,
          {
            opacity: busy || disabled ? 0.5 : pressed ? 0.7 : 1,
            backgroundColor: label === 'Block' ? paper : label === 'Accept' ? gold : mint,
          },
        ]}
      >
        <Text style={s.label}>{label}</Text>
      </Pressable>
    );
  }
  return (
    <View style={s.stack}>
      <Text style={s.title}>Friends</Text>
      <Text style={s.text}>
        Share your player ID privately. Friends still need an invitation to join a group.
      </Text>
      {sent && (
        <Text accessibilityLiveRegion="polite" style={s.text}>
          Report sent for private review.
        </Text>
      )}
      {error && (
        <Text accessibilityRole="alert" style={s.text}>
          {error}
        </Text>
      )}
      {confirm ? (
        <>
          <Text style={s.label}>
            {page?.contacts.find((p) => p.id === confirm.player)?.name ||
              `Player ${confirm.player.slice(-6)}`}
          </Text>
          {confirm.action === 'block' ? (
            <ConfirmBlock
              busy={busy}
              cancel={() => setConfirm(undefined)}
              confirm={() => change(confirm.player, 'block', true)}
            />
          ) : (
            <ReportOptions
              busy={busy}
              cancel={() => setConfirm(undefined)}
              send={(reason) =>
                run(async () => {
                  await request('friends/report', token, { playerId: confirm.player, reason });
                  setConfirm(undefined);
                  setSent(true);
                })
              }
            />
          )}
        </>
      ) : (
        <>
          {profile && (
            <>
              <Text selectable style={s.code}>
                {profile.id}
              </Text>
              {button(profile.requests ? 'Pause friend requests' : 'Allow friend requests', () =>
                run(async () =>
                  setProfile(
                    await request<Profile>(
                      'profile',
                      token,
                      { requests: !profile.requests },
                      'PATCH',
                    ),
                  ),
                ),
              )}
            </>
          )}
          <TextInput
            style={s.field}
            value={id}
            editable={!busy}
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Friend’s player ID"
            accessibilityLabel="Friend’s player ID"
            onChangeText={setId}
          />
          <View style={s.row}>
            {button('Send request', () => change(id.trim(), 'request'), !id.trim())}
            {button('Block by ID', () => change(id.trim(), 'block'), !id.trim())}
          </View>
          {button('Refresh friends', refresh)}
          {page?.contacts.length === 0 && <Text style={s.text}>No requests or friends yet.</Text>}
          {page?.contacts.map((person) => (
            <View key={person.id} style={s.card}>
              <Text style={s.label}>{person.name || `Player ${person.id.slice(-6)}`}</Text>
              <Text style={s.text}>{titles[person.status]}</Text>
              <View style={s.row}>
                {person.status !== 'blocked' &&
                  button('Report player', () => {
                    setSent(false);
                    setConfirm({ player: person.id, action: 'report' });
                  })}
                {actions[person.status].map(([label, action]) =>
                  button(label, () => change(person.id, action)),
                )}
              </View>
            </View>
          ))}
          {page?.nextCursor && button('Next friends', () => run(() => read(page.nextCursor)))}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  stack: { gap: 12, backgroundColor: paper, borderRadius: 18, padding: 14 },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  title: { fontSize: 24, color: ink, fontFamily: 'Slab' },
  label: { color: ink, fontSize: 16, fontWeight: '800' },
  text: { fontSize: 16, color: ink },
  code: { fontSize: 17, color: ink, fontWeight: '700' },
  card: {
    padding: 12,
    gap: 8,
    borderWidth: 2,
    borderColor: ink,
    borderRadius: 14,
    backgroundColor: paper,
  },
  field: {
    minHeight: 48,
    padding: 12,
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 12,
    fontSize: 16,
    color: ink,
    backgroundColor: 'white',
  },
  button: {
    minHeight: 48,
    paddingHorizontal: 12,
    paddingVertical: 8,
    borderRadius: 12,
    borderWidth: 2,
    borderColor: ink,
    justifyContent: 'center',
    alignItems: 'center',
  },
});
