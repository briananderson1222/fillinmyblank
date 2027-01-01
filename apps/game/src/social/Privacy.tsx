import { actionTarget } from '../action-target';
import { useState } from 'react';
import { Linking, Pressable, Text, TextInput, View } from 'react-native';
import { InlineAction } from './InlineAction';
import { gameOrigin } from './game-origin';
import { ReviewPassword } from '../identity/Demo';
import { Email } from '../identity/Email';
import { connected, labels, linked, Pending } from '../identity';
import { paper } from '../card-motion';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';

export function PrivacyLink({ compact = false }: { compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const origin = gameOrigin(process.env.EXPO_PUBLIC_API_URL);
  const policy = `${origin.replace(/\/$/, '')}/privacy.html`;
  const open = () => {
    Linking.openURL(policy).catch(() => setFailed(true));
  };
  return (
    <>
      {compact ? (
        <Pressable
          accessibilityRole="link"
          onPress={open}
          style={{
            ...actionTarget,
            alignSelf: 'center',
          }}
        >
          <Text style={[s.light, { color: '#c4dadb', fontSize: 14 }]}>Privacy policy</Text>
        </Pressable>
      ) : (
        <Button title="Privacy policy" color={paper} act={open} />
      )}
      {failed && (
        <Text selectable style={s.light}>
          Open {policy} in your browser.
        </Text>
      )}
    </>
  );
}

export function DeleteAccount({
  session,
  name,
  cancel,
}: {
  session: ReturnType<typeof useSession>;
  name: string;
  cancel: () => void;
}) {
  const [confirmation, setConfirmation] = useState('');
  const provider = connected(session).includes('apple') ? 'apple' : linked(session);
  const sending = session.operation === 'delete';
  return (
    <>
      <View style={[s.seat, { backgroundColor: paper }]}>
        <Text accessibilityRole="header" style={s.h2}>
          Delete {name}’s account?
        </Text>
        {session.demo ? (
          <Text style={s.body}>
            This permanently deletes the shared review profile, games and rewards for everyone using
            this account. Personal accounts are unaffected.
          </Text>
        ) : (
          <>
            <Text style={s.body}>
              This permanently deletes your profile, friendships, group memberships, Daily Blank
              entries, activity and rewards, including your Laugh Coins and badges. All active
              sessions and recovery codes will stop working.
            </Text>
            <Text style={s.body}>
              Friends can still finish rounds already in progress (your cards stay anonymous), and
              aggregate results or purchase records may remain. This can’t be undone.
            </Text>
          </>
        )}
        {provider && !session.demo && (
          <Text style={s.body}>
            Verify with {labels[provider]} to remove all connected sign-ins and delete your profile.
          </Text>
        )}
        <Text style={s.body}>Type DELETE to confirm.</Text>
        <TextInput
          style={[s.field, { backgroundColor: '#fff' }]}
          accessibilityLabel="Type DELETE to confirm"
          value={confirmation}
          onChangeText={setConfirmation}
          editable={!session.busy}
          autoCorrect={false}
          autoCapitalize="characters"
        />
        <InlineAction title="Keep my account" act={cancel} disabled={session.busy} />
        {session.demo ? (
          confirmation === 'DELETE' && (
            <ReviewPassword erase busy={session.busy} submit={session.eraseReview} />
          )
        ) : provider === 'email' ? (
          confirmation === 'DELETE' && <Email session={session} intent="erase" />
        ) : (
          <Button
            title={
              sending
                ? 'Deleting…'
                : provider
                  ? 'Verify and permanently delete account'
                  : 'Permanently delete account'
            }
            color="#ffac97"
            act={provider ? () => session.identity(provider, 'erase') : session.deleteAccount}
            sending={sending}
            disabled={session.busy || confirmation !== 'DELETE'}
          />
        )}
      </View>
      {provider !== 'email' && <Pending session={session} />}
      <PrivacyLink />
    </>
  );
}
