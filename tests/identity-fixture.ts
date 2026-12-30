import assert from 'node:assert/strict';
import type { TestContext } from 'node:test';
import { generateKeyPair, exportJWK, exportPKCS8, SignJWT, jwtVerify, type JWTPayload } from 'jose';
import { api } from '../apps/api/src/http.ts';
import { postgres } from '../apps/api/src/postgres.ts';
import { identityRouter } from '../apps/api/src/identity/index.ts';
import type { Transport } from '../apps/api/src/identity/providers.ts';
import { pilotDatabase } from './pilot-fixture.ts';

export async function signedProviders() {
  const rsa = await generateKeyPair('RS256');
  const apple = await generateKeyPair('ES256', { extractable: true });
  const keys = [{ ...(await exportJWK(rsa.publicKey)), kid: 'fixture', alg: 'RS256' }];
  const settings = {
    GOOGLE_CLIENT_ID: 'game.apps.googleusercontent.com',
    GOOGLE_CLIENT_SECRET: 'synthetic',
    APPLE_KEY_ID: 'fixture',
    APPLE_TEAM_ID: 'team',
    APPLE_SERVICE_ID: 'com.example.game',
    APPLE_PRIVATE_KEY: await exportPKCS8(apple.privateKey),
    IDENTITY_WEB_ORIGIN: 'https://game.fillinmyblank.com',
    IDENTITY_API_ORIGIN: 'https://api.fillinmyblank.com',
  };
  const fixture = {
    now: Date.now(),
    claims: {} as JWTPayload,
    nonce: '',
    subject: 'synthetic subject',
    revoked: [] as string[],
    swapSignature: false,
    failRevoke: false,
    exchanges: [] as URLSearchParams[],
  };
  const transport: Transport = async (url, init) => {
    assert.equal(init.redirect, 'manual');
    const body = new URLSearchParams(String(init.body));
    if (
      url === 'https://www.googleapis.com/oauth2/v3/certs' ||
      url === 'https://appleid.apple.com/auth/keys'
    )
      return Response.json({ keys });
    const google = url.startsWith('https://oauth2.googleapis.com/');
    const issuer = google ? 'https://accounts.google.com' : 'https://appleid.apple.com';
    const client = body.get('client_id');
    if (google && url.endsWith('/token')) {
      assert.equal(client, settings.GOOGLE_CLIENT_ID);
      assert.equal(body.get('client_secret'), settings.GOOGLE_CLIENT_SECRET);
    }
    if (!google) {
      assert.ok(client);
      await jwtVerify(body.get('client_secret') ?? '', apple.publicKey, {
        algorithms: ['ES256'],
        issuer: 'team',
        audience: issuer,
        subject: client,
        currentDate: new Date(fixture.now),
      });
    }
    if (url.endsWith('/revoke')) {
      assert.equal(body.get('token'), google ? 'synthetic access' : 'synthetic refresh');
      if (fixture.failRevoke) return new Response(null, { status: 503 });
      fixture.revoked.push(url);
      return new Response(null);
    }
    assert.equal(
      url,
      google ? 'https://oauth2.googleapis.com/token' : 'https://appleid.apple.com/auth/token',
    );
    assert.equal(body.get('code'), 'synthetic code');
    fixture.exchanges.push(body);
    const now = Math.floor(fixture.now / 1000);
    const jwt = await new SignJWT({
      iss: issuer,
      sub: fixture.subject,
      aud: client ?? '',
      nonce: fixture.nonce,
      iat: now,
      exp: now + 300,
      email: 'same@example.invalid',
      ...fixture.claims,
    })
      .setProtectedHeader({ alg: 'RS256', kid: 'fixture' })
      .sign(rsa.privateKey);
    const [header, payload, sig] = jwt.split('.');
    const signature = fixture.swapSignature ? (sig[0] === 'a' ? 'b' : 'a') + sig.slice(1) : sig;
    return Response.json({
      id_token: `${header}.${payload}.${signature}`,
      access_token: 'synthetic access',
      refresh_token: 'synthetic refresh',
    });
  };
  return { fixture, settings, transport };
}

export async function identityFixture(t: TestContext, webOrigin?: string) {
  const pool = await pilotDatabase(t);
  const { fixture, settings, transport } = await signedProviders();
  const clock = () => fixture.now;
  if (webOrigin) settings.IDENTITY_WEB_ORIGIN = webOrigin;
  const app = api(postgres(pool), false, clock, [], webOrigin);
  app.route('/v1/identity', identityRouter(pool, settings, clock, transport));
  return { pool, app, fixture, settings };
}
