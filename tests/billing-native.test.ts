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
const extras = { supporter: 'test.adfree', souvenir: 'test.frames' };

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
  const settings = {
    ...extras,
    appId,
    accountId,
    pack,
    club,
    keyId: 'fixture',
    root: x5c[2],
    privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    pass: 'season',
    endsAt: Date.now() + 86400000,
  };
  const store = appleStore(settings);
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
  let signedTransactionInfo = '',
    host = 'api.storekit-sandbox.apple.com';
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    assert.equal(url, `https://${host}/inApps/v1/transactions/123456`);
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
  for (const [product, productId] of Object.entries(extras)) {
    assert.deepEqual(await read({ productId }), {
      binding,
      product,
      expiresAt: null,
      transactionId: reference,
      refunded: false,
    });
    await assert.rejects(read({ productId, type: 'Consumable' }));
    await assert.rejects(read({ productId, expiresDate: Date.now() + 60000 }));
    assert.equal((await read({ productId, revocationDate: Date.now() }))?.refunded, true);
  }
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
  assert.equal(
    (await read({ productId: 'season', type: 'Non-Renewing Subscription' }))?.expiresAt,
    settings.endsAt,
  );
  const live = appleStore({ ...settings, mode: 'live' });
  host = 'api.storekit.apple.com';
  await assert.rejects(live.lookup({ reference, subscription: false }));
  signedTransactionInfo = await new SignJWT({
    ...base,
    environment: 'Production',
    revocationDate: Date.now(),
  })
    .setProtectedHeader({ alg: 'ES256', x5c })
    .sign(signer);
  const signedPayload = await new SignJWT({
    signedDate: Date.now(),
    data: { signedTransactionInfo, bundleId: appId, environment: 'Production' },
  })
    .setProtectedHeader({ alg: 'ES256', x5c })
    .sign(signer);
  assert.ok(live.notification && store.notification);
  const notice = JSON.stringify({ signedPayload });
  await assert.rejects(store.notification(notice));
  await assert.rejects(live.notification(JSON.stringify({ signedPayload: `${signedPayload}x` })));
  const handle = await live.notification(notice);
  assert.deepEqual(handle, { reference, subscription: false });
  assert.equal((await live.lookup(handle))?.refunded, true);
});

