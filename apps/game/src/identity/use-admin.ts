import type { AdminHandoff, AdminTicket } from '@fimb/contracts';
import { useCallback, useEffect, useRef, useState } from 'react';
import { Platform } from 'react-native';
import { Expired, request } from '../client';
import { origin } from '../origin';

export type AdminChallenge = AdminHandoff & { expires: number };
const game = 'https://game.fillinmyblank.com';
const eligible = () =>
  // Expo folds this check at build time so same-origin exports omit the public API.
  process.env.EXPO_PUBLIC_API_URL !== '' &&
  Platform.OS === 'web' &&
  window.top === window &&
  location.href === `${game}/` &&
  origin === 'https://api.fillinmyblank.com';

export function useAdmin() {
  const [challenge, setChallenge] = useState<AdminChallenge>();
  const current = useRef<AdminChallenge | undefined>(undefined);
  const resume = useCallback((next?: AdminChallenge) => {
    current.current =
      next && eligible() && /^[\w-]{43}$/.test(next.nonce) && next.expires > Date.now()
        ? next
        : undefined;
    setChallenge(current.current);
  }, []);

  useEffect(() => {
    if (Platform.OS !== 'web') return;
    function read() {
      const fragment = location.hash;
      if (fragment.startsWith('#admin=')) {
        history.replaceState(history.state, '', location.pathname + location.search);
        resume({ nonce: fragment.slice(7), expires: Date.now() + 300000 });
      } else resume();
    }
    read();
    window.addEventListener('hashchange', read);
    return () => {
      current.current = undefined;
      window.removeEventListener('hashchange', read);
    };
  }, [resume]);

  async function send(token: string) {
    const expired = () => new Error('Start again from the admin site.');
    if (
      !challenge ||
      challenge !== current.current ||
      !eligible() ||
      challenge.expires <= Date.now()
    )
      throw expired();
    const data: AdminHandoff = { nonce: challenge.nonce };
    const result = await request<AdminTicket>('admin/handoff', token, data).catch((error) => {
      if (error instanceof Expired) throw error;
      throw new Error('Couldn’t open admin. Start again from the admin site.');
    });
    if (challenge !== current.current || !eligible()) return;
    if (
      challenge.expires <= Date.now() ||
      typeof result?.ticket !== 'string' ||
      !/^[\w-]+\.[\w-]+\.[\w-]{43}$/.test(result.ticket)
    )
      throw expired();
    location.replace(`https://admin.fillinmyblank.com/#ticket=${result.ticket}`);
  }
  return { challenge, resume, send };
}
