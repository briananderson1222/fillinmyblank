import { useEffect, useRef, useState } from 'react';
import { Linking, Platform, Share, Text } from 'react-native';
import { Button, s } from '../home/play';
import { gameOrigin } from './game-origin';
import { inviteCode, inviteLink } from './invite';

const origin = gameOrigin(process.env.EXPO_PUBLIC_API_URL);
export const pastedInvite = (input: string) => inviteCode(input.trim(), origin) ?? '';

export function useInvitation(disabled: boolean, top: () => void) {
  const [pending, setPending] = useState<string>();
  const initialized = useRef(false);
  useEffect(() => {
    let active = true;
    function accept(url: string) {
      if (
        !active ||
        !(
          url.startsWith('fillinmyblank://join#') ||
          url.startsWith(`${origin}/#join=`) ||
          url.startsWith(`${origin}/join#join=`)
        )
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
        history.replaceState(
          history.state,
          '',
          (location.pathname === '/join' ? '/' : location.pathname) + location.search,
        );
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
  const url = inviteLink(code, origin);
  return (
    <PrivateShare value={url ?? code} label={url ? 'private invite' : 'invite code'} busy={busy} />
  );
}

export function PrivateShare({
  value,
  label,
  busy,
}: {
  value: string;
  label: string;
  busy: boolean;
}) {
  const [status, setStatus] = useState('');
  const [sharing, setSharing] = useState(false);
  const copy = Platform.OS === 'web' && typeof navigator.share !== 'function';
  async function share() {
    setSharing(true);
    setStatus('');
    try {
      if (Platform.OS !== 'web') await Share.share({ message: value });
      else if (!copy)
        await navigator.share(value.startsWith('https://') ? { url: value } : { text: value });
      else {
        await navigator.clipboard.writeText(value);
        setStatus('Copied. Share only with someone you trust.');
      }
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError'))
        setStatus('Couldn’t share. Select and copy the code instead.');
    } finally {
      setSharing(false);
    }
  }
  return (
    <>
      <Button
        title={`${copy ? 'Copy' : 'Share'} ${label}`}
        act={share}
        disabled={busy || sharing}
      />
      {!!status && (
        <Text accessibilityLiveRegion="polite" style={s.body}>
          {status}
        </Text>
      )}
    </>
  );
}
