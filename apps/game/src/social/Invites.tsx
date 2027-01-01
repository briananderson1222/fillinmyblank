import { useCallback, useEffect, useRef, useState } from 'react';
import { Linking, Platform, Pressable, Share, StyleSheet, Text } from 'react-native';
import { linkedPage, type Destination } from '../home/routes';
import { InlineAction } from './InlineAction';
import { s } from '../home/play';
import { demoPlayer } from '../review';
import { gameOrigin } from './game-origin';
import { inviteCode, inviteLink } from './invite';

const origin = gameOrigin(process.env.EXPO_PUBLIC_API_URL);
export const pastedInvite = (input: string) => inviteCode(input.trim(), origin) ?? '';

export function useInvitation(disabled: boolean, top: () => void) {
  const [pending, setPending] = useState<string>();
  const [link, setLink] = useState<Destination>();
  const initialized = useRef(false);
  useEffect(() => {
    let active = true;
    function accept(url: string) {
      if (!active || disabled || demoPlayer()) return;
      const target = linkedPage(url, origin);
      if (target) {
        setPending(undefined);
        setLink(target);
        return;
      }
      if (!url.startsWith(`${origin}/join#join=`)) return;
      setLink(undefined);
      setPending(inviteCode(url, origin) ?? '');
      top();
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
  const resume = useCallback((code: string) => setPending(inviteCode(code, origin)), []);
  const dismiss = useCallback(() => setPending(undefined), []);
  return { pending, resume, dismiss, link, consume: () => setLink(undefined) };
}

export function ShareInvite({
  code,
  busy,
  showCode = false,
}: {
  code: string;
  busy: boolean;
  showCode?: boolean;
}) {
  const [revealed, reveal] = useState(false);
  if (demoPlayer())
    return (
      <Text style={s.body}>
        Review groups only include fictional players. Public invite links are disabled.
      </Text>
    );
  const web = Platform.OS === 'web';
  const shareable = inviteCode(code, origin) === code.toLowerCase();
  const url = inviteLink(code, origin);
  return (
    <>
      {shareable && (
        <PrivateShare
          value={url ?? code}
          label={url ? 'private invite' : 'invite code'}
          busy={busy}
        />
      )}
      {showCode && !web && (
        <Pressable
          accessibilityRole="button"
          aria-expanded={revealed}
          style={styles.toggle}
          onPress={() => reveal(!revealed)}
        >
          <Text style={styles.label}>{revealed ? 'Hide invite code' : 'Show invite code'}</Text>
        </Pressable>
      )}
      {showCode && (web || revealed) && (
        <Text selectable style={styles.code}>
          Invite code{'\n'}
          {code}
        </Text>
      )}
    </>
  );
}

const styles = StyleSheet.create({
  toggle: { minHeight: 48, justifyContent: 'center', alignSelf: 'flex-start', maxWidth: '100%' },
  label: { color: '#104e55', fontSize: 16, fontWeight: '600' },
  code: {
    backgroundColor: '#eee9dd',
    borderRadius: 10,
    padding: 10,
    fontSize: 14,
    lineHeight: 20,
    color: '#142736',
    fontFamily: Platform.select({ ios: 'Menlo', default: 'monospace' }),
  },
});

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
  if (demoPlayer()) return null;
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
        setStatus(
          label === 'friend code'
            ? 'Copied! Send it privately to a friend.'
            : 'Copied! Send it only to people you want in the group.',
        );
      }
    } catch (e) {
      if (!(e instanceof Error && e.name === 'AbortError'))
        setStatus('Couldn’t open sharing. Select and copy the code instead.');
    } finally {
      setSharing(false);
    }
  }
  return (
    <>
      <InlineAction
        icon={copy ? 'doc.on.doc' : 'square.and.arrow.up'}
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
