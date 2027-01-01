import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import type { BillingOptions, ShopView } from '@fimb/contracts';
import { configure, sandbox } from '../apps/api/src/billing/config.ts';
import { billingRouter, routes } from '../apps/api/src/billing/index.ts';
import { stripeStore } from '../apps/api/src/billing/stripe.ts';
import { references, type Store } from '../apps/api/src/billing/store.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { hash } from '../apps/api/src/social/router.ts';
import { prices } from '../apps/game/src/billing/store.web.ts';
import { pilotDatabase } from './pilot-fixture.ts';

const config = {
  secret: 'rk_test_fixture',
  webhookSecret: 'whsec_fixture',
  accountId: 'acct_fixture',
  appId: 'game.test',
  price: 'price_fixture',
  origin: 'https://game.test',
};

test('each provider requires explicit sandbox configuration and a bounded player list', () => {
  const env = {
    BILLING_MODE: 'sandbox',
    BILLING_PLAYERS: randomUUID(),
    BILLING_KEY: randomBytes(32).toString('base64'),
    BILLING_STRIPE: 'sandbox',
    BILLING_STRIPE_ACCOUNT: config.accountId,
    BILLING_STRIPE_APP: config.appId,
    BILLING_STRIPE_SECRET: config.secret,
    BILLING_STRIPE_WEBHOOK_SECRET: config.webhookSecret,
    BILLING_STRIPE_PRICE: config.price,
    BILLING_STRIPE_ORIGIN: config.origin,
  };
  assert.equal(sandbox({ ...env, BILLING_MODE: 'live' }), undefined);
  const live = { ...env, BILLING_MODE: 'live', BILLING_STRIPE: 'live', BILLING_PLAYERS: 'all' };
  assert.throws(() => configure(live));
  assert.equal(
    configure({ ...live, BILLING_STRIPE_SECRET: 'rk_live_fixture' })?.stores[0].mode,
    'live',
  );
  assert.throws(() => configure({ ...env, BILLING_STRIPE_PASS: 'price_season' }));
  assert.throws(() => configure({ ...env, BILLING_STRIPE_CLUB: config.price }));
  assert.deepEqual(sandbox(env)?.stores[0].offers, [{ product: 'detour-pack', sku: config.price }]);
  const extras = {
    BILLING_STRIPE_SUPPORTER: 'price_adfree',
    BILLING_STRIPE_SOUVENIR: 'price_frames',
  };
  const paid = { ...live, ...extras, BILLING_STRIPE_SECRET: 'rk_live_fixture' };
  assert.throws(() => configure(paid));
  assert.throws(() => configure({ ...paid, ADS_MODE: 'live', ADS_PLAYERS: randomUUID() }));
  assert.ok(configure({ ...paid, ADS_MODE: 'live', ADS_PLAYERS: 'all' }));
  assert.deepEqual(sandbox({ ...env, ...extras })?.stores[0].offers.slice(1), [
    { product: 'supporter', sku: 'price_adfree' },
    { product: 'souvenir', sku: 'price_frames' },
  ]);
  assert.throws(() =>
    configure({ ...env, ...extras, BILLING_STRIPE_SOUVENIR: extras.BILLING_STRIPE_SUPPORTER }),
  );
  assert.deepEqual(sandbox({ ...env, BILLING_STRIPE: 'live' })?.stores, []);
  assert.deepEqual(
    sandbox(env)?.stores.map((s) => s.id),
    ['stripe'],
  );
  for (const invalid of [
    { BILLING_PLAYERS: '*' },
    { BILLING_STRIPE_TAX: 'yes' },
    { BILLING_STRIPE_TAX: 'exclusive', BILLING_STRIPE_CLUB: 'price_club' },
    { BILLING_PLAYERS: Array(33).fill(randomUUID()).join(',') },
    { BILLING_KEY: 'short' },
    { BILLING_APPLE: 'sandbox' },
    { BILLING_PLAY: 'sandbox' },
    { BILLING_STRIPE_SECRET: 'rk_live_fixture' },
  ])
    assert.throws(() => sandbox({ ...env, ...invalid }));
});

