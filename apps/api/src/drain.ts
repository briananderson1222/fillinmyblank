import { pathToFileURL } from 'node:url';
import type { Pool } from 'pg';
import { pushConfig } from './activity/devices.ts';
import { pruneActivity } from './activity/metrics.ts';
import { drainPush, pruneDevices, type PushSettings, type Transport } from './activity/push.ts';
import { socialCheck } from './activity/social.ts';
import { drainActivity, TestSink } from './activity/worker.ts';
import { pilotServices } from './pilot.ts';
import { connect } from './pool.ts';

// Separate commands so a missing secret cannot simulate and acknowledge live
// notices, and a rewards job can never enable provider traffic by accident.
export async function runBatch(
  pool: Pool,
  command: string,
  settings: PushSettings,
  clock: () => number,
  transport: Transport,
) {
  switch (command) {
    case 'deliver':
      if (!pushConfig(settings)) throw new Error('Push configuration unavailable');
      return drainPush(pool, settings, clock, transport);
    case 'prune': {
      const now = clock();
      return { devices: await pruneDevices(pool, now), events: await pruneActivity(pool, now) };
    }
    case 'simulate': {
      if (settings.ACTIVITY_DELIVERY || settings.EXPO_ACCESS_TOKEN)
        throw new Error('Simulation requires an isolated test environment');
      const sink = new TestSink();
      const noticesClaimed = await drainActivity(pool, socialCheck(pool, clock), sink, clock);
      return { noticesClaimed, simulated: sink.received.size };
    }
    case 'events':
      return { eventsClaimed: await pilotServices(pool, clock).consume() };
    default:
      throw new Error('Unknown activity command');
  }
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for the intended database');
  const pool = connect(process.env.DATABASE_URL, 1);
  try {
    if (process.argv.length > 3) throw new Error('Unexpected arguments');
    console.log(
      await runBatch(pool, process.argv[2] ?? 'events', { ...process.env }, Date.now, fetch),
    );
  } catch {
    console.error('Activity batch failed. Check the command, database and delivery configuration.');
    process.exitCode = 1;
  } finally {
    await pool.end();
  }
}
