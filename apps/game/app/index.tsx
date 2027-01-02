import { CommunityRules, RulesSession } from '../src/safety/CommunityRules';
import { type ComponentRef, type ReactNode, useCallback, useEffect, useState, useRef } from 'react';
import {
  Platform,
  Pressable,
  Keyboard,
  RefreshControl,
  ScrollView,
  StatusBar,
  Text,
  TextInput,
  View,
} from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { DeleteAccount, PrivacyLink } from '../src/social/Privacy';
import { BotStart } from '../src/matching/BotStart';
import { Guide, PracticeGuide } from '../src/guide';
import { readGuest } from '../src/client';
import { useDismissOnBack } from '../src/feedback/back';
import { UsageNotice } from '../src/UsageNotice';
import { Sample } from '../src/home/welcome';
import { AvatarPicker, parseAvatar, useAvatar, type AvatarId } from '../src/home/avatar';
import { useReducedMotion, ink, mint, gold, paper } from '../src/card-motion';
import { Button, SeatPanel, s, Tool } from '../src/home/play';
import { FoldPreview, useDivision } from '../src/home/system';
import { Navigation, useLayout } from '../src/home/navigation';
import { Dashboard } from '../src/home/dashboard';
import { pastedInvite, useInvitation } from '../src/social/Invites';
import { Admin } from '../src/identity/Admin';
import { SignIn } from '../src/identity';
import { useSession } from '../src/home/use-session';

