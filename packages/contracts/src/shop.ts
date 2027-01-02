import * as z from 'zod';

const itemId = z.string().regex(/^[a-z0-9-]{1,64}$/);
export const shopCommand = z.discriminatedUnion('kind', [
  z.strictObject({ kind: z.literal('gift'), day: z.iso.date() }),
  z.strictObject({ kind: z.literal('buy'), itemId, expectedPrice: z.int().positive() }),
  z.strictObject({
    kind: z.literal('equip'),
    itemId: itemId.nullable(),
    slot: z.enum(['equipped', 'avatar', 'cardBack']).optional(),
  }),
]);
export type ShopCommand = z.infer<typeof shopCommand>;
export const shopCircle = z.uuid();

export interface ShopBadge {
  id: string;
  name: string;
  price: number;
  color: string;
  mark: string;
  slot?: 'avatar' | 'cardBack';
}
export interface ShopView {
  gift?: {
    day: string;
    resetsAt: number;
    title: string;
    theme: 'daily' | 'weekend' | 'holiday' | 'event';
    coins: number;
    claimed: boolean;
    // Monday through Sunday UTC, including the recorded amount for each stamp.
    week?: { coins: number; claimed: boolean }[];
    // Present only on the response that actually funded the wallet.
    credited?: true;
  };
  balance: number;
  badges: ShopBadge[];
  owned: string[];
  equipped: string | null;
  avatar: string | null;
  cardBack: string | null;
  products: string[];
  packs: { id: string; name: string }[];
}
export type ShopProducts = Pick<ShopView, 'products'>;
export type GroupPacks = Pick<ShopView, 'packs'>;
