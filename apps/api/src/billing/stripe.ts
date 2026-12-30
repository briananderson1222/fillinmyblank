import Stripe from 'stripe';
import { check, type Store } from './store.ts';

export interface StripeConfig {
  appId: string;
  accountId: string;
  secret: string;
  webhookSecret: string;
  price: string;
  origin: string;
}

const sessionId = /^cs_test_[a-zA-Z0-9]+$/;
const product = 'detour-pack';

export function stripeStore(config: StripeConfig, client?: Stripe): Store {
  const { appId, accountId, secret, price, origin, webhookSecret } = config;
  check(/^(sk|rk)_test_[A-Za-z0-9]+$/.test(secret) && /^whsec_[A-Za-z0-9]+$/.test(webhookSecret));
  check(/^acct_[a-zA-Z0-9]+$/.test(accountId) && /^price_[a-zA-Z0-9]+$/.test(price));
  check(new URL(origin).origin === origin && origin.startsWith('https://'));
  const stripe =
    client ?? new Stripe(secret, { timeout: 6000, maxNetworkRetries: 0, telemetry: false });
  async function account() {
    check((await stripe.accounts.retrieveCurrent()).id === accountId);
  }

  return {
    id: 'stripe',
    appId,
    accountId,
    offers: [{ product, sku: price }],
    async checkout(binding) {
      await account();
      const item = await stripe.prices.retrieve(price);
      check(
        item.id === price &&
          item.livemode === false &&
          item.active === true &&
          item.type === 'one_time' &&
          (item.unit_amount ?? 0) > 0 &&
          !item.custom_unit_amount,
      );
      const session = await stripe.checkout.sessions.create({
        mode: 'payment',
        adaptive_pricing: { enabled: false },
        allowed_payment_method_types: ['card'],
        line_items: [{ price, quantity: 1 }],
        metadata: { appId },
        client_reference_id: binding,
        success_url: `${origin}/`,
        cancel_url: `${origin}/`,
      });
      check(
        session.livemode === false &&
          sessionId.test(session.id) &&
          session.url &&
          new URL(session.url).origin === 'https://checkout.stripe.com',
      );
      return { reference: session.id, url: session.url };
    },
    async webhook(body, signature) {
      let event: Stripe.Event;
      try {
        event = stripe.webhooks.constructEvent(body, signature, webhookSecret, 300);
      } catch {
        check(false);
      }
      const timestamp = Number(signature.match(/(?:^|,)t=(\d+)(?:,|$)/)?.[1]);
      check(
        Math.abs(Date.now() / 1000 - timestamp) <= 300 &&
          event.livemode === false &&
          (!event.account || event.account === accountId),
      );
      if (event.type === 'checkout.session.completed') {
        check(event.data.object.livemode === false);
        return event.data.object.id;
      }
      if (event.type !== 'charge.refunded') return null;
      const charge = event.data.object;
      check(charge.livemode === false && typeof charge.payment_intent === 'string');
      const sessions = await stripe.checkout.sessions.list({
        payment_intent: charge.payment_intent,
        limit: 2,
      });
      check(
        !sessions.has_more && sessions.data.length === 1 && sessions.data[0].livemode === false,
      );
      return sessions.data[0].id;
    },
    async lookup({ reference, subscription }) {
      check(!subscription && sessionId.test(reference));
      await account();
      const session = await stripe.checkout.sessions.retrieve(reference, {
        expand: ['line_items', 'payment_intent.latest_charge'],
      });
      check(
        session.id === reference &&
          session.livemode === false &&
          session.mode === 'payment' &&
          session.metadata?.appId === appId &&
          session.client_reference_id,
      );
      if (session.status !== 'complete' || session.payment_status !== 'paid') return null;
      const lines = session.line_items;
      check(lines?.has_more === false && lines.data.length === 1);
      const line = lines.data[0];
      const amount = line.price?.unit_amount;
      check(
        line.price?.id === price &&
          line.price.livemode === false &&
          line.price.type === 'one_time' &&
          line.quantity === 1 &&
          amount &&
          amount > 0 &&
          session.amount_total === amount &&
          line.amount_total === amount &&
          session.currency === line.price.currency,
      );
      const intent = session.payment_intent;
      check(
        intent &&
          typeof intent !== 'string' &&
          intent.livemode === false &&
          intent.status === 'succeeded' &&
          intent.amount_received === amount &&
          intent.currency === session.currency,
      );
      const charge = intent.latest_charge;
      check(
        charge &&
          typeof charge !== 'string' &&
          charge.livemode === false &&
          charge.paid === true &&
          charge.captured === true &&
          charge.payment_intent === intent.id &&
          charge.amount_captured === amount &&
          charge.currency === intent.currency &&
          charge.disputed === false &&
          Number.isSafeInteger(charge.amount_refunded) &&
          charge.amount_refunded >= 0 &&
          charge.amount_refunded <= amount &&
          charge.refunded === (charge.amount_refunded === amount),
      );
      return {
        binding: session.client_reference_id,
        transactionId: intent.id,
        product,
        expiresAt: null,
        refunded: charge.amount_refunded > 0,
      };
    },
  };
}