test('Stripe uses fetch without telemetry, shares price reads and keeps unpriced products restorable', async (t) => {
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: string, init: RequestInit) => {
    const { origin, pathname } = new URL(url);
    assert.equal(origin, 'https://api.stripe.com');
    assert.equal(init.method, 'GET');
    assert.equal(new Headers(init.headers).has('x-stripe-client-telemetry'), false);
    paths.push(pathname);
    if (pathname === '/v1/account') return Response.json({ id: config.accountId });
    const id = pathname.split('/').at(-1);
    return Response.json({
      id,
      livemode: false,
      active: true,
      type: 'one_time',
      currency: 'usd',
      unit_amount: id === 'price_adfree' ? 399 : 125,
    });
  });
  const store = stripeStore({ ...config, supporter: 'price_adfree', souvenir: 'price_wrong' });
  assert.ok(store.pricedOffers && store.checkout);
  const [offers, other] = await Promise.all([store.pricedOffers(), store.pricedOffers()]);
  assert.deepEqual(offers, other);
  assert.deepEqual(paths.sort(), [
    '/v1/account',
    '/v1/prices/price_adfree',
    '/v1/prices/price_fixture',
    '/v1/prices/price_wrong',
  ]);
  assert.deepEqual(offers[1].price, { amount: 399, currency: 'usd' });
  assert.equal(offers[2].product, 'souvenir');
  assert.equal(offers[2].price, undefined);
  await assert.rejects(store.checkout(randomUUID(), 'souvenir'));
  assert.equal(paths.length, 6);
  const labels = await prices({ appId: config.appId, binding: randomUUID(), offers });
  assert.equal(
    labels.price_adfree,
    (3.99).toLocaleString(undefined, { style: 'currency', currency: 'USD' }),
  );
  assert.equal(labels.price_wrong, undefined);
});

test('web prices respect Stripe minor units and browser currency formatting', async () => {
  for (const [currency, amount, value] of [
    ['jpy', 600, 600],
    ['isk', 55000, 550],
    ['ugx', 370000, 3700],
    ['eur', 399, 3.99],
  ] as const) {
    const labels = await prices({
      binding: randomUUID(),
      appId: config.appId,
      offers: [{ product: 'supporter', sku: 'regional', price: { currency, amount } }],
    });
    assert.equal(labels.regional, value.toLocaleString(undefined, { style: 'currency', currency }));
  }
});

function checkoutFixture(extra?: 'supporter' | 'souvenir') {
  const amount = extra === 'supporter' ? 399 : extra === 'souvenir' ? 99 : 125;
  const sku = extra ? `price_${extra}` : config.price;
  const price = {
    id: sku,
    type: 'one_time',
    active: true,
    unit_amount: amount,
    currency: 'usd',
    livemode: false,
  };
  const intentId = `pi_${randomUUID()}`;
  const charge = {
    livemode: false,
    paid: true,
    captured: true,
    amount_captured: amount,
    currency: 'usd',
    payment_intent: intentId,
    refunded: false,
    amount_refunded: 0,
    disputed: false,
  };
  const session = {
    id: 'cs_test_fixture',
    url: 'https://checkout.stripe.com/c/pay/cs_test_fixture',
    livemode: false,
    metadata: { appId: config.appId },
    mode: 'payment',
    status: 'complete',
    payment_status: 'paid',
    client_reference_id: '',
    amount_total: amount,
    currency: 'usd',
    line_items: { has_more: false, data: [{ quantity: 1, price, amount_total: amount }] },
    payment_intent: {
      id: intentId,
      livemode: false,
      status: 'succeeded',
      amount_received: amount,
      currency: 'usd',
      latest_charge: charge,
    },
  };
  const webhooks = new Stripe(config.secret).webhooks;
  const account = { id: config.accountId };
  const client = {
    accounts: { retrieveCurrent: async () => account },
    prices: { retrieve: async () => price },
    checkout: {
      sessions: {
        create: async (input: Stripe.Checkout.SessionCreateParams) => {
          assert.equal(input.mode, 'payment');
          assert.match(input.integration_identifier ?? '', /^fillinmyblank_web_[a-z]{8}$/);
          assert.equal(input.currency, price.currency);
          assert.deepEqual(input.line_items, [{ price: sku, quantity: 1 }]);
          assert.equal(input.success_url, 'https://game.test/');
          assert.equal(input.cancel_url, input.success_url);
          assert.ok(input.client_reference_id);
          session.client_reference_id = input.client_reference_id;
          return session;
        },
        retrieve: async () => session,
        list: async ({ payment_intent }: { payment_intent: string }) => {
          assert.equal(payment_intent, intentId);
          return { has_more: false, data: [session] };
        },
      },
    },
    webhooks,
  } as unknown as Stripe;
  const store = stripeStore(extra ? { ...config, [extra]: sku } : config, client);
  function event(refund = false, live = false, offset = 0) {
    const body = JSON.stringify({
      object: 'event',
      livemode: live,
      type: refund ? 'charge.refunded' : 'checkout.session.completed',
      data: { object: refund ? charge : session },
      padding: ' '.repeat(3000),
    });
    const signature = webhooks.generateTestHeaderString({
      payload: body,
      secret: config.webhookSecret,
      timestamp: Math.floor(Date.now() / 1000) + offset,
    });
    return { body, headers: { 'Stripe-Signature': signature } };
  }
  return { store, session, price, charge, account, event, client };
}

