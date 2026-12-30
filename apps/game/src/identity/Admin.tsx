import { Text, View } from 'react-native';
import { paper } from '../card-motion';
import { Button, s, Tool } from '../home/play';
import type { useSession } from '../home/use-session';
import { Recovery } from '../social/Profile';
import { Connections, SignIn } from './index';

export function Admin({ session }: { session: ReturnType<typeof useSession> }) {
  const { guest, busy } = session;
  const view = guest?.view;
  const profile = view && 'games' in view ? view.profile : undefined;
  return (
    <>
      <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
        Admin sign-in
      </Text>
      {!session.initialized || (guest && !view) ? (
        <Text style={s.light} accessibilityLiveRegion="polite">
          Checking your game session…
        </Text>
      ) : !guest ? (
        <>
          <Text style={s.light}>Sign in with your existing game account to continue.</Text>
          <SignIn session={session} returnOnly />
        </>
      ) : guest.solo ? (
        <Button title="Exit practice" act={session.exitPractice} disabled={busy} />
      ) : profile?.provider && guest.token.startsWith('id1.') ? (
        <View style={[s.seat, { backgroundColor: paper }]}>
          <Text style={s.body}>
            Continue as {profile.name}? Only continue if you started this request at
            admin.fillinmyblank.com. The admin site will check your access.
          </Text>
          <Button
            title="Continue to admin"
            act={session.continueAdmin}
            disabled={busy}
            sending={session.operation === 'admin'}
          />
        </View>
      ) : (
        <>
          <Text style={s.light}>
            Guests can’t continue. Connect this profile or save a recovery code and sign out to use
            another account.
          </Text>
          <Connections session={session} />
          <Recovery session={session} token={guest.token} />
        </>
      )}
      <Tool label="Back to game" act={session.dismissAdmin} disabled={busy} />
    </>
  );
}
