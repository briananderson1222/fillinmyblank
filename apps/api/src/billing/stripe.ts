import Stripe from 'stripe';
import { check, offers, type Store, type Catalog } from './store.ts';

export interface StripeConfig extends Omit<Catalog, 'pack'> {
  appId: string;
  accountId: string;
  secret: string;
  webhookSecret: string;
  price: string;
  origin: string;
  automaticTax?: boolean;
}

export function stripeStore(config: StripeConfig, client?: Stripe): Store {
  const { appId, accountId, secret, price, origin, webhookSecret, mode } = config;
  const tax = config.automaticTax === true;
  // Renewal invoices need their own tax reconciliation. Only one-time goods here.
  check(!tax || !config.club);
  const live = mode === 'live';
  const sessionId = live ? /^cs_live_[a-zA-Z0-9]+$/ : /^cs_test_[a-zA-Z0-9]+$/;
  const catalog = offers({ ...config, pack: price });
  check(
    (live ? /^(sk|rk)_live_[A-Za-z0-9]+$/ : /^(sk|rk)_test_[A-Za-z0-9]+$/).test(secret) &&
      /^whsec_[A-Za-z0-9]+$/.test(webhookSecret),
  );
  check(
    /^acct_[a-zA-Z0-9]+$/.test(accountId) &&
      catalog.every((o) => /^price_[a-zA-Z0-9]+$/.test(o.sku)),
  );
  check(new URL(origin).origin === origin && origin.startsWith('https://'));
  const stripe =
    client ??
    new Stripe(secret, {
      httpClient: Stripe.createFetchHttpClient(),
      timeout: 6000,
      maxNetworkRetries: 0,
      telemetry: false,
    });
  async function account() {
    check((await stripe.accounts.retrieveCurrent()).id === accountId);
  }

  function checkBasePrice(offer: Store['offers'][number], currency: string, amount: number) {
    if (currency !== 'usd') return;
    if (offer.product === 'supporter') check(amount === 399);
    if (offer.product === 'souvenir') check(amount === 99);
  }

  async function priceFor(offer: Store['offers'][number]) {
    const item = await stripe.prices.retrieve(offer.sku);
    check(
      item.id === offer.sku &&
        item.livemode === live &&
        item.active === true &&
        (offer.product === 'club'
          ? item.type === 'recurring' &&
            item.recurring?.interval === 'month' &&
            item.recurring.interval_count === 1
          : item.type === 'one_time') &&
        item.unit_amount !== null &&
        Number.isSafeInteger(item.unit_amount) &&
        item.unit_amount > 0 &&
        !item.custom_unit_amount &&
        /^[a-z]{3}$/.test(item.currency),
    );
    if (tax) check(item.tax_behavior === 'exclusive');
    checkBasePrice(offer, item.currency, item.unit_amount);
    return { amount: item.unit_amount, currency: item.currency };
  }

  // Only public catalog data is shared. A missing price must not block restore or management.
  let listed: Promise<Store['offers']> | undefined;
  let refreshAt = 0;
  async function listPrices() {
    await account();
    return Promise.all(
      catalog.map(async (offer) => ({
        ...offer,
        price: await priceFor(offer).catch(() => undefined),
      })),
    );
  }

  async function forSubscription(subscription: unknown) {
    check(typeof subscription === 'string');
    const sessions = await stripe.checkout.sessions.list({ subscription, limit: 2 });
    check(!sessions.has_more && sessions.data.length === 1 && sessions.data[0].livemode === live);
    return sessions.data[0].id;
  }

  async function fromPayment(payment_intent: unknown) {
    check(typeof payment_intent === 'string');
    const sessions = await stripe.checkout.sessions.list({ payment_intent, limit: 2 });
    check(!sessions.has_more);
    if (sessions.data.length) {
      check(sessions.data.length === 1 && sessions.data[0].livemode === live);
      return sessions.data[0].id;
    }
    const linked = await stripe.invoicePayments.list({
      payment: { type: 'payment_intent', payment_intent },
      limit: 2,
    });
    const invoice = linked.data[0]?.invoice;
    check(!linked.has_more && linked.data.length === 1 && typeof invoice === 'string');
    return forSubscription(
      (await stripe.invoices.retrieve(invoice)).parent?.subscription_details?.subscription,
    );
  }

  async function sessionFor(reference: string) {
    check(sessionId.test(reference));
    await account();
    const session = await stripe.checkout.sessions.retrieve(reference, {
      expand: ['line_items', 'payment_intent.latest_charge'],
    });
    check(
      session.id === reference &&
        session.livemode === live &&
        session.metadata?.appId === appId &&
        session.client_reference_id,
    );
    return session;
  }

  return {
    id: 'stripe',
    appId,
    accountId,
    mode,
    offers: catalog,
    pricedOffers() {
      if (!listed || Date.now() >= refreshAt) {
        refreshAt = Date.now() + 60000;
        listed = listPrices().catch(() => catalog);
      }
      return listed;
    },
    async checkout(binding, product = 'detour-pack', attempt) {
      const offer = catalog.find((o) => o.product === product);
      check(offer && (!offer.endsAt || offer.endsAt > Date.now() + 3600000));
      await account();
      const { currency } = await priceFor(offer);
      const club = product === 'club';
      const session = await stripe.checkout.sessions.create(
        {
          mode: club ? 'subscription' : 'payment',
          currency,
          adaptive_pricing: { enabled: false },
          ...(tax
            ? { automatic_tax: { enabled: true }, billing_address_collection: 'required' as const }
            : {}),
          // Stable across retries of the same idempotency key.
          integration_identifier: 'fillinmyblank_web_vktmsqpa',
          allowed_payment_method_types: ['card'],
          line_items: [{ price: offer.sku, quantity: 1 }],
          metadata: { appId },
          expires_at: attempt?.expires,
          client_reference_id: binding,
          success_url: `${origin}/`,
          cancel_url: `${origin}/`,
        },
        { idempotencyKey: attempt?.nonce },
      );
      check(
        session.livemode === live &&
          sessionId.test(session.id) &&
          session.url &&
          new URL(session.url).origin === 'https://checkout.stripe.com',
      );
      return { reference: session.id, url: session.url };
    },
    async portal(binding, reference) {
      const session = await sessionFor(reference);
      check(
        session.client_reference_id === binding &&
          session.mode === 'subscription' &&
          typeof session.customer === 'string',
      );
      const { url } = await stripe.billingPortal.sessions.create({
        customer: session.customer,
        return_url: `${origin}/`,
      });
      check(new URL(url).origin === 'https://billing.stripe.com');
      return url;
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
          event.livemode === live &&
          (!event.account || event.account === accountId),
      );
      switch (event.type) {
        case 'checkout.session.completed':
        case 'checkout.session.async_payment_succeeded':
          check(event.data.object.livemode === live);
          if (
            event.data.object.metadata?.appId !== appId ||
            event.data.object.payment_status !== 'paid'
          )
            return null;
          return event.data.object.id;
        case 'invoice.paid':
          // A standalone services invoice has no game subscription or Checkout.
          if (!event.data.object.parent?.subscription_details?.subscription) return null;
          return forSubscription(event.data.object.parent.subscription_details.subscription);
        case 'customer.subscription.deleted':
        case 'customer.subscription.updated':
          return forSubscription(event.data.object.id);
        case 'charge.dispute.created':
        case 'charge.refunded':
          check(event.data.object.livemode === live);
          return fromPayment(event.data.object.payment_intent);
        default:
          return null;
      }
    },
    async lookup({ reference, subscription }) {
      check(!subscription);
      const session = await sessionFor(reference);
      if (session.status !== 'complete' || session.payment_status !== 'paid') return null;
      const lines = session.line_items;
      check(lines?.has_more === false && lines.data.length === 1 && session.client_reference_id);
      const line = lines.data[0];
      const offer = catalog.find((o) => o.sku === line.price?.id);
      const base = line.price?.unit_amount;
      check(base && Number.isSafeInteger(base) && base > 0);
      // Use the recorded session for historical restores, independent of today's settings.
      const taxed = session.automatic_tax?.enabled === true;
      if (taxed) {
        check(
          session.mode === 'payment' &&
            session.automatic_tax.status === 'complete' &&
            line.price?.tax_behavior === 'exclusive' &&
            line.amount_subtotal === base &&
            session.amount_subtotal === base &&
            line.amount_discount === 0 &&
            session.total_details?.amount_discount === 0 &&
            (session.total_details.amount_shipping ?? 0) === 0 &&
            Number.isSafeInteger(line.amount_tax) &&
            line.amount_tax >= 0 &&
            line.amount_tax === session.total_details.amount_tax,
        );
      }
      const amount = base + (taxed ? line.amount_tax : 0);
      check(
        offer &&
          line.price &&
          line.price.livemode === live &&
          line.quantity === 1 &&
          Number.isSafeInteger(amount) &&
          session.amount_total === amount &&
          line.amount_total === amount &&
          session.currency === line.price.currency,
      );
      let intent = session.payment_intent;
      let expiresAt = offer.endsAt ?? null;
      let revoked = false;
      if (offer.product === 'club') {
        check(
          session.mode === 'subscription' &&
            line.price.type === 'recurring' &&
            typeof session.subscription === 'string',
        );
        const sub = await stripe.subscriptions.retrieve(session.subscription, {
          expand: ['latest_invoice'],
        });
        const invoice = sub.latest_invoice;
        const item = sub.items.data[0];
        check(
          sub.livemode === live &&
            sub.id === session.subscription &&
            sub.customer === session.customer &&
            sub.items.data.length === 1 &&
            item.price.id === offer.sku &&
            item.quantity === 1 &&
            invoice &&
            typeof invoice !== 'string' &&
            invoice.livemode === live &&
            invoice.parent?.subscription_details?.subscription === sub.id,
        );
        check(invoice.status === 'paid');
        check(
          invoice.amount_paid === amount &&
            invoice.currency === session.currency &&
            !invoice.lines.has_more &&
            invoice.lines.data.length === 1 &&
            invoice.lines.data[0].pricing?.price_details?.price === offer.sku &&
            invoice.lines.data[0].period.end === item.current_period_end,
        );
        const payments = await stripe.invoicePayments.list({
          invoice: invoice.id,
          status: 'paid',
          limit: 2,
          expand: ['data.payment.payment_intent.latest_charge'],
        });
        const payment = payments.data[0];
        check(
          !payments.has_more &&
            payments.data.length === 1 &&
            payment.livemode === live &&
            payment.invoice === invoice.id &&
            payment.amount_paid === amount &&
            payment.payment.payment_intent,
        );
        intent = payment.payment.payment_intent;
        expiresAt = item.current_period_end * 1000;
        revoked = sub.status === 'canceled' || sub.status === 'unpaid';
        check(revoked || sub.status === 'active');
      } else check(session.mode === 'payment' && line.price.type === 'one_time');
      check(
        intent &&
          typeof intent !== 'string' &&
          intent.livemode === live &&
          intent.status === 'succeeded' &&
          intent.amount_received === amount &&
          intent.currency === session.currency,
      );
      const charge = intent.latest_charge;
      check(
        charge &&
          typeof charge !== 'string' &&
          charge.livemode === live &&
          charge.paid === true &&
          charge.captured === true &&
          charge.payment_intent === intent.id &&
          charge.amount_captured === amount &&
          charge.currency === intent.currency &&
          typeof charge.disputed === 'boolean' &&
          Number.isSafeInteger(charge.amount_refunded) &&
          charge.amount_refunded >= 0 &&
          charge.amount_refunded <= amount &&
          charge.refunded === (charge.amount_refunded === amount),
      );
      const refunded = revoked || charge.disputed || charge.amount_refunded > 0;
      if (!refunded) checkBasePrice(offer, line.price.currency, base);
      return {
        binding: session.client_reference_id,
        transactionId: intent.id,
        product: offer.product,
        expiresAt,
        recurring: offer.product === 'club' && !revoked,
        refunded,
      };
    },
  };
}
