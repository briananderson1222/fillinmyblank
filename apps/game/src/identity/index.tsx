import { useEffect, useState } from 'react';
import { Image, Platform, Pressable, Text, TextInput, View } from 'react-native';
import type { IdentityOptions, Provider } from '@fimb/contracts';
import { gold, paper } from '../card-motion';
import { MissingRoute, request } from '../client';
import { Button, s, Tool } from '../home/play';
import type { useSession } from '../home/use-session';
import { InlineAction } from '../social/InlineAction';
import { Apple } from './Apple';

type Props = { session: ReturnType<typeof useSession> };
const labels = { apple: 'Apple', google: 'Google' };

export function linked(session: Props['session']) {
  const view = session.guest?.view;
  return view && 'games' in view ? view.profile.provider : undefined;
}

export function Pending({ session }: Props) {
  if (session.operation !== 'identity' && session.operation !== 'identity-finish') return null;
  return (
    <>
      <Text style={s.light} accessibilityLiveRegion="polite">
        Verifying your account…
      </Text>
      {Platform.OS === 'web' && session.operation === 'identity' && (
        <InlineAction title="Cancel sign-in" act={session.cancelIdentity} tone="light" />
      )}
    </>
  );
}

function useProviders(load: boolean) {
  const [options, setOptions] = useState<IdentityOptions>();
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    if (!load || failed || options) return;
    let current = true;
    void request<IdentityOptions>('identity').then(
      (result) => {
        if (current) setOptions(result);
      },
      (error) => {
        if (!current) return;
        if (error instanceof MissingRoute) setOptions({ providers: [] });
        else setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [load, failed, options]);
  return {
    providers: options?.providers ?? [],
    retry: failed ? (
      <Pressable
        accessibilityRole="button"
        onPress={() => setFailed(false)}
        style={{ minHeight: 44, alignItems: 'center', justifyContent: 'center' }}
      >
        <Text style={s.light}>Retry sign-in options</Text>
      </Pressable>
    ) : null,
  };
}

function Methods({
  session,
  providers,
  link = false,
  returnOnly = false,
}: Props & IdentityOptions & { link?: boolean; returnOnly?: boolean }) {
  const [creating, setCreating] = useState(false);
  const [name, setName] = useState('');
  const disabled = session.busy || (creating && !name.trim());
  const act = (provider: Provider) =>
    session.identity(
      provider,
      link ? 'link' : creating ? 'create' : 'signIn',
      creating ? name.trim() : undefined,
    );
  return (
    <>
      <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
        {link ? 'Keep this profile' : creating ? 'New profile' : 'Welcome back'}
      </Text>
      <Text style={s.light}>
        {link
          ? 'Link your account to keep your games across devices. This replaces guest recovery codes and resets push alerts on this device.'
          : creating
            ? 'Pick a nickname for friends to see. Already playing as a guest? Go back, tap your avatar, and link your account to keep those games.'
            : 'Sign in with the account you linked. This signs out your previous session.'}
      </Text>
      {creating && (
        <TextInput
          style={s.field}
          placeholder="New profile nickname"
          accessibilityLabel="New profile nickname"
          maxLength={20}
          value={name}
          onChangeText={setName}
          editable={!session.busy}
          autoCorrect={false}
          placeholderTextColor="#54636c"
        />
      )}
      {providers.includes('apple') && <Apple act={() => act('apple')} disabled={disabled} />}
      {providers.includes('google') && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Continue with Google"
          onPress={() => act('google')}
          disabled={disabled}
          style={({ pressed }) => [
            {
              flexDirection: 'row',
              backgroundColor: '#f2f2f2',
              alignItems: 'center',
              justifyContent: 'center',
              paddingHorizontal: 10,
              minHeight: 52,
              borderRadius: 12,
              opacity: pressed || disabled ? 0.65 : 1,
            },
          ]}
        >
          <Image
            aria-hidden
            source={require('../../assets/google-signin.png')}
            style={{ width: 44, height: 44 }}
          />
          <Text style={{ fontWeight: '500', fontSize: 16, color: '#1f1f1f', flexShrink: 1 }}>
            Continue with Google
          </Text>
        </Pressable>
      )}
      <Pending session={session} />
      {!link && !returnOnly && (
        <Tool
          label={creating ? 'Use an existing profile' : 'Create a new profile'}
          disabled={session.busy}
          act={() => setCreating(!creating)}
        />
      )}
    </>
  );
}

export function SignIn({ session, returnOnly }: Props & { returnOnly?: boolean }) {
  const [open, setOpen] = useState(false);
  const { providers, retry } = useProviders(session.initialized);
  if (!providers.length) return retry;
  return (
    <>
      {open && <Methods session={session} providers={providers} returnOnly={returnOnly} />}
      <Tool
        label={
          open ? 'Close sign-in' : `Sign in with ${providers.map((p) => labels[p]).join(' or ')}`
        }
        expanded={open}
        symbol={open ? 'xmark' : 'person.crop.circle'}
        disabled={session.busy}
        act={() => setOpen(!open)}
      />
    </>
  );
}

export function Connections({ session }: Props) {
  const [confirm, setConfirm] = useState<'disconnect' | 'link' | 'out'>();
  const provider = linked(session);
  const view = session.guest?.view;
  const pilot = view && 'games' in view && !!view.pilot;
  const { providers, retry } = useProviders(!!pilot && !provider);
  if (!pilot) return null;
  return (
    <>
      {provider && (
        <Text style={s.light}>
          Connected to {labels[provider]}. Use it to return on another device.
        </Text>
      )}
      {confirm === 'link' ? (
        <Methods session={session} providers={providers} link />
      ) : confirm === 'disconnect' && provider ? (
        <>
          <Text style={s.light}>
            Confirm with {labels[provider]} to disconnect. Your games stay right here as a guest
            profile. Save a new recovery code before you leave.
          </Text>
          <Button
            compact
            title="Verify and disconnect"
            disabled={session.busy}
            color={gold}
            act={() => session.identity(provider, 'disconnect')}
          />
          <Pending session={session} />
        </>
      ) : confirm === 'out' ? (
        <>
          <Text style={s.light}>
            {provider
              ? 'Sign in again to get back to your games.'
              : 'Save a recovery code before signing out. You’ll need it to get back in.'}
          </Text>
          <Button
            compact
            title="Confirm sign out"
            act={session.signOut}
            disabled={session.busy}
            color={gold}
          />
        </>
      ) : (
        <>
          {retry}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 }}>
            {(provider || !!providers.length) && (
              <InlineAction
                icon="link"
                tone="light"
                title={
                  provider
                    ? `Disconnect ${labels[provider]}`
                    : `Connect ${providers.map((p) => labels[p]).join(' or ')}`
                }
                disabled={session.busy}
                act={() => setConfirm(provider ? 'disconnect' : 'link')}
              />
            )}
            <InlineAction
              title="Sign out"
              icon="rectangle.portrait.and.arrow.right"
              act={() => setConfirm('out')}
              tone="light"
              disabled={session.busy}
            />
          </View>
        </>
      )}
      {!!confirm && (
        <InlineAction
          title="Cancel"
          act={() => setConfirm(undefined)}
          tone="light"
          disabled={session.busy}
        />
      )}
    </>
  );
}
