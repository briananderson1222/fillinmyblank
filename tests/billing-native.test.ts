import assert from 'node:assert/strict';
import { test, type TestContext } from 'node:test';
import { execFileSync } from 'node:child_process';
import { createPrivateKey, generateKeyPairSync, randomUUID, X509Certificate } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { SignJWT, jwtVerify } from 'jose';
import { appleStore, playStore } from '../apps/api/src/billing/native.ts';

const appId = 'test.example.game',
  pack = 'test.pack',
  club = 'test.club';
const binding = randomUUID();

function certificates(t: TestContext) {
  const cwd = mkdtempSync(join(tmpdir(), 'billing-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  const run = (...args: string[]) => execFileSync('openssl', args, { cwd, stdio: 'pipe' });
  const x5c: string[] = [];
  for (const [name, issuer] of [
    ['root', ''],
    ['issuer', 'root'],
    ['leaf', 'issuer'],
  ]) {
    const key = generateKeyPairSync('ec', { namedCurve: 'prime256v1' }).privateKey;
    writeFileSync(join(cwd, `${name}.key`), key.export({ format: 'pem', type: 'pkcs8' }));
    writeFileSync(
      join(cwd, 'ext'),
      `basicConstraints=critical,CA:${name === 'leaf' ? 'FALSE' : 'TRUE'}`,
    );
    run('req', '-new', '-key', `${name}.key`, '-subj', `/CN=${name}`, '-out', 'request');
    run(
      'x509',
      '-req',
      '-in',
      'request',
      '-days',
      '1',
      '-extfile',
      'ext',
      '-set_serial',
      '1',
      ...(issuer
        ? ['-CA', `${issuer}.crt`, '-CAkey', `${issuer}.key`]
        : ['-signkey', `${name}.key`]),
      '-out',
      `${name}.crt`,
    );
    x5c.unshift(new X509Certificate(readFileSync(join(cwd, `${name}.crt`))).raw.toString('base64'));
  }
  return { x5c, signer: createPrivateKey(readFileSync(join(cwd, 'leaf.key'))) };
}

test('StoreKit requires a signed first-party sandbox lookup with exact app, product and transaction', async (t) => {
  const { x5c, signer } = certificates(t);
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const accountId = randomUUID();
  const store = appleStore({
    appId,
    accountId,
    pack,
    club,
    keyId: 'fixture',
    root: x5c[2],
    privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  });
  const reference = '123456';
  const base = {
    signedDate: Date.now(),
    transactionId: reference,
    bundleId: appId,
    appAccountToken: binding.toUpperCase(),
    quantity: 1,
    inAppOwnershipType: 'PURCHASED',
    environment: 'Sandbox',
    productId: pack,
    type: 'Non-Consumable',
    purchaseDate: Date.now() - 1000,
  };
  let signedTransactionInfo = '';
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, 'https://api.storekit-sandbox.apple.com/inApps/v1/transactions/123456');
    assert.equal(init.redirect, 'error');
    const jwt = new Headers(init.headers).get('authorization')?.slice(7);
    assert.ok(jwt);
    assert.equal(
      (await jwtVerify(jwt, keys.publicKey, { issuer: accountId, audience: 'appstoreconnect-v1' }))
        .payload.bid,
      appId,
    );
    return Response.json({ signedTransactionInfo });
  });
  async function read(changes: object = {}, subscription = false, key = signer) {
    signedTransactionInfo = await new SignJWT({ ...base, ...changes })
      .setProtectedHeader({ alg: 'ES256', x5c })
      .sign(key);
    return store.lookup({ reference, subscription });
  }
  assert.deepEqual(await read(), {
    binding,
    product: 'detour-pack',
    expiresAt: null,
    transactionId: reference,
    refunded: false,
  });
  assert.equal((await read({ revocationDate: Date.now() }))?.refunded, true);
  for (const bad of [
    { environment: 'Production' },
    { environment: 'Xcode' },
    { bundleId: 'other' },
    { transactionId: '654321' },
    { productId: 'unknown' },
    { appAccountToken: null },
    { quantity: 2 },
    { inAppOwnershipType: 'FAMILY_SHARED' },
    { expiresDate: 123 },
  ])
    await assert.rejects(read(bad));
  await assert.rejects(read({}, false, keys.privateKey));
  const subscription = { productId: club, type: 'Auto-Renewable Subscription' };
  await assert.rejects(read(subscription, true));
  const expiresDate = Date.now() + 1000;
  assert.equal((await read({ ...subscription, expiresDate }, true))?.expiresAt, expiresDate);
});

