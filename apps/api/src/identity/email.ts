import { createHmac, randomInt } from 'node:crypto';
import { emailAddress, type Challenge, type IdentityStart } from '@fimb/contracts';
import type { Pool } from 'pg';
import { SocialError } from '../social/model.ts';
import { hash } from '../social/router.ts';
import type { IdentitySettings, Transport } from './providers.ts';

export function emailConfig(settings: IdentitySettings) {
  const from = emailAddress.safeParse(settings.IDENTITY_EMAIL_FROM);
  const key = settings.IDENTITY_EMAIL_KEY;
  const apiKey = settings.RESEND_API_KEY;
  if (
    from.success &&
    key &&
    /^[A-Za-z0-9_-]{43}$/.test(key) &&
    apiKey &&
    /^re_[A-Za-z0-9_-]{16,}$/.test(apiKey)
  )
    return { from: from.data, key, apiKey };
}

type Config = NonNullable<ReturnType<typeof emailConfig>>;

function mac(config: Config, ...parts: string[]) {
  return createHmac('sha256', Buffer.from(config.key, 'base64url'))
    .update(JSON.stringify(parts))
    .digest();
}

export function emailProof(config: Config, state: string, verifier: string, code: string) {
  return mac(config, 'code', state, verifier, code);
}

async function deliver(
  config: Config,
  email: string,
  code: string,
  intent: IdentityStart['intent'],
  send: Transport,
) {
  const action = {
    signIn: 'sign in',
    create: 'create a profile',
    link: 'connect this email to your profile',
    verify: 'verify your existing sign-in before changing your connected accounts',
    disconnect: 'disconnect your email',
    erase: 'delete your account',
  }[intent];
  try {
    const response = await send('https://api.resend.com/emails', {
      method: 'POST',
      redirect: 'manual',
      signal: AbortSignal.timeout(5000),
      headers: { authorization: `Bearer ${config.apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({
        from: `Fill in my Blank <${config.from}>`,
        to: [email],
        subject: 'Your Fill in my Blank code',
        text: `Enter ${code} to ${action} in Fill in my Blank. Your code expires in 5 minutes.\n\nNever share this code. If you didn't request it, you can ignore this email.`,
      }),
    });
    await response.body?.cancel();
    if (!response.ok) throw new Error();
  } catch {
    // Provider errors can echo the original recipient. Never log or relay them.
    throw new SocialError(403, 'We couldn’t send a code. Please try again in a minute.');
  }
}

export async function startEmail(
  pool: Pool,
  config: Config,
  action: IdentityStart,
  flow: Challenge,
  now: number,
  player: string | undefined,
  bearer: string | null,
  send: Transport = fetch,
) {
  const { email, intent, platform } = action;
  if (!email) throw new SocialError(400, 'Enter your email address.');
  const subject = mac(config, 'email', email).toString('hex');
  const bucket = mac(config, 'rate', email).toString('hex');
  const code = String(randomInt(100000000)).padStart(8, '0');
  const state = await hash(flow.state);
  const proof = await hash(flow.verifier);
  const sealed = emailProof(config, flow.state, flow.verifier, code);

  // Reserve both budgets atomically. Charge delivery failures too. Release the
  // database connection before the network call, including on a one-client Worker.
  const tx = await pool.connect();
  try {
    await tx.query('BEGIN');
    const reserved = await tx.query(
      `WITH cleanup AS (
         DELETE FROM identity_email_limits WHERE scope IN (
           SELECT scope FROM identity_email_limits
           WHERE expires < $1::bigint - 60000 AND scope NOT IN ('global',$2)
           ORDER BY expires LIMIT 16 FOR UPDATE SKIP LOCKED
         )
       )
       INSERT INTO identity_email_limits AS l (scope,expires,sent,attempts)
       VALUES ('global',$1::bigint+86400000,$1,1), ($2,$1::bigint+3600000,$1,1)
       ON CONFLICT (scope) DO UPDATE SET
         expires=CASE WHEN l.expires<=$1 THEN excluded.expires ELSE l.expires END,
         sent=$1, attempts=CASE WHEN l.expires<=$1 THEN 1 ELSE l.attempts+1 END
       WHERE (l.scope='global' OR l.sent<=$1::bigint-60000)
         AND (l.expires<=$1 OR l.attempts < CASE WHEN l.scope='global' THEN 90 ELSE 5 END)`,
      [now, bucket],
    );
    if (reserved.rowCount !== 2)
      throw new SocialError(429, 'Too many codes requested. Please wait before trying again.');
    // A resend replaces the previous code, including its initiating proof.
    await tx.query(
      `WITH cleanup AS (
         DELETE FROM identity_attempts WHERE state IN (
           SELECT state FROM identity_attempts WHERE expires<=$1 AND email_subject IS DISTINCT FROM $2
           ORDER BY expires LIMIT 32 FOR UPDATE SKIP LOCKED
         )
       )
       INSERT INTO identity_attempts(state,proof,nonce,provider,platform,intent,player,bearer,expires,sealed,email_subject,guesses)
       VALUES ($3,$4,$5,'email',$6,$7,$8,$9,$1::bigint+300000,$10,$2,5)
       ON CONFLICT (email_subject) WHERE email_subject IS NOT NULL DO UPDATE SET
         state=excluded.state, proof=excluded.proof, nonce=excluded.nonce, platform=excluded.platform,
         intent=excluded.intent, player=excluded.player, bearer=excluded.bearer, expires=excluded.expires,
         sealed=excluded.sealed, guesses=excluded.guesses`,
      [now, subject, state, proof, flow.nonce, platform, intent, player, bearer, sealed],
    );
    await tx.query('COMMIT');
  } catch (error) {
    await tx.query('ROLLBACK');
    throw error;
  } finally {
    tx.release();
  }
  try {
    await deliver(config, email, code, intent, send);
  } catch (error) {
    await pool.query('DELETE FROM identity_attempts WHERE state=$1', [state]);
    throw error;
  }
}
