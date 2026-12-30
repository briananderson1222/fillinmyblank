import type { BillingOptions, BillingProduct, BillingStore } from '@fimb/contracts';
import { nativeFlow } from './flow';
import { Platform } from 'react-native';

export const store: BillingStore =
  Platform.OS === 'web' ? 'stripe' : Platform.OS === 'ios' ? 'apple' : 'play';

export async function native(
  options: BillingOptions,
  product: BillingProduct | undefined,
  verify: (reference: string, subscription: boolean) => Promise<void>,
  current: () => boolean,
) {
  const iap = await import('expo-iap');
  return nativeFlow(iap, store, options, product, verify, current);
}
