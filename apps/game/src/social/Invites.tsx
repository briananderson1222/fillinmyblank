import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Share, Text } from 'react-native';
import { Button, s } from '../home/play';
import { gameOrigin, inviteCode, inviteLink } from './invite';

const origin =
  Platform.OS === 'web' ? window.location.origin : gameOrigin(process.env.EXPO_PUBLIC_API_URL);
export const pastedInvite = (input: string) => inviteCode(input.trim(), origin) ?? '';

export function useInvitation(disabled: boolean, top: () => void) {
  const [pending, setPending] = useState<string>();
  const initialized = useRef(false);
  useEffect(() => {
    let active = true;
    function accept(url: string) {
      if (
        !active ||
        !(url.startsWith('fillinmyblank://join#') || url.startsWith(`${origin}/#join=`))
      )
        return;
      if (!disabled) {
        setPending(inviteCode(url, origin) ?? '');
        top();
      }
    }
    if (disabled) setPending(undefined);
    if (Platform.OS === 'web') {
      function read() {
        if (!location.hash.startsWith('#join=')) return;
        const url = location.href;
        history.replaceState(history.state, '', location.pathname + location.search);
        accept(url);
      }
      read();
      window.addEventListener('hashchange', read);
      return () => window.removeEventListener('hashchange', read);
    }
    let received = false;
    const listener = Linking.addEventListener('url', ({ url }) => {
      received = true;
      accept(url);
    });
    void Linking.getInitialURL()
      .then((url) => {
        if (!active || initialized.current) return;
        initialized.current = true;
        if (url && !received) accept(url);
      })
      .catch(() => {});
    return () => {
      active = false;
      listener.remove();
    };
  }, [disabled, top]);
  return { pending, dismiss: () => setPending(undefined) };
}

export function ShareInvite({ code, busy }: { code: string; busy: boolean }) {
  const [status, setStatus] = useState('');
  const url = inviteLink(code, origin);
  if (!url) return null;
  async function share(link: string) {
    setStatus('');
    try {
      if (Platform.OS !== 'web') await Share.share({ message: link });
      else if (navigator.share) await navigator.share({ url: link });
      else {
        await navigator.clipboard.writeText(link);
        setStatus('Private link copied.');
      }
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError'))
        setStatus('Select and copy the invite code above.');
    }
  }
  return (
    <>
      <Button title="Share private invite" act={() => share(url)} disabled={busy} />
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {status}
        </Text>
      )}
    </>
  );
}
