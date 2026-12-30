# Private activity pilot

External delivery is disabled in the default build. [Opt-in native push](push.md) requires separate configuration. No scheduled delivery runs in the pilot. A test sink records an opaque job key, a channel and, for recaps, three counts in process memory. No infrastructure, credentials or account setup is required for local testing.

## Integration

1. Apply [070](../apps/api/migrations/070_activity.sql) with the existing migrator. It adds three independent tables, indexes and an invoker-rights SQL function. Use a migration owner with schema creation rights. The API needs schema usage, function execute, SELECT and INSERT on all three tables and UPDATE on preferences and outbox. The worker also uses SELECT on Social's players, memberships, friendships and circles. The viewer needs SELECT on sessions, players, memberships and friendships. Grant DELETE on activity_events to the retention task. Delete a departing account's preferences and events in the account deletion transaction. Jobs cascade with events. Membership and block checks hide inaccessible circles immediately.
2. In Social's locked move transaction, keep the existing lookup and replace its single state update with the following statement. Import `activityBatch` from [events.ts](../apps/api/src/activity/events.ts). Use an array of at most 64 authoritative facts per mutation. A failed write must abort both changes. No delivery or other feature I/O runs here.

```ts
const facts = edit(row);
await query(tx,
  'UPDATE circles SET state=$2 WHERE id=$1 RETURNING activity_append($3::jsonb)',
  [row.id, row.circle, activityBatch(facts)]);
```

   This preserves BEGIN, locked SELECT, UPDATE and COMMIT. For isolated composition, `postgres(pool, countQuery, recordActivity)` supports Social's existing callback, with one additional SQL statement on fact-bearing moves. Use only one of the two paths. Pass `recordActivity` directly to `dailyPostgres(pool, recordActivity)` or a single-fact reaction hook. Never use a pool in place of the supplied transaction client.

3. In both Node and Worker, mount the router alongside Social after the storage guard. Reuse Social's `hash` from social/router.ts. Keep practice on the guest API. The adapter requires migration 010, UUID player and circle IDs, and excludes practice and circles containing blocked relationships. It considers the first 64 visible memberships by ID. Use the existing error handler and body limits.

```ts
import { activityRouter } from './activity/router.ts';
import { socialViewer, socialCheck } from './activity/social.ts';
import { dispatchEvents, drainActivity, TestSink } from './activity/worker.ts';

app.route('/v1/activity', activityRouter(pool, socialViewer(pool, hash), clock));
```

4. In Home, export the existing request function from apps/game/src/client.ts and register a wrapper as features.activity.Screen in apps/game/src/home/features.ts. Render [ActivityScreen](../apps/game/src/activity/ActivityScreen.tsx) with `playerId={feed.profile.id}`, the active human `token={token}`, a stable `request<T>(path, token, payload?)` that prefixes /v1/ and uses bearer auth, and `onOpen={openGame}` for authorized circle IDs. Unmount on logout or practice and clear expired sessions in the client. GET /v1/activity returns the latest 20 personal items from 14 days and preferences. POST /v1/activity/preferences accepts the entire settings object with revision and returns the saved version. Refresh on 409. POST /v1/activity/unsubscribe with an empty object disables both channels regardless of form revision. No query parameters identify the viewer.
5. After commit, call the two independent workers on demand from trusted server code. Never expose drains as public HTTP endpoints. Each processes one batch and returns its claimed count. The first callback may feed progression and the shop after their migrations. Await every credit before acknowledging the event. Both consumers must be idempotent.

```ts
await dispatchEvents(pool, async event => {
  for (const grant of await rewards.consume(event)) {
    await shop.award(grant.playerId, grant.amount, grant.idempotencyKey);
  }
}, clock, 8);
const sink = new TestSink();
await drainActivity(pool, socialCheck(pool, clock), sink, clock, 16);
```

   Node shares its existing bounded pool until shutdown. In a Worker invocation, call `connect(env.HYPERDRIVE.connectionString, 1)` once and await all work before `await pool.end()` in finally. A later background invocation owns a fresh single-connection pool with Hyperdrive caching disabled. Do not hand a closed request pool to waitUntil. Keep background work independent of the success response. There is no automatic wakeup or promise of on-time delivery. No in-memory replacement runs in an unbound Worker.

## Event semantics and privacy

Use server milliseconds and globally stable event IDs per beneficiary. The adapter accepts only known fields and hashes opaque event and round IDs with SHA-256. Use only the dispatched form for downstream receipts so replay always uses the same identifiers. Consumers needing raw IDs must use a different authorized projection. The private event queue does not depend on notification opt-in. Reactions may be separate events per reaction. Never include author mappings, names, cards, invitations, tokens or user text. Label automated beneficiaries and automated actions at the producer and exclude practice. The feed is personal history. Opening a game must revalidate membership and current playability.

Reminders default off and become due two hours after turn_ready, once per player, circle and round. The worker checks the current engine view for an answer, ballot or playable prompt. Recaps default off and count the latest 20 opted-in wins, reactions and daily completions for the preceding local date. One recap per player per local date becomes due at 09:00. Losing access to a contributing circle suppresses that recap. Both channels discard jobs after 48 hours. Muting preserves switches and cancels outstanding jobs. Unmuting or resubscribing does not replay them. Changing zones cancels outstanding recaps. Quiet hours are local, half-open, may cross midnight and are disabled when endpoints match. The database resolves daylight-saving gaps and folds and policy is checked again after deferral.

