import type { ShopView } from '@fimb/contracts';

export interface Receipt {
  transactionId: string;
  playerId: string;
  product: string;
  expiresAt: number | null;
  refunded: boolean;
}

type Slot = 'equipped' | 'avatar' | 'cardBack';
export type Wallet = Pick<ShopView, 'balance' | Slot | 'owned'>;
export interface ShopStore {
  award(playerId: string, amount: number, sourceId: string): Promise<boolean>;
  buy(playerId: string, itemId: string, price: number): Promise<void>;
  equip(playerId: string, itemId: string | null, slot: Slot): Promise<boolean>;
  wallet(
    playerId: string,
    dates?: string[],
  ): Promise<Wallet & { claimed?: Record<string, number> }>;
  record(provider: string, receipt: Receipt): Promise<'active' | 'revoked' | 'conflict'>;
  activeProducts(players: string[], now: number): Promise<string[]>;
}

export class MemoryShop implements ShopStore {
  private accounts = new Map<
    string,
    {
      balance: number;
      equipped: string | null;
      avatar: string | null;
      cardBack: string | null;
      awards: Map<string, number>;
      purchases: Map<string, number>;
    }
  >();
  private receipts = new Map<string, Receipt>();

  private account(playerId: string) {
    let value = this.accounts.get(playerId);
    if (!value) {
      value = {
        balance: 0,
        equipped: null,
        avatar: null,
        cardBack: null,
        awards: new Map(),
        purchases: new Map(),
      };
      this.accounts.set(playerId, value);
    }
    return value;
  }

  async award(playerId: string, amount: number, sourceId: string) {
    const a = this.account(playerId);
    if (a.awards.has(sourceId)) return false;
    if (a.balance + amount > 2147483647) throw new RangeError('Balance overflow');
    a.awards.set(sourceId, amount);
    a.balance += amount;
    return true;
  }

  async buy(playerId: string, itemId: string, price: number) {
    const a = this.account(playerId);
    if (a.purchases.has(itemId) || a.balance < price) return;
    a.purchases.set(itemId, -price);
    a.balance -= price;
  }

  async equip(playerId: string, itemId: string | null, slot: Slot) {
    const a = this.account(playerId);
    if (itemId !== null && !a.purchases.has(itemId)) return false;
    a[slot] = itemId?.replace(/^avatar-/, '') ?? null;
    return true;
  }

  async wallet(playerId: string, dates?: string[]) {
    const a = this.account(playerId);
    return {
      ...(dates && { claimed: Object.fromEntries(dates.map((id) => [id, a.awards.get(id) ?? 0])) }),
      balance: a.balance,
      equipped: a.equipped,
      avatar: a.avatar,
      cardBack: a.cardBack,
      owned: [...a.purchases.keys()].sort(),
    };
  }

  async record(provider: string, receipt: Receipt): ReturnType<ShopStore['record']> {
    const key = JSON.stringify([provider, receipt.transactionId]);
    const prior = this.receipts.get(key);
    if (!prior) this.receipts.set(key, { ...receipt });
    else {
      if (
        prior.playerId !== receipt.playerId ||
        prior.product !== receipt.product ||
        (!receipt.refunded && prior.expiresAt !== receipt.expiresAt)
      )
        return 'conflict';
      if (receipt.refunded) prior.refunded = true;
    }
    return prior?.refunded || receipt.refunded ? 'revoked' : 'active';
  }

  async activeProducts(players: string[], now: number) {
    const ids = new Set<string>();
    for (const row of this.receipts.values()) {
      if (
        players.includes(row.playerId) &&
        !row.refunded &&
        (row.expiresAt === null || row.expiresAt > now)
      )
        ids.add(row.product);
    }
    return [...ids];
  }
}