test('Stripe refuses live settings, unrelated accounts, altered payments and old signatures', async () => {
  assert.throws(() => stripeStore({ ...config, secret: 'sk_live_fixture' }));
  assert.throws(() => stripeStore({ ...config, origin: 'https://game.test/redirect' }));
  const { store, session, price, charge, account, event } = checkoutFixture();
  const checkout = store.checkout;
  const webhook = store.webhook;
  assert.ok(checkout && webhook);
  account.id = 'acct_other';
  await assert.rejects(checkout(randomUUID()));
  account.id = config.accountId;
  price.livemode = true;
  await assert.rejects(checkout(randomUUID()));
  price.livemode = false;
  const binding = randomUUID();
  const { reference } = await checkout(binding);
  const lookup = () => store.lookup({ reference, subscription: false });
  assert.equal((await lookup())?.binding, binding);
  session.payment_status = 'unpaid';
  assert.equal(await lookup(), null);
  session.payment_status = 'paid';
  for (const [object, key, bad] of [
    [session, 'livemode', true],
    [session.metadata, 'appId', 'sibling'],
    [price, 'id', 'price_other'],
    [session.line_items.data[0], 'quantity', 2],
    [session.payment_intent, 'livemode', true],
    [session.payment_intent, 'status', 'processing'],
    [charge, 'payment_intent', 'pi_other'],
    [charge, 'livemode', true],
    [charge, 'amount_captured', 1],
  ] as const) {
    const original = Reflect.get(object, key);
    Reflect.set(object, key, bad);
    await assert.rejects(lookup());
    Reflect.set(object, key, original);
  }
  for (const invalid of [event(false, true), event(false, false, -360), event(false, false, 360)])
    await assert.rejects(webhook(invalid.body, invalid.headers['Stripe-Signature']));
  const valid = event();
  await assert.rejects(webhook(`${valid.body} `, valid.headers['Stripe-Signature']));
  assert.equal(await webhook(valid.body, valid.headers['Stripe-Signature']), reference);
});

