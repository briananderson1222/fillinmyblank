import type { BillingAction, BillingOptions, BillingProduct, BillingResult } from '@fimb/contracts';
export const store = 'stripe';
export async function native(): Promise<never> {
  throw new Error('Native store unavailable');
}
export async function prices(options: BillingOptions) {
  const labels: Record<string, string> = {};
  for (const { sku, price } of options.offers) {
    if (!price) continue;
    const { amount, currency } = price;
    const format = new Intl.NumberFormat(undefined, { style: 'currency', currency });
    // Stripe retains two decimal places for ISK and UGX even though they display none.
    const digits =
      currency === 'isk' || currency === 'ugx'
        ? 2
        : (format.resolvedOptions().maximumFractionDigits ?? 2);
    labels[sku] = format.format(amount / 10 ** digits);
  }
  return labels;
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
