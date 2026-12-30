import type { IdentityStart, Provider } from '@fimb/contracts';
import type { Pool, PoolClient } from 'pg';
import { human, SocialError } from '../social/model.ts';

type Actor = {
  id: string;
  practice: boolean;
  provider: Provider | null;
  verified_until: string | null;
  links: Partial<Record<Provider, string>>;
};

export async function account(db: Pool | PoolClient, digest: string) {
  const { rows } = await db.query<Actor>(
    `SELECT p.id,p.practice,s.provider,s.verified_until,
      COALESCE((SELECT jsonb_object_agg(provider,subject) FROM identities WHERE player=p.id),'{}') AS links
      FROM sessions s JOIN players p ON p.id=s.player WHERE s.digest=$1`,
    [digest],
  );
  return human(rows[0]);
}

// Check on start, before any revocation and again under the player lock.
// Never treat a verified secondary method as the login for an existing session.
export function checkOwner(actor: Actor, action: IdentityStart, now: number, subject?: string) {
  const { provider, intent } = action;
  const linked = actor.links[provider];
  const count = Object.keys(actor.links).length;
  if (intent === 'link') {
    if (linked) throw new SocialError(403, 'This sign-in method is already connected.');
    if (count && (!actor.provider || Number(actor.verified_until) <= now))
      throw new SocialError(403, 'Verify a connected sign-in again before adding another.');
    return;
  }
  if (!linked || (subject !== undefined && linked !== subject))
    throw new SocialError(403, 'Verify with the account already linked to this profile.');
  if (intent === 'erase' && actor.links.apple && provider !== 'apple')
    throw new SocialError(403, 'Verify with Apple to revoke access and delete this account.');
  if (intent === 'disconnect' && count > 1 && actor.provider === provider)
    throw new SocialError(403, 'Verify another connected sign-in before disconnecting this one.');
}
