import { X509Certificate, createPrivateKey } from 'node:crypto';
import { SignJWT, decodeProtectedHeader, jwtVerify } from 'jose';
import { check, type Evidence, type Store } from './store.ts';

interface NativeConfig {
  appId: string;
  accountId: string;
  pack: string;
  club?: string;
  privateKey: string;
}

function offers({ pack, club }: NativeConfig) {
  check(!club || club !== pack);
  const items: Store['offers'] = [{ product: 'detour-pack', sku: pack }];
  if (club) items.push({ product: 'club', sku: club });
  return items;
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

// Accept only Get Transaction Info responses directly from Apple's fixed sandbox host.
// No client JWS, alternate trust root from a header, or production fallback.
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
  const { appId, accountId, pack, club, keyId } = config;
  const key = createPrivateKey(config.privateKey);
  const root = new X509Certificate(Buffer.from(config.root, 'base64'));
  check(root.ca && key.asymmetricKeyType === 'ec');
  return {
    id: 'apple',
    appId,
    accountId,
    offers: offers(config),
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
        `https://api.storekit-sandbox.apple.com/inApps/v1/transactions/${reference}`,
        { headers: { Authorization: `Bearer ${token}` } },
      );
      const data = await transaction(signedTransactionInfo, root);
      check(
        data.environment === 'Sandbox' &&
          data.bundleId === appId &&
          data.transactionId === reference &&
          data.productId === (subscription ? club : pack) &&
          data.type === (subscription ? 'Auto-Renewable Subscription' : 'Non-Consumable') &&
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
        product: subscription ? 'club' : 'detour-pack',
        refunded: data.revocationDate !== undefined || data.isUpgraded === true,
        expiresAt,
      };
    },
  };
}

interface Purchase {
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
  testPurchase?: object;
  externalAccountIdentifiers?: { obfuscatedExternalAccountId?: string };
  subscriptionState: string;
  lineItems?: { productId: string; expiryTime: string; latestSuccessfulOrderId: string }[];
}

function oneTime(data: Purchase, pack: string): Evidence {
  const state = data.purchaseStateContext?.purchaseState;
  check(
    data.testPurchaseContext?.fopType === 'TEST' &&
      data.orderId &&
      data.obfuscatedExternalAccountId &&
      data.productLineItem?.length === 1 &&
      data.productLineItem[0].productId === pack &&
      (state === 'PURCHASED' || state === 'CANCELLED'),
  );
  const offer = data.productLineItem[0].productOfferDetails;
  check(
    offer &&
      !offer.rentOfferDetails &&
      !offer.preorderOfferDetails &&
      offer.quantity === 1 &&
      (state === 'CANCELLED' ||
        (offer.refundableQuantity === 1 &&
          offer.consumptionState === 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED')),
  );
  return {
    transactionId: data.orderId,
    binding: data.obfuscatedExternalAccountId,
    product: 'detour-pack',
    expiresAt: null,
    refunded: state === 'CANCELLED',
  };
}

function recurring(data: Subscription, club: string): Evidence {
  const binding = data.externalAccountIdentifiers?.obfuscatedExternalAccountId;
  const state = data.subscriptionState;
  check(
    data.testPurchase &&
      typeof data.testPurchase === 'object' &&
      !Array.isArray(data.testPurchase) &&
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

export function playStore(config: NativeConfig): Store {
  const { appId, accountId, pack, club } = config;
  const key = createPrivateKey(config.privateKey);
  check(
    key.asymmetricKeyType === 'rsa' && /^[\w.-]+@[\w.-]+\.gserviceaccount\.com$/.test(accountId),
  );
  const oauth = 'https://oauth2.googleapis.com/token';
  return {
    id: 'play',
    appId,
    accountId,
    offers: offers(config),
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
      const url =
        'https://androidpublisher.googleapis.com/androidpublisher/v3/applications/' +
        encodeURIComponent(appId) +
        '/purchases/' +
        (subscription ? 'subscriptionsv2' : 'productsv2') +
        '/tokens/' +
        encodeURIComponent(reference);
      const options = { headers: { Authorization: `Bearer ${grant.access_token}` } };
      if (subscription && club) return recurring(await getJson<Subscription>(url, options), club);
      return oneTime(await getJson<Purchase>(url, options), pack);
    },
  };
}
