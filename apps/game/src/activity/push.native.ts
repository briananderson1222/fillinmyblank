import type { ActivityFeed, PushRegistration } from '@fimb/contracts';
import { applicationId } from 'expo-application';
import * as Notifications from 'expo-notifications';
import * as SecureStore from 'expo-secure-store';
import { useEffect, useEffectEvent } from 'react';
import { AppState, Platform } from 'react-native';
import { request } from '../client';
import { isActivityTap, registerWithConsent } from './consent';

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

async function permitted() {
  const permission = await Notifications.getPermissionsAsync();
  if (!permission.granted || permission.ios?.allowsAlert === false) return false;
  if (Platform.OS === 'android') {
    const channel = await Notifications.getNotificationChannelAsync('activity');
    if (channel?.importance === Notifications.AndroidImportance.NONE) return false;
  }
  return true;
}

export async function forgetPush() {
  await SecureStore.deleteItemAsync(marker);
}

async function revoke(token: string, registration: string) {
  await request('activity/device/remove', token, { registration });
  if ((await SecureStore.getItemAsync(marker)) === registration) await forgetPush();
}

export async function enablePush(
  offer: Offer,
  token: string,
  revision: number,
  current: () => boolean,
) {
  if (!supportsPush(offer) || (Platform.OS !== 'android' && Platform.OS !== 'ios')) return false;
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
        ios: { allowAlert: true, allowBadge: false, allowSound: false },
      });
      return permitted();
    },
    async address() {
      // Pin Expo's standard endpoint explicitly. This disables the SDK's
      // automatic provider re-registration after app restart or token changes.
      return (
        await Notifications.getExpoPushTokenAsync({
          projectId: offer.projectId,
          baseUrl: 'https://exp.host/--/api/v2/',
        })
      ).data;
    },
    register: (body) => request<PushRegistration>('activity/device', token, body),
  });
  if (!registered) return false;
  try {
    await SecureStore.setItemAsync(marker, registered.registration);
  } catch {
    await revoke(token, registered.registration);
    throw new Error('Unable to save notification settings');
  }
  return true;
}

export function useActivityPush(token: string | undefined, onOpenActivity: () => void) {
  const open = useEffectEvent(onOpenActivity);
  useEffect(() => {
    if (!enabled || !token) return;
    let active = true;
    let last: string | undefined;
    function handle(response: Notifications.NotificationResponse | null) {
      if (!active || response?.actionIdentifier !== Notifications.DEFAULT_ACTION_IDENTIFIER) return;
      const { identifier, content } = response.notification.request;
      if (last === identifier || !isActivityTap(content.data)) return;
      last = identifier;
      Notifications.clearLastNotificationResponse();
      open();
    }
    const taps = Notifications.addNotificationResponseReceivedListener(handle);
    handle(Notifications.getLastNotificationResponse());
    async function checkPermission() {
      const registration = await SecureStore.getItemAsync(marker);
      if (registration && token && !(await permitted()) && active)
        await revoke(token, registration);
    }
    const check = () =>
      void checkPermission().catch(() => {
        // Offline revocation retries on the next foreground transition.
      });
    check();
    const state = AppState.addEventListener('change', (next) => {
      if (next === 'active') check();
    });
    return () => {
      active = false;
      taps.remove();
      state.remove();
    };
  }, [token]);
}
