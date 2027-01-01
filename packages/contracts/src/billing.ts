import * as z from 'zod';

export const billingStore = z.enum(['stripe', 'apple', 'play']);
export type BillingStore = z.infer<typeof billingStore>;
const product = z.enum(['detour-pack', 'winter-pass', 'club', 'supporter', 'souvenir']);
export type BillingProduct = z.infer<typeof product>;
export type BillingOptions = {
  mode?: 'sandbox' | 'live';
  canManage?: boolean;
  binding: string;
  appId: string;
  offers: {
    product: BillingProduct;
    sku: string;
    endsAt?: number;
    // Stripe supplies minor units. Native stores supply localized labels on the device.
    price?: { amount: number; currency: string };
  }[];
};

export const billingAction = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('checkout'), product }),
  z.strictObject({ kind: z.literal('manage') }),
  z.strictObject({
    kind: z.literal('verify'),
    reference: z.string().regex(/^[A-Za-z0-9_.:-]{1,1500}$/),
    // Selects the Google API resource only. The store supplies the product.
    subscription: z.boolean(),
  }),
  z.strictObject({
    kind: z.literal('restore'),
    cursor: z
      .string()
      .regex(/^[a-f0-9]{64}$/)
      .optional(),
  }),
]);
export type BillingAction = z.infer<typeof billingAction>;
export type BillingResult = { url: string } | { checked: number; next?: string; failed?: number };
