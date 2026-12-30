import type { Inbox, Move, Session } from '@fimb/contracts';
import * as SecureStore from 'expo-secure-store';
import { Platform } from 'react-native';

const origin =
  process.env.EXPO_PUBLIC_API_URL ??
  (__DEV__ ? 'http://127.0.0.1:8787' : 'https://api.fillinmyblank.com');
const key = 'fimb.guest.v1';
const practiceKey = 'fimb.practice.v1';
export const readGuest = (practice = false) => {
  const slot = practice ? practiceKey : key;
  return Platform.OS === 'web'
    ? window.sessionStorage.getItem(slot)
    : SecureStore.getItemAsync(slot);
};
export async function saveGuest(token: string | null, practice = false) {
  const slot = practice ? practiceKey : key;
  if (Platform.OS === 'web') {
    if (token) window.sessionStorage.setItem(slot, token);
    else window.sessionStorage.removeItem(slot);
  } else if (token) await SecureStore.setItemAsync(slot, token);
  else await SecureStore.deleteItemAsync(slot);
}
export class Expired extends Error {}
async function request<T>(path: string, token?: string, payload?: unknown): Promise<T> {
  const response = await fetch(`${origin}/v1/${path}`, {
    method: payload ? 'POST' : 'GET',
    headers: {
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
      ...(payload ? { 'Content-Type': 'application/json' } : {}),
    },
    body: payload ? JSON.stringify(payload) : undefined,
  });
  if (response.status === 401) throw new Expired('This guest session ended.');
  if (!response.ok)
    throw new Error((await response.json()).error ?? 'Unable to play. Try refreshing.');
  return response.json();
}
export const enter = (name: string, invite?: string) =>
  request<Session>('sessions', undefined, { name, invite });
export const practice = () =>
  request<Session>('sessions', undefined, { name: 'Player', practice: true });
export const load = (token: string) => request<Inbox>('inbox', token);
export const submit = (token: string, move: Move) => request<Inbox>('moves', token, move);
