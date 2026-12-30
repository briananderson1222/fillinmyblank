import type { GroupPacks, ShopCommand, ShopView } from '@fimb/contracts';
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
  // Trusted deployment settings, independent of the proof. Live grants are disabled.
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
    if (!validId(id) || !(await access.isPlayer(id))) throw new ShopError('Player required', 403);
  }

  async function packs(players: string[]): Promise<GroupPacks> {
    return { packs: accessiblePacks(await store.activeProducts(players, clock())) };
  }

  async function view(playerId: string): Promise<ShopView> {
    const wallet = await store.wallet(playerId);
    return { ...wallet, badges, ...(await packs([playerId])) };
  }

  return {
    async award(playerId: string, amount: number, sourceId: string) {
      if (!Number.isInteger(amount) || amount < 1 || amount > 2147483647 || !validId(sourceId))
        throw new ShopError('Invalid reward', 400);
      await requirePlayer(playerId);
      await store.award(playerId, amount, sourceId);
    },

    async shop(playerId: string, command?: ShopCommand) {
      await requirePlayer(playerId);
      if (!command) return view(playerId);
      const item = badges.find((b) => b.id === command.itemId);
      if (command.itemId !== null && !item) throw new ShopError('Unknown badge', 400);
      if (command.kind === 'buy') {
        if (!item || item.price !== command.expectedPrice)
          throw new ShopError('Price changed. Refresh the shop.');
        await store.buy(playerId, item.id, item.price);
        const result = await view(playerId);
        if (!result.owned.includes(item.id)) throw new ShopError('Not enough Laugh Coins.');
        return result;
      }
      if (!(await store.equip(playerId, command.itemId)))
        throw new ShopError('Unlock that badge first.');
      return view(playerId);
    },

    async groupPacks(playerId: string, circleId: string) {
      await requirePlayer(playerId);
      const members = await access.members(playerId, circleId);
      if (!members.includes(playerId)) throw new ShopError('Group unavailable', 403);
      return packs(members);
    },

    // No HTTP route. Restore, signed notifications and purchase verification share one boundary.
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
        r.environment !== 'sandbox' ||
        !validId(r.transactionId) ||
        !validId(r.playerId) ||
        typeof r.refunded !== 'boolean' ||
        (expectedPlayerId !== undefined && r.playerId !== expectedPlayerId) ||
        (product.kind === 'pack'
          ? r.expiresAt !== null
          : r.expiresAt === null || !Number.isSafeInteger(r.expiresAt) || r.expiresAt <= 0)
      )
        throw new ShopError('Invalid purchase verification', 400);
      if (!r.refunded) await requirePlayer(r.playerId);
      const scope = JSON.stringify([provider.id, r.accountId, r.appId, r.environment]);
      if (!(await store.record(scope, r))) throw new ShopError('Conflicting purchase verification');
    },
  };
}

export type ShopService = ReturnType<typeof shopService>;
