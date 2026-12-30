import { createCipheriv, createDecipheriv, randomBytes } from 'node:crypto';
import { identifier } from '@fimb/contracts';

const samplePublisher = 'ca-app-pub-3940256099942544/';
const sample = { ios: `${samplePublisher}1712485313`, android: `${samplePublisher}5224354917` };

export function configure(env: NodeJS.ProcessEnv) {
  const mode = env.ADS_MODE;
  if (mode !== 'test' && mode !== 'live') return;
  const players =
    mode === 'live' && env.ADS_PLAYERS === 'all'
      ? null
      : (env.ADS_PLAYERS ?? '').split(',').map((id) => id.trim().toLowerCase());
  const key = Buffer.from(env.ADS_KEY ?? '', 'base64');
  const units = { ios: env.ADS_IOS_UNIT, android: env.ADS_ANDROID_UNIT };
  if (
    (players &&
      (players.length > 32 || !players.every((id) => identifier.safeParse(id).success))) ||
    key.length !== 32 ||
    key.toString('base64') !== env.ADS_KEY ||
    (!units.ios && !units.android) ||
    (units.ios && units.android && units.ios.split('/')[1] === units.android.split('/')[1])
  )
    throw new Error('Invalid rewarded ad settings');
  for (const platform of ['ios', 'android'] as const) {
    const unit = units[platform];
    if (
      unit !== undefined &&
      (mode === 'test'
        ? unit !== sample[platform]
        : !/^ca-app-pub-\d{16}\/\d{10}$/.test(unit) || unit.startsWith(samplePublisher))
    )
      throw new Error('Invalid rewarded ad unit');
  }
  // Supporter enrollment never opts a player into video. Only operators
  // can attest age and regional review, without sending a birthday or location.
  const reviewed = new Map<string, 'adult' | 'teen'>();
  if (env.ADS_VIDEO_REVIEW !== undefined) {
    for (const item of env.ADS_VIDEO_REVIEW.split(',')) {
      const [id, group, ...extra] = item.split(':');
      if (
        !identifier.safeParse(id).success ||
        id !== id.toLowerCase() ||
        (group !== 'adult' && group !== 'teen') ||
        extra.length ||
        reviewed.has(id) ||
        reviewed.size >= 32 ||
        (players && !players.includes(id))
      )
        throw new Error('Invalid video review');
      reviewed.set(id, group);
    }
  }
  return { mode, players, key, units, reviewed };
}
export type Config = NonNullable<ReturnType<typeof configure>>;

const lifetime = 15 * 60_000;
const scope = (config: Config, unit: string) => Buffer.from(`admob-v1/${config.mode}/${unit}`);

// Only an encrypted session digest and issuance time go to AdMob. Session
// rotation invalidates outstanding claims without a reservation table.
export function issue(config: Config, adUnit: string, digest: string, now: number) {
  const iv = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', config.key, iv);
  cipher.setAAD(scope(config, adUnit));
  const encrypted = cipher.update(JSON.stringify({ digest, issued: now }));
  const claim = Buffer.concat([iv, encrypted, cipher.final(), cipher.getAuthTag()]).toString(
    'base64url',
  );
  return { claim, adUnit, expiresAt: now + lifetime };
}

export function open(config: Config, unit: string, claim: string, timestamp: number, now: number) {
  const adUnit = Object.values(config.units).find(
    (u) => u && (u === unit || u.split('/')[1] === unit),
  );
  if (!adUnit) return;
  const bytes = Buffer.from(claim, 'base64url');
  if (bytes.length < 29 || bytes.toString('base64url') !== claim) return;
  try {
    const cipher = createDecipheriv('aes-256-gcm', config.key, bytes.subarray(0, 12));
    cipher.setAAD(scope(config, adUnit));
    cipher.setAuthTag(bytes.subarray(-16));
    const { digest, issued } = JSON.parse(
      Buffer.concat([cipher.update(bytes.subarray(12, -16)), cipher.final()]).toString(),
    ) as { digest: string; issued: number };
    if (
      issued <= now &&
      now < issued + lifetime &&
      timestamp >= issued - 30_000 &&
      timestamp <= now + 30_000 &&
      timestamp < issued + lifetime
    )
      return { digest, issued };
  } catch {
    // Unauthenticated custom data is never sent to the database.
  }
}
