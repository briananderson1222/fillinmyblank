import { demoGuest, demoPlayer, demoRoute, demoToken, saveDemo } from './review';
import type { HomeFeed, Inbox, Move, Session } from '@fimb/contracts';
import { homeDigest } from '@fimb/contracts/home';
import { feedback } from './feedback';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';
import { origin } from './origin';
import { readPlayer, savePlayer } from './identity/web-session';
import { report } from './diagnostics';
const key = 'fimb.guest.v1';
const practiceKey = 'fimb.practice.v1';
export const readGuest = (practice = false) => {
  if (demoPlayer()) return Promise.resolve(demoGuest(practice) ?? null);
  const slot = practice ? practiceKey : key;
  if (Platform.OS !== 'web') return SecureStore.getItemAsync(slot);
  return practice ? sessionStorage.getItem(slot) : readPlayer(slot);
};
export async function saveGuest(token: string | null, practice = false, previous?: string) {
  if (demoToken(token ?? undefined) || demoToken(previous) || demoPlayer())
    return saveDemo(token, practice);
  const slot = practice ? practiceKey : key;
  if (Platform.OS === 'web') {
    if (!practice) return savePlayer(slot, token, previous);
    if (token) sessionStorage.setItem(slot, token);
    else window.sessionStorage.removeItem(slot);
  } else if (token) await SecureStore.setItemAsync(slot, token);
  else await SecureStore.deleteItemAsync(slot);
}
export class Expired extends Error {}
export const expiredMessage = (token: string) =>
  demoToken(token)
    ? 'Review session ended. Sign in again under Settings → Store review.'
    : 'You’ve been signed out. Sign in or use a recovery code to continue.';
export class MissingRoute extends Error {}
// Feature panels handle their own request feedback. Still invalidate the
// owning guest when another device recovers it, even if a panel is open.
const expiredListeners = new Set<(token: string) => void>();
export function onExpired(listener: (token: string) => void) {
  expiredListeners.add(listener);
  return () => {
    expiredListeners.delete(listener);
  };
}
// A rejected fetch cannot distinguish a blocked preflight from network loss.
// Stop signing later checks for this page load. Never retry the failed read.
let allowHomeDigest = true;
export async function request<T>(
  path: string,
  token?: string,
  payload?: unknown,
  method: 'GET' | 'POST' | 'PATCH' | 'DELETE' = payload === undefined ? 'GET' : 'POST',
  signal?: AbortSignal,
  digest?: string,
): Promise<T> {
  // A lost response can follow a committed move. Never retry writes automatically.
  const controller = new AbortController();
  const abort = () => controller.abort();
  signal?.addEventListener('abort', abort);
  const timeout = setTimeout(abort, 15000);
  const unavailable = () =>
    new Error(
      method === 'GET'
        ? 'Can’t reach the game right now. Check your connection and refresh.'
        : 'Couldn’t confirm that went through. Check your connection and refresh before trying again.',
    );
  try {
    const route = demoRoute(path, token);
    if (signal?.aborted) throw unavailable();
    const response = await fetch(`${origin}/v1/${route.path}`, {
      method,
      ...(route.path.startsWith('review/') ||
      path.startsWith('identity') ||
      path.startsWith('game-services') ||
      path === 'admin/handoff'
        ? {
            credentials: 'omit' as const,
            referrerPolicy: 'no-referrer' as const,
            redirect: 'error' as const,
          }
        : {}),
      ...(digest && { redirect: 'error' as const }),
      signal: controller.signal,
      headers: {
        ...(digest && { 'X-Home-Digest': digest }),
        ...(route.token ? { Authorization: `Bearer ${route.token}` } : {}),
        ...(payload ? { 'Content-Type': 'application/json' } : {}),
      },
      body: payload ? JSON.stringify(payload) : undefined,
    }).catch(() => {
      if (digest && !controller.signal.aborted) allowHomeDigest = false;
      if (!signal?.aborted && !route.path.startsWith('review/')) report('unreachable');
      throw unavailable();
    });
    // A superseded read must not notify session listeners, even if fetch completed.
    if (signal?.aborted) throw unavailable();
    if (response.status >= 500 && !route.path.startsWith('review/')) report('server');
    if (response.status === 401) {
      if (path === 'review/start')
        throw new Error('Check the store review password and try again.');
      if (!token)
        throw new Error(
          path === 'sessions/recover'
            ? 'That recovery code isn’t valid or was already used.'
            : 'Couldn’t sign you in. Try again.',
        );
      // A cancellable dashboard check handles expiry itself after checking
      // whether an intervening move superseded this response.
      if (!signal) for (const listener of expiredListeners) listener(token);
      throw new Expired(expiredMessage(token));
    }
    if (!response.ok) {
      const body = await response.json().catch(() => null);
      const message = body?.error ?? 'Couldn’t reach that round. Try refreshing.';
      if (response.status === 404 || response.status === 405) throw new MissingRoute(message);
      throw new Error(message);
    }
    if (response.status === 204) {
      // A generic 204 or an acknowledgement from a different GET proves nothing.
      if (
        digest &&
        (response.headers.get('Cache-Control') !== 'no-store' ||
          response.headers.get('X-Home-Unchanged') !== digest.split('.')[0])
      )
        throw unavailable();
      return undefined as T;
    }
    if (route.path === 'review/account') throw unavailable();
    if (route.path === 'review/start' || route.path === 'review/sessions') {
      const value = await response.json();
      if (typeof value?.token !== 'string' || !value.token) throw unavailable();
      return { token: `demo.${value.token}` } as T;
    }
    return await response.json().catch(() => {
      throw unavailable();
    });
  } finally {
    signal?.removeEventListener('abort', abort);
    clearTimeout(timeout);
  }
}
export const enter = (name: string, invite?: string) =>
  request<Session>('sessions', undefined, { name, invite });
