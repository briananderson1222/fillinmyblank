import type { Pool } from 'pg';
import {
  consentLifetime,
  openAddress,
  pushConfig,
  type PushConfig,
  type PushSettings,
} from './devices.ts';
import { socialCheck } from './social.ts';
import { channelEnabled, drainActivity } from './worker.ts';

export type { PushSettings };
export type Transport = (url: string, init: RequestInit) => Promise<Response>;
type Result = { status?: unknown; id?: unknown; details?: { error?: unknown } };
const minute = 60000;

async function expo(
  config: PushConfig,
  transport: Transport,
  path: 'send' | 'getReceipts',
  payload: unknown,
) {
  const response = await transport(`https://exp.host/--/api/v2/push/${path}`, {
    method: 'POST',
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
    headers: {
      Authorization: `Bearer ${config.accessToken}`,
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify(payload),
  });
  if (response.status === 429) return { limited: true } as const;
  if (!response.ok) throw new Error('Push service unavailable');
  const { data } = (await response.json()) as { data: unknown };
  return { limited: false, data } as const;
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
  transport: Transport,
  key: string,
  lease: number,
  now: number,
) {
  const { rows } = await db.query<Destination>(
    `WITH target AS (
       SELECT d.player,d.registration,d.platform,d.encrypted,p.last_push,p.pushes_today
       FROM activity_outbox q JOIN activity_events e ON e.event_key=q.source
       JOIN activity_preferences p ON p.player=e.player JOIN push_devices d ON d.player=p.player
       WHERE q.job_key=$1 AND q.lease=$7 AND q.due>$2 AND d.project=$3 AND d.app=$4
         AND CASE WHEN $8::int=0 THEN d.production_slot IS NULL AND d.player=ANY($5::uuid[])
                  ELSE d.production_slot<=$8 END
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
    ],
  );
  const device = rows[0];
  if (!device) return;
  const result = await expo(config, transport, 'send', [
    {
      to: openAddress(config, device),
      title: 'Fill in my Blank',
      body: 'New game activity. Your questionable judgment is requested.',
      data: { screen: 'activity' },
      channelId: 'activity',
      ttl: 900,
    },
  ]);
  const ticket: Result | undefined =
    !result.limited && Array.isArray(result.data) && result.data.length === 1
      ? result.data[0]
      : undefined;
  if (
    result.limited ||
    (ticket?.status === 'error' && ticket.details?.error === 'MessageRateExceeded')
  ) {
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
  if (ticket?.status === 'error' && ticket.details?.error === 'DeviceNotRegistered') {
    await db.query('DELETE FROM push_devices WHERE registration=$1', [device.registration]);
  } else if (ticket?.status === 'error') {
    await db.query(
      "UPDATE push_deliveries SET status='failed' WHERE job_key=$1 AND registration=$2",
      [key, device.registration],
    );
  } else if (
    ticket?.status === 'ok' &&
    typeof ticket.id === 'string' &&
    /^[\w-]{1,128}$/.test(ticket.id)
  ) {
    await db.query(
      `UPDATE push_deliveries SET ticket=$3,due=$4,status='pending'
       WHERE job_key=$1 AND registration=$2`,
      [key, device.registration, ticket.id, now + 15 * minute],
    );
  }
}

interface Receipt {
  key: string;
  ticket: string;
  checks: number;
  sent: number;
}

async function checkReceipts(db: Pool, config: PushConfig, transport: Transport, now: number) {
  const { rows } = await db.query<Receipt>(
    `WITH picked AS (
       SELECT r.job_key FROM push_deliveries r JOIN push_devices d USING(player)
       WHERE r.due<=$1 AND d.project=$2 AND d.app=$3
         AND CASE WHEN $6::int=0 THEN d.production_slot IS NULL AND d.player=ANY($4::uuid[])
                  ELSE d.production_slot<=$6 END
       ORDER BY r.due,r.job_key LIMIT 32 FOR UPDATE OF r SKIP LOCKED
     )
     UPDATE push_deliveries r SET checks=r.checks+1,due=$5
     FROM picked WHERE r.job_key=picked.job_key
     RETURNING r.job_key AS key,r.ticket,r.checks,r.sent::float8 AS sent`,
    [now, config.projectId, config.appId, config.testers, now + 15 * minute, config.cap],
  );
  if (!rows.length) return 0;
  const ids = rows.filter((r) => r.sent + 86400000 > now && r.checks <= 5).map((r) => r.ticket);
  let data: Record<string, Result> = {};
  if (ids.length) {
    try {
      const response = await expo(config, transport, 'getReceipts', { ids });
      if (!response.limited && response.data && typeof response.data === 'object')
        data = response.data as Record<string, Result>;
    } catch {
      // Missing receipts share the same bounded retry window as network errors.
    }
  }
  const outcomes = rows.flatMap(({ key, ticket, checks }) => {
    const receipt = Object.hasOwn(data, ticket) ? data[ticket] : undefined;
    const status =
      receipt?.status === 'ok'
        ? 'accepted'
        : receipt?.status === 'error'
          ? 'failed'
          : checks >= 5 || !ids.includes(ticket)
            ? 'expired'
            : undefined;
    return status
      ? [
          {
            key,
            checks,
            status,
            revoke: status === 'failed' && receipt?.details?.error === 'DeviceNotRegistered',
          },
        ]
      : [];
  });
  if (outcomes.length) {
    await db.query(
      `WITH results AS (
         SELECT * FROM jsonb_to_recordset($1::jsonb) AS x(key text,checks int,status text,revoke boolean)
       ), revoked AS (
         DELETE FROM push_devices d USING push_deliveries r, results x
         WHERE r.job_key=x.key AND r.checks=x.checks AND x.revoke AND d.registration=r.registration
         RETURNING d.player
       )
       UPDATE push_deliveries r SET status=x.status,ticket=NULL,due=NULL FROM results x
       WHERE r.job_key=x.key AND r.checks=x.checks AND NOT EXISTS (SELECT FROM revoked WHERE player=r.player)`,
      [JSON.stringify(outcomes)],
    );
  }
  return rows.length;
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
) {
  const config = pushConfig(settings);
  if (!config) return { claimed: 0, receipts: 0 };
  await pruneDevices(db, clock());
  const receipts = await checkReceipts(db, config, transport, clock());
  const check = socialCheck(db, clock);
  // A previous provider request may have taken seconds. Recheck the live
  // hand and blocks before reserving each individual send.
  const claimed = await drainActivity(
    db,
    check,
    {
      async send({ key }, job) {
        if ((await check([job])).has(key))
          await deliver(db, config, transport, key, job.lease, clock());
      },
    },
    clock,
    4,
  );
  return { claimed, receipts };
}