test(
  'sandbox checkout, missed and duplicated webhooks, refund, native restore and deletion',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    async function guest(practice = false) {
      const id = randomUUID(),
        token = randomUUID();
      await pool.query("INSERT INTO players(id,name,practice) VALUES ($1,'Tester',$2)", [
        id,
        practice,
      ]);
      await pool.query('INSERT INTO sessions(digest,player) VALUES ($1,$2)', [
        await hash(token),
        id,
      ]);
      return { id, token };
    }
    const a = await guest(),
      b = await guest(),
      other = await guest(),
      bot = await guest(true);
    const { store, event, charge, session } = checkoutFixture();
    const key = randomBytes(32);
    const players = [a.id, b.id, bot.id];
    const refs = references(pool, key);
    let revoked = false;
    let bound = '';
    const play: Store = {
      id: 'play',
      accountId: 'publisher',
      appId: 'game.test',
      offers: [{ product: 'club', sku: 'test.club' }],
      async lookup({ reference }) {
        return {
          binding: bound,
          product: 'club',
          transactionId: `order-${reference.at(-1)}`,
          expiresAt: expiry,
          refunded: revoked,
        };
      },
    };
    const expiry = Date.now() + 60000;
    const app = pilot(pool).route('/', routes(pool, { key, players, stores: [store, play] }));
    function send(path: string, token: string, body?: unknown) {
      return app.request(`/v1/${path}`, {
        method: body ? 'POST' : 'GET',
        headers: { authorization: `Bearer ${token}`, 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      });
    }
    const post = (body: unknown, token: string = a.token) => send('billing/stripe', token, body);
    const shop = async (token: string = a.token) =>
      (await (await send('shop', token)).json()) as ShopView;
    const hook = (input = event()) => app.request('/webhooks/stripe', { method: 'POST', ...input });
    const restore = { kind: 'restore' };
    const checkout = { kind: 'checkout', product: 'detour-pack' };
    assert.equal((await billingRouter(pool, {}).request('/v1/billing/stripe')).status, 404);
    assert.equal((await post(checkout, 'bad')).status, 401);
    assert.equal((await post(checkout, bot.token)).status, 401);
    assert.equal((await post(checkout, other.token)).status, 404);
    assert.equal((await send('billing/apple', a.token)).status, 404);
    for (const forged of [
      { ...checkout, playerId: a.id },
      { ...checkout, price: 1 },
      { ...checkout, product: 'club' },
      { kind: 'verify', reference: session.id, subscription: false },
    ]) {
      assert.equal((await post(forged)).status, 400);
    }
    const response = await post(checkout);
    assert.equal(response.headers.get('cache-control'), 'no-store');
    assert.deepEqual(await response.json(), { url: session.url });
    assert.notEqual(session.client_reference_id, a.id);
    assert.deepEqual((await shop()).packs, []);
    session.payment_status = 'unpaid';
    assert.equal((await post(restore)).status, 200);
    assert.deepEqual((await shop()).packs, []);
    session.payment_status = 'paid';
    const invalid = event();
    invalid.body += ' ';
    assert.equal((await hook(invalid)).status, 400);
    assert.deepEqual((await shop()).packs, []);
    assert.deepEqual(await (await post(restore, b.token)).json(), { checked: 0, failed: 0 });
    assert.deepEqual(await (await post(restore)).json(), { checked: 1, failed: 0 });
    assert.equal((await shop()).packs.length, 1);
    for (const r of await Promise.all([hook(), hook()])) assert.equal(r.status, 204);
    charge.refunded = true;
    charge.amount_refunded = 125;
    assert.equal((await hook(event(true))).status, 204);
    charge.refunded = false;
    charge.amount_refunded = 0;
    assert.equal((await hook()).status, 204);
    assert.deepEqual((await shop()).packs, []);
    const options = (await (await send('billing/play', a.token)).json()) as BillingOptions;
    bound = options.binding;
    assert.notEqual(bound, session.client_reference_id);
    const proof = { kind: 'verify', reference: 'google.test-token-0', subscription: true };
    assert.equal((await send('billing/play', b.token, proof)).status, 400);
    assert.equal(
      (await send('billing/play', a.token, { ...proof, expiresAt: expiry })).status,
      400,
    );
    for (let i = 0; i < 5; i++)
      assert.equal(
        (await send('billing/play', a.token, { ...proof, reference: `google.test-token-${i}` }))
          .status,
        200,
      );
    assert.equal((await shop()).packs.length, 2);
    assert.deepEqual((await shop(b.token)).packs, []);
    const encrypted = await pool.query('SELECT sealed FROM billing_reference WHERE binding=$1', [
      bound,
    ]);
    assert.equal(encrypted.rowCount, 5);
    assert.ok(encrypted.rows.every((row) => !row.sealed.includes('google.test-token')));
    assert.equal((await refs.list(bound)).handles.length, 4);
    await assert.rejects(references(pool, randomBytes(32)).list(bound));
    revoked = true;
    const page = (await (await send('billing/play', a.token, restore)).json()) as {
      checked: number;
      next: string;
    };
    assert.ok(page.next && page.checked === 4);
    assert.deepEqual(
      await (await send('billing/play', a.token, { ...restore, cursor: page.next })).json(),
      { checked: 1, failed: 0 },
    );
    assert.deepEqual((await shop()).packs, []);
    assert.equal((await shop()).balance, 0);
    await pool.query('DELETE FROM players WHERE id=$1', [a.id]);
    assert.deepEqual((await refs.list(bound)).handles, []);
    assert.equal((await post(restore)).status, 401);
  },
);

