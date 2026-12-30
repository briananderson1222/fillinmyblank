import { useState } from 'react';
import { Linking, Pressable, Platform, Text, TextInput, View } from 'react-native';
import { linked, Pending } from '../identity';
import { paper } from '../card-motion';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';

export function PrivacyLink({ compact = false }: { compact?: boolean }) {
  const [failed, setFailed] = useState(false);
  const origin =
    Platform.OS === 'web'
      ? window.location.origin
      : (process.env.EXPO_PUBLIC_API_URL ?? 'https://fillinmyblank.com');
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
          style={{ minHeight: 44, justifyContent: 'center', alignItems: 'center' }}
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
  const provider = linked(session);
  const sending = session.operation === 'delete';
  return (
    <>
      <View style={[s.seat, { backgroundColor: paper }]}>
        <Text accessibilityRole="header" style={s.h2}>
          Delete {name}’s account?
        </Text>
        <Text style={s.body}>
          This permanently removes your profile, friendships, group seats, daily entries, activity
          and rewards. You’ll lose coins and badges. All sessions and recovery codes stop working.
        </Text>
        <Text style={s.body}>
          Friends can finish rounds with anonymous cards. Aggregate results and transaction records
          can remain. You can’t undo this.
        </Text>
        {provider && (
          <Text style={s.body}>
            Verify your connected account to revoke access and delete your profile.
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
        <Button title="Keep my account" act={cancel} disabled={session.busy} />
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
      </View>
      <Pending session={session} />
      <PrivacyLink />
    </>
  );
}
