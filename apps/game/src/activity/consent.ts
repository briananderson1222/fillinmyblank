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

export type PushStatus = Offer & { revision: number };

// Checking an installation never requests permission or creates fresh consent.
// A Keychain marker can survive iOS app deletion. Treat it as revoke-only.
export async function syncInstallation(
  saved: string,
  installed: number,
  actions: {
    current: () => boolean;
    permitted: () => Promise<boolean>;
    revoke: (registration: string) => Promise<void>;
    status: (registration: string) => Promise<PushStatus | undefined>;
    supports: (offer: Offer) => boolean;
    rotate?: (offer: PushStatus, registration: string) => Promise<void>;
    open?: () => void;
  },
) {
  const [registration, stamp] = saved.split('/');
  if (!registration || !actions.current()) return;
  if (!Number.isFinite(installed) || String(installed) !== stamp || !(await actions.permitted())) {
    if (actions.current()) await actions.revoke(registration);
    return;
  }
  if (!actions.current() || !(actions.rotate || actions.open)) return;
  const offer = await actions.status(registration);
  if (!offer?.registered || !actions.current() || !actions.supports(offer)) return;
  actions.open?.();
  await actions.rotate?.(offer, registration);
}