test('Play requires test instrument, package-scoped OAuth lookup, order, product, binding and settled state', async (t) => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const accountId = 'test@fixture.iam.gserviceaccount.com';
  const store = playStore({
    ...extras,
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
  for (const [product, productId] of Object.entries(extras)) {
    const item = { ...base.productLineItem[0], productId };
    response = { ...base, productLineItem: [item] };
    assert.deepEqual(await read(), {
      binding,
      product,
      expiresAt: null,
      transactionId: orderId,
      refunded: false,
    });
    const details = item.productOfferDetails;
    response = {
      ...base,
      productLineItem: [
        {
          ...item,
          productOfferDetails: { ...details, consumptionState: 'CONSUMPTION_STATE_CONSUMED' },
        },
      ],
    };
    await assert.rejects(read());
    response = {
      ...base,
      productLineItem: [{ ...item, productOfferDetails: { ...details, refundableQuantity: 0 } }],
    };
    assert.equal((await read())?.refunded, true);
  }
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

test('native checkout waits for sandbox and server checks before finishing, sandbox Play is restore only', async () => {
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
    purchaseUpdatedListener: () => ({ remove() {} }),
    purchaseErrorListener: () => ({ remove() {} }),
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

test('Supporter and Souvenir use one-time checkout, restore and never consume on either platform', async () => {
  const { nativeFlow } = await import('../apps/game/src/billing/flow.ts');
  for (const store of ['apple', 'play'] as const) {
    for (const product of ['supporter', 'souvenir'] as const) {
      const sku = extras[product];
      const options = { binding, appId, mode: 'live' as const, offers: [{ product, sku }] };
      const purchase = {
        productId: sku,
        storeId: store,
        transactionId: '123',
        purchaseToken: 'token',
        purchaseState: 'purchased',
      };
      const calls: string[] = [];
      const sdk = {
        initConnection: async () => true,
        endConnection: async () => {},
        getAppTransactionIOS: async () => ({ environment: 'Production', bundleId: appId }),
        fetchProducts: async () => [{ id: sku }],
        purchaseUpdatedListener: () => ({ remove() {} }),
        purchaseErrorListener: () => ({ remove() {} }),
        async requestPurchase(input: unknown) {
          assert.deepEqual(input, {
            type: 'in-app',
            request:
              store === 'apple'
                ? {
                    apple: {
                      sku,
                      appAccountToken: binding,
                      andDangerouslyFinishTransactionAutomatically: false,
                    },
                  }
                : { google: { skus: [sku], obfuscatedAccountId: binding } },
          });
          return purchase;
        },
        restorePurchases: async () => {},
        getAvailablePurchases: async () => [purchase],
        async finishTransaction(input: unknown) {
          assert.deepEqual(input, { purchase, isConsumable: false });
          calls.push('finish');
        },
      } as unknown as Parameters<typeof nativeFlow>[0];
      for (const action of [product, undefined]) {
        await nativeFlow(
          sdk,
          store,
          options,
          action,
          async (ref, subscription) => {
            assert.equal(subscription, false);
            calls.push(ref);
          },
          () => true,
        );
        assert.deepEqual(calls.splice(0), store === 'apple' ? ['123', 'finish'] : ['token']);
      }
    }
  }
});

test('Play live uses the bound monthly base plan, waits for the event and never finishes pending purchases', async () => {
  const { nativeFlow } = await import('../apps/game/src/billing/flow.ts');
  const options = {
    binding,
    appId,
    mode: 'live' as const,
    offers: [{ product: 'club' as const, sku: club }],
  };
  let state = 'purchased';
  const calls: string[] = [];
  let emit: (p: object) => void;
  const sdk = {
    initConnection: async () => true,
    endConnection: async () => calls.push('end'),
    fetchProducts: async () => [
      {
        id: club,
        subscriptionOffers: [
          {
            offerTokenAndroid: 'monthly',
            pricingPhasesAndroid: { pricingPhaseList: [{ billingPeriod: 'P1M' }] },
          },
        ],
      },
    ],
    purchaseUpdatedListener(listener: typeof emit) {
      emit = listener;
      return { remove: () => calls.push('off') };
    },
    purchaseErrorListener: () => ({ remove() {} }),
    async requestPurchase(input: unknown) {
      assert.deepEqual(input, {
        type: 'subs',
        request: {
          google: {
            skus: [club],
            obfuscatedAccountId: binding,
            subscriptionOffers: [{ sku: club, offerToken: 'monthly' }],
          },
        },
      });
      setImmediate(() =>
        emit({ productId: club, storeId: 'google', purchaseState: state, purchaseToken: 'opaque' }),
      );
      return [];
    },
    finishTransaction: async () => calls.push('device finish'),
  } as unknown as Parameters<typeof nativeFlow>[0];
  const buy = () =>
    nativeFlow(
      sdk,
      'play',
      options,
      'club',
      async (ref, sub) => {
        assert.ok(sub);
        calls.push(ref);
      },
      () => true,
    );
  await buy();
  assert.deepEqual(calls.splice(0), ['off', 'opaque', 'end']);
  state = 'pending';
  await assert.rejects(buy());
  assert.deepEqual(calls, ['off', 'end']);
});

test('Play authenticates push identity and binds live acknowledgement to the verified order', async (t) => {
  const keys = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const push = { email: 'pubsub@test.invalid', audience: 'https://test.invalid/webhooks/play' };
  const store = playStore(
    {
      ...extras,
      appId,
      accountId: 'test@fixture.iam.gserviceaccount.com',
      pack,
      club,
      mode: 'live',
      push,
      privateKey: keys.privateKey.export({ format: 'pem', type: 'pkcs8' }).toString(),
    },
    async () => keys.publicKey,
  );
  const notice = store.notification;
  assert.ok(notice);
  const reference = 'token.test';
  const body = JSON.stringify({
    message: {
      data: Buffer.from(
        JSON.stringify({
          packageName: appId,
          subscriptionNotification: { purchaseToken: reference },
        }),
      ).toString('base64'),
    },
  });
  const jwt = async (email: string) =>
    'Bearer ' +
    (await new SignJWT({ email, email_verified: true })
      .setIssuer('https://accounts.google.com')
      .setAudience(push.audience)
      .setIssuedAt()
      .setExpirationTime('5m')
      .setProtectedHeader({ alg: 'RS256' })
      .sign(keys.privateKey));
  await assert.rejects(notice(body, await jwt('other@test.invalid')));
  await assert.rejects(notice(body));
  assert.deepEqual(await notice(body, await jwt(push.email)), { reference, subscription: true });
  let testPurchase: object | undefined = {};
  let oneTimeSku: string | undefined;
  let acknowledgements = 0,
    orderState = 'PROCESSED';
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    if (url === 'https://oauth2.googleapis.com/token')
      return Response.json({ access_token: 'access' });
    if (url.endsWith('/orders/paid?fields=orderId,purchaseToken,state'))
      return Response.json({ orderId: 'paid', purchaseToken: reference, state: orderState });
    if (url.endsWith(':acknowledge')) {
      const resource = oneTimeSku ? `products/${oneTimeSku}` : 'subscriptions/test.club';
      assert.ok(url.endsWith(`/${resource}/tokens/token.test:acknowledge`));
      assert.equal(init.method, 'POST');
      acknowledgements++;
      return new Response(null, { status: 204 });
    }
    if (oneTimeSku) {
      assert.ok(url.endsWith('/productsv2/tokens/token.test'));
      return Response.json({
        acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
        orderId: 'one-time',
        obfuscatedExternalAccountId: binding,
        purchaseStateContext: { purchaseState: 'PURCHASED' },
        productLineItem: [
          {
            productId: oneTimeSku,
            productOfferDetails: {
              quantity: 1,
              refundableQuantity: 1,
              consumptionState: 'CONSUMPTION_STATE_YET_TO_BE_CONSUMED',
            },
          },
        ],
      });
    }
    return Response.json({
      testPurchase,
      acknowledgementState: 'ACKNOWLEDGEMENT_STATE_PENDING',
      externalAccountIdentifiers: { obfuscatedExternalAccountId: binding },
      subscriptionState: 'SUBSCRIPTION_STATE_ACTIVE',
      lineItems: [
        {
          productId: club,
          expiryTime: new Date(Date.now() + 60000).toISOString(),
          latestSuccessfulOrderId: 'paid',
        },
      ],
    });
  });
  const lookup = () => store.lookup({ reference, subscription: true });
  await assert.rejects(lookup());
  testPurchase = undefined;
  const data = await lookup();
  assert.equal(data?.binding, binding);
  assert.equal(acknowledgements, 0);
  await data?.acknowledge?.();
  assert.equal(acknowledgements, 1);
  orderState = 'PENDING';
  await assert.rejects(lookup());
  orderState = 'REFUNDED';
  const refund = await lookup();
  assert.equal(refund?.refunded, true);
  assert.equal(refund?.acknowledge, undefined);
  for (const [product, sku] of Object.entries(extras)) {
    oneTimeSku = sku;
    const purchase = await store.lookup({ reference, subscription: false });
    assert.equal(purchase?.product, product);
    assert.ok(purchase?.acknowledge);
    await purchase.acknowledge();
  }
  assert.equal(acknowledgements, 3);
});
