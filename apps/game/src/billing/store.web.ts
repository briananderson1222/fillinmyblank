import type { BillingAction, BillingProduct, BillingResult } from '@fimb/contracts';
export const store = 'stripe';
export async function native(): Promise<never> {
  throw new Error('Native store unavailable');
}
export async function prices() {
  return {};
}
export async function manage() {}
export async function hosted(
  product: BillingProduct | 'manage',
  send: (action: BillingAction) => Promise<BillingResult>,
  current: () => boolean,
) {
  const portal = product === 'manage';
  const result = await send(portal ? { kind: 'manage' } : { kind: 'checkout', product });
  const origin = portal ? 'https://billing.stripe.com' : 'https://checkout.stripe.com';
  if (!('url' in result) || new URL(result.url).origin !== origin) throw new Error();
  if (current()) window.location.assign(result.url);
}
