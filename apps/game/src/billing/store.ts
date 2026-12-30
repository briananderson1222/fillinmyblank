import type { BillingOptions, BillingProduct, BillingStore } from '@fimb/contracts';
import { applicationId } from 'expo-application';
import { nativeFlow } from './flow';
import { Linking, Platform } from 'react-native';

export const store: BillingStore = Platform.OS === 'ios' ? 'apple' : 'play';

export async function prices(options: BillingOptions): Promise<Record<string, string>> {
  if (applicationId !== options.appId) throw new Error();
  const iap = await import('expo-iap');
  if (!(await iap.initConnection())) throw new Error();
  try {
    const items = await iap.fetchProducts({ skus: options.offers.map((o) => o.sku), type: 'all' });
    return Object.fromEntries((items ?? []).map((i) => [i.id, i.displayPrice]));
  } finally {
    await iap.endConnection();
  }
}

export async function manage() {
  await Linking.openURL(
    store === 'apple'
      ? 'https://apps.apple.com/account/subscriptions'
      : 'https://play.google.com/store/account/subscriptions',
  );
}

export async function native(
  options: BillingOptions,
  product: BillingProduct | undefined,
  verify: (reference: string, subscription: boolean) => Promise<void>,
  current: () => boolean,
  signal: AbortSignal,
) {
  if (applicationId !== options.appId) throw new Error();
  const iap = await import('expo-iap');
  return nativeFlow(iap, store, options, product, verify, current, signal);
}

export async function hosted(
  _product: BillingProduct | 'manage',
  _send: unknown,
  _current: () => boolean,
) {
  throw new Error('Unavailable');
}
