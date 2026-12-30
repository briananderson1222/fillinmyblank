import type {
  Contact,
  Contacts,
  FriendCode,
  FriendEdit,
  GroupInfo,
  Profile,
} from '@fimb/contracts';
import { useState, useEffect, useCallback, useRef } from 'react';
import { TextInput, Text, View, StyleSheet } from 'react-native';
import { MissingRoute, request } from '../client';
import { ink, mint, paper, gold } from '../card-motion';
import { Crown } from '../crown';
import { useDismissOnBack } from '../feedback/back';
import type { HomeFeatureProps } from '../home/features';
import { Button } from '../home/play';
import { ConfirmBlock, ReportOptions } from '../safety';
import { PrivateShare, ShareInvite } from './Invites';

const titles = {
  incoming: 'Wants to be friends',
  outgoing: 'Request sent',
  friends: 'Friend',
  blocked: 'Blocked',
};
const remove = { incoming: 'Decline', outgoing: 'Cancel request', friends: 'Remove friend' };

export function Friends(props: HomeFeatureProps) {
  return <FriendsPanel key={props.feed.profile.id} {...props} />;
}

function FriendsPanel({ token, refresh: refreshHome, feed, openGame }: HomeFeatureProps) {
  const [confirm, setConfirm] = useState<{ person: Contact; action: 'report' | 'block' }>();
  const [profile, setProfile] = useState<Profile>();
  const [page, setPage] = useState<Contacts>();
  const [cursor, setCursor] = useState<string>();
  const [adding, setAdding] = useState(false);
  const [input, setInput] = useState('');
  const [mine, setMine] = useState<FriendCode>();
  const [selected, select] = useState<Contact[]>([]);
  const [title, setTitle] = useState('Rematch');
  const [created, setCreated] = useState<GroupInfo>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const locked = useRef(false);
  const run = useCallback(async (task: () => Promise<void>) => {
    if (locked.current) return;
    locked.current = true;
    setError('');
    setNotice('');
    setBusy(true);
    try {
      await task();
    } catch (e) {
      setError(
        e instanceof Error && !(e instanceof MissingRoute) && e.message !== 'Unavailable'
          ? e.message
          : 'Please double-check the code or refresh your friends list.',
      );
    } finally {
      locked.current = false;
      setBusy(false);
    }
  }, []);
  const read = useCallback(
    async (after?: string) => {
      const data = await request<Contacts>(
        after ? `friends?cursor=${encodeURIComponent(after)}` : 'friends',
        token,
      );
      setCursor(after);
      setPage(data);
      select((current) =>
        current.filter(
          (p) => !data.contacts.some((row) => row.id === p.id && row.status !== 'friends'),
        ),
      );
    },
    [token],
  );
  const refresh = useCallback(
    () =>
      run(async () => {
        setAdding(false);
        const next = await request<Profile>('profile', token);
        if (!next.requests) setMine(undefined);
        setProfile(next);
        await read();
      }),
    [token, run, read],
  );
  useEffect(() => {
    void refresh();
  }, [refresh]);
  useDismissOnBack(!!confirm && !busy, () => setConfirm(undefined));

  function change(edit: FriendEdit) {
    return run(async () => {
      await request('friends', token, edit);
      setConfirm(undefined);
      if (edit.action === 'request') {
        setAdding(false);
        setNotice('Friend request sent.');
      }
      if (edit.action === 'block') {
        setCreated(undefined);
        await refreshHome();
      }
      if (edit.action === 'block' || edit.action === 'remove')
        select((current) => current.filter((p) => p.id !== edit.playerId));
      setInput('');
      await read();
    });
  }
  const code = input.trim().replace(/[ -]/g, '').toLowerCase();
  const formatted = mine?.code.match(/.{4}/g)?.join('-').toUpperCase();
  const ready = selected.length > 0;
  function toggle(person: Contact) {
    setCreated(undefined);
    setAdding(false);
    select((current) =>
      current.some((p) => p.id === person.id)
        ? current.filter((p) => p.id !== person.id)
        : [...current, person],
    );
  }
  function create() {
    return run(async () => {
      const group = await request<GroupInfo>('groups', token, {
        title: title.trim(),
        friends: selected.map((p) => p.id),
      });
      setCreated(group);
      select([]);
      setTitle('Rematch');
      await refreshHome();
    });
  }
  function button(title: string, act: () => void, color = mint, disabled = false) {
    return <Button key={title} title={title} act={act} color={color} disabled={busy || disabled} />;
  }
  function contact(person: Contact) {
    const { id: playerId, status, invitation } = person;
    const offer = invitation?.circleId;
    const picked = selected.some((p) => p.id === playerId);
    return (
      <View key={playerId} style={[s.card, picked && { backgroundColor: mint }]}>
        <Text style={s.label}>{person.name || `Player ${person.id.slice(-6)}`}</Text>
        <Text style={s.text}>{titles[status]}</Text>
        {invitation && offer && (
          <>
            <Text style={s.label}>You’re invited to {invitation.title}</Text>
            <Text style={s.text}>Group members will see your nickname.</Text>
            {button(
              `Join as ${feed.profile.name}`,
              () =>
                run(async () => {
                  const joined = await request<GroupInfo>('groups/join', token, { offer });
                  setNotice(`You’re in ${joined.title}! Head back to Home to play.`);
                  await refreshHome();
                  await read();
                }),
              gold,
            )}
            {button(
              'Decline invitation',
              () => change({ action: 'decline', playerId, offer }),
              paper,
            )}
          </>
        )}
        {status === 'friends' &&
          button(
            picked ? '✓ Selected · Undo' : 'Play together',
            () => toggle(person),
            gold,
            !picked && selected.length >= 7,
          )}
        {status === 'incoming' &&
          button('Accept', () => change({ action: 'accept', playerId }), gold)}
        {status === 'blocked' ? (
          button('Unblock', () => change({ action: 'unblock', playerId }))
        ) : (
          <>
            {button(remove[status], () => change({ action: 'remove', playerId }), paper)}
            <View style={s.row}>
              {button('Report player', () => setConfirm({ person, action: 'report' }), paper)}
              {button('Block', () => setConfirm({ person, action: 'block' }), paper)}
            </View>
          </>
        )}
      </View>
    );
  }
  return (
    <View style={s.stack}>
      <View style={s.banner}>
        <View style={{ flex: 1 }}>
          <Text style={s.kicker}>YOUR CREW</Text>
          <Text accessibilityRole="header" style={s.title}>
            Friends
          </Text>
        </View>
        <Crown width={66} />
      </View>
      {!!notice && (
        <Text accessibilityLiveRegion="polite" style={s.label}>
          {notice}
        </Text>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.text}>
          {error}
        </Text>
      )}
      {confirm ? (
        <>
          <Text style={s.label}>{confirm.person.name}</Text>
          {confirm.action === 'block' ? (
            <ConfirmBlock
              busy={busy}
              cancel={() => setConfirm(undefined)}
              confirm={() => change({ playerId: confirm.person.id, action: 'block' })}
            />
          ) : (
            <ReportOptions
              busy={busy}
              cancel={() => setConfirm(undefined)}
              send={(reason) =>
                run(async () => {
                  await request('friends/report', token, { playerId: confirm.person.id, reason });
                  setConfirm(undefined);
                  setNotice('Report sent for private review.');
                })
              }
            />
          )}
        </>
      ) : (
        <>
          {created && (
            <View style={s.card}>
              <Text accessibilityLiveRegion="polite" style={s.label}>
                {created.title} is ready!
              </Text>
              <Text style={s.text}>
                Invites sent! Friends can accept in their Friends tab, and games start once 3
                players are in. Share this code privately to add more.
              </Text>
              <Text style={s.code} selectable>
                {created.invite}
              </Text>
              <ShareInvite code={created.invite} busy={busy} />
              {feed.games.some((g) => g.circleId === created.circleId) &&
                button('Open group →', () => openGame(created.circleId))}
              {button('Done', () => setCreated(undefined), paper)}
            </View>
          )}
          {ready && (
            <View style={s.card}>
              <Text style={s.title}>New game</Text>
              <Text style={s.text}>
                Pick up to 7 friends to invite (only people who accept will join). Heads up: this
                replaces any older pending group invites you sent them.
              </Text>
              {selected.map((p) => (
                <Button
                  key={p.id}
                  title={`Remove ${p.name} ×`}
                  disabled={busy}
                  act={() => toggle(p)}
                />
              ))}
              <TextInput
                style={s.field}
                maxLength={48}
                accessibilityLabel="New group name"
                value={title}
                editable={!busy}
                onChangeText={setTitle}
              />
              {button(`Create & invite ${selected.length}`, create, gold, !title.trim())}
              {button('Cancel game', () => select([]), paper)}
            </View>
          )}
          {button('Refresh friends', refresh, paper)}
          {!!page?.contacts.length &&
            button(adding ? 'Show friends' : 'Add a friend or share code', () =>
              setAdding(!adding),
            )}
          {(adding || page?.contacts.length === 0) && (
            <>
              <Text style={s.label}>Add a friend</Text>
              <Text style={s.text}>
                They’ll see your nickname. Joining a game takes a separate invite.
              </Text>
              <TextInput
                style={s.field}
                value={input}
                editable={!busy}
                autoCapitalize="none"
                autoCorrect={false}
                maxLength={32}
                placeholder="Friend code"
                placeholderTextColor="#54636c"
                accessibilityLabel="Friend code"
                onChangeText={setInput}
              />
              {button(
                'Send request',
                () => change({ action: 'request', code }),
                gold,
                !/^[a-f0-9]{20}$/.test(code),
              )}
              {profile && (
                <>
                  <Text style={s.label}>Your private code</Text>
                  {profile.requests ? (
                    <>
                      <Text style={s.text}>
                        Your code lasts 7 days. Making a new one or pausing requests cancels the old
                        code.
                      </Text>
                      {mine && formatted && (
                        <>
                          <Text selectable style={s.code}>
                            {formatted}
                          </Text>
                          <Text style={s.text}>
                            Expires {new Date(mine.expiresAt).toLocaleString()}
                          </Text>
                          <PrivateShare
                            key={formatted}
                            value={formatted}
                            label="friend code"
                            busy={busy}
                          />
                        </>
                      )}
                      {button(mine ? 'Replace friend code' : 'Create friend code', () =>
                        run(async () => {
                          setMine(undefined);
                          setMine(await request<FriendCode>('friends/code', token, {}));
                        }),
                      )}
                      {button(
                        'Revoke friend code',
                        () =>
                          run(async () => {
                            await request('friends/code', token, undefined, 'DELETE');
                            setMine(undefined);
                            setNotice('Friend code revoked.');
                          }),
                        paper,
                      )}
                    </>
                  ) : (
                    <Text style={s.text}>Requests are paused. You can still send a request.</Text>
                  )}
                  {button(
                    profile.requests ? 'Pause friend requests' : 'Allow friend requests',
                    () =>
                      run(async () => {
                        setProfile(
                          await request<Profile>(
                            'profile',
                            token,
                            { requests: !profile.requests },
                            'PATCH',
                          ),
                        );
                        setMine(undefined);
                      }),
                    paper,
                  )}
                </>
              )}
            </>
          )}
          {(!adding || page?.contacts.length === 0) && (
            <>
              {page?.contacts.map(contact)}
              {page?.nextCursor && button('More friends →', () => run(() => read(page.nextCursor)))}
              {cursor && button('← Back to top', refresh)}
              {!cursor && page?.contacts.length === 0 && (
                <Text style={s.text}>
                  No friends here yet! Swap friend codes privately to build your crew.
                </Text>
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}
const s = StyleSheet.create({
  stack: { gap: 12, backgroundColor: paper, borderRadius: 18, padding: 14 },
  banner: {
    backgroundColor: mint,
    flexDirection: 'row',
    alignItems: 'center',
    padding: 12,
    borderRadius: 14,
    borderBottomWidth: 4,
    borderColor: ink,
  },
  row: { flexDirection: 'row', flexWrap: 'wrap', gap: 8 },
  kicker: { fontSize: 12, color: ink, fontWeight: '900', letterSpacing: 1.3 },
  title: { fontSize: 24, color: ink, fontFamily: 'Slab' },
  label: { fontSize: 17, color: ink, fontWeight: '900' },
  text: { fontSize: 16, color: ink },
  code: {
    fontSize: 17,
    color: ink,
    fontWeight: '800',
    letterSpacing: 1,
    backgroundColor: gold,
    padding: 10,
    borderRadius: 10,
  },
  card: {
    padding: 12,
    gap: 8,
    borderWidth: 2,
    borderBottomWidth: 5,
    borderColor: ink,
    borderRadius: 14,
    backgroundColor: 'white',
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
});