export const joinGroup = (token: string, invite: string) =>
  request<unknown>('groups/join', token, { invite });
export const practice = (botCount: number) =>
  request<Session>('sessions', demoPlayer(), { name: 'Player', practice: true, botCount });
export const load = (token: string) => request<Inbox>('inbox', token);
export async function homePage(
  token: string,
  cursor?: string,
  signal?: AbortSignal,
  previous?: HomeFeed,
) {
  // Initial and manual reads must work even behind a fixed CORS allowlist.
  const json =
    previous && allowHomeDigest && Platform.OS === 'web' && !demoToken(token)
      ? JSON.stringify(previous)
      : undefined;
  // On small pages the extra upload and signing cost bought no time in Chrome.
  const digest =
    json && json.length >= 1024
      ? await homeDigest(token, cursor, json).catch(() => undefined)
      : undefined;
  const fresh = await request<HomeFeed | undefined>(
    cursor ? `home?cursor=${encodeURIComponent(cursor)}` : 'home',
    token,
    undefined,
    'GET',
    signal,
    digest,
  );
  if (fresh) return fresh;
  // Recreate the confirmed bytes so a move or local override during the GET
  // still goes through the same profile replacement and merge as a full read.
  if (fresh === undefined && digest && json) return JSON.parse(json) as HomeFeed;
  throw new Error('Couldn’t load your games. Try refreshing.');
}

export async function loadHome(token: string) {
  try {
    return await homePage(token);
  } catch (error) {
    // Older servers return plain text for an unknown endpoint. Never retry a move.
    if (error instanceof MissingRoute) return load(token);
    throw error;
  }
}

export async function submit(token: string, move: Move, circleId?: string) {
  const inbox = await request<Inbox>(
    circleId === undefined ? 'moves' : `games/${encodeURIComponent(circleId)}/moves`,
    token,
    move,
  );
  feedback('confirmed');
  return inbox;
}
