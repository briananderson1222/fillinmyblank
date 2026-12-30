import { useSyncExternalStore } from 'react';

export type Preferences = {
  sound: boolean;
  haptics: boolean;
  reduce: boolean;
  diagnostics: boolean;
};

export function decodePreferences(raw: string | null, native = false): Preferences {
  try {
    const value = JSON.parse(raw ?? 'null');
    return {
      sound: value?.sound === true,
      haptics: raw === null ? native : value?.haptics === true,
      reduce: value?.reduce === true,
      diagnostics: value?.diagnostics === true,
    };
  } catch {
    return { sound: false, haptics: false, reduce: false, diagnostics: false };
  }
}

let current = decodePreferences(null);
const listeners = new Set<() => void>();
export const preferences = () => current;
export function updatePreferences(next: Preferences) {
  current = next;
  for (const notify of listeners) notify();
}
function subscribe(notify: () => void) {
  listeners.add(notify);
  return () => listeners.delete(notify);
}
export function usePreferences() {
  return useSyncExternalStore(subscribe, preferences, preferences);
}