Claims use SKIP LOCKED, a one-minute lease and a generation number. Maximum batch size is 32. Failed attempts back off by one, two and four minutes. Deferred quiet hours do not consume retries. Inspect failed rows internally and replay only after correcting the cause, preserving the same key. At-least-once delivery requires durable recipient deduplication before a future provider integration. A test sink deduplicates within one instance. No exception content is retained.

## Measurements and cost

Call [retentionReport](../apps/api/src/activity/metrics.ts) with the launch UTC midnight after two weeks. This operator-only query returns aggregate counts and mean milliseconds to the second human reply. Divide completed by posted, empty by inboxes, and returningGroups by groups only for nonzero denominators. The cohort posted in week one and return requires three judged rounds across two distinct UTC dates in week two. Avoid exposing small cohorts externally.

GameEvent supplies answers and verdicts. The integrating producers must additionally pass private Observation values to activityBatch for posted (once per posted seat), missed (an outstanding human turn that actually expired, excluding passes), and inbox_empty or inbox_busy (once per genuine visit, using a stable visit ID and no client text). The standalone Social producer does not supply these observations, timed transitions or leave events. Missing inputs mean incomplete metrics. Avoid extra writes on the inbox read path. Batch visit observations separately. Run pruneActivity(pool, now) during active maintenance, up to 500 events and their jobs per call after 28 days. Monitor the backlog and finish reports before expiration. Deduplication lasts for the retained window.

At 80 players and 20 facts each per day, allow 44,800 events in 28 days. A disposable PostgreSQL 17 sample with 44,800 events and 59,733 jobs used about 57 MB including indexes. Allow for additional observations, indexes, churn and other features. EXPLAIN ANALYZE used the player/time and due indexes. Two feed loads and one settings change per player per day add 240 HTTP requests and 720 SQL statements including authorization. At full batches, 1,600 facts add 400 dispatch statements and up to 1,600 notification candidates add 400 more including membership checks. Count retries, pruning, low occupancy and consumer work separately. No new steady connections or idle reads. Target zero incremental service cost. Recheck total Hyperdrive queries, storage and Neon active hours before enabling a schedule or expanding the pilot. Keep the existing spending ceiling.

Run npm run ci with TEST_DATABASE_URL pointing at disposable PostgreSQL and run `node_modules/.bin/tsx --test tests/activity.smoke.ts` for the isolated Expo Chrome test. The tests create and drop their own schemas. Remeasure the combined application after mounting all modules.

## Future private push test

These are proposed configuration names. No flag enables sends in this build. Obtain approval before creating resources, paying for accounts, installing client SDKs or using any live service.

- Keep a separate application registration, origin, build profile, database and secret namespace per app and environment, even on a shared publisher account. Store publisher details and private identifiers outside source control. Validate the exact app, provider project, platform, environment and authenticated player server-side. Default to `ACTIVITY_DELIVERY=off` and an empty server-only `ACTIVITY_TESTER_IDS` allowlist of stable player IDs. Require an explicitly enabled beta environment, current allowlist membership, per-channel opt-in and per-install permission at registration and again immediately before sending. Reject sibling projects and production targets. Provide a kill switch. Never reuse production subscriptions in tests.
- For web, serve a dedicated HTTPS origin, manifest and same-origin service worker handling push and notification clicks. Generate a separate VAPID pair for each environment. Only `EXPO_PUBLIC_VAPID_PUBLIC_KEY` goes to the client. Keep `VAPID_PRIVATE_KEY` and `VAPID_SUBJECT` in server secrets. Request Notification permission from an explicit user action, then use PushManager.subscribe with userVisibleOnly and the public application server key. Require Home Screen installation where the platform requires it. Validate subscription endpoints against supported push services, restrict outbound destinations, and handle revocation or 404/410 by removing the subscription.
- For native, confirm app-specific bundle and Android package registrations and separate beta identifiers first. Configure a private Expo project, platform IDs, build profiles, signing and the expo-notifications config plugin in private build configuration. Use SDK-compatible dependencies and rebuild signed development or internal distribution binaries. Test on real devices. For direct provider delivery obtain the native device token after permission. Create an Android notification channel before requesting Android 13+ permission. Use this app's Firebase project and inject the matching google-services.json at build time. Keep `FCM_PROJECT_ID` and `FCM_SERVICE_ACCOUNT_JSON` server-only with a dedicated least-privilege identity for HTTP v1. Keep Android signing keys in the build vault.
- On Apple platforms, enable Push Notifications for the exact app ID and use the matching signing certificate, provisioning profile and aps-environment entitlement. Prefer a topic-specific key restricted to the target environment. Keep `APNS_KEY_ID`, `APNS_TEAM_ID`, `APNS_PRIVATE_KEY`, `APNS_TOPIC` and `APNS_ENVIRONMENT` in the app's server vault. Check topic and endpoint against the signed entitlement. Development builds typically use sandbox, TestFlight uses production APNs and requires separate authorization and isolation. Do not share team-wide keys across apps. Paid membership and signing are outside this pilot.
- Add an authenticated installation registry separate from activity tables. Encrypt subscriptions and native tokens with an app/environment-specific `PUSH_STORAGE_KEY`. Scope uniqueness to app, environment, provider, installation and player. Rebind only after verified login and fresh consent. Remove on logout, unsubscribe, permission revocation, account deletion or invalid-token response. Never put tokens or provider responses in logs, analytics, query keys or URLs. Keep lock-screen copy generic and open the authenticated activity page with no invite or secret. Test denial, rotation, stale sessions, retries, duplicates, quiet hours, opt-out and cross-app rejection before expanding beyond the allowlist.
