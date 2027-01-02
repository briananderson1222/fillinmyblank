import { registerHooks } from 'node:module';

// Preload only in the billing-off process. Shared contracts are always available.
registerHooks({
  load(url, context, next) {
    if (url.includes('/apps/api/src/billing/') || url.includes('/node_modules/stripe/'))
      throw new Error(`Disabled billing loaded ${url}`);
    return next(url, context);
  },
});
