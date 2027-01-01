import type { ActivityFeed, PushRegistration } from '@fimb/contracts';
import { applicationId, getInstallationTimeAsync } from 'expo-application';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useEffectEvent } from 'react';
import { AppState, Platform } from 'react-native';
import { request } from '../client';
import { isActivityTap, registerWithConsent, syncInstallation, type PushStatus } from './consent';

const project = process.env.EXPO_PUBLIC_PUSH_PROJECT_ID;
const enabled = project && process.env.EXPO_PUBLIC_API_URL?.startsWith('https://');
const marker = 'fimb.push.registration.v1';
type Offer = NonNullable<ActivityFeed['push']>;

export function supportsPush(offer: Offer) {
  return (
    !!enabled &&
    project === offer.projectId &&
    applicationId === offer.appId &&
    (Platform.OS === 'ios' || Platform.OS === 'android')
  );
}

async function prepareTurns() {
  // Android keeps the original channel's importance across upgrades. Leave
  // Activity quiet and never recreate a Turns channel the player silenced.
  if (!(await Notifications.getNotificationChannelAsync('turns'))) {
    await Notifications.setNotificationChannelAsync('turns', {
      name: 'Your turn',
      importance: Notifications.AndroidImportance.HIGH,
      lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
      enableVibrate: true,
      sound: 'default',
    });
  }
}

async function permitted() {
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted || permission.ios?.allowsAlert === false) return false;
  if (Platform.OS === 'android') {
    const channel = await Notifications.getNotificationChannelAsync('activity');
    if (!channel || channel.importance === Notifications.AndroidImportance.NONE) return false;
    await prepareTurns();
  }
  return true;
}

export async function forgetPush() {
  await SecureStore.deleteItemAsync(marker);
  if (enabled) {
    Notifications.clearLastNotificationResponse();
    await Notifications.dismissAllNotificationsAsync();
  }
}

async function revoke(token: string, registration: string) {
  await request('activity/device/remove', token, { registration });
  if ((await SecureStore.getItemAsync(marker))?.split('/')[0] === registration) await forgetPush();
}

async function address(rotation?: Notifications.DevicePushToken) {
  // Reuse the token on rotation. Calling the SDK again here can fire another listener.
  const token = rotation ?? (await Notifications.getDevicePushTokenAsync());
  if (token.type !== Platform.OS || typeof token.data !== 'string')
    throw new Error('Unexpected notification provider');
  return token.type === 'ios' ? token.data.toLowerCase() : token.data;
}

async function remember(
  token: string,
  registration: string,
  installed: number,
  current: () => boolean,
) {
  if (!current()) {
    await revoke(token, registration);
    return false;
  }
  try {
    await SecureStore.setItemAsync(marker, registration + '/' + installed);
  } catch {
    await revoke(token, registration);
    throw new Error('Unable to save notification settings');
  }
  if (!current()) {
    await revoke(token, registration);
    return false;
  }
  return true;
}

export async function enablePush(
  offer: Offer,
  token: string,
  revision: number,
  current: () => boolean,
) {
  if (!supportsPush(offer) || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return false;
  const installed = (await getInstallationTimeAsync()).getTime();
  const registered = await registerWithConsent(offer, revision, Platform.OS, {
    current,
    async prepareAndroid() {
      await Notifications.setNotificationChannelAsync('activity', {
        name: 'Activity',
        importance: Notifications.AndroidImportance.LOW,
        lockscreenVisibility: Notifications.AndroidNotificationVisibility.PRIVATE,
        enableVibrate: false,
        sound: null,
      });
    },
    async permission() {
      await Notifications.requestPermissionsAsync({
        ios: { allowAlert: true, allowBadge: false, allowSound: true },
      });
      return permitted();
    },
    address: () => address(),
    register: (body) => request<PushRegistration>('activity/device', token, body),
  });
  if (!registered) return false;
  return remember(token, registered.registration, installed, current);
}

export function useActivityPush(token: string | undefined, onOpenActivity: () => void) {
  const open = useEffectEvent(onOpenActivity);
  useEffect(() => {
    if (!enabled || !token) return;
    const bearer = token;
    let active = true;
    let last: string | undefined;
    let syncing = false;
    let refreshed = 0;
    async function sync(tap: boolean, device?: Notifications.DevicePushToken) {
      const saved = await SecureStore.getItemAsync(marker);
      if (!saved || !active) return;
      const installed = (await getInstallationTimeAsync()).getTime();
      const refresh = !tap && !syncing && (!!device || Date.now() - refreshed >= 86400000);
      if (refresh) syncing = true;
      try {
        await syncInstallation(saved, installed, {
          current: () => active,
          permitted,
          revoke: (id) => revoke(bearer, id),
          supports: supportsPush,
          status: (registration) =>
            request<PushStatus | undefined>('activity/device/status', bearer, { registration }),
          open: tap ? () => open() : undefined,
          rotate: refresh
            ? async (offer, registration) => {
                if (Platform.OS !== 'android' && Platform.OS !== 'ios') return;
                const next = await address(device);
                if (!active || (await SecureStore.getItemAsync(marker)) !== saved) return;
                const result = await request<PushRegistration>('activity/device', bearer, {
                  projectId: offer.projectId,
                  appId: offer.appId,
                  platform: Platform.OS,
                  permission: 'granted',
                  revision: offer.revision,
                  refresh: registration,
                  token: next,
                });
                if (result.registration !== registration) {
                  await remember(bearer, result.registration, installed, () => active);
                }
                refreshed = Date.now();
              }
            : undefined,
        });
      } finally {
        if (refresh) syncing = false;
      }
    }
    function handle(response: Notifications.NotificationResponse | null) {
      if (!active || response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const { identifier, content } = response.notification.request;
      if (last === identifier || !isActivityTap(content.data)) return;
      last = identifier;
      Notifications.clearLastNotificationResponse();
      void sync(true).catch(() => {
        /* Never navigate on a failed check. */
      });
    }
    const taps = Notifications.addNotificationResponseReceivedListener(handle);
    handle(Notifications.getLastNotificationResponse());
    const check = (device?: Notifications.DevicePushToken) =>
      void sync(false, device).catch(() => {
        // Offline revocation and rotation retry on the next foreground transition.
        refreshed = 0;
      });
    const rotation = Notifications.addPushTokenListener(check);
    check();
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => {
      active = false;
      rotation.remove();
      taps.remove();
      state.remove();
    };
  }, [token]);
}