test('Play requires test instrument, package-scoped OAuth lookup, order, product, binding and settled state', async (t) => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const accountId = 'test@fixture.iam.gserviceaccount.com';
  const store = playStore({
    appId,
    accountId,
    pack,
    club,
    privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
  });
  const reference = 'token.example:1';
  const orderId = 'GPA.123';
  const base = {
    testPurchaseContext: { fopType: 'TEST' },
    purchaseStateContext: { purchaseState: 'PURCHASED' },
    productLineItem: [
      {
        productId: pack,
        productOfferDetails: {
          quantity: 1,
          refundableQuantity: 1,
          consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED',
        },
      },
    ],
    orderId,
    obfuscatedExternalAccountId: binding,
  };
  let response: object = base;
  let subscription = false;
  const oauth = 'https://oauth2.googleapis.com/token';
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(init.redirect, 'error');
    if (url === oauth) {
      assert.ok(init.body instanceof URLSearchParams);
      const jwt = init.body.get('assertion');
      assert.ok(jwt);
      const { payload } = await jwtVerify(jwt, keys.publicKey, {
        issuer: accountId,
        audience: oauth,
      });
      assert.equal(payload.scope, 'https://www.googleapis.com/auth/androidpublisher');
      return Response.json({ access_token: 'fixture' });
    }
    assert.equal(
      url,
      `https://androidpublisher.googleapis.com/androidpublisher/v3/applications/${appId}/purchases/${subscription ? 'subscriptionsv2' : 'productsv2'}/tokens/token.example%3A1`,
    );
    assert.equal(new Headers(init.headers).get('authorization'), 'Bearer fixture');
    return Response.json(response);
  });
  const read = () => store.lookup({ reference, subscription });
  assert.deepEqual(await read(), {
    binding,
    product: 'detour-pack',
    transactionId: orderId,
    expiresAt: null,
    refunded: false,
  });
  for (const bad of [
    { testPurchaseContext: null },
    { testPurchaseContext: { fopType: 'UNKNOWN' } },
    { orderId: null },
    { obfuscatedExternalAccountId: undefined },
    { purchaseStateContext: { purchaseState: 'PENDING' } },
    { productLineItem: [{ ...base.productLineItem[0], productId: 'wrong' }] },
  ]) {
    response = { ...base, ...bad };
    await assert.rejects(read());
  }
  response = { ...base, purchaseStateContext: { purchaseState: 'CANCELLED' } };
  assert.equal((await read())?.refunded, true);
  subscription = true;
  const expiresAt = Date.now() + 30000;
  const sub = {
    subscriptionState: 'SUBSCRIPTION_STATE_CANCELED',
    testPurchase: {},
    externalAccountIdentifiers: { obfuscatedExternalAccountId: binding },
    lineItems: [
      {
        productId: club,
        expiryTime: new Date(expiresAt).toISOString(),
        latestSuccessfulOrderId: 'renewal',
      },
    ],
  };
  response = sub;
  assert.deepEqual(await read(), {
    binding,
    product: 'club',
    transactionId: 'renewal',
    expiresAt,
    refunded: false,
  });
  response = { ...sub, subscriptionState: 'SUBSCRIPTION_STATE_EXPIRED' };
  assert.equal((await read())?.refunded, true);
  for (const bad of [
    { testPurchase: null },
    { subscriptionState: 'SUBSCRIPTION_STATE_PENDING' },
    { lineItems: [] },
  ]) {
    response = { ...sub, ...bad };
    await assert.rejects(read());
  }
});

test('native checkout waits for sandbox and server checks before finishing, Play is restore only', async () => {
  const { nativeFlow } = await import('../apps/game/src/billing/flow.ts');
  const options = { binding, appId, offers: [{ product: 'detour-pack' as const, sku: pack }] };
  let environment = 'Production',
    active = true;
  const calls: string[] = [];
  const purchase = {
    productId: pack,
    storeId: 'apple',
    transactionId: '123',
    purchaseToken: 'test.token',
    purchaseState: 'purchased',
  };
  const sdk = {
    initConnection: async () => true,
    endConnection: async () => calls.push('end'),
    getAppTransactionIOS: async () => ({ environment, bundleId: appId }),
    fetchProducts: async () => [{ id: pack }],
    async requestPurchase(input: { request: { apple: { appAccountToken: string } } }) {
      assert.equal(input.request.apple.appAccountToken, binding);
      calls.push('buy');
      return purchase;
    },
    restorePurchases: async () => calls.push('restore'),
    getAvailablePurchases: async () => [purchase],
    finishTransaction: async () => calls.push('finish'),
  } as unknown as Parameters<typeof nativeFlow>[0];
  const verify = async (ref: string) => {
    calls.push(ref);
  };
  const current = () => active;
  await assert.rejects(nativeFlow(sdk, 'apple', options, 'detour-pack', verify, current));
  await assert.rejects(nativeFlow(sdk, 'play', options, 'detour-pack', verify, current));
  assert.deepEqual(calls.splice(0), ['end', 'end']);
  environment = 'Sandbox';
  await nativeFlow(sdk, 'apple', options, 'detour-pack', verify, current);
  assert.deepEqual(calls.splice(0), ['buy', '123', 'finish', 'end']);
  await assert.rejects(
    nativeFlow(
      sdk,
      'apple',
      options,
      undefined,
      async () => {
        throw new Error('Denied');
      },
      current,
    ),
  );
  assert.deepEqual(calls.splice(0), ['restore', 'end']);
  purchase.storeId = 'play';
  await nativeFlow(sdk, 'play', options, undefined, verify, current);
  assert.deepEqual(calls.splice(0), ['restore', 'test.token', 'finish', 'end']);
  await nativeFlow(
    sdk,
    'play',
    options,
    undefined,
    async () => {
      active = false;
    },
    current,
  );
  assert.deepEqual(calls.splice(0), ['restore', 'end']);
});
