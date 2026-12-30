import type { BillingOptions, BillingProduct, BillingStore } from '@fimb/contracts';
import type { Purchase } from 'expo-iap';

type SDK = Pick<
  typeof import('expo-iap'),
  | 'initConnection'
  | 'endConnection'
  | 'getAppTransactionIOS'
  | 'restorePurchases'
  | 'getAvailablePurchases'
  | 'requestPurchase'
  | 'fetchProducts'
  | 'finishTransaction'
>;
export async function nativeFlow(
  iap: SDK,
  store: BillingStore,
  options: BillingOptions,
  product: BillingProduct | undefined,
  verify: (reference: string, subscription: boolean) => Promise<void>,
  current: () => boolean,
) {
  if (!current() || !(await iap.initConnection())) throw new Error();
  try {
    let purchases: Purchase[];
    if (product) {
      const offer = options.offers.find((item) => item.product === product);
      // Play's client cannot guarantee a test payment before showing checkout.
      if (store !== 'apple' || !offer) throw new Error();
      const app = await iap.getAppTransactionIOS();
      if (
        app?.environment !== 'Sandbox' ||
        app.bundleId !== options.appId ||
        app.revocationDate != null
      )
        throw new Error();
      const type = product === 'club' ? 'subs' : 'in-app';
      const items = await iap.fetchProducts({ skus: [offer.sku], type });
      if (!current() || !items?.some((item) => item.id === offer.sku)) throw new Error();
      const result = await iap.requestPurchase({
        type,
        request: {
          apple: {
            sku: offer.sku,
            appAccountToken: options.binding,
            andDangerouslyFinishTransactionAutomatically: false,
          },
        },
      });
      purchases = Array.isArray(result) ? result : result ? [result] : [];
      if (!purchases.some((p) => p.productId === offer.sku)) throw new Error();
    } else {
      if (!current()) return;
      await iap.restorePurchases();
      purchases = await iap.getAvailablePurchases({ onlyIncludeActiveItemsIOS: true });
    }
    let failed = false;
    for (const purchase of purchases) {
      if (!current()) return;
      const item = options.offers.find((o) => o.sku === purchase.productId);
      if (!item || (product && item.product !== product)) continue;
      const reference = store === 'apple' ? purchase.transactionId : purchase.purchaseToken;
      if (!reference || purchase.purchaseState !== 'purchased' || purchase.storeId !== store) {
        failed = true;
        continue;
      }
      try {
        await verify(reference, item.product === 'club');
        if (current() && !('isAcknowledgedAndroid' in purchase && purchase.isAcknowledgedAndroid))
          await iap.finishTransaction({ purchase, isConsumable: false });
      } catch {
        failed = true;
      }
    }
    if (failed) throw new Error();
  } finally {
    await iap.endConnection();
  }
}
