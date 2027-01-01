import { useState } from 'react';
import { Text, TextInput, View } from 'react-native';
import type { DemoProof, Provider } from '@fimb/contracts';
import { ink, mint, paper } from '../card-motion';
import { Button, Tool, s } from '../home/play';
import type { useSession } from '../home/use-session';

export function DemoKey({
  submit,
  busy,
  erase = false,
}: {
  submit: (key: string) => void;
  busy: boolean;
  erase?: boolean;
}) {
  const [key, set] = useState('');
  return (
    <View style={{ gap: 8, maxWidth: 340, alignSelf: 'center', width: '100%' }}>
      <Text style={s.body}>
        {erase
          ? 'Enter the demo key to delete this fictional profile.'
          : 'Use your store review key. Each visit starts a fresh game with fictional players. Sign-ins are simulated. Leave personal information out.'}
      </Text>
      <TextInput
        style={[s.field, { backgroundColor: '#fff' }]}
        accessibilityLabel="Store review key"
        placeholder="Store review key"
        autoCapitalize="none"
        autoCorrect={false}
        autoComplete="off"
        secureTextEntry
        value={key}
        onChangeText={set}
        editable={!busy}
      />
      <Button
        title={erase ? 'Delete demo profile' : 'Open demo'}
        color={erase ? '#ffac97' : mint}
        disabled={busy || !key.trim()}
        act={() => {
          submit(key.trim());
          set('');
        }}
      />
    </View>
  );
}

export function DemoConnections({
  session,
  methods,
  current,
}: {
  session: ReturnType<typeof useSession>;
  methods: Provider[];
  current?: Provider;
}) {
  const [action, choose] = useState<Pick<DemoProof, 'intent' | 'provider'>>();
  const [key, set] = useState('');
  return (
    <View style={{ gap: 8 }}>
      <Text style={s.light}>Demo sign-ins · {methods.length ? methods.join(', ') : 'Guest'}</Text>
      <Text style={s.light}>
        These are fictional identities. Use your review key to confirm changes. No email or provider
        account is used.
      </Text>
      {action ? (
        <>
          <Text style={[s.light, { color: paper }]}>
            {
              { link: 'Connect', verify: 'Verify', disconnect: 'Disconnect', erase: 'Remove' }[
                action.intent
              ]
            }{' '}
            {{ email: 'email', google: 'Google', apple: 'Apple' }[action.provider]}
          </Text>
          <TextInput
            accessibilityLabel="Store review key"
            style={[s.field, { backgroundColor: '#fff', color: ink }]}
            secureTextEntry
            autoComplete="off"
            autoCapitalize="none"
            autoCorrect={false}
            placeholder="Store review key"
            value={key}
            onChangeText={set}
            editable={!session.busy}
          />
          <View style={s.actionRow}>
            <Button
              title="Confirm"
              disabled={!key.trim() || session.busy}
              act={() => {
                session.demoAccount({ ...action, key: key.trim() });
                set('');
              }}
            />
            <Tool
              label="Cancel"
              color={paper}
              act={() => {
                set('');
                choose(undefined);
              }}
            />
          </View>
        </>
      ) : (
        <View style={s.actionRow}>
          {(['email', 'google', 'apple'] as const).map((provider) => {
            const linked = methods.includes(provider);
            const name = { email: 'email', google: 'Google', apple: 'Apple' }[provider];
            return (
              <View key={provider} style={s.actionRow}>
                {linked && (
                  <Tool
                    label={'Verify ' + name}
                    color={paper}
                    act={() => choose({ intent: 'verify', provider })}
                  />
                )}
                {(!linked || provider !== current || methods.length === 1) && (
                  <Tool
                    label={(linked ? 'Disconnect ' : 'Connect ') + name}
                    color={mint}
                    act={() => choose({ intent: linked ? 'disconnect' : 'link', provider })}
                  />
                )}
              </View>
            );
          })}
        </View>
      )}
    </View>
  );
}
