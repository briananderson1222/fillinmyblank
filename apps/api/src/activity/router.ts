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
  turns: false,
  verdicts: false,
  reminders: false,
  digest: false,
  muted: false,
  timeZone: 'UTC',
  quietStart: 22,
  quietEnd: 8,
};
const fields = `revision, turns, verdicts, reminders, digest, muted, zone AS "timeZone",
  quiet_start AS "quietStart", quiet_end AS "quietEnd"`;

async function readFeed(
  db: Pool,
  viewer: ActivityViewer,
  now: number,
  config?: PushConfig,
): Promise<ActivityFeed> {
  // Only the signed-in Activity view can display counts. Apply the same
  // generation and cutoff as the digest worker and suppress a withdrawn group.
  const prefs = await db.query<NotificationPreferences & { recap: ActivityFeed['recap'] | null }>(
    `SELECT ${fields},
       CASE WHEN digest AND NOT muted AND local_now::time>=TIME '09:00' THEN (
         SELECT jsonb_build_object(
           'wins', count(*) FILTER(WHERE kind='won'),
           'reactions', count(*) FILTER(WHERE kind='reaction_received'),
           'challenges',count(*) FILTER(WHERE kind='daily_completed'))
         FROM (
           SELECT kind,circle,mode FROM activity_events
           WHERE player=$1 AND digest_day=local_now::date AND digest_generation=p.digest_epoch
           ORDER BY happened DESC,event_key DESC LIMIT 20
         ) items HAVING bool_and(mode='daily' OR circle=ANY($2::uuid[]))
       ) END AS recap
     FROM activity_preferences p
     CROSS JOIN LATERAL (SELECT to_timestamp($3::bigint/1000.0) AT TIME ZONE zone AS local_now) local
     WHERE player=$1`,
    [viewer.playerId, viewer.circleIds, now],
  );
  const { recap, ...preferences } = prefs.rows[0] ?? { ...defaults, recap: null };
  // On PostgreSQL 17, singleton ANY keeps player in the sort order so the
  // limit can use activity_player_recent and skip newer events from others.
  const feed = await db.query<Omit<ActivityItem, 'circleId'> & { circleId: string | null }>(
    `SELECT CASE WHEN kind='prompt_ready' THEN 'turn_ready' ELSE kind END AS kind, happened::float8 AS "occurredAt", circle AS "circleId"
     FROM activity_events
     WHERE player=ANY(ARRAY[$1::uuid]) AND (circle=ANY($2::uuid[]) OR mode='daily')
       AND kind IN ('answered','judged','won','reaction_received','daily_completed','turn_ready','prompt_ready','verdict')
       AND happened BETWEEN $3 AND $4
     ORDER BY player, happened DESC, event_key DESC LIMIT 20`,
    [viewer.playerId, viewer.circleIds, now - 14 * 86400000, now],
  );
  let push: ActivityFeed['push'];
  if (config?.eligible(viewer.playerId)) {
    // Avoid prompting for OS permission on a full project. The write still
    // enforces the cap if another device takes the last slot after this read.
    const { rows } = await db.query<{ registered: boolean }>(
      `SELECT EXISTS(SELECT FROM push_devices WHERE player=$1 AND project=$2 AND app=$3 AND consented>$4
         AND CASE WHEN $5::int=0 THEN production_slot IS NULL ELSE production_slot<=$5 END) AS registered
       WHERE $5=0 OR (SELECT count(*) FROM push_devices WHERE production_slot<=$5 AND player<>$1)<$5`,
      [viewer.playerId, config.projectId, config.appId, now - consentLifetime, config.cap],
    );
    if (rows[0])
      push = { projectId: config.projectId, appId: config.appId, registered: rows[0].registered };
  }
  return {
    ...(push && { push }),
    ...(recap && { recap }),
    preferences,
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
  app.use('*', bodyLimit({ maxSize: 1536 }));
  app.get('/', async (c) =>
    c.json(await readFeed(db, c.get('viewer'), clock(), pushConfig(settings))),
  );
  // No provider contact on a stale, unapproved or muted installation.
  app.post('/device/status', async (c) => {
    const { playerId } = c.get('viewer');
    const config = pushConfig(settings);
    const input = removePushDevice.safeParse(await c.req.json().catch(() => null));
    if (!input.success) return c.json({ error: 'Check device settings' }, 400);
    if (!config?.eligible(playerId)) return c.body(null, 204);
    const { rows } = await db.query<{ revision: number }>(
      `
      SELECT revision FROM push_devices JOIN activity_preferences USING(player)
      WHERE player=$1 AND registration=$2 AND project=$3 AND app=$4 AND consented>$5 AND NOT muted
        AND CASE WHEN $6::int=0 THEN production_slot IS NULL ELSE production_slot<=$6 END`,
      [
        playerId,
        input.data.registration,
        config.projectId,
        config.appId,
        clock() - consentLifetime,
        config.cap,
      ],
    );
    return rows[0]
      ? c.json({
          projectId: config.projectId,
          appId: config.appId,
          registered: true,
          revision: rows[0].revision,
        })
      : c.body(null, 204);
  });
  app.post('/device', async (c) => {
    const { playerId } = c.get('viewer');
    const config = pushConfig(settings);
    if (!config?.eligible(playerId)) return c.json({ error: 'Push unavailable' }, 403);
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
    const { playerId } = c.get('viewer');
    // Reuse this player's validated zone. CASE skips enumerating all zones on repeat saves.
    const zone = await db.query(
      `SELECT 1 WHERE CASE
         WHEN EXISTS (SELECT FROM activity_preferences WHERE player=$1 AND zone=$2) THEN true
         ELSE EXISTS (SELECT FROM pg_timezone_names WHERE name=$2)
       END`,
      [playerId, p.timeZone],
    );
    if (!zone.rowCount) return c.json({ error: 'Check time zone' }, 400);
    const saved = await db.query<NotificationPreferences>(
      `INSERT INTO activity_preferences AS a
        (player, revision, reminders, digest, muted, zone, quiet_start, quiet_end, turns, verdicts)
       SELECT $1::uuid, 1, $3::boolean, $4::boolean, $5::boolean, $6, $7::smallint, $8::smallint,$9::boolean,$10::boolean
       WHERE $2::int=0 OR EXISTS (SELECT FROM activity_preferences WHERE player=$1)
       ON CONFLICT (player) DO UPDATE SET
         revision=a.revision+1, reminders=$3, digest=$4, muted=$5, zone=$6, quiet_start=$7, quiet_end=$8,
         turns=$9, verdicts=$10,
         turn_epoch=a.turn_epoch + ($5 OR NOT $9)::int,
         verdict_epoch=a.verdict_epoch + ($5 OR NOT $10)::int,
         reminder_epoch=a.reminder_epoch + ($5 OR NOT $3)::int,
         digest_epoch=a.digest_epoch + ($5 OR NOT $4 OR a.zone<>$6)::int
       WHERE a.revision=$2 RETURNING ${fields}`,
      [
        playerId,
        p.revision,
        p.reminders,
        p.digest,
        p.muted,
        p.timeZone,
        p.quietStart,
        p.quietEnd,
        p.turns,
        p.verdicts,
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
         turns=false, verdicts=false, turn_epoch=a.turn_epoch+1, verdict_epoch=a.verdict_epoch+1,
         muted=false, reminder_epoch=a.reminder_epoch+1, digest_epoch=a.digest_epoch+1
       RETURNING ${fields}`,
      [c.get('viewer').playerId],
    );
    return c.json(result.rows[0]);
  });
  return app;
}
