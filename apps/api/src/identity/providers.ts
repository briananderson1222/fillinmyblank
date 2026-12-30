import { createHash, createPrivateKey } from 'node:crypto';
import type { Challenge, IdentityStart, Provider } from '@fimb/contracts';
import { createLocalJWKSet, jwtVerify, SignJWT, type JSONWebKeySet } from 'jose';
import { emailConfig } from './email.ts';
import { SocialError } from '../social/model.ts';

export interface IdentitySettings {
  IDENTITY_API_ORIGIN?: string;
  IDENTITY_WEB_ORIGIN?: string;
  IDENTITY_EMAIL_KEY?: string;
  IDENTITY_EMAIL_FROM?: string;
  RESEND_API_KEY?: string;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  APPLE_TEAM_ID?: string;
  APPLE_KEY_ID?: string;
  APPLE_SERVICE_ID?: string;
  APPLE_PRIVATE_KEY?: string;
}

export function httpsOrigin(value?: string) {
  if (value?.startsWith('https://') && URL.canParse(value) && new URL(value).origin === value)
    return value;
}

export function enabled(settings: IdentitySettings): Provider[] {
  const providers: Provider[] = [];
  if (!httpsOrigin(settings.IDENTITY_API_ORIGIN) || !httpsOrigin(settings.IDENTITY_WEB_ORIGIN))
    return providers;
  if (
    settings.APPLE_SERVICE_ID &&
    settings.APPLE_TEAM_ID &&
    settings.APPLE_KEY_ID &&
    settings.APPLE_PRIVATE_KEY?.trim()
  )
    providers.push('apple');
  if (
    settings.GOOGLE_CLIENT_ID?.endsWith('.apps.googleusercontent.com') &&
    settings.GOOGLE_CLIENT_SECRET
  )
    providers.push('google');
  if (emailConfig(settings)) providers.push('email');
  return providers;
}

const apple = 'https://appleid.apple.com';
const google = 'https://accounts.google.com';
const googleApi = 'https://oauth2.googleapis.com';
export function nativeApple(start: IdentityStart) {
  return start.provider === 'apple' && start.platform === 'ios';
}
export type Transport = (url: string, options: RequestInit) => Promise<Response>;

function config(settings: IdentitySettings, start: IdentityStart) {
  const isGoogle = start.provider === 'google';
  const client = isGoogle
    ? settings.GOOGLE_CLIENT_ID
    : nativeApple(start)
      ? 'com.fillinmyblank.game'
      : settings.APPLE_SERVICE_ID;
  if (start.provider === 'email' || !client || !enabled(settings).includes(start.provider))
    throw new SocialError(403, 'This sign-in method is unavailable.');
  const redirect = `${settings.IDENTITY_API_ORIGIN}/v1/identity/callback/${start.provider}`;
  return { isGoogle, client, redirect };
}

export function authorization(settings: IdentitySettings, start: IdentityStart, flow: Challenge) {
  const { isGoogle, client, redirect } = config(settings, start);
  if (nativeApple(start)) return;
  const params = new URLSearchParams({
    client_id: client,
    redirect_uri: redirect,
    response_type: 'code',
    state: flow.state,
    nonce: flow.nonce,
    ...(isGoogle
      ? {
          scope: 'openid',
          prompt: 'select_account',
          code_challenge_method: 'S256',
          code_challenge: createHash('sha256').update(flow.verifier).digest('base64url'),
        }
      : { response_mode: 'form_post' }),
  });
  return `${isGoogle ? `${google}/o/oauth2/v2/auth` : `${apple}/auth/authorize`}?${params}`;
}

async function appleSecret(settings: IdentitySettings, client: string, now: number) {
  const key = createPrivateKey(settings.APPLE_PRIVATE_KEY ?? '');
  const issued = Math.floor(now / 1000);
  return new SignJWT({})
    .setProtectedHeader({ alg: 'ES256', kid: settings.APPLE_KEY_ID })
    .setIssuer(settings.APPLE_TEAM_ID ?? '')
    .setAudience(apple)
    .setSubject(client)
    .setIssuedAt(issued)
    .setExpirationTime(issued + 300)
    .sign(key);
}

// Only accept a code exchanged directly at the configured issuer. Discard all
// other claims and keep provider credentials in this request's closure only.
export async function verifyCode(
  settings: IdentitySettings,
  start: IdentityStart,
  flow: Pick<Challenge, 'nonce' | 'verifier'>,
  code: string,
  clock: () => number,
  transport: Transport = fetch,
) {
  const { isGoogle, client, redirect } = config(settings, start);
  async function send(url: string, params?: Record<string, string>) {
    const response = await transport(url, {
      method: params ? 'POST' : 'GET',
      // Both Node and workerd leave redirects unvisited. Reject all non-2xx below.
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
      ...(params
        ? {
            headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
            body: new URLSearchParams(params).toString(),
          }
        : {}),
    });
    if (!response.ok) throw new Error('Provider unavailable');
    return response;
  }
  try {
    const client_secret = isGoogle
      ? (settings.GOOGLE_CLIENT_SECRET ?? '')
      : await appleSecret(settings, client, clock());
    const credentials = { client_id: client, client_secret };
    const endpoint = isGoogle ? googleApi : `${apple}/auth`;
    const token = await send(`${endpoint}/token`, {
      ...credentials,
      grant_type: 'authorization_code',
      code,
      ...(nativeApple(start) ? {} : { redirect_uri: redirect }),
      ...(isGoogle ? { code_verifier: flow.verifier } : {}),
    });
    const data = (await token.json()) as Record<string, unknown>;
    if (typeof data.id_token !== 'string') throw new Error();
    const keys = await send(
      isGoogle ? 'https://www.googleapis.com/oauth2/v3/certs' : `${apple}/auth/keys`,
    );
    const { payload } = await jwtVerify(
      data.id_token,
      createLocalJWKSet((await keys.json()) as JSONWebKeySet),
      {
        algorithms: ['RS256'],
        issuer: isGoogle ? [google, 'accounts.google.com'] : apple,
        audience: client,
        currentDate: new Date(clock()),
        maxTokenAge: '5m',
        requiredClaims: ['exp', 'sub', 'nonce', 'iat'],
        clockTolerance: 10,
      },
    );
    if (
      payload.aud !== client ||
      (payload.azp !== undefined && payload.azp !== client) ||
      payload.nonce !== flow.nonce ||
      typeof payload.sub !== 'string' ||
      !payload.sub ||
      payload.sub.length > 255
    )
      throw new Error();
    const subject = createHash('sha256')
      .update(JSON.stringify([start.provider, payload.sub]))
      .digest('hex');
    return {
      subject,
      async revoke() {
        try {
          const token = isGoogle ? data.access_token : (data.refresh_token ?? data.access_token);
          if (typeof token !== 'string' || !token) throw new Error();
          const response = await send(
            `${endpoint}/revoke`,
            isGoogle ? { token } : { ...credentials, token },
          );
          await response.body?.cancel();
        } catch {
          throw new SocialError(403, 'Could not revoke access. Please verify again.');
        }
      },
    };
  } catch {
    throw new SocialError(403, 'Could not verify sign-in. Please try again.');
  }
}
