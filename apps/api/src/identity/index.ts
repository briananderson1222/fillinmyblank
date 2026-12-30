import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { identityFinish, identityStart, type IdentityOptions } from '@fimb/contracts';
import { Hono, type Context } from 'hono';
import type { Pool } from 'pg';
import { checkLabel, SocialError } from '../social/model.ts';
import { hash, json, sessionDigest } from '../social/router.ts';
import {
  authorization,
  enabled,
  nativeApple,
  verifyCode,
  type IdentitySettings,
  type Transport,
} from './providers.ts';
import { emailConfig, emailProof, startEmail } from './email.ts';
import { account, checkOwner } from './links.ts';
import { type Attempt, finish, signOut } from './store.ts';

const random = () => randomBytes(32).toString('base64url');
const expired = () => new SocialError(403, 'Sign-in expired or canceled. Please start again.');
const invalid = () => new SocialError(400, 'Check your sign-in details and nickname.');

function seal(code: string, key: Buffer, state: string) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(Buffer.from(state));
  const data = Buffer.concat([cipher.update(code), cipher.final()]);
  return Buffer.concat([iv, cipher.getAuthTag(), data]);
}
function open(data: Buffer, key: string, state: string) {
  try {
    const cipher = createDecipheriv(
      'aes-256-gcm',
      Buffer.from(key, 'base64url'),
      data.subarray(0, 12),
    );
    cipher.setAAD(Buffer.from(state));
    cipher.setAuthTag(data.subarray(12, 28));
    return Buffer.concat([cipher.update(data.subarray(28)), cipher.final()]).toString();
  } catch {
    throw expired();
  }
}

