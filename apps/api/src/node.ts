import { serve } from '@hono/node-server';
import { adsRouter } from './ads/index.ts';
import { adminRouter } from './identity/admin.ts';
import { connect } from './pool.ts';
import { api } from './http.ts';
import { pilot } from './pilot.ts';
import { Memory } from './store.ts';

const connectionString = process.env.DATABASE_URL;
const local = process.env.NODE_ENV !== 'production';
if (!local && !connectionString) throw new Error('Production requires DATABASE_URL');
const pool = connectionString
  ? connect(connectionString, Number(process.env.DB_POOL_MAX ?? 4))
  : undefined;
const app = pool
  ? pilot(
      pool,
      {
        IDENTITY_API_ORIGIN: process.env.IDENTITY_API_ORIGIN,
        IDENTITY_WEB_ORIGIN: process.env.IDENTITY_WEB_ORIGIN,
        IDENTITY_EMAIL_KEY: process.env.IDENTITY_EMAIL_KEY,
        IDENTITY_EMAIL_FROM: process.env.IDENTITY_EMAIL_FROM,
        RESEND_API_KEY: process.env.RESEND_API_KEY,
        PLAY_GAMES_APP_ID: process.env.PLAY_GAMES_APP_ID,
        PLAY_GAMES_CLIENT_ID: process.env.PLAY_GAMES_CLIENT_ID,
        PLAY_GAMES_CLIENT_SECRET: process.env.PLAY_GAMES_CLIENT_SECRET,
        GAME_CENTER_BUNDLE_ID: process.env.GAME_CENTER_BUNDLE_ID,
        GAME_CENTER_CERTIFICATES: process.env.GAME_CENTER_CERTIFICATES,
        GOOGLE_CLIENT_ID: process.env.GOOGLE_CLIENT_ID,
        GOOGLE_CLIENT_SECRET: process.env.GOOGLE_CLIENT_SECRET,
        APPLE_SERVICE_ID: process.env.APPLE_SERVICE_ID,
        APPLE_TEAM_ID: process.env.APPLE_TEAM_ID,
        APPLE_KEY_ID: process.env.APPLE_KEY_ID,
        APPLE_PRIVATE_KEY: process.env.APPLE_PRIVATE_KEY,
        MATCHING_PLAYERS: process.env.MATCHING_PLAYERS,
        MATCHING_QUEUE: process.env.MATCHING_QUEUE,
        ACTIVITY_DELIVERY: process.env.ACTIVITY_DELIVERY,
        ACTIVITY_DEVICE_CAP: process.env.ACTIVITY_DEVICE_CAP,
        ACTIVITY_TESTER_IDS: process.env.ACTIVITY_TESTER_IDS,
        PUSH_APP_ID: process.env.PUSH_APP_ID,
        PUSH_PROJECT_ID: process.env.PUSH_PROJECT_ID,
        PUSH_STORAGE_KEY: process.env.PUSH_STORAGE_KEY,
        FCM_PROJECT_ID: process.env.FCM_PROJECT_ID,
      },
      local,
    )
  : api(new Memory(), local);
if (pool && (process.env.BILLING_MODE === 'sandbox' || process.env.BILLING_MODE === 'live')) {
  const { billingRouter } = await import('./billing/index.ts');
  app.route('/', billingRouter(pool, process.env));
}
if (pool) {
  app.route('/', adsRouter(pool, process.env));
  app.route('/', adminRouter(pool, process.env.ADMIN_HANDOFF_KEY));
}
const server = serve(
  {
    fetch: app.fetch,
    hostname: local ? '127.0.0.1' : '0.0.0.0',
    port: Number(process.env.PORT ?? 8787),
  },
  ({ port }) => console.log('API listening', port, pool ? 'Postgres' : 'temporary memory'),
);
for (const signal of ['SIGTERM', 'SIGINT'])
  process.once(signal, () => server.close(() => pool?.end()));