test(
  'personal unlocks survive restore without sharing packs or granting coins, and refunds are terminal',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    for (const product of ['supporter', 'souvenir'] as const) {
      const player = randomUUID(),
        token = randomUUID();
      await pool.query("INSERT INTO players(id,name) VALUES ($1,'Player')", [player]);
      await pool.query('INSERT INTO sessions(digest,player) VALUES ($1,$2)', [
        await hash(token),
        player,
      ]);
      const { store, price, session, charge, event } = checkoutFixture(product);
      const app = pilot(pool).route(
        '/',
        routes(pool, { key: randomBytes(32), players: [player], stores: [store] }),
      );
      const headers = { authorization: `Bearer ${token}` };
      const path = '/v1/billing/stripe';
      const send = (body: object) =>
        app.request(path, { headers, method: 'POST', body: JSON.stringify(body) });
      const shop = async () =>
        (await (await app.request('/v1/shop', { headers })).json()) as ShopView;
      const options = (await (await app.request(path, { headers })).json()) as BillingOptions;
      assert.deepEqual(options.offers.find((o) => o.product === product)?.price, {
        amount: product === 'supporter' ? 399 : 99,
        currency: 'usd',
      });
      const checkout = { kind: 'checkout', product };
      assert.deepEqual(await (await send(checkout)).json(), { url: session.url });
      assert.deepEqual((await shop()).products, []);
      const restore = { kind: 'restore' };
      const paid = price.unit_amount;
      function setAmount(amount: number) {
        price.unit_amount = amount;
        session.line_items.data[0].amount_total = amount;
        session.amount_total = amount;
        session.payment_intent.amount_received = amount;
        charge.amount_captured = amount;
      }
      setAmount(1);
      assert.deepEqual(await (await send(restore)).json(), { checked: 0, failed: 1 });
      assert.deepEqual((await shop()).products, []);
      setAmount(paid);
      assert.deepEqual(await (await send(restore)).json(), { checked: 1, failed: 0 });
      const owned = await shop();
      assert.deepEqual(owned.products, [product]);
      assert.deepEqual(owned.packs, []);
      assert.equal(owned.balance, 0);
      assert.equal((await send(checkout)).status, 400);
      assert.deepEqual(
        (
          await pool.query('SELECT product,expires_at FROM shop_receipt WHERE player_id=$1', [
            player,
          ])
        ).rows,
        [{ product, expires_at: null }],
      );
      charge.refunded = true;
      charge.amount_refunded = price.unit_amount;
      assert.equal(
        (await app.request('/webhooks/stripe', { method: 'POST', ...event(true) })).status,
        204,
      );
      assert.deepEqual((await shop()).products, []);
      charge.refunded = false;
      charge.amount_refunded = 0;
      assert.equal((await send(restore)).status, 200);
      assert.deepEqual((await shop()).products, []);
    }
  },
);

test('Stripe Club resolves the latest paid invoice, bound portal, renewal and revocation', async () => {
  const { session, price, charge } = checkoutFixture();
  const binding = randomUUID();
  session.client_reference_id = binding;
  session.mode = 'subscription';
  price.id = 'price_club';
  price.type = 'recurring';
  Object.assign(price, { recurring: { interval: 'month', interval_count: 1 } });
  Object.assign(session, { customer: 'cus_fixture', subscription: 'sub_fixture' });
  const item = { price, quantity: 1, current_period_end: Math.floor(Date.now() / 1000) + 60000 };
  const line = {
    pricing: { price_details: { price: price.id } },
    period: { end: item.current_period_end },
  };
  const invoice = {
    id: 'in_fixture',
    livemode: false,
    status: 'paid',
    amount_paid: 125,
    currency: 'usd',
    parent: { subscription_details: { subscription: 'sub_fixture' } },
    lines: { has_more: false, data: [line] },
  };
  const sub = {
    id: 'sub_fixture',
    customer: 'cus_fixture',
    status: 'active',
    livemode: false,
    items: { data: [item] },
    latest_invoice: invoice,
  };
  const payment = {
    invoice: invoice.id,
    livemode: false,
    amount_paid: 125,
    payment: { payment_intent: session.payment_intent },
  };
  const webhooks = new Stripe(config.secret).webhooks;
  const mock = {
    accounts: { retrieveCurrent: async () => ({ id: config.accountId }) },
    prices: { retrieve: async () => price },
    webhooks,
    checkout: {
      sessions: {
        create: async (
          input: Stripe.Checkout.SessionCreateParams,
          options: Stripe.RequestOptions,
        ) => {
          assert.equal(input.mode, 'subscription');
          assert.equal(options.idempotencyKey, 'one');
          return session;
        },
        retrieve: async () => session,
        list: async ({ subscription }: { subscription: string }) => {
          assert.equal(subscription, sub.id);
          return { has_more: false, data: [session] };
        },
      },
    },
    billingPortal: {
      sessions: {
        create: async ({ customer }: { customer: string }) => {
          assert.equal(customer, sub.customer);
          return { url: 'https://billing.stripe.com/session' };
        },
      },
    },
    subscriptions: { retrieve: async () => sub },
    invoicePayments: { list: async () => ({ has_more: false, data: [payment] }) },
  } as unknown as Stripe;
  const store = stripeStore({ ...config, club: price.id }, mock);
  assert.ok(store.checkout && store.portal && store.webhook);
  const { reference } = await store.checkout(binding, 'club', { nonce: 'one', expires: 123 });
  const read = () => store.lookup({ reference, subscription: false });
  assert.equal((await read())?.expiresAt, item.current_period_end * 1000);
  await assert.rejects(store.portal(randomUUID(), reference));
  assert.equal(await store.portal(binding, reference), 'https://billing.stripe.com/session');
  invoice.status = 'open';
  await assert.rejects(read());
  invoice.status = 'paid';
  item.current_period_end += 10000;
  await assert.rejects(read());
  line.period.end = item.current_period_end;
  session.payment_intent.id = charge.payment_intent = 'pi_renewal';
  const body = JSON.stringify({
    object: 'event',
    type: 'invoice.paid',
    livemode: false,
    data: { object: invoice },
  });
  const signature = webhooks.generateTestHeaderString({
    payload: body,
    secret: config.webhookSecret,
  });
  assert.equal(await store.webhook(body, signature), reference);
  assert.equal((await read())?.transactionId, 'pi_renewal');
  charge.amount_refunded = 25;
  assert.equal((await read())?.refunded, true);
  charge.amount_refunded = 0;
  sub.status = 'canceled';
  assert.equal((await read())?.refunded, true);
});

