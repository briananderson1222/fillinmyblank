import type { GroupPacks, ShopCommand, ShopProducts, ShopView } from '@fimb/contracts';
import { rewardPeriod } from '@fimb/engine';
import { giftAt, giftSource } from './gifts.ts';
import { accessiblePacks, badges, products } from './catalog.ts';
import type { Receipt, ShopStore } from './store.ts';

export interface ShopAccess {
  // Stable social players only. Never resolve practice guests or automated actors.
  isPlayer(playerId: string): Promise<boolean>;
  // Current human members of one circle, including the caller, or [] when unauthorized.
  members(playerId: string, circleId: string): Promise<string[]>;
}

export interface VerifiedReceipt extends Receipt {
  appId: string;
  accountId: string;
  environment: 'sandbox' | 'live';
}

// Only the trusted adapter supplies the account binding and canonical transaction.
// Each renewal must have its own transaction ID and a verified end time.
export interface EntitlementProvider {
  readonly id: string;
  // Trusted deployment settings, independent of the proof. Default to sandbox for local providers.
  readonly environment?: 'sandbox' | 'live';
  readonly expectedAppId: string;
  readonly expectedAccountId: string;
  verify(proof: unknown): Promise<VerifiedReceipt | null>;
}

export class ShopError extends Error {
  readonly status: 400 | 403 | 409;
  constructor(message: string, status: 400 | 403 | 409 = 409) {
    super(message);
    this.status = status;
  }
}

function validId(value: string) {
  return (
    typeof value === 'string' &&
    value.length <= 200 &&
    value.trim().length > 0 &&
    !value.includes('\0')
  );
}

export function shopService(store: ShopStore, access: ShopAccess, clock = Date.now) {
  async function requirePlayer(id: string) {
    if (!validId(id) || !(await access.isPlayer(id)))
      throw new ShopError('Set up a profile to use the shop.', 403);
  }

  async function packs(players: string[]): Promise<GroupPacks> {
    return { packs: accessiblePacks(await store.activeProducts(players, clock())) };
  }

  async function view(playerId: string, now = clock(), credited = false): Promise<ShopView> {
    const gift = giftAt(now);
    const { week, day } = rewardPeriod(now);
    const gifts = Array.from({ length: 7 }, (_, i) =>
      giftAt((week + i) * 86400000, undefined, now),
    );
    const { claimed = {}, ...wallet } = await store.wallet(
      playerId,
      gifts.map((g) => giftSource(g.day)),
    );
    const stamps = gifts.map((g) => {
      const amount = claimed[giftSource(g.day)];
      return { coins: amount || g.coins, claimed: !!amount };
    });
    const products = await store.activeProducts([playerId], now);
    return {
      ...wallet,
      gift: {
        ...gift,
        ...stamps[day - week],
        week: stamps,
        ...(credited && { credited: true as const }),
      },
      badges,
      products,
      packs: accessiblePacks(products),
    };
  }

  return {
    async award(playerId: string, amount: number, sourceId: string) {
      if (!Number.isInteger(amount) || amount < 1 || amount > 2147483647 || !validId(sourceId))
        throw new ShopError('Invalid reward', 400);
      await requirePlayer(playerId);
      await store.award(playerId, amount, sourceId);
    },

    async products(playerId: string): Promise<ShopProducts> {
      await requirePlayer(playerId);
      return { products: await store.activeProducts([playerId], clock()) };
    },

    async shop(playerId: string, command?: ShopCommand) {
      await requirePlayer(playerId);
      if (!command) return view(playerId);
      if (command.kind === 'gift') {
        const now = clock();
        const gift = giftAt(now);
        if (gift.day !== command.day) throw new ShopError('A new gift is ready. Refresh the shop.');
        const credited = await store.award(playerId, gift.coins, giftSource(gift.day));
        return view(playerId, now, credited);
      }
      const item = badges.find((b) => b.id === command.itemId);
      if (command.itemId !== null && !item)
        throw new ShopError('That item isn’t in the shop anymore.', 400);
      if (command.kind === 'buy') {
        if (!item || item.price !== command.expectedPrice)
          throw new ShopError('Price changed. Refresh the shop.');
        await store.buy(playerId, item.id, item.price);
        const result = await view(playerId);
        if (!result.owned.includes(item.id)) throw new ShopError('Not enough Laugh Coins.');
        return result;
      }
      const slot = command.slot ?? item?.slot ?? 'equipped';
      if (item && (item.slot ?? 'equipped') !== slot)
        throw new ShopError('Couldn’t equip that item. Refresh the shop and try again.', 400);
      if (!(await store.equip(playerId, command.itemId, slot)))
        throw new ShopError('Unlock that item first.');
      return view(playerId);
    },

    async groupPacks(playerId: string, circleId: string) {
      await requirePlayer(playerId);
      const members = await access.members(playerId, circleId);
      if (!members.includes(playerId)) throw new ShopError('Group unavailable', 403);
      return packs(members);
    },

    // The Node billing routes supply trusted adapters. No generic receipt endpoint.
    async reconcile(provider: EntitlementProvider, proof: unknown, expectedPlayerId?: string) {
      const r = await provider.verify(proof);
      const product = products.find((p) => p.id === r?.product);
      if (
        !r ||
        !product ||
        !validId(provider.id) ||
        !validId(provider.expectedAppId) ||
        !validId(provider.expectedAccountId) ||
        r.appId !== provider.expectedAppId ||
        r.accountId !== provider.expectedAccountId ||
        r.environment !== (provider.environment ?? 'sandbox') ||
        !validId(r.transactionId) ||
        !validId(r.playerId) ||
        typeof r.refunded !== 'boolean' ||
        (expectedPlayerId !== undefined && r.playerId !== expectedPlayerId) ||
        (product.kind === 'pack' || product.kind === 'unlock'
          ? r.expiresAt !== null
          : r.expiresAt === null || !Number.isSafeInteger(r.expiresAt) || r.expiresAt <= 0)
      )
        throw new ShopError('Invalid purchase verification', 400);
      if (!r.refunded) await requirePlayer(r.playerId);
      const scope = JSON.stringify([provider.id, r.accountId, r.appId, r.environment]);
      const status = await store.record(scope, r);
      if (status === 'conflict') throw new ShopError('Conflicting purchase verification');
      return status === 'active' && (r.expiresAt === null || r.expiresAt > clock());
    },
  };
}

export type ShopService = ReturnType<typeof shopService>;
