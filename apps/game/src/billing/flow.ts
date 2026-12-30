import type { BillingOptions, BillingProduct, BillingStore } from '@fimb/contracts';
import type { ProductOrSubscription, Purchase } from 'expo-iap';

type SDK = Pick<
  typeof import('expo-iap'),
  | 'initConnection'
  | 'endConnection'
  | 'getAppTransactionIOS'
  | 'restorePurchases'
  | 'getAvailablePurchases'
  | 'requestPurchase'
  | 'purchaseUpdatedListener'
  | 'purchaseErrorListener'
  | 'fetchProducts'
  | 'finishTransaction'
>;

function planToken(item: ProductOrSubscription) {
  const plans = item.subscriptionOffers?.filter(
    (o) =>
      o.offerTokenAndroid &&
      !o.installmentPlanDetailsAndroid &&
      o.pricingPhasesAndroid?.pricingPhaseList.length === 1 &&
      o.pricingPhasesAndroid.pricingPhaseList[0].billingPeriod === 'P1M',
  );
  if (plans?.length !== 1) throw new Error();
  return plans[0].offerTokenAndroid as string;
}

// The bridge can return immediately and deliver the result through a listener later.
async function buy(
  iap: SDK,
  store: BillingStore,
  item: ProductOrSubscription,
  binding: string,
  subscription: boolean,
  signal?: AbortSignal,
) {
  const sku = item.id;
  const google = { skus: [sku], obfuscatedAccountId: binding };
  const apple = {
    sku,
    appAccountToken: binding,
    andDangerouslyFinishTransactionAutomatically: false,
  };
  const input =
    store === 'apple'
      ? { apple }
      : subscription
        ? { google: { ...google, subscriptionOffers: [{ sku, offerToken: planToken(item) }] } }
        : { google };
  const cleanup: (() => void)[] = [];
  try {
    return await new Promise<Purchase[]>((resolve, reject) => {
      const cancel = () => reject(new Error());
      const update = iap.purchaseUpdatedListener((p) => {
        if (p.productId === sku) resolve([p]);
      });
      cleanup.push(() => update.remove());
      const error = iap.purchaseErrorListener(cancel);
      cleanup.push(() => error.remove());
      const timeout = setTimeout(cancel, 120000);
      cleanup.push(() => clearTimeout(timeout));
      signal?.addEventListener('abort', cancel);
      cleanup.push(() => signal?.removeEventListener('abort', cancel));
      if (signal?.aborted) return cancel();
      iap
        .requestPurchase({ type: subscription ? 'subs' : 'in-app', request: input })
        .then((result) => {
          const matches = (Array.isArray(result) ? result : result ? [result] : []).filter(
            (p) => p.productId === sku,
          );
          if (matches.length) resolve(matches);
        }, cancel);
    });
  } finally {
    for (const remove of cleanup) remove();
  }
}

export async function nativeFlow(
  iap: SDK,
  store: BillingStore,
  options: BillingOptions,
  product: BillingProduct | undefined,
  verify: (reference: string, subscription: boolean) => Promise<void>,
  current: () => boolean,
  signal?: AbortSignal,
) {
  if (!current() || !(await iap.initConnection())) throw new Error();
  try {
    let purchases: Purchase[];
    if (product) {
      const offer = options.offers.find((item) => item.product === product);
      const live = options.mode === 'live';
      if (!offer || (store !== 'apple' && !(store === 'play' && live))) throw new Error();
      if (store === 'apple') {
        const app = await iap.getAppTransactionIOS();
        if (
          app?.environment !== (live ? 'Production' : 'Sandbox') ||
          app.bundleId !== options.appId ||
          app.revocationDate != null
        )
          throw new Error();
      }
      const type = product === 'club' ? 'subs' : 'in-app';
      const items = await iap.fetchProducts({ skus: [offer.sku], type });
      const item = items?.find((item) => item.id === offer.sku);
      if (!current() || !item || (offer.endsAt && offer.endsAt <= Date.now())) throw new Error();
      purchases = await buy(iap, store, item, options.binding, product === 'club', signal);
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
      if (
        !reference ||
        purchase.purchaseState !== 'purchased' ||
        (purchase.storeId !== store && !(store === 'play' && purchase.storeId === 'google'))
      ) {
        failed = true;
        continue;
      }
      try {
        await verify(reference, item.product === 'club');
        // In live mode Play is acknowledged server-side, after the durable grant.
        if (
          current() &&
          !(store === 'play' && options.mode === 'live') &&
          !('isAcknowledgedAndroid' in purchase && purchase.isAcknowledgedAndroid)
        )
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
