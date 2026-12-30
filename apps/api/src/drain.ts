import { drainPush } from './activity/push.ts';
import { socialCheck } from './activity/social.ts';
import { drainActivity, TestSink } from './activity/worker.ts';
import { pilotServices } from './pilot.ts';
import { connect } from './pool.ts';

if (!process.env.DATABASE_URL) throw new Error('Set DATABASE_URL for the pilot database');
const pool = connect(process.env.DATABASE_URL, 1);
try {
  const eventsClaimed = await pilotServices(pool).consume();
  if (process.env.ACTIVITY_DELIVERY) {
    if (process.env.ACTIVITY_DELIVERY !== 'expo-beta') throw new Error('Unknown delivery mode');
    const { claimed, receipts } = await drainPush(pool, { ...process.env }, Date.now);
    console.log({ eventsClaimed, claimed, receipts });
  } else {
    const sink = new TestSink();
    const noticesClaimed = await drainActivity(pool, socialCheck(pool), sink);
    console.log({ eventsClaimed, noticesClaimed, simulated: sink.received.size });
  }
} finally {
  await pool.end();
}
