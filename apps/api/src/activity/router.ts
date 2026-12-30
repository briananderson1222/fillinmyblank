import {
  notificationPreferences,
  pushDevice,
  removePushDevice,
  type ActivityFeed,
  type ActivityItem,
  type NotificationPreferences,
} from '@fimb/contracts';
import { Hono } from 'hono';
import { bodyLimit } from 'hono/body-limit';
import type { Pool } from 'pg';
import { sessionDigest } from '../social/router.ts';
import {
  consentLifetime,
  pushConfig,
  registerDevice,
  type PushSettings,
  type PushConfig,
} from './devices.ts';

export interface ActivityViewer {
  playerId: string;
  circleIds: readonly string[];
}

const defaults: NotificationPreferences = {
  revision: 0,
  reminders: false,
  digest: false,
  muted: false,
  timeZone: 'UTC',
  quietStart: 22,
  quietEnd: 8,
};
const fields = `revision, reminders, digest, muted, zone AS "timeZone",
  quiet_start AS "quietStart", quiet_end AS "quietEnd"`;

async function readFeed(
  db: Pool,
  viewer: ActivityViewer,
  now: number,
  config?: PushConfig,
): Promise<ActivityFeed> {
  const prefs = await db.query<NotificationPreferences>(
    `SELECT ${fields} FROM activity_preferences WHERE player=$1`,
    [viewer.playerId],
  );
  const feed = await db.query<Omit<ActivityItem, 'circleId'> & { circleId: string | null }>(
    `SELECT kind, happened::float8 AS "occurredAt", circle AS "circleId"
     FROM activity_events
     WHERE player=$1 AND (circle=ANY($2::uuid[]) OR mode='daily')
       AND kind IN ('answered','judged','won','reaction_received','daily_completed','turn_ready')
       AND happened BETWEEN $3 AND $4
     ORDER BY happened DESC, event_key DESC LIMIT 20`,
    [viewer.playerId, viewer.circleIds, now - 14 * 86400000, now],
  );
  let push: ActivityFeed['push'];
  if (config?.testers.includes(viewer.playerId)) {
    const registered = await db.query(
      'SELECT FROM push_devices WHERE player=$1 AND project=$2 AND app=$3 AND consented>$4',
      [viewer.playerId, config.projectId, config.appId, now - consentLifetime],
    );
    push = { projectId: config.projectId, appId: config.appId, registered: !!registered.rowCount };
  }
  return {
    ...(push && { push }),
    preferences: prefs.rows[0] ?? defaults,
    items: feed.rows.map(({ kind, occurredAt, circleId }) =>
      circleId ? { kind, occurredAt, circleId } : { kind, occurredAt },
    ),
  };
}

// The resolver must return only active human identities with current memberships.
export function activityRouter(
  db: Pool,
  authorize: (request: Request) => Promise<ActivityViewer | undefined>,
  clock = Date.now,
  settings: PushSettings = {},
) {
  const app = new Hono<{ Variables: { viewer: ActivityViewer } }>();
  app.use('*', async (c, next) => {
    c.header('Cache-Control', 'no-store');
    const viewer = await authorize(c.req.raw);
    if (!viewer) return c.json({ error: 'Session not found' }, 401);
    c.set('viewer', viewer);
    await next();
  });
  app.use('*', bodyLimit({ maxSize: 1024 }));
  app.get('/', async (c) =>
    c.json(await readFeed(db, c.get('viewer'), clock(), pushConfig(settings))),
  );
  app.post('/device', async (c) => {
    const { playerId } = c.get('viewer');
    const config = pushConfig(settings);
    if (!config?.testers.includes(playerId)) return c.json({ error: 'Push unavailable' }, 403);
    const input = pushDevice.safeParse(await c.req.json().catch(() => null));
    if (
      !input.success ||
      input.data.projectId !== config.projectId ||
      input.data.appId !== config.appId
    )
      return c.json({ error: 'Check device settings' }, 400);
    const result = await registerDevice(
      db,
      config,
      playerId,
      await sessionDigest(c),
      input.data,
      clock(),
    );
    if (!result) return c.json({ error: 'Refresh and check notification settings' }, 409);
    return c.json(result);
  });
  // Revocation remains available with the kill switch on. An old installation
  // or late permission response cannot revoke a replacement registration.
  app.post('/device/remove', async (c) => {
    const input = removePushDevice.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'Check device settings' }, 400);
    await db.query('DELETE FROM push_devices WHERE player=$1 AND registration=$2', [
      c.get('viewer').playerId,
      input.data.registration,
    ]);
    return c.body(null, 204);
  });
  app.post('/preferences', async (c) => {
    const input = notificationPreferences.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'Check notification settings' }, 400);
    const p = input.data;
    // Only IANA zones supported by this database may reach the game transaction.
    const zone = await db.query('SELECT 1 FROM pg_timezone_names WHERE name=$1', [p.timeZone]);
    if (!zone.rowCount) return c.json({ error: 'Check time zone' }, 400);
    const saved = await db.query<NotificationPreferences>(
      `INSERT INTO activity_preferences AS a
        (player, revision, reminders, digest, muted, zone, quiet_start, quiet_end)
       SELECT $1::uuid, 1, $3::boolean, $4::boolean, $5::boolean, $6, $7::smallint, $8::smallint
       WHERE $2::int=0 OR EXISTS (SELECT FROM activity_preferences WHERE player=$1)
       ON CONFLICT (player) DO UPDATE SET
         revision=a.revision+1, reminders=$3, digest=$4, muted=$5, zone=$6, quiet_start=$7, quiet_end=$8,
         reminder_epoch=a.reminder_epoch + ($5 OR NOT $3)::int,
         digest_epoch=a.digest_epoch + ($5 OR NOT $4 OR a.zone<>$6)::int
       WHERE a.revision=$2 RETURNING ${fields}`,
      [
        c.get('viewer').playerId,
        p.revision,
        p.reminders,
        p.digest,
        p.muted,
        p.timeZone,
        p.quietStart,
        p.quietEnd,
      ],
    );
    if (!saved.rowCount) return c.json({ error: 'Settings changed. Refresh and try again.' }, 409);
    return c.json(saved.rows[0]);
  });
  // Unsubscribe always wins against an older preferences form, even at revision zero.
  app.post('/unsubscribe', async (c) => {
    const result = await db.query<NotificationPreferences>(
      `INSERT INTO activity_preferences AS a
        (player, revision, reminders, digest, muted, zone, quiet_start, quiet_end)
       VALUES ($1,1,false,false,false,'UTC',22,8)
       ON CONFLICT (player) DO UPDATE SET revision=a.revision+1, reminders=false, digest=false,
         muted=false, reminder_epoch=a.reminder_epoch+1, digest_epoch=a.digest_epoch+1
       RETURNING ${fields}`,
      [c.get('viewer').playerId],
    );
    return c.json(result.rows[0]);
  });
  return app;
}
