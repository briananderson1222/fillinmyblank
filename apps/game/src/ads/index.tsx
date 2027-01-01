import type { RewardedStatus } from '@fimb/contracts';
import { useEffect, useEffectEvent, useRef, useState } from 'react';
import { Platform, Pressable, Text, View } from 'react-native';
import { actionTarget } from '../action-target';
import { ink, mint, paper } from '../card-motion';
import { request } from '../client';
import { automaticCredit, available, type OfferProps, rewards, watch } from './flow';
import { build, load, privacy } from './provider';

export function RewardedOffer(props: OfferProps) {
  if (!props.token || (!props.supporter && !build)) return null;
  return props.supporter ? <Credit {...props} /> : <Offer {...props} />;
}

function Credit({ token, disabled, refresh }: OfferProps) {
  const update = useEffectEvent(refresh);
  // A successful credit refreshes the shop and briefly disables its actions.
  // Do not restart the claim when that refresh completes.
  const settled = useRef('');
  useEffect(() => {
    if (disabled || settled.current === token) return;
    const controller = new AbortController();
    void automaticCredit(rewards(request, token, Platform.OS), controller.signal, async () => {
      settled.current = token;
      await update();
    })
      .then(() => {
        if (!controller.signal.aborted) settled.current = token;
      })
      .catch(() => {});
    return () => controller.abort();
  }, [token, disabled]);
  return null;
}

const pending = 'Waiting for the server to confirm your coins.';
function Offer({ token, disabled, refresh }: OfferProps) {
  const [session, setSession] = useState<{
    token: string;
    signal: AbortSignal;
    status: RewardedStatus;
  }>();
  const [message, setMessage] = useState('');
  const [phase, setPhase] = useState<'offer' | 'changed' | 'checking'>('offer');
  const [busy, setBusy] = useState(false);
  const running = useRef(false);
  useEffect(() => {
    const controller = new AbortController();
    const { signal } = controller;
    setSession(undefined);
    setPhase('offer');
    setMessage('');
    setBusy(false);
    running.current = false;
    void rewards(request, token, Platform.OS)
      .status()
      .then((status) => {
        if (
          !signal.aborted &&
          build &&
          status.mode === build.mode &&
          (available(status, build) ||
            (status.claimed === true &&
              (status.treatment === 'adult' || status.treatment === 'teen')))
        )
          setSession({ token, signal, status });
      })
      .catch(() => {});
    return () => controller.abort();
  }, [token]);
  if (!build || !session || session.token !== token) return null;

  const { status, signal } = session;
  const config = build;
  const api = rewards(request, token, Platform.OS);
  const locked = busy || disabled;
  async function act(action: 'watch' | 'check' | 'privacy') {
    if (locked || running.current || signal.aborted) return;
    running.current = true;
    setBusy(true);
    setMessage('');
    try {
      if (action === 'privacy') {
        const shown = await privacy(signal);
        if (!signal.aborted && !shown) setMessage('No additional privacy choices are available.');
        return;
      }
      if (action === 'watch') {
        const result = await watch(api, config, status, signal, load);
        if (signal.aborted) return;
        if (result === 'blocked')
          return setMessage('An ad isn’t available with these privacy settings.');
        if (result === 'closed') return setMessage('Ad closed early. You can try again.');
        if (result === 'changed') {
          setMessage('Offer changed. Reopen the shop to check availability.');
          setPhase('changed');
          return;
        }
        setPhase('checking');
        setMessage(pending);
      }
      const latest = await api.status();
      if (signal.aborted) return;
      if (latest.mode === config.mode && latest.claimed === true) {
        setSession({ token, signal, status: latest });
        setPhase('offer');
        setMessage(`Daily bonus confirmed. +${status.coins} Laugh Coins.`);
        await refresh();
      } else setMessage(pending);
    } catch {
      if (!signal.aborted)
        setMessage(
          action === 'privacy'
            ? 'Privacy choices aren’t ready. Try again in a moment.'
            : 'Couldn’t confirm that. Try again later.',
        );
    } finally {
      if (!signal.aborted) {
        running.current = false;
        setBusy(false);
      }
    }
  }
  const show = available(status, config) && phase === 'offer';
  function button(label: string, action: Parameters<typeof act>[0]) {
    return (
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ disabled: locked }}
        disabled={locked}
        onPress={() => act(action)}
        style={({ pressed }) => [
          actionTarget,
          {
            padding: 12,
            borderRadius: 14,
            opacity: pressed || locked ? 0.6 : 1,
            backgroundColor: action === 'privacy' ? 'transparent' : mint,
          },
        ]}
      >
        <Text
          style={{ fontSize: 16, fontWeight: '900', color: action === 'privacy' ? paper : ink }}
        >
          {label}
        </Text>
      </Pressable>
    );
  }
  return (
    <View style={{ gap: 6, paddingVertical: 10 }}>
      {show && (
        <Text style={{ color: paper, fontSize: 16 }}>
          {config.mode === 'test' ? 'Test ad · ' : ''}Watch one optional video for {status.coins}{' '}
          Laugh Coins. Once a day, after verification.
        </Text>
      )}
      <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 6 }}>
        {show && button('Watch video', 'watch')}
        {phase === 'checking' && button('Check bonus', 'check')}
        {button('Ad privacy choices', 'privacy')}
      </View>
      {(busy || message) && (
        <Text accessibilityLiveRegion="polite" style={{ color: paper, fontSize: 16 }}>
          {busy ? 'One moment…' : message}
        </Text>
      )}
    </View>
  );
}
