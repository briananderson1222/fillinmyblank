import { useEffect, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import type { IdentityOptions, Provider } from '@fimb/contracts';
import { gold, paper } from '../card-motion';
import { MissingRoute, request } from '../client';
import { Button, s } from '../home/play';
import type { useSession } from '../home/use-session';
import { InlineAction } from '../social/InlineAction';
import { DemoConnections } from './Demo';
import { Email } from './Email';
import { Apple } from './Apple';
import { Google } from './ProviderButton';

type Props = { session: ReturnType<typeof useSession> };
export const labels = { apple: 'Apple', google: 'Google', email: 'email' };

function profile(session: Props['session']) {
  const view = session.guest?.view;
  return view && 'games' in view ? view.profile : undefined;
}

export function connected(session: Props['session']): Provider[] {
  const player = profile(session);
  return player?.providers ?? (player?.provider ? [player.provider] : []);
}

export function linked(session: Props['session']) {
  return profile(session)?.provider;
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
    loading: !options && !failed,
    providers: options?.providers ?? [],
    retry: failed ? (
      <Pressable
        accessibilityRole="button"
        onPress={() => setFailed(false)}
        style={{
          alignSelf: 'center',
          minHeight: 48,
          alignItems: 'center',
          justifyContent: 'center',
        }}
      >
        <Text style={s.light}>Retry sign-in options</Text>
      </Pressable>
    ) : null,
  };
}

type Entry = Props & { returnOnly?: boolean; invite?: string };

function Methods({
  session,
  providers,
  link,
  returnOnly = false,
  invite,
}: Entry & IdentityOptions & { link?: 'profile' | 'quickPlay' | 'additional' }) {
  const quickPlay = link === 'quickPlay';
  const [email, setEmail] = useState(false);
  const act = (provider: Provider) =>
    link
      ? session.identity(provider, 'link')
      : session.identity(
          provider,
          'signIn',
          returnOnly ? undefined : { createIfMissing: true, invite },
        );
  return (
    <>
      {link === 'additional' ? (
        <Text style={s.light}>
          Choose another way to sign in to this profile. You’ll keep your games and rewards. Push
          alerts will reset.
        </Text>
      ) : (
        link && (
          <>
            <Text accessibilityRole="header" style={[s.h2, { color: paper }]}>
              {quickPlay ? 'Quick play & parties' : 'Keep this profile'}
            </Text>
            <Text style={s.light}>
              {quickPlay
                ? 'Connect an account first. You’ll keep this profile and choose when to join.'
                : 'Connect your account to keep your games across devices.'}{' '}
              This replaces guest recovery codes and resets push alerts on this device.
            </Text>
          </>
        )
      )}
      <View style={{ alignItems: 'center', gap: 8 }}>
        {!link && (
          <View
            style={{
              flexDirection: 'row',
              alignItems: 'center',
              width: '100%',
              maxWidth: 320,
              gap: 12,
            }}
          >
            <View style={{ flex: 1, height: 1, backgroundColor: '#385466' }} />
            <Text
              style={[
                s.light,
                { color: '#c4dadb', fontWeight: '600', flexShrink: 1, textAlign: 'center' },
              ]}
            >
              {returnOnly ? 'Sign in' : 'Sign in or create a profile'}
            </Text>
            <View style={{ flex: 1, height: 1, backgroundColor: '#385466' }} />
          </View>
        )}
        {email ? (
          <Email
            session={session}
            intent={link ? 'link' : 'signIn'}
            returnOnly={returnOnly}
            cancel={link && !quickPlay ? undefined : () => setEmail(false)}
          />
        ) : (
          <View style={[s.actionRow, { columnGap: 12 }]}>
            {providers.includes('apple') && (
              <Apple act={() => act('apple')} disabled={session.busy} />
            )}
            {providers.includes('google') && (
              <Google act={() => act('google')} disabled={session.busy} />
            )}
            {providers.includes('email') && (
              <Pressable
                accessibilityLabel={link ? 'Connect with email' : 'Sign in with email'}
                accessibilityRole="button"
                disabled={session.busy}
                onPress={() => setEmail(true)}
                style={({ pressed }) => ({
                  minHeight: 48,
                  minWidth: 48,
                  justifyContent: 'center',
                  opacity: pressed || session.busy ? 0.6 : 1,
                })}
              >
                <View
                  style={{
                    backgroundColor: '#fff',
                    minHeight: 44,
                    paddingHorizontal: 12,
                    borderRadius: 4,
                    alignItems: 'center',
                    justifyContent: 'center',
                  }}
                >
                  <Text style={{ fontWeight: '700', fontSize: 16, color: '#142736' }}>Email</Text>
                </View>
              </Pressable>
            )}
          </View>
        )}
      </View>
      {!email && <Pending session={session} />}
    </>
  );
}

export function SignIn(props: Entry) {
  const { providers, retry } = useProviders(props.session.initialized);
  return providers.length ? <Methods {...props} providers={providers} /> : retry;
}

export function QuickPlayLink({ session }: Props) {
  const { providers, retry, loading } = useProviders(true);
  if (providers.length) return <Methods session={session} providers={providers} link="quickPlay" />;
  return (
    <>
      <Text style={s.light} accessibilityLiveRegion="polite">
        {loading
          ? 'Loading sign-in options…'
          : 'Quick play needs a connected account. Sign-in is unavailable right now.'}
      </Text>
      {retry}
    </>
  );
}

