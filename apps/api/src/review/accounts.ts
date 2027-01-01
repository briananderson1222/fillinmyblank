import type { ReviewerLogin } from '@fimb/contracts';
import type { Pool } from 'pg';
import { account } from '../identity/links.ts';
import { finish } from '../identity/store.ts';
import { pilot } from '../pilot.ts';
import { postgres } from '../postgres.ts';
import { hash } from '../social/router.ts';
import { seedTable } from './table.ts';

export type Username = ReviewerLogin['username'];

// The password authenticates the store's assigned local mailbox identity. No external
// address, OAuth assertion, email challenge or player database is involved.
export async function reviewer(pool: Pool, username: Username, token?: string) {
  const subject = await hash(username + '@review.invalid');
  const bearer = token ? await hash(token) : null;
  const player = bearer ? (await account(pool, bearer)).id : null;
  const existing =
    !token &&
    (await pool.query("SELECT 1 FROM identities WHERE provider='email' AND subject=$1", [subject]))
      .rowCount;
  const result = await finish(
    pool,
    {
      provider: 'email',
      intent: token ? 'erase' : existing ? 'signIn' : 'create',
      bearer,
      player,
      platform: username === 'apple-review' ? 'ios' : 'android',
      sealed: null,
      nonce: crypto.randomUUID(),
      expires: String(Date.now() + 30000),
    },
    subject,
    Date.now,
    { name: 'Sunny Finch' },
  );
  if (!result) return;
  if (!existing) return seedTable(pool, result.token, 'Review table');
  // Practice is device-session scoped. A closed or interrupted client no longer
  // has a practice bearer, so release its private table before opening another.
  const { rows } = await pool.query(
    'SELECT digest FROM sessions s JOIN players p ON s.player=p.id WHERE p.practice LIMIT 1',
  );
  if (rows.length) await postgres(pool).deleteProfile(rows[0].digest, true, Date.now);
  return { api: pilot(pool), token: result.token };
}
