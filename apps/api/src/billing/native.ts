import { X509Certificate, createPrivateKey } from 'node:crypto';
import {
  type JWTVerifyGetKey,
  createRemoteJWKSet,
  SignJWT,
  decodeProtectedHeader,
  jwtVerify,
} from 'jose';
import { check, offers, type Catalog, type Evidence, type Store } from './store.ts';

interface NativeConfig extends Catalog {
  appId: string;
  accountId: string;

  privateKey: string;
}

async function getJson<T>(url: string, options: RequestInit) {
  const response = await fetch(url, {
    ...options,
    redirect: 'error',
    signal: AbortSignal.timeout(6000),
  });
  if (!response.ok) throw new Error('Store unavailable');
  return (await response.json()) as T;
}

function validAt(cert: X509Certificate, date: number) {
  return cert.validFromDate.getTime() <= date && date <= cert.validToDate.getTime();
}

// Notification signatures only select a lookup. Grants require an authenticated store response.
async function transaction(jws: string, root: X509Certificate) {
  const { x5c, alg } = decodeProtectedHeader(jws);
  check(alg === 'ES256' && x5c?.length === 3);
  const [leaf, intermediate, anchor] = x5c.map(
    (cert) => new X509Certificate(Buffer.from(cert, 'base64')),
  );
  check(
    root.raw.equals(anchor.raw) &&
      root.ca &&
      intermediate.ca &&
      !leaf.ca &&
      intermediate.checkIssued(root) &&
      intermediate.verify(root.publicKey) &&
      leaf.checkIssued(intermediate) &&
      leaf.verify(intermediate.publicKey),
  );
  const { payload } = await jwtVerify(jws, leaf.publicKey, { algorithms: ['ES256'] });
  const date = payload.signedDate;
  check(
    typeof date === 'number' &&
      Number.isSafeInteger(date) &&
      date <= Date.now() + 60000 &&
      [leaf, intermediate, root].every((cert) => validAt(cert, date)),
  );
  return payload;
}

