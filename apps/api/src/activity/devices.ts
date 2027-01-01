import { createCipheriv, createDecipheriv, randomBytes, randomUUID } from 'node:crypto';
import { identifier, pushDevice, type PushDevice } from '@fimb/contracts';
import type { Pool } from 'pg';
import { activityKey } from './events.ts';

export interface PushSettings {
  ACTIVITY_DELIVERY?: string;
  ACTIVITY_TESTER_IDS?: string;
  ACTIVITY_DEVICE_CAP?: string;
  PUSH_PROJECT_ID?: string;
  PUSH_APP_ID?: string;
  PUSH_STORAGE_KEY?: string;
  FCM_PROJECT_ID?: string;
  // The short-lived bearers are only supplied to the one-shot sender.
  FCM_ACCESS_TOKEN?: string;
  APNS_PROVIDER_TOKEN?: string;
}

export const consentLifetime = 28 * 86400000;

export function pushConfig(settings: PushSettings) {
  const testers = settings.ACTIVITY_TESTER_IDS?.split(',').map((s) => s.trim().toLowerCase());
  const mode = settings.ACTIVITY_DELIVERY;
  const cap = settings.ACTIVITY_DEVICE_CAP;
  if (mode === 'direct-production') {
    if (testers || !cap || !/^(?:[1-9]|[1-7]\d|80)$/.test(cap)) return;
  } else if (
    mode !== 'direct-beta' ||
    cap !== undefined ||
    !testers ||
    testers.length > 80 ||
    !testers.every((id) => identifier.safeParse(id).success)
  )
    return;
  const projectId = settings.PUSH_PROJECT_ID;
  const appId = settings.PUSH_APP_ID;
  const firebase = settings.FCM_PROJECT_ID;
  const key = settings.PUSH_STORAGE_KEY;
  if (
    !projectId ||
    !pushDevice.shape.projectId.safeParse(projectId).success ||
    !appId ||
    !pushDevice.shape.appId.safeParse(appId).success ||
    !firebase ||
    !/^[a-z][a-z0-9-]{4,28}[a-z0-9]$/.test(firebase) ||
    !key ||
    !/^[0-9a-fA-F]{64}$/.test(key)
  )
    return;
  return {
    mode,
    testers: testers ?? [],
    cap: Number(cap ?? 0),
    eligible: (player: string) => mode === 'direct-production' || !!testers?.includes(player),
    projectId: projectId.toLowerCase(),
    appId,
    firebase,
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
      config.mode,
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
    const params = [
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
      config.cap,
    ];
    const authorized = `SELECT s.player FROM sessions s
       JOIN players p ON p.id=s.player AND NOT p.practice
       JOIN activity_preferences a ON a.player=s.player
       WHERE s.player=$1 AND s.digest=$9 AND a.revision=$10 AND NOT a.muted
         AND (a.turns OR a.verdicts OR a.reminders OR a.digest) FOR UPDATE OF s,a`;
    // Rotation can never create a registration, change its scope or extend consent.
    if (device.refresh) {
      const result = await db.query<{ registration: string }>(
        `WITH allowed AS (${authorized})
         UPDATE push_devices d SET
           registration=CASE WHEN fingerprint=$6 THEN registration ELSE $2::uuid END,
           encrypted=CASE WHEN fingerprint=$6 THEN encrypted ELSE $7::bytea END,
           fingerprint=$6
         FROM allowed WHERE d.player=allowed.player AND registration=$12 AND project=$3 AND app=$4
           AND platform=$5 AND consented>$8::bigint-${consentLifetime}
           AND CASE WHEN $11::int=0 THEN production_slot IS NULL ELSE production_slot<=$11 END
         RETURNING registration`,
        [...params, device.refresh],
      );
      return result.rows[0];
    }
    // One of a finite set of unique slots. Simultaneous claims for the same
    // free slot fail closed and a later explicit request can try again.
    const saved = await db.query(
      `WITH allowed AS (${authorized}), slot AS (
         SELECT n FROM generate_series(1,$11::int) n
         LEFT JOIN push_devices d ON d.production_slot=n
         WHERE d.player IS NULL OR d.player=$1 ORDER BY (d.player IS NULL),n LIMIT 1
       )
       INSERT INTO push_devices (player,registration,project,app,platform,fingerprint,encrypted,consented,production_slot)
       SELECT player,$2,$3,$4,$5,$6,$7,$8,n FROM allowed LEFT JOIN slot ON true
       WHERE $11=0 OR n IS NOT NULL
       ON CONFLICT (player) DO UPDATE SET registration=excluded.registration,
         project=excluded.project,app=excluded.app,platform=excluded.platform,
         production_slot=excluded.production_slot,
         fingerprint=excluded.fingerprint,encrypted=excluded.encrypted,consented=excluded.consented`,
      params,
    );
    if (saved.rowCount) return { registration };
  } catch (error) {
    if ((error as { code?: string }).code !== '23505') throw error;
  }
}