export function identityRouter(
  pool: Pool,
  settings: IdentitySettings,
  clock: () => number,
  transport?: Transport,
) {
  const app = new Hono();
  const options: IdentityOptions = { providers: enabled(settings) };
  const email = options.providers.includes('email') ? emailConfig(settings) : undefined;
  app.get('/', (c) => c.json(options));
  app.post('/sign-out', async (c) => {
    await signOut(pool, await sessionDigest(c), options.providers);
    return c.body(null, 204);
  });
  app.post('/start', async (c) => {
    const input = identityStart.safeParse(await json(c));
    if (!input.success) throw invalid();
    const action = input.data;
    const { provider, platform, intent } = action;
    const flow = { state: random(), nonce: random(), verifier: random() };
    if (!options.providers.includes(provider))
      throw new SocialError(403, 'This sign-in method is unavailable.');
    const anonymous = intent === 'signIn' || intent === 'create';
    if (anonymous && c.req.header('Authorization')) throw invalid();
    const digest = anonymous ? null : await sessionDigest(c);
    const actor = digest ? await account(pool, digest) : undefined;
    const now = clock();
    if (actor) {
      checkOwner(actor, action, now);
      if (intent === 'disconnect' && actor.provider && !options.providers.includes(actor.provider))
        throw new SocialError(403, 'Verify an available sign-in before disconnecting this one.');
    }
    if (provider === 'email') {
      if (!email) throw expired();
      await startEmail(pool, email, action, flow, now, actor?.id, digest, transport);
      return c.json(flow);
    }
    const url = authorization(settings, action, flow);
    await pool.query(
      `WITH cleanup AS (
        DELETE FROM identity_attempts WHERE state IN (
          SELECT state FROM identity_attempts WHERE expires<=$1 ORDER BY expires LIMIT 32 FOR UPDATE SKIP LOCKED
        )
      )
      INSERT INTO identity_attempts(state,proof,nonce,provider,platform,intent,player,bearer,expires)
      VALUES ($2,$3,$4,$5,$6,$7,$8,$9,$10)`,
      [
        now,
        await hash(flow.state),
        await hash(flow.verifier),
        flow.nonce,
        provider,
        platform,
        intent,
        actor?.id,
        digest,
        now + 300000,
      ],
    );
    return c.json({ ...flow, url });
  });

  async function callback(c: Context, provider: 'google' | 'apple', params: URLSearchParams) {
    c.header('Referrer-Policy', 'no-referrer');
    const state = params.get('state');
    const code = params.get('code');
    if (!state || !/^[A-Za-z0-9_-]{43}$/.test(state) || params.getAll('state').length !== 1)
      throw expired();
    const success =
      !params.has('error') && code && code.length <= 1024 && params.getAll('code').length === 1;
    const key = randomBytes(32);
    const { rows } = await pool.query<Pick<Attempt, 'platform'>>(
      `UPDATE identity_attempts SET sealed=$4,expires=least(expires,$3::bigint+60000)
       WHERE state=$1 AND provider=$2 AND expires>$3 AND sealed IS NULL
         AND NOT (provider='apple' AND platform='ios') RETURNING platform`,
      [await hash(state), provider, clock(), seal(success ? code : '', key, state)],
    );
    if (!rows.length || !options.providers.includes(provider)) throw expired();
    const target =
      rows[0].platform === 'web'
        ? `${settings.IDENTITY_WEB_ORIGIN}/identity.html`
        : 'fillinmyblank://identity';
    return c.redirect(`${target}#${state}.${success ? key.toString('base64url') : 'cancel'}`, 303);
  }
  app.get('/callback/google', (c) => callback(c, 'google', new URL(c.req.url).searchParams));
  app.post('/callback/apple', async (c) => {
    if (c.req.header('content-type')?.split(';')[0] !== 'application/x-www-form-urlencoded')
      throw invalid();
    return callback(c, 'apple', new URLSearchParams(await c.req.text()));
  });

  app.post('/finish', async (c) => {
    const input = identityFinish.safeParse(await json(c));
    if (!input.success) throw invalid();
    const { verifier, state, ticket, name, confirm, createIfMissing } = input.data;
    const bearer = c.req.header('Authorization') ? await sessionDigest(c) : null;
    // Consume before any network call. Neither a callback URL nor the initiating
    // verifier is sufficient, and a different guest cannot redeem the attempt.
    const mac =
      email && !ticket && input.data.code && /^[0-9]{8}$/.test(input.data.code)
        ? emailProof(email, state, verifier, input.data.code)
        : null;
    // The two predicates are disjoint. Each wrong code costs one of five
    // guesses, and only the transaction deleting the proof can sign in.
    const { rows } = await pool.query<Attempt & { email_subject: string | null }>(
      `WITH miss AS (
         UPDATE identity_attempts SET guesses=guesses-1
         WHERE state=$1 AND proof=$2 AND expires>$3 AND bearer IS NOT DISTINCT FROM $4
           AND provider='email' AND guesses>0 AND sealed IS DISTINCT FROM $5
       )
       DELETE FROM identity_attempts WHERE state=$1 AND proof=$2 AND expires>$3
        AND bearer IS NOT DISTINCT FROM $4
        AND (provider<>'email' OR (guesses>0 AND sealed=$5))
        RETURNING player,bearer,provider,platform,intent,nonce,sealed,expires,email_subject`,
      [await hash(state), await hash(verifier), clock(), bearer, mac],
    );
    const flow = rows[0];
    if (flow && !options.providers.includes(flow.provider)) throw expired();
    if (!flow) {
      if (mac) throw new SocialError(403, 'Check your code or request a new one.');
      throw expired();
    }
    if (
      (flow.intent === 'create') !== !!name ||
      (flow.intent === 'erase') !== !!confirm ||
      (createIfMissing && flow.intent !== 'signIn')
    )
      throw invalid();
    if (name) checkLabel(name);
    if (flow.provider === 'email') {
      if (!mac || !flow.email_subject) throw expired();
      const result = await finish(pool, flow, flow.email_subject, clock, { name, createIfMissing });
      return result ? c.json(result, 201) : c.body(null, 204);
    }
    const code =
      nativeApple(flow) && !ticket
        ? input.data.code
        : flow.sealed && ticket && !input.data.code
          ? open(flow.sealed, ticket, state)
          : undefined;
    if (!code) throw expired();
    const verified = await verifyCode(
      settings,
      flow,
      { verifier, nonce: flow.nonce },
      code,
      clock,
      transport,
    );
    if (bearer && (flow.intent === 'disconnect' || flow.intent === 'erase')) {
      checkOwner(await account(pool, bearer), flow, clock(), verified.subject);
      await verified.revoke();
    }
    const result = await finish(pool, flow, verified.subject, clock, { name, createIfMissing });
    return result ? c.json(result, 201) : c.body(null, 204);
  });
  return app;
}
