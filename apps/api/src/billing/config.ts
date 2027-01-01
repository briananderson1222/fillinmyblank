import { identifier } from '@fimb/contracts';
import { appleStore, playStore } from './native.ts';
import { check, type Store } from './store.ts';
import { stripeStore } from './stripe.ts';

export function sandbox(env: NodeJS.ProcessEnv) {
  if (env.BILLING_MODE === 'sandbox') return configure(env);
}

export function configure(env: NodeJS.ProcessEnv) {
  const mode = env.BILLING_MODE;
  if (mode !== 'sandbox' && mode !== 'live') return;
  function setting(name: string) {
    const value = env[`BILLING_${name}`];
    check(value && value.trim() === value);
    return value;
  }
  function id(name: string) {
    const value = setting(name);
    check(/^[a-zA-Z0-9_][a-zA-Z0-9_.-]{0,199}$/.test(value));
    return value;
  }
  const encoded = setting('KEY');
  const key = Buffer.from(encoded, 'base64');
  check(key.length === 32 && key.toString('base64') === encoded);
  const players =
    mode === 'live' && env.BILLING_PLAYERS === 'all'
      ? undefined
      : setting('PLAYERS')
          .split(',')
          .map((v) => v.trim().toLowerCase());
  check(
    !players ||
      (players.length <= 32 && players.every((player) => identifier.safeParse(player).success)),
  );
  function catalog(prefix: string) {
    const optional = (name: string) =>
      env[`BILLING_${prefix}_${name}`] ? id(`${prefix}_${name}`) : undefined;
    const pass = optional('PASS');
    const cutoff = pass ? setting('PASS_END') : undefined;
    if (cutoff) check(/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(cutoff));
    return {
      mode: mode as 'live' | 'sandbox',
      pass,
      endsAt: cutoff ? Date.parse(cutoff) : undefined,
      club: optional('CLUB'),
      supporter: optional('SUPPORTER'),
      souvenir: optional('SOUVENIR'),
    };
  }
  const stores: Store[] = [];
  const tax = env.BILLING_STRIPE_TAX;
  check(tax === undefined || (tax === 'exclusive' && env.BILLING_STRIPE === mode));
  if (env.BILLING_STRIPE === mode)
    stores.push(
      stripeStore({
        ...catalog('STRIPE'),
        secret: setting('STRIPE_SECRET'),
        webhookSecret: setting('STRIPE_WEBHOOK_SECRET'),
        appId: id('STRIPE_APP'),
        accountId: setting('STRIPE_ACCOUNT'),
        price: setting('STRIPE_PRICE'),
        origin: setting('STRIPE_ORIGIN'),
        automaticTax: tax === 'exclusive',
      }),
    );
  function native(prefix: string) {
    return {
      ...catalog(prefix),
      appId: id(`${prefix}_APP`),
      pack: id(`${prefix}_PACK`),
      accountId: setting(`${prefix}_ACCOUNT`),
      privateKey: Buffer.from(setting(`${prefix}_KEY`), 'base64').toString(),
    };
  }
  if (env.BILLING_APPLE === mode)
    stores.push(
      appleStore({ ...native('APPLE'), keyId: id('APPLE_KEY_ID'), root: setting('APPLE_ROOT') }),
    );
  if (env.BILLING_PLAY === mode)
    stores.push(
      playStore({
        ...native('PLAY'),
        push:
          mode === 'live' || env.BILLING_PLAY_AUDIENCE
            ? { audience: setting('PLAY_AUDIENCE'), email: setting('PLAY_PUSH_EMAIL') }
            : undefined,
      }),
    );
  if (mode === 'live' && stores.some((s) => s.offers.some((o) => o.product === 'supporter'))) {
    // Every buyer needs the bonus service, even when they never see a video.
    check(env.ADS_MODE === 'live' && env.ADS_PLAYERS === 'all');
  }
  return { stores, key, players };
}