export function appleStore(config: NativeConfig & { keyId: string; root: string }): Store {
  const { appId, accountId, mode, club, keyId } = config;
  const environment = mode === 'live' ? 'Production' : 'Sandbox';
  const host = mode === 'live' ? 'api.storekit.apple.com' : 'api.storekit-sandbox.apple.com';
  const catalog = offers(config);
  const key = createPrivateKey(config.privateKey);
  const root = new X509Certificate(Buffer.from(config.root, 'base64'));
  check(root.ca && key.asymmetricKeyType === 'ec');
  return {
    id: 'apple',
    mode,
    appId,
    accountId,
    offers: catalog,
    async notification(body) {
      const outer = await transaction(JSON.parse(body).signedPayload, root);
      const data = outer.data as {
        bundleId?: string;
        environment?: string;
        signedTransactionInfo?: string;
      };
      check(data?.bundleId === appId && data.environment === environment);
      if (!data.signedTransactionInfo) return null;
      const inner = await transaction(data.signedTransactionInfo, root);
      check(
        inner.bundleId === appId &&
          inner.environment === environment &&
          typeof inner.transactionId === 'string',
      );
      return { reference: inner.transactionId, subscription: inner.productId === club };
    },
    async lookup({ reference, subscription }) {
      check(/^[0-9]{1,32}$/.test(reference) && (!subscription || club));
      const token = await new SignJWT({ bid: appId })
        .setProtectedHeader({ alg: 'ES256', kid: keyId, typ: 'JWT' })
        .setIssuer(accountId)
        .setAudience('appstoreconnect-v1')
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(key);
      const { signedTransactionInfo } = await getJson<{ signedTransactionInfo: string }>(
        `https://${host}/inApps/v1/transactions/${reference}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = await transaction(signedTransactionInfo, root);
      const offer = catalog.find((o) => o.sku === data.productId);
      check(offer && subscription === (offer.product === 'club'));
      check(
        data.environment === environment &&
          data.bundleId === appId &&
          data.transactionId === reference &&
          data.type ===
            (subscription
              ? 'Auto-Renewable Subscription'
              : offer.endsAt
                ? 'Non-Renewing Subscription'
                : 'Non-Consumable') &&
          data.inAppOwnershipType === 'PURCHASED' &&
          data.quantity === 1 &&
          typeof data.appAccountToken === 'string' &&
          typeof data.purchaseDate === 'number' &&
          data.purchaseDate > 0 &&
          data.purchaseDate <= Date.now() + 60000,
      );
      check(
        data.revocationDate === undefined ||
          (typeof data.revocationDate === 'number' && data.revocationDate > 0),
      );
      check(data.revocationReason === undefined || data.revocationDate !== undefined);
      const expiresAt = subscription ? data.expiresDate : null;
      check(expiresAt === null || typeof expiresAt === 'number');
      check(
        expiresAt === null
          ? !subscription && data.expiresDate === undefined
          : typeof expiresAt === 'number' &&
              Number.isSafeInteger(expiresAt) &&
              expiresAt > data.purchaseDate,
      );
      return {
        binding: data.appAccountToken.toLowerCase(),
        transactionId: reference,
        product: offer.product,
        refunded: data.revocationDate !== undefined || data.isUpgraded === true,
        expiresAt: offer.endsAt ?? expiresAt,
      };
    },
  };
}

interface Purchase {
  acknowledgementState?: string;
  testPurchaseContext?: { fopType: string };
  purchaseStateContext?: { purchaseState: string };
  productLineItem?: {
    productId: string;
    productOfferDetails?: {
      quantity?: number;
      refundableQuantity?: number;
      rentOfferDetails?: object;
      preorderOfferDetails?: object;
      consumptionState?: string;
    };
  }[];
  obfuscatedExternalAccountId?: string;
  orderId?: string;
}

interface Subscription {
  acknowledgementState?: string;
  testPurchase?: object;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  subscriptionState: string;
  lineItems?: { productId: string; expiryTime: string; latestSuccessfulOrderId: string }[];
}

function oneTime(data: Purchase, config: Catalog): Evidence {
  const item = offers(config).find((o) => o.sku === data.productLineItem?.[0]?.productId);
  check(item && item.product !== 'club');
  const state = data.purchaseStateContext?.purchaseState;
  check(
    (config.mode === 'live'
      ? data.testPurchaseContext === undefined
      : data.testPurchaseContext?.fopType === 'TEST') &&
      data.orderId &&
      data.obfuscatedExternalAccountId &&
      data.productLineItem?.length === 1 &&
      (state === 'PURCHASED' || state === 'CANCELLED'),
  );
  const offer = data.productLineItem[0].productOfferDetails;
  check(
    offer &&
      !offer.rentOfferDetails &&
      !offer.preorderOfferDetails &&
      offer.quantity === 1 &&
      (state === 'CANCELLED' ||
        offer.refundableQuantity === 0 ||
        (offer.refundableQuantity === 1 &&
          offer.consumptionState === 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED')),
  );
  return {
    transactionId: data.orderId,
    binding: data.obfuscatedExternalAccountId,
    product: item.product,
    expiresAt: item.endsAt ?? null,
    refunded: state === 'CANCELLED' || offer.refundableQuantity === 0,
  };
}

function recurring(data: Subscription, club: string, live: boolean): Evidence {
  const binding = data.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  const state = data.subscriptionState;
  check(
    (live
      ? data.testPurchase === undefined
      : data.testPurchase &&
        typeof data.testPurchase === 'object' &&
        !Array.isArray(data.testPurchase)) &&
      binding &&
      data.lineItems?.length === 1 &&
      [
        'SUBSCRIPTION_STATE_ACTIVE',
        'SUBSCRIPTION_STATE_CANCELED',
        'SUBSCRIPTION_STATE_EXPIRED',
      ].includes(state),
  );
  const item = data.lineItems[0];
  check(
    item.productId === club && item.latestSuccessfulOrderId && typeof item.expiryTime === 'string',
  );
  const expiresAt = Date.parse(item.expiryTime);
  check(Number.isSafeInteger(expiresAt) && expiresAt > 0);
  // A cancellation retains the current paid period. Revocation can shorten it immediately.
  return {
    transactionId: item.latestSuccessfulOrderId,
    binding,
    product: 'club',
    expiresAt,
    refunded: state === 'SUBSCRIPTION_STATE_EXPIRED',
  };
}

export function playStore(
  config: NativeConfig & { push?: { audience: string; email: string } },
  keys: JWTVerifyGetKey = createRemoteJWKSet(new URL('https://www.googleapis.com/oauth2/v3/certs')),
): Store {
  const { appId, accountId, mode, club, push } = config;

  const live = mode === 'live';
  const catalog = offers(config);
  const key = createPrivateKey(config.privateKey);
  check(
    key.asymmetricKeyType === 'rsa' && /^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/.test(accountId),
  );
  const oauth = 'https://oauth2.googleapis.com/token';
  return {
    id: 'play',
    mode,
    appId,
    accountId,
    offers: catalog,
    notification: push
      ? async (body, auth) => {
          const token = auth?.match(/^Bearer (\S+)$/)?.[1];
          check(token);
          const { payload } = await jwtVerify(token, keys, {
            issuer: ['https://accounts.google.com', 'accounts.google.com'],
            audience: push.audience,
            algorithms: ['RS256'],
            requiredClaims: ['exp', 'iat'],
          });
          check(payload.email_verified === true && payload.email === push.email);
          const encoded = JSON.parse(body).message?.data;
          check(typeof encoded === 'string');
          const event = JSON.parse(Buffer.from(encoded, 'base64').toString());
          check(event.packageName === appId);
          if (event.testNotification) return null;
          const notice =
            event.subscriptionNotification ??
            event.oneTimeProductNotification ??
            event.voidedPurchaseNotification;
          check(typeof notice?.purchaseToken === 'string');
          return {
            reference: notice.purchaseToken,
            subscription: !!event.subscriptionNotification || notice.productType === 1,
          };
        }
      : undefined,
    async lookup({ reference, subscription }) {
      check(/^[a-zA-Z0-9_:-][a-zA-Z0-9_.:-]{0,1499}$/.test(reference) && (!subscription || club));
      const assertion = await new SignJWT({
        scope: 'https://www.googleapis.com/auth/androidpublisher',
      })
        .setProtectedHeader({ alg: 'RS256', typ: 'JWT' })
        .setIssuer(accountId)
        .setAudience(oauth)
        .setIssuedAt()
        .setExpirationTime('5m')
        .sign(key);
      const grant = await getJson<{ access_token: string }>(oauth, {
        method: 'POST',
        body: new URLSearchParams({
          grant_type: 'urn:ietf:params:oauth:grant-type:jwt-bearer',
          assertion,
        }),
      });
      check(typeof grant.access_token === 'string' && grant.access_token.length > 0);
      const application = `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${encodeURIComponent(appId)}`;
      const base = `${application}/purchases/`;
      const path = `/tokens/${encodeURIComponent(reference)}`;
      const url = base + (subscription ? 'subscriptionsv2' : 'productsv2') + path;
      const options = { headers: { Authorization: `Bearer ${grant.access_token}` } };
      const data = await getJson<Subscription | Purchase>(url, options);
      const evidence =
        subscription && club
          ? recurring(data as Subscription, club, live)
          : oneTime(data as Purchase, config);
      // A subscription can still be active when a payment is refunded without revocation.
      // Limit the order response to settlement data, excluding billing and location fields.
      if (live && !evidence.refunded && subscription) {
        const order = await getJson<{ orderId: string; purchaseToken: string; state: string }>(
          `${application}/orders/${encodeURIComponent(evidence.transactionId)}?fields=orderId,purchaseToken,state`,
          options,
        );
        check(order.orderId === evidence.transactionId && order.purchaseToken === reference);
        evidence.refunded = ['REFUNDED', 'PARTIALLY_REFUNDED', 'CANCELED'].includes(order.state);
        check(evidence.refunded || order.state === 'PROCESSED');
      }
      if (live && !evidence.refunded) {
        const state = data.acknowledgementState;
        check(
          state === 'ACKNOWLEDGEMENT_STATE_ACKNOWLEDGED' ||
            state === 'ACKNOWLEDGEMENT_STATE_PENDING',
        );
        if (state === 'ACKNOWLEDGEMENT_STATE_PENDING') {
          const item = catalog.find((o) => o.product === evidence.product);
          check(item);
          evidence.acknowledge = async () => {
            const endpoint =
              base +
              (subscription ? 'subscriptions/' : 'products/') +
              encodeURIComponent(item.sku) +
              path +
              ':acknowledge';
            const response = await fetch(endpoint, {
              ...options,
              method: 'POST',
              redirect: 'error',
              signal: AbortSignal.timeout(6000),
            });
            if (!response.ok) throw new Error('Acknowledgement failed');
          };
        }
      }
      return evidence;
    },
  };
}