test(
  'live endpoints require linked login on every call, notifications bind across renewal and deletion',
  { skip: !process.env.TEST_DATABASE_URL },
  async (t) => {
    const pool = await pilotDatabase(t);
    const player = randomUUID(),
      token = randomUUID();
    await pool.query("INSERT INTO players(id,name) VALUES ($1,'Player')", [player]);
    await pool.query('INSERT INTO sessions(digest,player) VALUES ($1,$2)', [
      await hash(token),
      player,
    ]);
    const key = randomBytes(32);
    let binding = '',
      refunded = false,
      order = 'order1',
      acknowledged = 0;
    const store: Store = {
      id: 'play',
      mode: 'live',
      appId: 'fixture',
      accountId: 'publisher',
      offers: [{ product: 'club', sku: 'monthly' }],
      async notification() {
        return { subscription: true, reference: 'token' };
      },
      async lookup() {
        return {
          binding,
          refunded,
          product: 'club',
          transactionId: order,
          expiresAt: expiry,
          async acknowledge() {
            assert.equal(
              (
                await pool.query(
                  'SELECT FROM shop_receipt WHERE player_id=$1 AND transaction_id=$2',
                  [player, order],
                )
              ).rowCount,
              1,
            );
            acknowledged++;
          },
        };
      },
    };
    const expiry = Date.now() + 60000;
    const config = { key, players: undefined, stores: [store] };
    const app = pilot(pool).route('/', routes(pool, config, ['google']));
    const headers = { authorization: `Bearer ${token}` };
    const path = '/v1/billing/play';
    const verify = () =>
      app.request(path, {
        headers,
        method: 'POST',
        body: JSON.stringify({ kind: 'verify', reference: 'token', subscription: true }),
      });
    const notify = () => app.request('/webhooks/play', { method: 'POST', body: 'fixture' });
    const owned = async () =>
      ((await (await app.request('/v1/shop', { headers })).json()) as ShopView).products;
    assert.equal((await routes(pool, config).request(path, { headers })).status, 403);
    assert.equal((await app.request(path, { headers })).status, 403);
    assert.equal((await pool.query('SELECT FROM billing_binding')).rowCount, 0);
    await pool.query(
      "INSERT INTO identities(player, provider, subject) VALUES ($1,'apple','fixture'),($1,'google','fixture')",
      [player],
    );
    await pool.query("UPDATE sessions SET provider='apple' WHERE player=$1", [player]);
    assert.equal((await verify()).status, 403);
    await pool.query("UPDATE sessions SET provider='google' WHERE player=$1", [player]);
    assert.equal((await routes(pool, config).request(path, { headers })).status, 403);
    const options = (await (await app.request(path, { headers })).json()) as BillingOptions;
    assert.equal(options.mode, 'live');
    binding = options.binding;
    const refs = references(pool, key);
    const attempts = await Promise.all(
      Array.from({ length: 6 }, () => refs.attempt(binding, 'club')),
    );
    assert.equal(new Set(attempts.map((a) => a.nonce)).size, 1);
    assert.equal((await verify()).status, 200);
    assert.equal(acknowledged, 1);
    await pool.query('UPDATE sessions SET provider=NULL WHERE player=$1', [player]);
    await pool.query('DELETE FROM identities WHERE player=$1', [player]);
    assert.equal((await verify()).status, 403);
    refunded = true;
    assert.equal((await notify()).status, 204);
    assert.deepEqual(await owned(), []);
    refunded = false;
    assert.equal((await notify()).status, 204);
    assert.deepEqual(await owned(), []);
    assert.equal(acknowledged, 1);
    order = 'order2';
    assert.equal((await notify()).status, 204);
    assert.deepEqual(await owned(), ['club']);
    await pool.query('DELETE FROM players WHERE id=$1', [player]);
    assert.equal((await notify()).status, 204);
    assert.equal((await pool.query('SELECT FROM billing_attempt')).rowCount, 0);
    assert.equal((await pool.query('SELECT FROM billing_reference')).rowCount, 0);
  },
);

