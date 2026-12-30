import { type ComponentRef, useCallback, useEffect, useState, useRef } from 'react';
import { ScrollView, Text, TextInput, View } from 'react-native';
import { SafeAreaView } from 'react-native-safe-area-context';
import { Guide, PracticeGuide } from '../src/guide';
import { Crown } from '../src/crown';
import { useReducedMotion, mint, gold, paper } from '../src/card-motion';
import { Button, SeatPanel, s } from '../src/home/play';
import { Dashboard } from '../src/home/dashboard';
import { useSession } from '../src/home/use-session';

export default function Home() {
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
  const start = () => session.start(name.trim(), invite.trim() || undefined);
  return (
    <SafeAreaView style={s.screen}>
      <ScrollView ref={scroll} contentContainerStyle={s.page} keyboardShouldPersistTaps="handled">
        <Text style={s.logo}>
          FILL <Text style={{ fontStyle: 'italic', color: mint }}>in my</Text> BLANK
        </Text>
        {!guest && (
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
              accessibilityLabel="Nickname"
              maxLength={20}
              value={name}
              onChangeText={setName}
              placeholderTextColor="#54636c"
            />
            <TextInput
              style={s.field}
              placeholder="Invite code (optional)"
              accessibilityLabel="Invite code"
              autoCapitalize="none"
              value={invite}
              onChangeText={setInvite}
              placeholderTextColor="#54636c"
            />
            <Button
              title={invite.trim() ? 'Join friends →' : 'Start a game →'}
              act={start}
              disabled={busy || !name.trim()}
              color={gold}
            />
            <Text style={s.light}>
              Save a private recovery code from Profile &amp; invites to return on another device.
            </Text>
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
          </>
        )}
        {error ? (
          <Text accessibilityRole="alert" style={[s.light, { color: '#ffac97' }]}>
            {error}
          </Text>
        ) : null}
        {guest && view && 'games' in view && (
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
        {guest?.solo && !view && (
          <Button title="Exit practice" act={exitPractice} disabled={busy} color={paper} />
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
            {box.practice && (
              <Button title="Exit practice" act={exitPractice} disabled={busy} color={paper} />
            )}
          </>
        )}
      </ScrollView>
    </SafeAreaView>
  );
}
