import { X509Certificate, verify } from 'node:crypto';
import type { GameProof, GameProvider } from '@fimb/contracts';
import type { Transport } from '../identity/providers.ts';
import { SocialError } from '../social/model.ts';
import { hash } from '../social/router.ts';

export interface GameSettings {
  PLAY_GAMES_APP_ID?: string;
  PLAY_GAMES_CLIENT_ID?: string;
  PLAY_GAMES_CLIENT_SECRET?: string;
  GOOGLE_CLIENT_ID?: string;
  GAME_CENTER_BUNDLE_ID?: string;
  GAME_CENTER_CERTIFICATES?: string;
}

export const denied = () => new SocialError(403, 'Couldn’t verify this gaming profile. Try again.');

function certificates(value: string | undefined, now: number) {
  // Only operator-verified GameKit leaf certificates. Never follow a device URL.
  if (!value || value.length > 16385) return [];
  const pins = value.split(',');
  if (pins.length > 2) return [];
  try {
    return pins
      .map((pin) => {
        const cert = new X509Certificate(Buffer.from(pin, 'base64'));
        if (
          pin.length > 8192 ||
          cert.raw.toString('base64') !== pin ||
          cert.ca ||
          cert.publicKey.asymmetricKeyType !== 'rsa' ||
          (cert.publicKey.asymmetricKeyDetails?.modulusLength ?? 0) < 2048
        )
          throw denied();
        return cert;
      })
      .filter((cert) => Date.parse(cert.validFrom) <= now && now < Date.parse(cert.validTo));
  } catch {
    return [];
  }
}

export function games(settings: GameSettings, clock: () => number, transport: Transport = fetch) {
  const {
    PLAY_GAMES_APP_ID: app,
    PLAY_GAMES_CLIENT_ID: client,
    PLAY_GAMES_CLIENT_SECRET: secret,
    GAME_CENTER_BUNDLE_ID: bundle,
    GAME_CENTER_CERTIFICATES: pins,
  } = settings;
  const google =
    app &&
    /^[1-9][0-9]{0,19}$/.test(app) &&
    client &&
    /^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(client) &&
    client !== settings.GOOGLE_CLIENT_ID &&
    secret &&
    /^[!-~]{1,512}$/.test(secret)
      ? { client_id: client, client_secret: secret }
      : undefined;
  function enabled() {
    const providers: GameProvider[] = [];
    if (google) providers.push('playGames');
    if (bundle === 'com.fillinmyblank.game' && certificates(pins, clock()).length)
      providers.push('gameCenter');
    return providers;
  }

  async function send(url: string, init: RequestInit) {
    const res = await transport(url, {
      ...init,
      redirect: 'manual',
      signal: AbortSignal.timeout(4000),
    });
    if (!res.ok) throw denied();
    return (await res.json()) as Record<string, unknown>;
  }

  async function check(proof: GameProof) {
    try {
      if (proof.provider === 'playGames') {
        if (!google) throw denied();
        const { access_token } = await send('https://oauth2.googleapis.com/token', {
          method: 'POST',
          headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({
            ...google,
            code: proof.code,
            grant_type: 'authorization_code',
            redirect_uri: '',
          }).toString(),
        });
        if (typeof access_token !== 'string' || !access_token) throw denied();
        const { player_id } = await send(
          `https://games.googleapis.com/games/v1/applications/${app}/verify`,
          {
            method: 'GET',
            headers: { Authorization: `Bearer ${access_token}` },
          },
        );
        if (typeof player_id !== 'string' || !/^[!-~]{1,256}$/.test(player_id)) throw denied();
        return {
          subject: await hash(JSON.stringify([proof.provider, app, player_id])),
          playerId: player_id,
        };
      }
      const { teamPlayerID, timestamp, salt, signature } = proof;
      const now = clock();
      const expires = timestamp + 120000;
      if (bundle !== 'com.fillinmyblank.game' || timestamp > now + 10000 || expires <= now)
        throw denied();
      const time = Buffer.alloc(8);
      time.writeBigUInt64BE(BigInt(timestamp));
      const data = Buffer.concat([
        Buffer.from(teamPlayerID + bundle),
        time,
        Buffer.from(salt, 'base64'),
      ]);
      const bytes = Buffer.from(signature, 'base64');
      if (
        !certificates(pins, now).some((cert) => verify('RSA-SHA256', data, cert.publicKey, bytes))
      )
        throw denied();
      return {
        subject: await hash(JSON.stringify([proof.provider, bundle, teamPlayerID])),
        playerId: teamPlayerID,
        replay: { digest: await hash(bytes.toString('base64')), expires },
      };
    } catch {
      throw denied();
    }
  }
  return { enabled, check };
}
