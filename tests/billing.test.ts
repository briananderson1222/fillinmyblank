import { test } from 'node:test';
import assert from 'node:assert/strict';
import { randomBytes, randomUUID } from 'node:crypto';
import Stripe from 'stripe';
import type { BillingOptions, ShopView } from '@fimb/contracts';
import { sandbox } from '../apps/api/src/billing/config.ts';
import { billingRouter, routes } from '../apps/api/src/billing/index.ts';
import { stripeStore } from '../apps/api/src/billing/stripe.ts';
import { references, type Store } from '../apps/api/src/billing/store.ts';
import { pilot } from '../apps/api/src/pilot.ts';
import { hash } from '../apps/api/src/social/router.ts';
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
  assert.deepEqual(sandbox({ ...env, BILLING_STRIPE: 'live' })?.stores, []);
  assert.deepEqual(
    sandbox(env)?.stores.map((s) => s.id),
    ['stripe'],
  );
  for (const invalid of [
    { BILLING_PLAYERS: '*' },
    { BILLING_PLAYERS: Array(33).fill(randomUUID()).join(',') },
    { BILLING_KEY: 'short' },
    { BILLING_APPLE: 'sandbox' },
    { BILLING_PLAY: 'sandbox' },
    { BILLING_STRIPE_SECRET: 'rk_live_fixture' },
  ])
    assert.throws(() => sandbox({ ...env, ...invalid }));
});

function checkoutFixture() {
  const price = {
    id: config.price,
    type: 'one_time',
    active: true,
    unit_amount: 125,
    currency: 'usd',
    livemode: false,
  };
  const intentId = `pi_${randomUUID()}`;
  const charge = {
    livemode: false,
    paid: true,
    captured: true,
    amount_captured: 125,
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
    amount_total: 125,
    currency: 'usd',
    line_items: { has_more: false, data: [{ quantity: 1, price, amount_total: 125 }] },
    payment_intent: {
      id: intentId,
      livemode: false,
      status: 'succeeded',
      amount_received: 125,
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
          assert.deepEqual(input.line_items, [{ price: config.price, quantity: 1 }]);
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
  const store = stripeStore(config, client);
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
  return { store, session, price, charge, account, event };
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
