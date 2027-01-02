import { CommunityRules } from '../safety/CommunityRules';
import type {
  Contact,
  Contacts,
  FriendCode,
  FriendEdit,
  GroupInfo,
  Profile,
} from '@fimb/contracts';
import { type ReactNode, useState, useEffect, useCallback, useRef } from 'react';
import { Pressable, TextInput, Text, View, StyleSheet } from 'react-native';
import { MissingRoute, request } from '../client';
import { ink, mint, paper, gold } from '../card-motion';
import { RefreshIcon } from '../home/navigation';
import { InlineAction } from './InlineAction';
import { useDismissOnBack } from '../feedback/back';
import type { HomeFeatureProps } from '../home/features';
import { usePanelMounted } from '../home/use-panel-mounted';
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

function FriendsPanel({
  initialCircle,
  token,
  refresh: refreshHome,
  feed,
  openGame,
}: HomeFeatureProps) {
  const [confirm, setConfirm] = useState<{ person: Contact; action: 'report' | 'block' }>();
  const [profile, setProfile] = useState<Profile>();
  const [page, setPage] = useState<Contacts>();
  const [cursor, setCursor] = useState<string>();
  const fromGame = useRef(!!initialCircle);
  const [adding, setAdding] = useState(!!initialCircle);
  const [input, setInput] = useState('');
  const [mine, setMine] = useState<FriendCode>();
  const [selected, select] = useState<Contact[]>([]);
  const [created, setCreated] = useState<GroupInfo>();
  const [busy, setBusy] = useState(true);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const locked = useRef(false);
  const mounted = usePanelMounted();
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
        setAdding(fromGame.current);
        fromGame.current = false;
        const next = await request<Profile>('profile', token);
        if (!mounted.current) return;
        if (!next.requests) setMine(undefined);
        setProfile(next);
        await read();
      }),
    [token, run, read, mounted],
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
  function create(title: string) {
    return run(async () => {
      const group = await request<GroupInfo>('groups', token, {
        title: title.trim(),
        friends: selected.map((p) => p.id),
      });
      setCreated(group);
      select([]);
      await refreshHome();
    });
  }
  function button(title: string, act: () => void, disabled = false) {
    return <Button title={title} act={act} color={gold} disabled={busy || disabled} />;
  }
  function contact(person: Contact) {
    const { id: playerId, status, invitation } = person;
    const offer = invitation?.circleId;
    const picked = selected.some((p) => p.id === playerId);
    return (
      <View key={playerId} style={[s.card, picked && { backgroundColor: mint }]}>
        <View style={s.person}>
          <View style={s.name}>
            <Text style={s.label}>{person.name || `Player ${person.id.slice(-6)}`}</Text>
            <Text style={s.meta}>{titles[status]}</Text>
          </View>
          {status === 'friends' &&
            button(
              picked ? '✓ Selected · Undo' : 'Play together',
              () => toggle(person),
              !picked && selected.length >= 7,
            )}
          {status === 'incoming' && button('Accept', () => change({ action: 'accept', playerId }))}
          {status === 'blocked' && (
            <InlineAction
              disabled={busy}
              title="Unblock"
              act={() => change({ action: 'unblock', playerId })}
            />
          )}
        </View>
        {invitation && offer && (
          <>
            <Text style={s.label}>You’re invited to {invitation.title}</Text>
            <Text style={s.text}>Group members will see your nickname.</Text>
            <View style={s.row}>
              {button(`Join as ${feed.profile.name}`, () =>
                run(async () => {
                  const joined = await request<GroupInfo>('groups/join', token, { offer });
                  setNotice(`You’re in ${joined.title}! Head back to Home to play.`);
                  await refreshHome();
                  await read();
                }),
              )}
              <InlineAction
                title="Decline invitation"
                disabled={busy}
                act={() => change({ action: 'decline', playerId, offer })}
              />
            </View>
          </>
        )}
        {status !== 'blocked' && (
          <View style={[s.row, s.tools]}>
            <InlineAction
              title={status === 'friends' ? 'Remove' : remove[status]}
              label={remove[status]}
              disabled={busy}
              act={() => change({ action: 'remove', playerId })}
            />
            <InlineAction
              title="Report"
              label="Report player"
              disabled={busy}
              act={() => setConfirm({ person, action: 'report' })}
            />
            <InlineAction
              title="Block"
              tone="danger"
              disabled={busy}
              act={() => setConfirm({ person, action: 'block' })}
            />
          </View>
        )}
      </View>
    );
  }
  return (
    <View style={s.stack}>
      <View style={s.banner}>
        <Text accessibilityRole="header" style={[s.title, { flex: 1 }]}>
          Friends
        </Text>
        {!confirm && (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel="Refresh friends"
            disabled={busy}
            onPress={refresh}
            style={({ pressed }) => [s.refresh, (pressed || busy) && { opacity: 0.55 }]}
          >
            <RefreshIcon color={ink} />
          </Pressable>
        )}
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
      {confirm && (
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
      )}
      {!confirm && created && (
        <View style={s.card}>
          <Text accessibilityLiveRegion="polite" style={s.label}>
            {created.title} is ready!
          </Text>
          <Text style={s.text}>
            Invites sent! Friends can accept in their Friends tab, and games start once 3 players
            are in. Share this code privately to add more.
          </Text>
          <Text style={s.code} selectable>
            {created.invite}
          </Text>
          <ShareInvite code={created.invite} busy={busy} />
          <View style={s.row}>
            {feed.games.some((g) => g.circleId === created.circleId) &&
              button('Open group →', () => openGame(created.circleId))}
            <InlineAction title="Done" disabled={busy} act={() => setCreated(undefined)} />
          </View>
        </View>
      )}
      {/* Keep the draft through reports and empty selections. Only creation ends it. */}
      {!created && (
        <NewGame busy={busy} count={selected.length} create={create} cancel={() => select([])}>
          {!confirm && ready && (
            <>
              <Text style={s.title}>New game</Text>
              <Text style={s.text}>
                Invite up to 7 friends. Only those who accept join. This replaces your earlier
                pending invites to them.
              </Text>
              <View style={s.row}>
                {selected.map((p) => (
                  <View key={p.id} style={s.chip}>
                    <InlineAction
                      title={`${p.name} ×`}
                      label={`Remove ${p.name} ×`}
                      disabled={busy}
                      act={() => toggle(p)}
                    />
                  </View>
                ))}
              </View>
            </>
          )}
        </NewGame>
      )}
      {!confirm && (
        <>
          {!!page?.contacts.length && (
            <InlineAction
              title={adding ? 'Show friends' : 'Add a friend or share code'}
              icon={adding ? 'person.2' : 'person.badge.plus'}
              disabled={busy}
              act={() => setAdding(!adding)}
            />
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
                !/^[a-f0-9]{20}$/.test(code),
              )}
              {profile && (
                <>
                  <Text style={[s.label, s.tools, { paddingTop: 12 }]}>Your friend code</Text>
                  {profile.requests ? (
                    <>
                      <Text style={s.text}>
                        Valid for 7 days. Replacing your code or pausing requests cancels it.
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
                      <View style={s.row}>
                        <InlineAction
                          title={mine ? 'Replace code' : 'Create code'}
                          label={mine ? 'Replace friend code' : 'Create friend code'}
                          icon={mine ? 'arrow.clockwise' : 'plus'}
                          disabled={busy}
                          act={() =>
                            run(async () => {
                              setMine(undefined);
                              setMine(await request<FriendCode>('friends/code', token, {}));
                            })
                          }
                        />
                        <InlineAction
                          title="Revoke code"
                          label="Revoke friend code"
                          tone="danger"
                          disabled={busy}
                          act={() =>
                            run(async () => {
                              await request('friends/code', token, undefined, 'DELETE');
                              setMine(undefined);
                              setNotice('Friend code revoked.');
                            })
                          }
                        />
                      </View>
                    </>
                  ) : (
                    <Text style={s.text}>Requests are paused. You can still send a request.</Text>
                  )}
                  <InlineAction
                    title={profile.requests ? 'Pause friend requests' : 'Allow friend requests'}
                    disabled={busy}
                    icon={profile.requests ? 'pause.circle' : 'person.badge.plus'}
                    act={() =>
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
                      })
                    }
                  />
                </>
              )}
            </>
          )}
          {(!adding || page?.contacts.length === 0) && (
            <>
              {page?.contacts.map(contact)}
              {page?.nextCursor && (
                <InlineAction
                  disabled={busy}
                  title="More friends →"
                  act={() => run(() => read(page.nextCursor))}
                />
              )}
              {cursor && <InlineAction disabled={busy} title="← Back to top" act={refresh} />}
              {!cursor && page?.contacts.length === 0 && (
                <Text style={s.text}>
                  No friends here yet. Swap friend codes privately with someone who gets your jokes.
                  Or pretends to.
                </Text>
              )}
            </>
          )}
        </>
      )}
    </View>
  );
}

