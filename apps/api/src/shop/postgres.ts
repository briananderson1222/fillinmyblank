import type { Pool } from 'pg';
import { products } from './catalog.ts';
import type { ShopStore, Wallet } from './store.ts';

// One indexed lookup per member and catalog product. Only these two static
// sources are allowed. No client values become SQL or select their own pack.
export const productIds = products.map((p) => p.id);
export function activeProductsSql(source: 'list' | 'circle') {
  const members =
    source === 'list'
      ? 'unnest($1::uuid[])'
      : "unnest(ARRAY(SELECT (member->>'id')::uuid FROM jsonb_array_elements(c.state->'players') member))";
  const ids = source === 'list' ? '$2' : '$3';
  const now = source === 'list' ? '$3' : '$4';
  return `SELECT DISTINCT product FROM ${members} AS m(player_id)
         CROSS JOIN unnest(${ids}::text[]) AS p(product)
         CROSS JOIN LATERAL (
           SELECT expires_at FROM shop_receipt r WHERE NOT r.refunded
             AND r.player_id=m.player_id AND r.product=p.product
           ORDER BY expires_at DESC NULLS FIRST LIMIT 1
         ) latest WHERE expires_at IS NULL OR expires_at > ${now}`;
}

export function postgresShop(pool: Pool): ShopStore {
  return {
    async award(playerId, amount, sourceId) {
      const credit = await pool.query(
        `WITH credit AS (
           INSERT INTO shop_ledger (player_id, kind, source_id, amount)
           VALUES ($1, 'award', $2, $3)
           ON CONFLICT DO NOTHING RETURNING player_id, amount
         )
         INSERT INTO shop_wallet (player_id, balance) SELECT player_id, amount FROM credit
         ON CONFLICT (player_id) DO UPDATE SET balance = shop_wallet.balance + excluded.balance`,
        [playerId, sourceId, amount],
      );
      return credit.rowCount === 1;
    },
    async buy(playerId, itemId, price) {
      // Recheck affordability under the wallet lock. A duplicate never returns a debit.
      await pool.query(
        `WITH funded AS (
           SELECT player_id FROM shop_wallet WHERE player_id=$1 AND balance >= $3 FOR UPDATE
         ), debit AS (
           INSERT INTO shop_ledger (player_id, kind, source_id, amount)
           SELECT player_id, 'purchase', $2, -$3::integer FROM funded
           ON CONFLICT DO NOTHING RETURNING player_id, amount
         )
         UPDATE shop_wallet w SET balance=w.balance+d.amount FROM debit d
           WHERE w.player_id=d.player_id`,
        [playerId, itemId, price],
      );
    },
    async equip(playerId, itemId, slot) {
      const column = { equipped: 'equipped', avatar: 'avatar', cardBack: 'card_back' }[slot];
      const result = await pool.query(
        `UPDATE shop_wallet SET ${column}=$3 WHERE player_id=$1 AND
          ($2::text IS NULL OR EXISTS (
            SELECT FROM shop_ledger WHERE player_id=$1 AND kind='purchase' AND source_id=$2
          ))`,
        [playerId, itemId, itemId?.replace(/^avatar-/, '') ?? null],
      );
      return itemId === null || result.rowCount === 1;
    },
    async wallet(playerId, dates) {
      const result = await pool.query<Wallet & { claimed: Record<string, number> | null }>(
        `SELECT balance, equipped, avatar, card_back AS "cardBack",
           (SELECT json_object_agg(source_id,amount) FROM shop_ledger WHERE player_id=$1 AND kind='award' AND source_id=ANY($2::text[])) AS claimed, ARRAY(
           SELECT source_id FROM shop_ledger WHERE player_id=$1 AND kind='purchase' ORDER BY source_id
         ) AS owned FROM shop_wallet WHERE player_id=$1`,
        [playerId, dates ?? []],
      );
      const { claimed, ...wallet } = result.rows[0] ?? {
        balance: 0,
        equipped: null,
        avatar: null,
        cardBack: null,
        owned: [],
      };
      return { ...wallet, ...(dates && { claimed: claimed ?? {} }) };
    },
    async record(provider, r) {
      // Refunded is terminal for this transaction, including out-of-order restores.
      const result = await pool.query(
        `INSERT INTO shop_receipt (provider, transaction_id, player_id, product, expires_at, refunded)
         VALUES ($1, $2, $3, $4, $5, $6)
         ON CONFLICT (provider, transaction_id) DO UPDATE
           SET refunded=shop_receipt.refunded OR excluded.refunded
         WHERE excluded.player_id=shop_receipt.player_id AND excluded.product=shop_receipt.product
           AND (excluded.refunded OR excluded.expires_at IS NOT DISTINCT FROM shop_receipt.expires_at) RETURNING refunded`,
        [provider, r.transactionId, r.playerId, r.product, r.expiresAt, r.refunded],
      );
      return result.rowCount !== 1 ? 'conflict' : result.rows[0].refunded ? 'revoked' : 'active';
    },
    async activeProducts(players, now) {
      // One index probe per member and product, independent of past renewal count.
      const result = await pool.query<{ product: string }>(activeProductsSql('list'), [
        players,
        productIds,
        now,
      ]);
      return result.rows.map((r) => r.product);
    },
  };
}