export function SaveSeat({ session }: Props) {
  const { providers } = useProviders(true);
  const [connecting, setConnecting] = useState(false);
  if (!providers.length) return null;
  return (
    <View style={{ gap: 6 }}>
      {connecting ? (
        <Methods link="profile" session={session} providers={providers} />
      ) : (
        <Text style={[s.light, { textAlign: 'center' }]}>
          {Platform.OS === 'web'
            ? 'Keep your games after you close this tab.'
            : 'Keep your games when you switch phones.'}
        </Text>
      )}
      <View style={s.actionRow}>
        {!connecting && (
          <Button title="Save your seat" act={() => setConnecting(true)} disabled={session.busy} />
        )}
        <InlineAction
          title="Not now"
          tone="light"
          act={session.dismissSave}
          disabled={session.busy}
        />
      </View>
    </View>
  );
}

function Verify({ session, choices }: Props & { choices: Provider[] }) {
  const [email, setEmail] = useState(false);
  if (email) return <Email session={session} intent="verify" />;
  return (
    <>
      <View style={s.actionRow}>
        {choices.map((method) => (
          <Button
            key={method}
            title={`Verify ${labels[method]}`}
            disabled={session.busy}
            act={() => (method === 'email' ? setEmail(true) : session.identity(method, 'verify'))}
          />
        ))}
      </View>
      <Pending session={session} />
    </>
  );
}

export function Connections({ session }: Props) {
  const [confirm, setConfirm] = useState<Provider | 'link' | 'out'>();
  const provider = linked(session);
  const methods = connected(session);
  const view = session.guest?.view;
  const pilot = view && 'games' in view && !!view.pilot;
  const { providers, retry, loading } = useProviders(!!pilot && !session.demo);
  if (session.demo)
    return <DemoConnections session={session} methods={methods} current={provider} />;
  if (!pilot) return null;
  const available = providers.filter((p) => !methods.includes(p));
  const usable = methods.filter((p) => providers.includes(p));
  const multiple = methods.length > 1;
  const needsProof = provider && (profile(session)?.linkUntil ?? 0) <= Date.now();
  const switching = multiple && confirm === provider;
  return (
    <>
      {provider && (
        <Text style={s.light}>
          Signed in with {labels[provider]}.
          {multiple &&
            ` Also connected to ${methods
              .filter((p) => p !== provider)
              .map((p) => labels[p])
              .join(' and ')}.`}
        </Text>
      )}
      {confirm === 'link' ? (
        needsProof ? (
          <>
            <Text style={s.light}>
              Verify a connected method first. Then choose Add sign-in within five minutes.
            </Text>
            <Verify session={session} choices={usable} />
          </>
        ) : (
          <Methods
            session={session}
            providers={available}
            link={provider ? 'additional' : 'profile'}
          />
        )
      ) : confirm === 'out' ? (
        <>
          <Text style={s.light}>
            {provider
              ? 'Sign in again with a connected method to get back to your games.'
              : 'Save a recovery code before signing out. You’ll need it to get back in.'}
          </Text>
          <Button
            title="Confirm sign out"
            act={session.signOut}
            disabled={session.busy}
            color={gold}
          />
        </>
      ) : confirm && switching ? (
        <>
          <Text style={s.light}>
            Verify another sign-in to keep access. Then choose Disconnect {labels[confirm]} again.
          </Text>
          <Verify session={session} choices={usable.filter((p) => p !== provider)} />
        </>
      ) : confirm ? (
        <>
          <Text style={s.light}>
            Confirm with {labels[confirm]} to disconnect.{' '}
            {multiple
              ? 'Your other sign-ins, games and rewards stay connected.'
              : 'This removes any gaming links and keeps your games as a guest. Save a new recovery code before you leave.'}
          </Text>
          {confirm === 'email' ? (
            <Email session={session} intent="disconnect" />
          ) : (
            <>
              <Button
                title="Verify and disconnect"
                disabled={session.busy}
                color={gold}
                act={() => session.identity(confirm, 'disconnect')}
              />
              <Pending session={session} />
            </>
          )}
        </>
      ) : (
        <>
          {retry}
          {!loading && !retry && methods.length > usable.length && (
            <Text style={s.light}>Some connected sign-ins are temporarily unavailable.</Text>
          )}
          <View style={{ flexDirection: 'row', flexWrap: 'wrap', columnGap: 12 }}>
            {!!available.length && (!needsProof || !!usable.length) && (
              <InlineAction
                icon="link"
                tone="light"
                title={
                  provider
                    ? 'Add sign-in'
                    : available.includes('email')
                      ? 'Connect an account'
                      : `Connect ${available.map((p) => labels[p]).join(' or ')}`
                }
                disabled={session.busy}
                act={() => setConfirm('link')}
              />
            )}
            {methods.map((method) => (
              <InlineAction
                key={method}
                tone="light"
                title={`Disconnect ${labels[method]}`}
                disabled={
                  session.busy || !usable.includes(method) || (multiple && usable.length < 2)
                }
                act={() => setConfirm(method)}
              />
            ))}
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
          act={() => {
            session.clearError();
            setConfirm(undefined);
          }}
          tone="light"
          disabled={session.busy}
        />
      )}
    </>
  );
}
