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
  recurring?: boolean;
  acknowledge?: () => Promise<void>;
};

export interface Catalog {
  pack: string;
  supporter?: string;
  souvenir?: string;
  club?: string;
  pass?: string;
  endsAt?: number;
  mode?: BillingOptions['mode'];
}

export function offers({ pack, club, pass, endsAt, supporter, souvenir }: Catalog) {
  const items: Store['offers'] = [{ product: 'detour-pack', sku: pack }];
  if (club) items.push({ product: 'club', sku: club });
  if (pass) {
    check(endsAt && Number.isSafeInteger(endsAt) && endsAt > 0);
    items.push({ product: 'winter-pass', sku: pass, endsAt });
  }
  if (supporter) items.push({ product: 'supporter', sku: supporter });
  if (souvenir) items.push({ product: 'souvenir', sku: souvenir });
  check(new Set(items.map((o) => o.sku)).size === items.length);
  return items;
}

export type Attempt = { nonce: string; expires: number };
export interface Store {
  mode?: BillingOptions['mode'];
  id: BillingStore;
  appId: string;
  accountId: string;
  offers: BillingOptions['offers'];
  pricedOffers?(): Promise<BillingOptions['offers']>;
  lookup(handle: Handle): Promise<Evidence | null>;
  notification?(body: string, authorization?: string): Promise<Handle | null>;
  portal?(binding: string, reference: string): Promise<string>;
  checkout?(
    binding: string,
    product?: BillingProduct,
    attempt?: Attempt,
  ): Promise<{ reference: string; url: string }>;
  webhook?(body: string, signature: string): Promise<string | null>;
}

export function check(condition: unknown): asserts condition {
  if (!condition) throw new ShopError('Unable to verify purchase', 400);
}

export function scope(store: Store) {
  return JSON.stringify([store.id, store.accountId, store.appId, store.mode ?? 'sandbox']);
}

function fingerprint(handle: Handle) {
  return createHash('sha256')
    .update(JSON.stringify([handle.subscription, handle.reference]))
    .digest('hex');
}

export function references(pool: Pool, key: Buffer) {
  const limit = 4;
  function open(binding: string, digest: string, sealed: Buffer) {
    const decipher = createDecipheriv('aes-256-gcm', key, sealed.subarray(0, 12));
    decipher.setAAD(Buffer.from(binding + digest));
    decipher.setAuthTag(sealed.subarray(-16));
    return JSON.parse(
      Buffer.concat([decipher.update(sealed.subarray(12, -16)), decipher.final()]).toString(),
    ) as Handle;
  }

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
    async attempt(binding: string, product: BillingProduct) {
      const result = await pool.query<Attempt>(
        `
        INSERT INTO billing_attempt AS a(binding,product) VALUES ($1,$2)
        ON CONFLICT(binding,product) DO UPDATE SET
          nonce=CASE WHEN a.started_at < now()-interval '1 hour' THEN excluded.nonce ELSE a.nonce END,
          started_at=CASE WHEN a.started_at < now()-interval '1 hour' THEN now() ELSE a.started_at END
        RETURNING nonce,(floor(extract(epoch from started_at))+3540)::float8 AS expires`,
        [binding, product],
      );
      return result.rows[0];
    },
    async hasClub(binding: string) {
      return !!(
        await pool.query(
          "SELECT FROM billing_attempt WHERE binding=$1 AND product='club' AND digest IS NOT NULL",
          [binding],
        )
      ).rowCount;
    },
    async previous(binding: string, product: BillingProduct) {
      const { rows } = await pool.query<{ sealed: Buffer; digest: string }>(
        `
        SELECT digest,sealed FROM billing_attempt JOIN billing_reference USING(binding,digest)
        WHERE binding=$1 AND product=$2`,
        [binding, product],
      );
      return rows.length ? open(binding, rows[0].digest, rows[0].sealed) : null;
    },
    async remember(binding: string, product: BillingProduct, attempt: Attempt, handle: Handle) {
      const saved = await pool.query(
        'UPDATE billing_attempt SET digest=$4 WHERE binding=$1 AND product=$2 AND nonce=$3',
        [binding, product, attempt.nonce, fingerprint(handle)],
      );
      check(saved.rowCount === 1);
    },
    async player(store: Store, binding: string) {
      return (
        await pool.query<{ player_id: string }>(
          'SELECT player_id FROM billing_binding WHERE binding=$1 AND scope=$2',
          [binding, scope(store)],
        )
      ).rows[0]?.player_id;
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
        return open(binding, digest, sealed);
      });
      return { handles, next: rows.length > limit ? rows[limit - 1].digest : undefined };
    },
  };
}
