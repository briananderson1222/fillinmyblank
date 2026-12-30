import { useEffect, useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { Challenge, IdentityStart } from '@fimb/contracts';
import { ink, mint, paper } from '../card-motion';
import { Button, Tool, s } from '../home/play';
import type { useSession } from '../home/use-session';

type Intent = Exclude<IdentityStart['intent'], 'create'>;
const actions = {
  signIn: 'Sign in',
  link: 'Connect email',
  verify: 'Verify email',
  disconnect: 'Disconnect email',
  erase: 'Delete account',
};

export function Email({
  session,
  intent,
  returnOnly,
  cancel,
}: {
  session: ReturnType<typeof useSession>;
  intent: Intent;
  returnOnly?: boolean;
  cancel?: () => void;
}) {
  const [email, setEmail] = useState('');
  const [code, setCode] = useState('');
  const [challenge, setChallenge] = useState<Challenge>();
  const [resend, setResend] = useState(false);
  useEffect(() => {
    if (!challenge) return;
    const timer = setTimeout(() => setResend(true), 60000);
    return () => clearTimeout(timer);
  }, [challenge]);
  const color = intent === 'erase' ? ink : paper;
  const send = () =>
    session.sendEmail(email.trim(), intent, (next) => {
      setCode('');
      setResend(false);
      setChallenge(next);
    });
  const verify = () => {
    if (!challenge || code.length !== 8) return;
    session.verifyEmail(challenge, code, intent, returnOnly);
  };
  const sending = session.operation === 'send-email';
  const checking = session.operation === 'identity-finish';
  return (
    <View style={{ gap: 8, width: '100%', maxWidth: 340, alignSelf: 'center' }}>
      {challenge ? (
        <>
          <Text style={[s.light, { color }]} accessibilityLiveRegion="polite">
            Enter the 8-digit code sent to {email.trim()}. It expires in 5 minutes.
          </Text>
          <TextInput
            key="code"
            accessibilityLabel="Email verification code"
            autoComplete="one-time-code"
            keyboardType="number-pad"
            value={code}
            editable={!session.busy}
            onChangeText={(text) => setCode(text.replace(/[^0-9]/g, '').slice(0, 8))}
            style={[s.field, { backgroundColor: '#fff', letterSpacing: 3 }]}
            placeholder="00000000"
            placeholderTextColor="#54636c"
            returnKeyType="done"
            onSubmitEditing={intent === 'erase' ? undefined : verify}
          />
          <View style={s.actionRow}>
            <Button
              title={checking ? 'Verifying…' : actions[intent]}
              act={verify}
              color={intent === 'erase' ? '#ffac97' : mint}
              disabled={session.busy || code.length !== 8}
            />
            <Tool
              label="Change email"
              color={color}
              disabled={session.busy}
              act={() => {
                setChallenge(undefined);
                setCode('');
                session.clearError();
              }}
            />
            {resend && (
              <Tool
                label={sending ? 'Sending…' : 'Resend code'}
                color={color}
                act={send}
                disabled={session.busy}
              />
            )}
          </View>
        </>
      ) : (
        <>
          <TextInput
            key="address"
            accessibilityLabel="Email address"
            autoCapitalize="none"
            autoCorrect={false}
            autoComplete="email"
            keyboardType="email-address"
            maxLength={254}
            value={email}
            editable={!session.busy}
            onChangeText={setEmail}
            style={[s.field, { backgroundColor: '#fff' }]}
            placeholder="Email address"
            placeholderTextColor="#54636c"
            returnKeyType="send"
            onSubmitEditing={() => {
              if (email.trim()) send();
            }}
          />
          <View style={s.actionRow}>
            <Button
              title={sending ? 'Sending…' : 'Send code'}
              act={send}
              disabled={session.busy || !email.trim()}
            />
          </View>
        </>
      )}
      {cancel && (
        <Tool
          label="Cancel"
          color={color}
          disabled={session.busy}
          act={() => {
            session.clearError();
            cancel();
          }}
        />
      )}
    </View>
  );
}
