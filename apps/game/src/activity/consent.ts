import type { ActivityFeed, PushDevice, PushRegistration } from '@fimb/contracts';

type Offer = NonNullable<ActivityFeed['push']>;

export function isActivityTap(data: unknown) {
  return (
    !!data &&
    typeof data === 'object' &&
    Object.keys(data).length === 1 &&
    'screen' in data &&
    data.screen === 'activity'
  );
}

// The SDK and network are injected so tests never prompt or contact a provider.
export async function registerWithConsent(
  offer: Offer,
  revision: number,
  platform: PushDevice['platform'],
  actions: {
    prepareAndroid: () => Promise<void>;
    permission: () => Promise<boolean>;
    address: () => Promise<string>;
    current: () => boolean;
    register: (body: PushDevice) => Promise<PushRegistration>;
  },
) {
  if (platform === 'android') await actions.prepareAndroid();
  if (!actions.current() || !(await actions.permission()) || !actions.current()) return;
  const token = await actions.address();
  if (!actions.current()) return;
  return actions.register({
    token,
    projectId: offer.projectId,
    appId: offer.appId,
    platform,
    permission: 'granted',
    revision,
  });
}
