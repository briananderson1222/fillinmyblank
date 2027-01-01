import type { Pool } from 'pg';
import {
  consentLifetime,
  openAddress,
  pushConfig,
  type PushConfig,
  type PushSettings,
} from './devices.ts';
import { provider, type Transport } from './provider.ts';
import { socialCheck } from './social.ts';
import { activityKey } from './events.ts';
import { channelEnabled, drainActivity, type Candidate } from './worker.ts';

export type { PushSettings, Transport };

// A private operator may narrow a pass to a single verified installation.
// Never infer the destination from a production slot, which can be reused.
export interface AndroidPin {
  player: string;
  registration: string;
  fingerprint: string;
}

interface Destination {
  registration: string;
  player: string;
  platform: 'ios' | 'android';
  encrypted: Buffer;
  last_push: string | null;
  pushes_today: number;
}

// drainActivity already checked social access, playability, zone and epoch.
// Recheck consent as each job leaves the process, including after earlier sends.
// Reserve durably first. No open transaction spans an external call.
async function deliver(
  db: Pool,
  config: PushConfig,
  send: ReturnType<typeof provider>,
  key: string,
  lease: number,
  channel: Candidate['channel'],
  now: number,
  pin?: AndroidPin,
) {
  const { rows } = await db.query<Destination>(
    `WITH target AS (
       SELECT d.player,d.registration,d.platform,d.encrypted,p.last_push,p.pushes_today
       FROM activity_outbox q JOIN activity_events e ON e.event_key=q.source
       JOIN activity_preferences p ON p.player=e.player JOIN push_devices d ON d.player=p.player
       WHERE q.job_key=$1 AND q.lease=$7 AND q.due>$2 AND d.project=$3 AND d.app=$4
         AND CASE WHEN $8::int=0 THEN d.production_slot IS NULL AND d.player=ANY($5::uuid[])
                  ELSE d.production_slot<=$8 END
         ${pin ? "AND d.platform='android' AND d.player=$9 AND d.registration=$10 AND d.fingerprint=$11" : ''}
         AND d.consented>$6 AND d.consented<=e.happened
         AND NOT p.muted AND ${channelEnabled}
         AND (p.last_push IS NULL OR (p.last_push<=$2::bigint-900000 AND
              (p.last_push/86400000<>$2::bigint/86400000 OR p.pushes_today<4)))
         AND (extract(hour FROM to_timestamp($2::bigint/1000.0) AT TIME ZONE p.zone)-p.quiet_start+24)%24
           >= (p.quiet_end-p.quiet_start+24)%24
       FOR UPDATE OF p FOR SHARE OF d,q
     ), reserved AS (
       INSERT INTO push_deliveries(job_key,player,registration,sent,status)
       SELECT $1,player,registration,$2,'unknown' FROM target ON CONFLICT DO NOTHING RETURNING registration
     ), counted AS (
       UPDATE activity_preferences p SET last_push=$2,
         pushes_today=CASE WHEN p.last_push/86400000=$2::bigint/86400000 THEN p.pushes_today+1 ELSE 1 END
       FROM target t JOIN reserved USING(registration) WHERE p.player=t.player
     )
     SELECT t.* FROM target t JOIN reserved USING(registration)`,
    [
      key,
      now,
      config.projectId,
      config.appId,
      config.testers,
      now - consentLifetime,
      lease,
      config.cap,
      ...(pin ? [pin.player, pin.registration, pin.fingerprint] : []),
    ],
  );
  const device = rows[0];
  if (!device) return;
  const token = openAddress(config, device);
  if (pin && activityKey(token) !== pin.fingerprint) throw new Error('Device changed');
  const outcome = await send(device.platform, token, now, channel);
  if (outcome === 'limited') {
    // Only explicit rejection makes a retry safe. An ambiguous timeout or a
    // crash after acceptance leaves the reservation intact across leases.
    await db.query(
      `WITH rejected AS (
      DELETE FROM push_deliveries WHERE job_key=$1 AND registration=$2 AND sent=$3 RETURNING player
    ) UPDATE activity_preferences SET last_push=$4,pushes_today=$5
      WHERE player IN (SELECT player FROM rejected) AND last_push=$3`,
      [key, device.registration, now, device.last_push, device.pushes_today],
    );
    throw new Error('Rate limited');
  }
  if (outcome === 'unregistered') {
    await db.query('DELETE FROM push_devices WHERE registration=$1', [device.registration]);
  } else {
    await db.query('UPDATE push_deliveries SET status=$3 WHERE job_key=$1 AND registration=$2', [
      key,
      device.registration,
      outcome,
    ]);
  }
}

export async function pruneDevices(db: Pool, now: number) {
  const result = await db.query(
    `DELETE FROM push_devices WHERE player IN (
    SELECT player FROM push_devices WHERE consented<=$1 ORDER BY consented,player
    LIMIT 80 FOR UPDATE SKIP LOCKED)`,
    [now - consentLifetime],
  );
  return result.rowCount;
}

// Trusted, caller-owned pool, one bounded pass. Never scheduled by the app.
export async function drainPush(
  db: Pool,
  settings: PushSettings,
  clock: () => number,
  transport: Transport,
  pin?: AndroidPin,
) {
  const config = pushConfig(settings);
  if (!config) return { claimed: 0, receipts: 0 };
  if (pin !== undefined) {
    if (!pin?.player || !pin.registration || !/^[0-9a-f]{64}$/.test(pin.fingerprint))
      throw new Error('Invalid device pin');
  }
  const send = provider(config, settings, transport, pin !== undefined);
  if (!pin) await pruneDevices(db, clock());
  const check = socialCheck(db, clock);
  // A previous provider request may have taken seconds. Recheck the live
  // hand and blocks before reserving each individual send.
  const claimed = await drainActivity(
    db,
    check,
    {
      async send({ key }, job) {
        send.check();
        if ((await check([job])).has(key))
          await deliver(db, config, send, key, job.lease, job.channel, clock(), pin);
      },
    },
    clock,
    4,
    pin?.player,
  );
  // Both providers answer synchronously. Acceptance does not prove display.
  send.check();
  return { claimed, receipts: 0 };
}