test('Stripe ignores standalone service invoices, other apps and unsettled sessions', async () => {
  const { store, session } = checkoutFixture();
  const webhooks = new Stripe(config.secret).webhooks;
  const send = async (type: string, object: object) => {
    const body = JSON.stringify({ object: 'event', type, livemode: false, data: { object } });
    const signature = webhooks.generateTestHeaderString({
      payload: body,
      secret: config.webhookSecret,
    });
    assert.ok(store.webhook);
    return store.webhook(body, signature);
  };
  assert.equal(await send('invoice.paid', { parent: null }), null);
  assert.equal(
    await send('checkout.session.completed', { ...session, metadata: { appId: 'different' } }),
    null,
  );
  assert.equal(
    await send('checkout.session.completed', { ...session, payment_status: 'unpaid' }),
    null,
  );
  assert.equal(await send('checkout.session.async_payment_succeeded', session), session.id);
});

test('one-time Stripe Tax reconciles exclusive tax, restores, disputes and refunds against the gross charge', async (t) => {
  const { client, store: prior, price, session, charge } = checkoutFixture('supporter');
  const store = stripeStore({ ...config, supporter: price.id, automaticTax: true }, client);
  const binding = randomUUID();
  assert.ok(store.checkout);
  await assert.rejects(store.checkout(binding, 'supporter'));
  Object.assign(price, { tax_behavior: 'exclusive' });
  const create = t.mock.method(client.checkout.sessions, 'create');
  const { reference } = await store.checkout(binding, 'supporter');
  const [params] = create.mock.calls[0].arguments;
  assert.ok(params);
  assert.deepEqual(params.automatic_tax, { enabled: true });
  assert.equal(params.billing_address_collection, 'required');
  const line = session.line_items.data[0];
  const base = price.unit_amount;
  const details = { amount_tax: 35, amount_discount: 0, amount_shipping: 0 };
  const automatic = { enabled: true, status: 'complete' };
  Object.assign(session, {
    automatic_tax: automatic,
    amount_subtotal: base,
    total_details: details,
    amount_total: base + 35,
  });
  Object.assign(line, {
    amount_subtotal: base,
    amount_tax: 35,
    amount_discount: 0,
    amount_total: base + 35,
  });
  const lookup = () => store.lookup({ reference, subscription: false });
  await assert.rejects(lookup());
  charge.amount_captured = session.payment_intent.amount_received = base + 35;
  assert.equal((await lookup())?.binding, binding);
  assert.equal((await prior.lookup({ reference, subscription: false }))?.binding, binding);
  automatic.status = 'failed';
  await assert.rejects(lookup());
  automatic.status = 'complete';
  details.amount_tax++;
  await assert.rejects(lookup());
  details.amount_tax--;
  charge.disputed = true;
  assert.ok((await lookup())?.refunded);
  charge.disputed = false;
  charge.amount_refunded = base + 35;
  charge.refunded = true;
  assert.ok((await lookup())?.refunded);
});
