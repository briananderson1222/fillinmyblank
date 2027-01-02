import { useState } from 'react';
import { Platform, Text, TextInput, View } from 'react-native';
import { mint } from '../card-motion';
import { Button, s } from '../home/play';
import { reviewPassword, reviewUsername } from '../review';

export function ReviewPassword({
  submit,
  busy,
  erase = false,
}: {
  submit: (password: string) => void;
  busy: boolean;
  erase?: boolean;
}) {
  const [value, set] = useState('');
  const username = reviewUsername(Platform.OS);
  const password = reviewPassword(value);
  if (!username) return null;
  function send() {
    if (!password || busy) return;
    set('');
    submit(password);
  }
  return (
    <View style={{ gap: 8, maxWidth: 340, alignSelf: 'center', width: '100%' }}>
      <Text style={s.body}>
        {erase
          ? 'Enter the review password to delete this shared account.'
          : 'Reviewers share this account and can see saved progress. Signing in ends the previous session. Use fictional names and pictures only. Never enter personal information.'}
      </Text>
      <Text style={s.label}>Username · {username}</Text>
      <TextInput
        style={[s.field, { backgroundColor: '#fff' }]}
        accessibilityLabel="Store review password"
        placeholder="Store review password"
        placeholderTextColor="#54636c"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        importantForAutofill="no"
        textContentType="none"
        secureTextEntry
        returnKeyType="done"
        onSubmitEditing={erase ? undefined : send}
        value={value}
        onChangeText={set}
        editable={!busy}
      />
      {!!value && !password && (
        <Text style={s.body}>Use the full 32-character password from the review notes.</Text>
      )}
      <Button
        title={erase ? 'Delete review account' : 'Sign in'}
        color={erase ? '#ffac97' : mint}
        disabled={busy || !password}
        act={send}
      />
    </View>
  );
}

export function ReviewAccount() {
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.light}>Shared account · {reviewUsername(Platform.OS)}</Text>
      <Text style={s.light}>
        Only fictional players appear here. This profile uses a private email identity with no
        inbox. Sign out to use Apple, Google or email on the welcome screen.
      </Text>
    </View>
  );
}
