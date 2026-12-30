import { createCipheriv, createDecipheriv, createHash, randomBytes } from 'node:crypto';
import type { Pool } from 'pg';
import type { BillingStore, BillingOptions, BillingProduct } from '@fimb/contracts';
import { ShopError } from '../shop/index.ts';

export type Handle = { reference: string; subscription: boolean };
export type Evidence = {
  binding: string;
  transactionId: string;
  product: BillingProduct;
  expiresAt: number | null;
  refunded: boolean;
};

export interface Store {
  id: BillingStore;
  appId: string;
  accountId: string;
  offers: BillingOptions['offers'];
  lookup(handle: Handle): Promise<Evidence | null>;
  checkout?(binding: string): Promise<{ reference: string; url: string }>;
  webhook?(body: string, signature: string): Promise<string | null>;
}

export function check(condition: unknown): asserts condition {
  if (!condition) throw new ShopError('Unable to verify sandbox purchase', 400);
}

export function scope(store: Store) {
  return JSON.stringify([store.id, store.accountId, store.appId, 'sandbox']);
}

function fingerprint(handle: Handle) {
  return createHash('sha256')
    .update(JSON.stringify([handle.subscription, handle.reference]))
    .digest('hex');
}

export function references(pool: Pool, key: Buffer) {
  const limit = 4;
  return {
    async bind(player: string, store: Store) {
      const values = [player, scope(store)];
      const read = async () =>
        (
          await pool.query<{ binding: string }>(
            'SELECT binding FROM billing_binding WHERE player_id=$1 AND scope=$2',
            values,
          )
        ).rows[0]?.binding;
      const existing = await read();
      if (existing) return existing;
      await pool.query(
        'INSERT INTO billing_binding(player_id,scope) VALUES ($1,$2) ON CONFLICT DO NOTHING',
        values,
      );
      const binding = await read();
      check(binding);
      return binding;
    },
    async save(binding: string, handle: Handle) {
      const digest = fingerprint(handle);
      const iv = randomBytes(12);
      const cipher = createCipheriv('aes-256-gcm', key, iv);
      cipher.setAAD(Buffer.from(binding + digest));
      const bytes = cipher.update(JSON.stringify(handle));
      const sealed = Buffer.concat([iv, bytes, cipher.final(), cipher.getAuthTag()]);
      await pool.query(
        'INSERT INTO billing_reference(binding,digest,sealed) VALUES ($1,$2,$3) ON CONFLICT DO NOTHING',
        [binding, digest, sealed],
      );
    },
    async owner(store: Store, binding: string, handle: Handle) {
      const { rows } = await pool.query<{ player_id: string }>(
        `SELECT player_id FROM billing_binding JOIN billing_reference USING(binding)
         WHERE binding=$1 AND scope=$2 AND digest=$3`,
        [binding, scope(store), fingerprint(handle)],
      );
      return rows[0]?.player_id;
    },
    async list(binding: string, cursor = '') {
      const { rows } = await pool.query<{ digest: string; sealed: Buffer }>(
        'SELECT digest,sealed FROM billing_reference WHERE binding=$1 AND digest>$2 ORDER BY digest LIMIT $3',
        [binding, cursor, limit + 1],
      );
      const handles = rows.slice(0, limit).map(({ digest, sealed }) => {
        const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
        decipher.setAAD(Buffer.from(binding + digest));
        decipher.setAuthTag(sealed.subarray(-16));
        return JSON.parse(
          Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]).toString(),
        ) as Handle;
      });
      return { handles, next: rows.length > limit ? rows[limit - 1].digest : undefined };
    },
  };
}
