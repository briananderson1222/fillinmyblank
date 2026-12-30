import { useState } from 'react';
import { Linking, Platform, Text, TextInput, View } from 'react-native';
import { paper } from '../card-motion';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';

export function PrivacyLink() {
  const [failed, setFailed] = useState(false);
  const origin =
    Platform.OS === 'web'
      ? window.location.origin
      : (process.env.EXPO_PUBLIC_API_URL ?? 'https://fillinmyblank.com');
  const policy = `${origin.replace(/\/$/, '')}/privacy.html`;
  return (
    <>
      <Button
        title="Privacy policy"
        color={paper}
        act={() => {
          Linking.openURL(policy).catch(() => setFailed(true));
        }}
      />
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
          title={sending ? 'Deleting…' : 'Permanently delete account'}
          color="#ffac97"
          act={session.deleteAccount}
          sending={sending}
          disabled={session.busy || confirmation !== 'DELETE'}
        />
      </View>
      <PrivacyLink />
    </>
  );
}
