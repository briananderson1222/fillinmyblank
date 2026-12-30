import { type ComponentRef, useCallback, useEffect, useState, useRef } from 'react';
import {
  Platform,
  RefreshControl,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DeleteAccount, PrivacyLink } from '../src/social/Privacy';
import { Guide, PracticeGuide } from '../src/guide';
import { Crown } from '../src/crown';
import { useReducedMotion, mint, gold, paper } from '../src/card-motion';
import { Button, SeatPanel, s } from '../src/home/play';
import { Dashboard } from '../src/home/dashboard';
import { pastedInvite, useInvitation } from '../src/social/Invites';
import { SignIn } from '../src/identity';
import { useSession } from '../src/home/use-session';

export default function Home() {
  const [deleting, setDeleting] = useState(
    () =>
      Platform.OS === 'web' && new URLSearchParams(window.location.search).get('delete') === '1',
  );
  const [code, setCode] = useState('');
  const [game, setGame] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const session = useSession();
  const { guest, error, operation, busy, refresh, soloGame, exitPractice } = session;
  const view = guest?.view;
  const box = view && !('games' in view) ? view : undefined;
  const [name, setName] = useState(''),
    [invite, setInvite] = useState('');
  const reduce = useReducedMotion();
  const top = useCallback(() => scroll.current?.scrollTo({ y: 0, animated: false }), []);
  useEffect(() => {
    if (!guest?.solo) setGame(0);
    if (guest?.solo === false) {
      setCode('');
      setName('');
      setInvite('');
    }
    top();
  }, [guest?.solo, top]);
  const cancel = useCallback(() => {
    window.history.replaceState(null, '', '/');
    setDeleting(false);
    top();
  }, [top]);
  useEffect(() => {
    if (deleting && session.deleted) cancel();
  }, [cancel, deleting, session.deleted]);
  const { pending, dismiss } = useInvitation(deleting || session.deleted, top);
  const joining = pending || pastedInvite(invite);
  const start = () => session.start(name.trim(), joining || undefined, dismiss);
  return (
    <SafeAreaView style={s.screen}>
      <StatusBar barStyle="light-content" />
      <ScrollView
        ref={scroll}
        contentContainerStyle={s.page}
        keyboardShouldPersistTaps="handled"
        keyboardDismissMode={Platform.OS === 'ios' ? 'interactive' : 'on-drag'}
        automaticallyAdjustKeyboardInsets
        indicatorStyle="white"
        refreshControl={
          Platform.OS !== 'web' && guest && !guest.solo && !deleting ? (
            <RefreshControl
              refreshing={operation === 'refresh'}
              enabled={!busy}
              onRefresh={() => refresh(true)}
              tintColor={mint}
              colors={[mint, gold]}
              progressBackgroundColor="#142736"
            />
          ) : undefined
        }
      >
        <Text style={s.logo}>
          FILL <Text style={{ fontStyle: 'italic', color: mint }}>in my</Text> BLANK
        </Text>
        {!deleting && pending !== undefined && (
          <View style={[s.seat, { backgroundColor: paper }]}>
            <Text accessibilityRole="header" style={s.h2}>
              {pending ? 'Private invitation' : 'Invalid invite link'}
            </Text>
            <Text style={s.body}>
              {!pending
                ? 'Ask the owner for a fresh link.'
                : guest?.solo
                  ? 'Exit practice to join your friends.'
                  : guest
                    ? 'Join only if you know the sender. Group members will see your nickname.'
                    : 'Enter your nickname below to join or recover your profile first.'}
            </Text>
            {!!pending && guest && view && 'games' in view && (
              <Button
                title={`Join as ${view.profile.name}`}
                color={gold}
                disabled={busy}
                act={() =>
                  session.join(pending, () => {
                    dismiss();
                    top();
                  })
                }
              />
            )}
            <Button title="Dismiss invite" act={dismiss} disabled={busy} />
          </View>
        )}
        {session.deleted && (
          <Text accessibilityRole="alert" style={s.light}>
            Account permanently deleted.
          </Text>
        )}
        {deleting && !guest && (
          <>
            <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
              Delete your account
            </Text>
            <Text style={s.light}>
              Sign in or recover your profile first. This signs out your old session. You’ll review
              the account before deleting it.
            </Text>
            <Text style={s.light}>
              Still signed in elsewhere? Open Profile &amp; invites there to delete directly or
              create a recovery code. Without either, see the privacy policy for help.
            </Text>
            <Button title="Back to the game" act={cancel} disabled={busy} />
          </>
        )}
        {!guest && !deleting && (
          <>
            <View
              style={[
                s.seat,
                { backgroundColor: mint, flexDirection: 'row', alignItems: 'center' },
              ]}
            >
              <Text style={[s.h2, { flex: 1, fontSize: 26 }]}>
                One blank.{'\n'}Your friends.{'\n'}Any time.
              </Text>
              <Crown />
            </View>
            <Button
              title={operation === 'practice' ? 'Dealing…' : 'Practice with 2 bots →'}
              act={soloGame}
              disabled={busy}
            />
            <Text style={[s.light, { textAlign: 'center' }]}>
              No signup. Take a turn as judge and play both bots’ blanks.
            </Text>
            <Guide />
            <Text style={[s.kicker, { color: gold }]}>PLAY WITH FRIENDS / 3–8 PLAYERS</Text>
            <TextInput
              style={s.field}
              placeholder="Your nickname"
              autoCorrect={false}
              autoCapitalize="words"
              returnKeyType="done"
              accessibilityLabel="Nickname"
              maxLength={20}
              value={name}
              onChangeText={setName}
              placeholderTextColor="#54636c"
            />
            {!pending && (
              <TextInput
                style={s.field}
                placeholder="Invite code (optional)"
                accessibilityLabel="Invite code"
                autoCapitalize="none"
                value={invite}
                onChangeText={setInvite}
                placeholderTextColor="#54636c"
              />
            )}
            {!pending && !!invite.trim() && !joining && (
              <Text style={s.light}>Paste a valid invite link or code.</Text>
            )}
            <Button
              title={joining ? 'Join friends →' : 'Start a game →'}
              act={start}
              disabled={busy || !name.trim() || (!!invite.trim() && !joining)}
              color={gold}
            />
            <Text style={s.light}>
              Save a private recovery code from Profile &amp; invites to return on another device.
            </Text>
          </>
        )}
        {!guest && (
          <>
            <SignIn session={session} returnOnly={deleting} />
            <TextInput
              secureTextEntry
              autoCapitalize="none"
              autoCorrect={false}
              value={code}
              onChangeText={setCode}
              placeholder="One-time recovery code"
              accessibilityLabel="One-time recovery code"
              style={s.field}
            />
            <Button
              color={paper}
              disabled={busy || !code.trim()}
              title="Recover profile"
              act={() => session.recover(code.trim())}
            />
            <PrivacyLink />
          </>
        )}
        {error ? (
          <Text accessibilityRole="alert" style={[s.light, { color: '#ffac97' }]}>
            {error}
          </Text>
        ) : null}
        {guest && view && 'games' in view && deleting && (
          <DeleteAccount session={session} name={view.profile.name} cancel={cancel} />
        )}
        {guest && view && 'games' in view && !deleting && (
          <Dashboard
            key={view.profile.id}
            session={session}
            feed={view}
            token={guest.token}
            reduce={reduce}
            top={top}
          />
        )}
        {guest && (!view || (box && !box.practice)) && (
          <Button
            title={operation === 'refresh' ? 'Refreshing…' : 'Refresh games'}
            act={() => refresh(true)}
            disabled={busy}
          />
        )}
        {deleting && guest?.solo && (
          <Text style={s.light}>Exit practice first to manage your separate account.</Text>
        )}
        {box && (
          <>
            {box.practice ? (
              <PracticeGuide box={box} index={game} select={setGame} />
            ) : (
              <>
                <Text style={s.light}>
                  {box.name} ★ {box.stars} · {box.seats.length} players
                </Text>
                <Text selectable style={s.light}>
                  Invite code{'\n'}
                  {box.invite}
                </Text>
                <Button
                  title="Practice with 2 bots →"
                  act={soloGame}
                  disabled={busy}
                  color={gold}
                />
              </>
            )}
            {(box.practice ? [box.seats[game]] : [...box.seats])
              .sort((a, b) => Number(b.mine) - Number(a.mine))
              .map((seat) => (
                <SeatPanel
                  key={seat.owner}
                  seat={
                    box.practice && seat.last?.winner === box.name
                      ? { ...seat, last: { ...seat.last, winner: 'You' } }
                      : seat
                  }
                  ready={box.seats.length >= 3}
                  pending={operation}
                  reduce={reduce}
                  play={async (move) => {
                    await session.play(move);
                    if (box.practice) scroll.current?.scrollTo({ y: 0, animated: !reduce });
                  }}
                />
              ))}
            <Guide />
          </>
        )}
        {guest?.solo && (
          <>
            <Text style={s.light}>
              Exiting deletes only this practice game and its score. Your other games are
              unaffected.
            </Text>
            <Button
              title="Exit practice & delete game"
              act={exitPractice}
              disabled={busy}
              color={paper}
            />
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
