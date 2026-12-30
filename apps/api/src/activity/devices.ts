import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { identifier, pushDevice, type PushDevice } from '@fimb/contracts';
import type { Pool } from 'pg';
import { activityKey } from './events.ts';

export interface PushSettings {
  ACTIVITY_DELIVERY?: string;
  ACTIVITY_TESTER_IDS?: string;
  PUSH_PROJECT_ID?: string;
  PUSH_APP_ID?: string;
  PUSH_STORAGE_KEY?: string;
  EXPO_ACCESS_TOKEN?: string;
}

export const consentLifetime = 28 * 86400000;

export function pushConfig(settings: PushSettings) {
  const testers = settings.ACTIVITY_TESTER_IDS?.split(',').map((s) => s.trim().toLowerCase());
  const projectId = settings.PUSH_PROJECT_ID;
  const appId = settings.PUSH_APP_ID;
  const accessToken = settings.EXPO_ACCESS_TOKEN;
  const key = settings.PUSH_STORAGE_KEY;
  if (
    settings.ACTIVITY_DELIVERY !== 'expo-beta' ||
    !testers ||
    testers.length > 80 ||
    !testers.every((id) => identifier.safeParse(id).success) ||
    !projectId ||
    !pushDevice.shape.projectId.safeParse(projectId).success ||
    !appId ||
    !pushDevice.shape.appId.safeParse(appId).success ||
    !accessToken ||
    !/^[\x21-\x7e]{16,512}$/.test(accessToken) ||
    !key ||
    !/^[0-9a-fA-F]{64}$/.test(key)
  )
    return;
  return {
    testers,
    projectId: projectId.toLowerCase(),
    appId,
    accessToken,
    key: Buffer.from(key, 'hex'),
  };
}
export type PushConfig = NonNullable<ReturnType<typeof pushConfig>>;

interface Address {
  player: string;
  registration: string;
  platform: PushDevice['platform'];
}

function context(config: PushConfig, device: Address) {
  return Buffer.from(
    JSON.stringify([
      'expo-beta',
      config.projectId,
      config.appId,
      device.platform,
      device.player,
      device.registration,
    ]),
  );
}

export function openAddress(config: PushConfig, row: Address & { encrypted: Buffer }) {
  const bytes = row.encrypted;
  const cipher = createDecipheriv('aes-256-gcm', config.key, bytes.subarray(0, 12));
  cipher.setAAD(context(config, row));
  cipher.setAuthTag(bytes.subarray(12, 28));
  return Buffer.concat([cipher.update(bytes.subarray(28)), cipher.final()]).toString();
}

export async function registerDevice(
  db: Pool,
  config: PushConfig,
  player: string,
  digest: string,
  device: PushDevice,
  now: number,
) {
  const registration = randomUUID();
  const nonce = randomBytes(12);
  const cipher = createCipheriv('aes-256-gcm', config.key, nonce);
  cipher.setAAD(context(config, { player, registration, platform: device.platform }));
  const encrypted = Buffer.concat([cipher.update(device.token), cipher.final()]);
  // Serialize consent against unsubscribe and recovery. A token already bound
  // to another session cannot silently change owners.
  try {
    const saved = await db.query(
      `INSERT INTO push_devices (player,registration,project,app,platform,fingerprint,encrypted,consented)
       SELECT s.player,$2,$3,$4,$5,$6,$7,$8 FROM sessions s
       JOIN players p ON p.id=s.player AND NOT p.practice
       JOIN activity_preferences a ON a.player=s.player
       WHERE s.player=$1 AND s.digest=$9 AND a.revision=$10 AND NOT a.muted
         AND (a.reminders OR a.digest) FOR UPDATE OF s,a
       ON CONFLICT (player) DO UPDATE SET registration=excluded.registration,
         project=excluded.project,app=excluded.app,platform=excluded.platform,
         fingerprint=excluded.fingerprint,encrypted=excluded.encrypted,consented=excluded.consented`,
      [
        player,
        registration,
        config.projectId,
        config.appId,
        device.platform,
        activityKey(device.token),
        Buffer.concat([nonce, cipher.getAuthTag(), encrypted]),
        now,
        digest,
        device.revision,
      ],
    );
    if (saved.rowCount) return { registration };
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error;
  }
}