export default function Home() {
  const [deleting, setDeleting] = useState(
    () =>
      Platform.OS === 'web' && new URLSearchParams(window.location.search).get('delete') === '1',
  );
  const [code, setCode] = useState('');
  const [step, setStep] = useState<'menu' | 'friends' | 'join' | 'recover'>('menu');
  const [game, setGame] = useState(0);
  const scroll = useRef<ComponentRef<typeof ScrollView>>(null);
  const top = useCallback(() => scroll.current?.scrollTo({ y: 0, animated: false }), []);
  const { pending, dismiss, resume, link, consume } = useInvitation(deleting, top);
  const session = useSession(resume);
  const { guest, error, operation, busy, refresh, soloGame, exitPractice } = session;
  // Linking rotates the token and briefly unmounts Dashboard. Keep this visit in memory only.
  const [matchingGuest, setMatchingGuest] = useState<string>();
  const view = guest?.view;
  const box = view && !('games' in view) ? view : undefined;
  const [name, setName] = useState(''),
    [invite, setInvite] = useState('');
  const reduce = useReducedMotion();
  const division = useDivision(reduce);
  const { wide, rail } = useLayout(!!division.margin);
  const profile = view && 'games' in view ? view.profile : undefined;
  const serverId = parseAvatar(profile && 'avatar' in profile ? profile.avatar : undefined);
  const avatar = useAvatar(profile?.id, serverId, session.deleted);
  const [choice, choose] = useState<AvatarId>('sprout');
  const [fromStart, setFromStart] = useState(false);
  useEffect(() => {
    if (!guest?.solo) return;
    let active = true;
    void Promise.resolve()
      .then(() => readGuest())
      .then((token) => {
        if (active) setFromStart(!token);
      })
      .catch(() => {});
    return () => {
      active = false;
    };
  }, [guest?.solo]);
  const [afterPractice, setAfterPractice] = useState(false);
  const nickname = useRef<ComponentRef<typeof TextInput>>(null);
  useEffect(() => {
    if (guest?.solo !== false) setMatchingGuest(undefined);
    if (!guest?.solo) setGame(0);
    if (guest?.solo === false) {
      setStep('menu');
      choose('sprout');
      setFromStart(false);
      setCode('');
      setName('');
      setInvite('');
    }
    top();
  }, [guest?.solo, top]);
  useEffect(() => {
    if (afterPractice && !busy) {
      setAfterPractice(false);
      if (!guest) nickname.current?.focus();
    }
  }, [afterPractice, busy, guest]);
  function switchBlank(index: number) {
    setGame(index);
    top();
  }
  const cancel = useCallback(() => {
    window.history.replaceState(null, '', '/');
    setDeleting(false);
    top();
  }, [top]);
  useEffect(() => {
    if (deleting && session.deleted) cancel();
  }, [cancel, deleting, session.deleted]);
  useEffect(() => {
    if (error) top();
  }, [error, top]);
  useEffect(() => {
    if (session.deleted) dismiss();
  }, [session.deleted, dismiss]);
  const joining = pending || pastedInvite(invite);
  const start = () =>
    session.start(name.trim(), joining || undefined, () => {
      avatar.onCreated(choice);
      dismiss();
    });
  const welcome = !guest && !deleting && !session.admin;
  const intro = welcome && !pending && step === 'menu';
  const setup = welcome && step !== 'recover' && (pending || step === 'friends' || step === 'join');
  const split = wide && intro;
  const brand = (
    <Text
      accessibilityRole="header"
      style={[
        s.logo,
        { marginVertical: intro ? 0 : 4, fontSize: split ? 31 : 24 },
        // Reserve the Slab line while the browser is displaying its fallback.
        Platform.OS === 'web' && { minHeight: split ? 42 : 33 },
      ]}
    >
      FILL <Text style={{ fontStyle: 'italic', color: mint }}>in my</Text> BLANK
    </Text>
  );
  function changeStep(next: typeof step) {
    Keyboard.dismiss();
    if (next !== 'recover') setCode('');
    if (next === 'menu') setInvite('');
    setStep(next);
    top();
  }
  useDismissOnBack(!guest && !busy && !deleting && (!!pending || !intro), () => {
    if (step === 'recover') return changeStep('menu');
    dismiss();
    changeStep('menu');
  });
  function frame(
    content: ReactNode,
    dock?: ReactNode,
    expand = false,
    header?: ReactNode,
    side = false,
  ) {
    const setupBar = welcome && !intro && (!pending || step === 'recover');
    return (
      <SafeAreaView style={s.screen}>
        {session.demo && (
          <View style={s.actionRow}>
            <Text style={s.light}>Shared review</Text>
            <Tool label="Sign out" color={mint} disabled={busy} act={session.exitDemo} />
          </View>
        )}
        <StatusBar barStyle="light-content" />
        <View style={{ flex: 1 }}>
          {division.observer}
          {division.companion}
          <View style={[{ flex: 1, flexDirection: side ? 'row' : 'column' }, division.margin]}>
            <View style={{ flex: 1 }}>
              {header ??
                (setupBar && (
                  <Navigation action={() => changeStep('menu')} backLabel="Back" busy={busy} />
                ))}
              <ScrollView
                ref={scroll}
                contentContainerStyle={[
                  s.page,
                  split && { flexGrow: 1, justifyContent: 'center', paddingBottom: 24 },
                  split && { maxWidth: 846 },
                  (expand || box?.practice) && wide && { maxWidth: 960 },
                  { paddingTop: 6, paddingHorizontal: 13, gap: 9 },
                ]}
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
                {!header && !setupBar && !box?.practice && !division.margin && !split && brand}
                {!session.demo && !deleting && pending !== undefined && (
                  <View style={[s.seat, { backgroundColor: paper }]}>
                    <Text accessibilityRole="header" style={s.h2}>
                      {pending ? 'You’re invited!' : 'That invite link didn’t work'}
                    </Text>
                    <Text style={s.body}>
                      {!pending
                        ? 'Ask the host for a fresh invite link.'
                        : guest?.solo
                          ? 'Exit practice first to join your friends.'
                          : guest
                            ? 'Only join if you know who sent this. Everyone in the group will see your nickname.'
                            : 'Only join if you know who sent this.'}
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
                    <Tool
                      label="Not now"
                      symbol="xmark"
                      fallback="×"
                      color={ink}
                      act={dismiss}
                      disabled={busy}
                    />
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
                      Sign in or enter your recovery code first (this signs out your old session).
                      You’ll review your account before anything is deleted.
                    </Text>
                    <Text style={s.light}>
                      Still signed in on another device? Tap your avatar there to delete your
                      account or create a recovery code. If you’ve lost access, see the privacy
                      policy for help.
                    </Text>
                    <Button title="Back to the game" act={cancel} disabled={busy} />
                  </>
                )}
                {error ? (
                  <Text accessibilityRole="alert" style={[s.light, { color: '#ffac97' }]}>
                    {error}
                  </Text>
                ) : null}
                <FoldPreview.Provider value={division.showLine}>{content}</FoldPreview.Provider>
              </ScrollView>
            </View>
            {dock}
          </View>
        </View>
      </SafeAreaView>
    );
  }
  // Wait for web session lookup before mounting the welcome. Once a guest is known,
  // show the usual refresh controls even while Home is still loading.
  if (Platform.OS === 'web' && intro && !session.initialized) {
    return frame(
      <>
        {split && brand}
        {busy && (
          <>
            <Text style={s.light} accessibilityLiveRegion="polite">
              {operation === 'identity-finish'
                ? 'Verifying your account…'
                : 'Checking your game session…'}
            </Text>
            <PrivacyLink compact />
          </>
        )}
      </>,
    );
  }
  if (session.admin && !deleting) return frame(<Admin session={session} />);
  if (guest && view && 'games' in view && !deleting) {
    return (
      <RulesSession.Provider
        value={{
          accepted: session.rulesPlayer === view.profile.id,
          set: (value) => session.setRulesPlayer(value ? view.profile.id : undefined),
        }}
      >
        <Dashboard
          key={view.profile.id}
          link={session.demo ? undefined : link}
          consume={consume}
          resumeMatching={matchingGuest === view.profile.id}
          setMatchingGuest={setMatchingGuest}
          session={session}
          feed={view}
          token={guest.token}
          reduce={reduce}
          top={top}
          frame={frame}
          avatar={avatar}
          wide={wide}
          rail={rail}
        />
      </RulesSession.Provider>
    );
  }
  return frame(
    <>
      {!guest && (
        <>
          <View
            style={{
              gap: split ? 38 : 16,
              flexDirection: split ? 'row' : 'column',
              alignItems: split ? 'center' : 'stretch',
            }}
          >
            {intro && (
              <View style={split && { flex: 1 }}>
                <Sample reduce={reduce} />
              </View>
            )}
            <View
              style={[
                { gap: 12, flex: split ? 1 : undefined },
                // Keep the wordmark on one line at the split layout's narrowest width.
                split && Platform.OS === 'web' && { minWidth: 315 },
              ]}
            >
              {intro && (
                <>
                  <View style={{ gap: 4, marginBottom: 4 }}>
                    {split && brand}
                    <Text
                      style={[s.light, { textAlign: 'center', fontSize: 17, fontWeight: '600' }]}
                    >
                      Terrible answers. Excellent judgment.
                    </Text>
                  </View>
                  <BotStart
                    instant={(count) => void soloGame(count, () => setGame(1))}
                    reduce={reduce}
                    practice
                    play={soloGame}
                    busy={busy}
                    dealing={operation === 'practice'}
                  />
                  <View style={s.actionRow}>
                    <Tool
                      label="Join with code"
                      symbol="ticket"
                      fallback="＋"
                      act={() => changeStep('join')}
                      disabled={busy}
                    />
                    <Tool
                      label="Play with friends. Host a game"
                      caption="Host a game"
                      symbol="person.2.fill"
                      fallback="♟"
                      act={() => changeStep('friends')}
                      disabled={busy}
                    />
                  </View>
                </>
              )}
              {(intro || pending || deleting) && (
                <SignIn session={session} returnOnly={deleting} invite={joining || undefined} />
              )}
              {setup && (
                <>
                  <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
                    {pending || step === 'join' ? 'Join your friends' : 'Play with friends'}
                  </Text>
                  <Text style={s.light}>
                    {pending || step === 'join'
                      ? 'Join as a guest. Pick a nickname your friends will see. Choose your alibi wisely.'
                      : 'Pick a nickname. Invite the friends who know too much.'}
                  </Text>
                  <Text style={s.light}>
                    {Platform.OS === 'web'
                      ? 'Link your profile before closing this tab to keep your seat.'
                      : 'Reopen the app to return. Link your profile to switch devices.'}
                  </Text>
                  <AvatarPicker value={choice} choose={choose} reduce={reduce} disabled={busy} />
                  <TextInput
                    ref={nickname}
                    style={s.field}
                    editable={!busy}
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
                      editable={!busy}
                      placeholder={
                        step === 'join' ? 'Invite code or link' : 'Invite code (optional)'
                      }
                      autoCorrect={false}
                      accessibilityLabel="Invite code"
                      autoCapitalize="none"
                      value={invite}
                      onChangeText={setInvite}
                      placeholderTextColor="#54636c"
                    />
                  )}
                  {!pending && !!invite.trim() && !joining && (
                    <Text style={s.light}>That doesn’t look like a valid invite link or code.</Text>
                  )}
                  <CommunityRules busy={busy}>
                    {(agreed) => (
                      <Button
                        title={joining || step === 'join' ? 'Join friends →' : 'Start a game →'}
                        act={start}
                        disabled={
                          busy ||
                          !agreed ||
                          !name.trim() ||
                          (!!invite.trim() && !joining) ||
                          (step === 'join' && !joining)
                        }
                        color={mint}
                      />
                    )}
                  </CommunityRules>
                </>
              )}
              {(deleting || step === 'recover') && (
                <>
                  <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
                    Recover profile
                  </Text>
                  <TextInput
                    editable={!busy}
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
                </>
              )}
            </View>
          </View>
          {intro && !busy && <UsageNotice />}
          {intro ? (
            <View style={s.actionRow}>
              <Guide
                reduce={reduce}
                demo={Platform.OS !== 'web' && session.initialized ? session.startDemo : undefined}
                recover={() => changeStep('recover')}
                busy={busy}
              />
              <PrivacyLink compact />
            </View>
          ) : (
            <PrivacyLink compact />
          )}
        </>
      )}
      {guest && view && 'games' in view && deleting && (
        <DeleteAccount session={session} name={view.profile.name} cancel={cancel} />
      )}
      {guest && (!view || (box && !box.practice)) && (
        <Button
          title={operation === 'refresh' ? 'Refreshing…' : 'Refresh games'}
          act={() => refresh(true)}
          disabled={busy}
        />
      )}
      {deleting && guest?.solo && (
        <Text style={s.light}>Exit practice first to manage your main account.</Text>
      )}
      {box && (
        <>
          {!box.practice && (
            <>
              <Text style={s.light}>
                {box.name} ★ {box.stars} · {box.seats.length} players
              </Text>
              <Text selectable style={s.light}>
                Invite code{'\n'}
                {box.invite}
              </Text>
              <BotStart
                reduce={reduce}
                practice
                play={soloGame}
                busy={busy}
                dealing={operation === 'practice'}
              />
            </>
          )}
          {(box.practice ? [box.seats[game]] : [...box.seats])
            .sort((a, b) => Number(b.mine) - Number(a.mine))
            .map((seat) => (
              <SeatPanel
                key={seat.owner}
                practice={box.practice ? { box, select: switchBlank } : undefined}
                seat={seat}
                ready={box.seats.length >= 3}
                players={box.seats.length}
                stars={box.practice ? undefined : box.stars}
                pending={operation}
                reduce={reduce}
                play={async (move) => {
                  await session.play(move);
                  if (box.practice) scroll.current?.scrollTo({ y: 0, animated: !reduce });
                }}
              />
            ))}
          {box.practice && (
            <PracticeGuide busy={busy} box={box} index={game} select={switchBlank} />
          )}
          {box.practice && !deleting && fromStart && box.seats.some((seat) => seat.last) && (
            <View style={{ alignItems: 'center' }}>
              <Text style={[s.light, { textAlign: 'center' }]}>
                Starting a group ends practice and clears your score.
              </Text>
              <Tool
                label="Start a group with friends"
                symbol="person.2.fill"
                fallback="+"
                color={gold}
                disabled={busy}
                act={() => {
                  setStep('friends');
                  setAfterPractice(true);
                  void exitPractice();
                }}
              />
            </View>
          )}
          <Guide reduce={reduce} />
        </>
      )}
      {guest?.solo && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Exit practice & delete game"
          disabled={busy}
          onPress={exitPractice}
          style={({ pressed }) => ({
            minHeight: 52,
            alignSelf: 'center',
            maxWidth: '100%',
            alignItems: 'center',
            justifyContent: 'center',
            opacity: pressed || busy ? 0.55 : 1,
          })}
        >
          <Text style={{ fontSize: 15, fontWeight: '600', color: '#ffc1b3' }}>
            Exit practice &amp; delete game
          </Text>
          <Text style={{ color: '#c4dadb', fontSize: 13, textAlign: 'center' }}>
            Only this practice game and score are deleted.
          </Text>
        </Pressable>
      )}
    </>,
  );
}
