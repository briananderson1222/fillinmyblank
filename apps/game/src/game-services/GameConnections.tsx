import type { GameProvider, GameProof, GameServices } from '@fimb/contracts';
import { requireOptionalNativeModule } from 'expo';
import { useEffect, useRef, useState } from 'react';
import { Platform, Text, View } from 'react-native';
import { MissingRoute, request } from '../client';
import { origin } from '../origin';
import { Button, s } from '../home/play';
import { InlineAction } from '../social/InlineAction';

const native =
  Platform.OS === 'ios' || Platform.OS === 'android'
    ? requireOptionalNativeModule<{ proof(): Promise<GameProof> }>('FimbGameServices')
    : null;
const provider: GameProvider = Platform.OS === 'ios' ? 'gameCenter' : 'playGames';
const labels = { gameCenter: 'Game Center', playGames: 'Google Play Games' };
const title = labels[provider];

export function GameConnections({ token, busy }: { token: string; busy: boolean }) {
  if (!native || !origin.startsWith('https://')) return null;
  return <GamingProfile key={token} token={token} busy={busy} />;
}

function GamingProfile({ token, busy }: { token: string; busy: boolean }) {
  const [options, setOptions] = useState<GameServices>();
  const [error, setError] = useState('');
  const [confirm, ask] = useState(false);
  const [pending, setPending] = useState(false);
  const mounted = useRef(false);
  const sending = useRef(false);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  useEffect(() => {
    if (options || error) return;
    let current = true;
    void request<GameServices>('game-services', token).then(
      (result) => {
        if (current) setOptions(result);
      },
      (failure) => {
        if (current && !(failure instanceof MissingRoute))
          setError('Couldn’t load gaming profiles.');
      },
    );
    return () => {
      current = false;
    };
  }, [token, options, error]);

  const linked = options?.linked.includes(provider);
  async function change() {
    if (!native || !options || busy || sending.current) return;
    sending.current = true;
    setPending(true);
    setError('');
    ask(false);
    let sent = false;
    try {
      const proof = await native.proof();
      if (!mounted.current || proof.provider !== provider) return;
      sent = true;
      await request<void>(linked ? 'game-services/unlink' : 'game-services/link', token, proof);
      if (mounted.current)
        setOptions({
          ...options,
          linked: linked
            ? options.linked.filter((item) => item !== provider)
            : [...options.linked, provider],
        });
    } catch (failure) {
      if (!mounted.current) return;
      if (sent) setOptions(undefined);
      setError(
        sent && failure instanceof Error
          ? failure.message
          : `Couldn’t verify ${title}. Check your device account and try again.`,
      );
    } finally {
      sending.current = false;
      if (mounted.current) setPending(false);
    }
  }
  if (!options?.enabled.includes(provider) && !error) return null;
  return (
    <View style={{ gap: 6 }}>
      <Text style={s.light} accessibilityLiveRegion="polite">
        {error ||
          (pending
            ? `Verifying ${title}…`
            : linked
              ? `${title} connected.`
              : `Connect this device’s ${title} profile. It won’t sign you in or share your scores.`)}
      </Text>
      {options?.linked
        .filter((other) => other !== provider)
        .map((other) => (
          <Text key={other} style={s.light}>
            {labels[other]} connected. Manage on {other === 'gameCenter' ? 'iOS' : 'Android'}.
          </Text>
        ))}
      {!options ? (
        <InlineAction
          title="Reload gaming profiles"
          tone="light"
          disabled={busy}
          act={() => setError('')}
        />
      ) : confirm ? (
        <>
          <Text style={s.light}>
            Verify the same gaming profile to disconnect it. Your games and sign-in methods stay
            here.
          </Text>
          <View style={s.actionRow}>
            <Button title="Verify and disconnect" act={change} disabled={busy || pending} />
            <InlineAction
              title="Cancel"
              tone="light"
              act={() => ask(false)}
              disabled={busy || pending}
            />
          </View>
        </>
      ) : (
        <InlineAction
          title={`${linked ? 'Disconnect' : 'Connect'} ${title}`}
          tone="light"
          disabled={busy || pending}
          act={linked ? () => ask(true) : change}
        />
      )}
    </View>
  );
}
