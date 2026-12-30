import type { IdentityFinish, IdentityStart, Provider } from '@fimb/contracts';
import { randomInt } from 'node:crypto';
import type { Pool, PoolClient } from 'pg';
import { deleteProfile } from '../social/delete.ts';
import { authenticated, human, SocialError } from '../social/model.ts';
import { hash, secret } from '../social/router.ts';

export type Attempt = IdentityStart & {
  player: string | null;
  bearer: string | null;
  sealed: Buffer | null;
  nonce: string;
  expires: string;
};
type Actor = { id: string; practice: boolean; provider: Provider | null; subject: string | null };

export async function account(db: Pool | PoolClient, digest: string) {
  const { rows } = await db.query<Actor>(
    `SELECT p.id,p.practice,i.provider,i.subject FROM sessions s
      JOIN players p ON p.id=s.player LEFT JOIN identities i ON i.player=p.id
      WHERE s.digest=$1`,
    [digest],
  );
  return human(rows[0]);
}

export function checkOwner(actor: Actor, action: IdentityStart, subject?: string) {
  if (
    action.intent === 'link'
      ? actor.provider
      : action.provider !== actor.provider || (subject && actor.subject !== subject)
  )
    throw new SocialError(403, 'Verify with the account already linked to this profile.');
}

export async function signOut(db: Pool, digest: string) {
  // Retain guest recovery but leave no usable bearer. Digest rotation also
  // revokes the push registration, including outstanding receipts.
  const result = await db.query(
    `UPDATE sessions s SET digest=$2 FROM players p
     WHERE s.digest=$1 AND p.id=s.player AND NOT p.practice
       AND (s.recovery IS NOT NULL OR EXISTS(SELECT FROM identities WHERE player=p.id)) RETURNING s.player`,
    [digest, await hash(secret())],
  );
  if (!result.rowCount) {
    await account(db, digest);
    throw new SocialError(
      403,
      'Before signing out, save a recovery code or connect a sign-in method so you don’t lose your games.',
    );
  }
}

const noProfile = () =>
  new SocialError(
    403,
    'No profile is linked to that account yet. Create a new profile, or tap your avatar on your guest profile to link it.',
  );

function nickname() {
  const moods = ['Merry', 'Sunny', 'Cozy', 'Jolly', 'Swift', 'Bright', 'Happy', 'Daring'];
  const animals = ['Otter', 'Fox', 'Panda', 'Finch', 'Gecko', 'Koala', 'Robin', 'Puffin'];
  return `${moods[randomInt(moods.length)]} ${animals[randomInt(animals.length)]} ${randomInt(1000, 10000)}`;
}

export async function finish(
  pool: Pool,
  attempt: Attempt,
  subject: string,
  clock: () => number,
  { name, createIfMissing }: Pick<IdentityFinish, 'name' | 'createIfMissing'>,
) {
  const { intent, provider, bearer, player } = attempt;
  const unlinked = intent === 'disconnect';
  const token = unlinked ? secret() : `id1.${clock() + 30 * 86400000}.${secret()}`;
  const digest = await hash(token);
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    let created = false;
    if (intent === 'signIn') {
      // A missing link has no row to lock. Serialize concurrent first sign-ins
      // on the verified provider-scoped digest before taking the lookup snapshot.
      if (createIfMissing)
        await tx.query('SELECT pg_advisory_xact_lock(hashtextextended($1,0))', [subject]);
      const { rows } = await tx.query<{ id: string }>(
        `SELECT p.id FROM identities i JOIN players p ON p.id=i.player
         WHERE i.provider=$1 AND i.subject=$2 FOR NO KEY UPDATE OF p`,
        [provider, subject],
      );
      if (!rows.length) {
        if (!createIfMissing) throw noProfile();
        created = true;
      } else {
        // Recheck the link after any concurrent disconnect or erasure. A failed
        // rotation must never fall through to account creation.
        const rotated = await tx.query(
          `UPDATE sessions s SET digest=$2,recovery=NULL FROM identities i
           WHERE s.player=$1 AND i.player=s.player AND i.provider=$3 AND i.subject=$4`,
          [rows[0].id, digest, provider, subject],
        );
        if (!rotated.rowCount) throw noProfile();
      }
    }
    if (intent === 'create' || created) {
      await tx.query(
        `WITH profile AS (
           INSERT INTO players(id,name) VALUES (gen_random_uuid(),$1) RETURNING id
         ), linked AS (
           INSERT INTO identities(player,provider,subject) SELECT id,$2,$3 FROM profile RETURNING player
         )
         INSERT INTO sessions(player,digest) SELECT player,$4 FROM linked`,
        [created ? nickname() : name, provider, subject, digest],
      );
    } else if (intent !== 'signIn') {
      if (!player || !bearer)
        throw new SocialError(403, 'Your sign-in timed out. Please try again.');
      authenticated(
        (await tx.query('SELECT id FROM players WHERE id=$1 FOR NO KEY UPDATE', [player])).rows[0],
      );
      checkOwner(await account(tx, bearer), attempt, subject);
      if (intent === 'link') {
        await tx.query('INSERT INTO identities(player,provider,subject) VALUES ($1,$2,$3)', [
          player,
          provider,
          subject,
        ]);
      } else {
        await tx.query('DELETE FROM identities WHERE player=$1', [player]);
      }
      if (intent === 'erase') await deleteProfile(tx, bearer, false, clock);
      else
        authenticated(
          (
            await tx.query(
              'UPDATE sessions SET digest=$2,recovery=NULL WHERE digest=$1 AND player=$3 RETURNING player',
              [bearer, digest, player],
            )
          ).rows[0],
        );
    }
    if (Number(attempt.expires) <= clock())
      throw new SocialError(403, 'Sign-in expired. Start again.');
    await tx.query('COMMIT');
    if (intent !== 'erase') return created ? { token, created: true as const } : { token };
  } catch (error) {
    await tx.query('ROLLBACK');
    if (error instanceof Error && 'code' in error && error.code === '23505')
      throw new SocialError(403, 'Already connected. Sign in to that profile instead.');
    throw error;
  } finally {
    tx.release();
  }
}