function NewGame({
  busy,
  count,
  create,
  cancel,
  children,
}: {
  busy: boolean;
  count: number;
  create: (title: string) => void;
  cancel: () => void;
  children: ReactNode;
}) {
  const [title, setTitle] = useState('Rematch');
  if (!children) return null;
  return (
    <View style={s.card}>
      {children}
      <TextInput
        style={s.field}
        maxLength={48}
        accessibilityLabel="New group name"
        value={title}
        editable={!busy}
        onChangeText={setTitle}
      />
      <CommunityRules busy={busy}>
        {(agreed) => (
          <View style={s.row}>
            <Button
              title={`Create & invite ${count}`}
              color={gold}
              disabled={busy || !agreed || !title.trim()}
              act={() => create(title)}
            />
            <InlineAction title="Cancel game" disabled={busy} act={cancel} />
          </View>
        )}
      </CommunityRules>
    </View>
  );
}

const s = StyleSheet.create({
  stack: { gap: 12, backgroundColor: paper, borderRadius: 18, padding: 14 },
  banner: {
    backgroundColor: mint,
    flexDirection: 'row',
    alignItems: 'center',
    paddingLeft: 14,
    paddingRight: 4,
    paddingVertical: 4,
    borderRadius: 14,
  },
  refresh: { width: 48, height: 48, alignItems: 'center', justifyContent: 'center' },
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: 8 },
  chip: {
    backgroundColor: '#d6fff1',
    borderRadius: 22,
    maxWidth: '100%',
    paddingHorizontal: 6,
    marginBottom: 4,
  },
  person: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: 8 },
  name: { flexGrow: 1, flexBasis: 94, maxWidth: '100%' },
  meta: { color: '#405b68', fontSize: 14, marginTop: 2 },
  tools: { borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: '#bdc8cc' },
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
    paddingBottom: 4,
    borderWidth: 1,
    borderColor: '#c4d3da',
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
