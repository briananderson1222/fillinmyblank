import { Alert, AppState, Platform } from 'react-native';
import { report } from '../diagnostics';
import { effect, prepare } from './player';
import * as SecureStore from 'expo-secure-store';
import { decodePreferences, preferences, updatePreferences, type Preferences } from './preferences';

const key = 'fimb.feedback.v1';
let saving = Promise.resolve();
let changed = false;

// Only these switches live on this device. No player or game data.
async function restore() {
  try {
    const raw =
      Platform.OS === 'web'
        ? window.localStorage.getItem(key)
        : await SecureStore.getItemAsync(key);
    if (!changed) {
      updatePreferences(decodePreferences(raw, Platform.OS === 'ios' || Platform.OS === 'android'));
      report('started');
    }
  } catch {
    // Storage may be blocked. The controls still work for this visit.
  }
}
void restore();
if (Platform.OS === 'web') {
  window.addEventListener('storage', (event) => {
    if ((event.key === key || event.key === null) && !decodePreferences(event.newValue).diagnostics)
      updatePreferences({ ...preferences(), diagnostics: false });
  });
}

export function toggle(setting: keyof Preferences) {
  changed = true;
  const next = { ...preferences(), [setting]: !preferences()[setting] };
  updatePreferences(next);
  saving = saving
    .then(async () => {
      const raw = JSON.stringify(next);
      if (Platform.OS === 'web') window.localStorage.setItem(key, raw);
      else await SecureStore.setItemAsync(key, raw);
    })
    .catch(async () => {
      if (setting !== 'diagnostics' || next.diagnostics) return;
      // Remove stale opt-in if a full preferences write failed.
      try {
        if (Platform.OS === 'web') window.localStorage.removeItem(key);
        else await SecureStore.deleteItemAsync(key);
      } catch {
        const message =
          'Reporting is off for this visit. Couldn’t save the change. Check Settings next time you open the game.';
        if (Platform.OS === 'web') window.alert(message);
        else Alert.alert('Diagnostics', message);
      }
    });
  if (setting === 'diagnostics' && next.diagnostics) report('started');
  if (setting === 'sound') {
    if (next.sound) void playSound(false).catch(() => {});
    else stopSound?.();
  }
  if (setting === 'haptics' && next.haptics) void tap(false).catch(() => {});
}

async function tap(confirmed: boolean) {
  if (Platform.OS === 'web') {
    navigator.vibrate?.(confirmed ? 22 : 10);
    return;
  }
  const haptics = require('expo-haptics') as typeof import('expo-haptics');
  if (Platform.OS === 'android') {
    // View.performHapticFeedback respects system settings and needs no VIBRATE grant.
    await haptics.performAndroidHapticsAsync(
      confirmed ? haptics.AndroidHaptics.Confirm : haptics.AndroidHaptics.Clock_Tick,
    );
  } else if (confirmed) await haptics.impactAsync(haptics.ImpactFeedbackStyle.Medium);
  else await haptics.selectionAsync();
}

let stopSound: (() => void) | undefined;
async function playSound(confirmed: boolean) {
  const ready = prepare();
  if (ready) await ready;
  if (!preferences().sound || AppState.currentState !== 'active') return;
  stopSound?.();
  const player = effect(
    confirmed ? require('../../assets/stamp.wav') : require('../../assets/flick.wav'),
    stop,
  );
  // One short-lived player, even when taps overlap. Bound failed decodes too.
  function stop() {
    if (stopSound !== stop) return;
    stopSound = undefined;
    clearTimeout(deadline);
    subscription.remove();
    player.release();
  }
  stopSound = stop;
  const deadline = setTimeout(stop, 1000);
  const subscription = AppState.addEventListener('change', (state) => {
    if (state !== 'active') stop();
  });
  player.play();
}

export function feedback(event: 'pick' | 'confirmed') {
  if (AppState.currentState !== 'active') return;
  const { sound, haptics } = preferences();
  // Neither permission nor decoder failures should affect a pick or a server response.
  if (sound) void playSound(event === 'confirmed').catch(() => {});
  if (haptics) void tap(event === 'confirmed').catch(() => {});
}
