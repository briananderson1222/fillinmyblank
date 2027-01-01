import type { Diagnostic } from '@fimb/contracts';
import { Platform } from 'react-native';
import { nativeBuildVersion } from 'expo-application';
import { preferences } from './feedback/preferences';
import { demoPlayer } from './review';
import { origin } from './origin';

const sent = new Set<Diagnostic['kind']>();
// Once per launch per signal. No player token, persistent queue, replay or retry.
export function report(kind: Diagnostic['kind']) {
  if (demoPlayer() || !preferences().diagnostics || sent.has(kind)) return;
  sent.add(kind);
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 3000);
    void fetch(`${origin}/v1/diagnostics`, {
      method: 'POST',
      credentials: 'omit',
      referrerPolicy: 'no-referrer',
      redirect: 'error',
      signal: controller.signal,
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        kind,
        platform: Platform.OS,
        build: Platform.OS === 'web' ? 0 : Number(nativeBuildVersion ?? 0),
      }),
    })
      .catch(() => {})
      .finally(() => clearTimeout(timer));
  } catch {
    // Diagnostics must never interrupt gameplay or replace the original failure.
  }
}

type Handler = (error: Error, fatal?: boolean) => void;
export function installDiagnostics() {
  if (Platform.OS === 'web') {
    window.addEventListener('error', () => report('unhandled'));
    window.addEventListener('unhandledrejection', () => report('rejection'));
    return;
  }
  const utils = (
    globalThis as typeof globalThis & {
      ErrorUtils?: { getGlobalHandler: () => Handler; setGlobalHandler: (fn: Handler) => void };
    }
  ).ErrorUtils;
  const previous = utils?.getGlobalHandler();
  if (utils && previous)
    utils.setGlobalHandler((error, fatal) => {
      try {
        report(fatal ? 'fatal' : 'unhandled');
      } finally {
        previous(error, fatal);
      }
    });
}
