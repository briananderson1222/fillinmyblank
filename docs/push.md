# Private native alerts

Push is off by default. Saving reminder and recap preferences never grants device permission. Only an eligible player in a configured iOS or Android build can tap **Enable on this device** after saving at least one channel with mute off. One session can authorize one device for 28 days. Renewal is explicit and replaces the previous address. Web can edit preferences and unsubscribe. Practice has no access.

## Integration

1. Apply [100_push.sql](../apps/api/migrations/100_push.sql) with the existing migration owner after the social, activity and deletion migrations. The owner creates two tables, indexes, an invoker-rights trigger function and two triggers. In addition to the [pilot grants](social-pilot.md#runtime-permissions), grant the runtime `SELECT, INSERT, UPDATE, DELETE` on `push_devices, push_deliveries`. Retain SELECT and UPDATE on sessions and activity_preferences for row locks. Session recovery and unsubscribe need DELETE on push_devices even with delivery disabled. No extension, sequence, security definer or direct trigger-function call is required.
2. Intersect the API's `PilotSettings` with `PushSettings` from [activity/push.ts](../apps/api/src/activity/push.ts). Forward the six server settings below from Node and Worker bindings. Mount the existing authenticated router once.

   ```ts
   app.route('/v1/activity', activityRouter(pool, socialViewer(pool, hash), clock, settings));
   ```

3. Import `drainPush` from the same module in a trusted, manual post-commit process. Run `const { claimed, receipts } = await drainPush(pool, settings, clock)` and log only counts. Leave out the optional fourth transport in a separately authorized provider run. Tests always inject a mock. The existing simulated drain consumes the same notification jobs. Keep simulation isolated to a disposable database. Never run both consumers on one queue. Rewards dispatch remains independent. Close the caller-owned pool in finally. Never expose a drain route, keep a request pool alive for background work, or install a polling timer.
4. Import `useActivityPush` from `../activity/push` in the home dashboard. Call `useActivityPush(feed.pilot ? token : undefined, () => navigate('activity'))` at component scope. The hook handles cold and warm default taps with exactly `{ screen: 'activity' }` and clears the response. The authenticated feed rechecks access. There is no external URL, invitation or game ID. In the session cleanup path after clearing the human guest call `if (!solo) await forgetPush().catch(() => {})` from that same module to clear the local revocation marker. Any future standalone logout must revoke the server session as well.

## Configuration boundary

Keep every value absent in shared builds, CI and simulated tests. Use a dedicated beta database, Expo project, app identifiers, origin, signing setup and credential namespace. A separate authorization is required before provisioning, signing, enrolling anyone or delivering any alert.

| Server binding | Required value |
| --- | --- |
| ACTIVITY_DELIVERY | Only `expo-beta` enables the provider. Unset to stop registration, claims and receipt checks. |
| ACTIVITY_TESTER_IDS | Private comma-separated list of 1–80 player UUIDs. Invalid lists disable the feature. |
| PUSH_APP_ID | Exact beta native application identifier shared by the two platforms. |
| PUSH_PROJECT_ID | Dedicated Expo project UUID. |
| PUSH_STORAGE_KEY | Independent 32-byte random secret encoded as 64 hex characters. |
| EXPO_ACCESS_TOKEN | Server-only Expo access token. Enable enhanced push security on the dedicated project and restrict its identity to that project. |

Build with an explicit HTTPS `EXPO_PUBLIC_API_URL` and matching lowercase `EXPO_PUBLIC_PUSH_PROJECT_ID`. These two values are visible to clients. Keep production identities and all server secrets out of the binary. The app compares the project and native application ID to the server offer. Expo tokens are opaque. Client declarations of permission, app and project do not attest device ownership. Keep the allowlist private, use separate provider credentials, and do not expose this pilot as public registration.

Rebuild native binaries with the SDK-matched notifications plugin and regenerated iOS pod lock. The plugin defaults to the development APNs entitlement. Verify signed entitlements, profile, topic and Expo APNs credentials for the intended distribution. An internal distribution using production APNs requires separate approval and matching settings. For Android, supply the matching Google services file privately at prebuild and configure that project's FCM v1 credentials with Expo. The [Android config plugin](../apps/game/src/activity/with-push-consent.js) disables automatic FCM initialization and analytics collection. The app creates the quiet Activity channel before requesting permission. Review the final merged manifest, native dependency notices, privacy labels and platform disclosures before any signed build. Expo Go and browser delivery are unsupported.

## Consent and retention

- Authenticated `GET /v1/activity` returns an optional `push` offer with project, app and registration status only. `POST /v1/activity/device` accepts the [strict device contract](../packages/contracts/src/activity.ts) including granted permission and the saved revision. It rechecks the human session and preferences under lock. A duplicate address cannot transfer between players. A registration returns only a random registration UUID. The client keeps that marker in SecureStore for revocation. It never caches the Expo token.
- The device obtains its address from Expo only on an explicit action. The SDK's automatic re-registration is disabled. On launch or foreground the app checks OS permission locally for a marked device. Revocation posts only the marker to `/v1/activity/device/remove`, with retries on later foreground transitions when offline. This route remains available with delivery off. The server cannot observe OS changes while the app is offline. Renew after reinstall or token rotation. Unsubscribe and switching both channels off remove the address immediately. Mute cancels existing jobs and preserves the device.
- The database holds a player-linked Expo token encrypted with AES-256-GCM, a uniqueness fingerprint, platform, app, project, registration ID and consent time. The delivery ledger stores a job reference, registration, timestamps, state, attempts and a temporary Expo ticket ID. Recovery rotates the session and deletes the registration. Session or player deletion cascades through devices and deliveries. Activity pruning cascades through jobs. The enabled drain removes expired devices. When disabled, explicitly purge registrations during maintenance. Clear devices before key or project rotation, restore or environment reuse, then require new consent. Reconcile deletions and protect backup copies.
- Expo receives the device address and a generic visible alert with a 15-minute TTL. No names, card content, invitations, circles, counts, private event keys, session IDs or player IDs leave with a notice. Keep provider bodies, credentials, tickets, device identifiers and request bodies out of logs, screenshots and telemetry. Opt-out cannot recall a message already submitted.

## Delivery and failure handling

One enabled pass checks up to 32 due receipts and drains up to four notification jobs using the [activity outbox](activity.md). Existing access, turn, quiet hours, age and epoch checks still apply. Recheck the address, tester, consent date, settings and quiet hours as each job leaves. Events predating consent cannot trigger alerts. Reserve the job key durably before sending to the fixed Expo HTTPS endpoint with redirects disabled and a five-second timeout. There is no network call in a game transaction.

Only definite rate rejection releases a reservation for the outbox's bounded retries. Interrupted, malformed or ambiguous sends remain `unknown` to prevent duplicate alerts. This can lose an alert. An Expo ticket is `pending`. A later manual pass checks it after 15 minutes, up to five checks at least 15 minutes apart within 24 hours. A successful receipt means the platform accepted the message. It cannot confirm display. Final results discard ticket IDs. DeviceNotRegistered at either stage deletes only the matching registration. Provider errors never roll back play. Inspect aggregate status counts and stop delivery on credential errors. There is no guaranteed wake-up time.

## Verification and cost

Use disposable PostgreSQL 17, set TEST_DATABASE_URL and run `npm run ci`. [Push tests](../tests/push.test.ts) use synthetic sessions, generated keys and injected HTTP responses. An authenticated human with no server configuration receives no push offer and HTTP 403 for device enrollment. Run `expo config --type introspect` from the app to verify the Android opt-out metadata and iOS entitlement locally. Separately authorized physical-device verification still needs denial, rotation, resumed revocation, tap navigation, signed credentials and provider receipts.

At 80 players and 20 eligible facts per day the conservative upper estimate is 1,600 single-recipient send requests and about 50 full receipt requests before retries. Four jobs per pass gives 400 passes, each with three fixed queries, three further outbox/access queries when busy, up to two statements per send and one receipt settlement. Allow about 6,000 statements per day at full occupancy plus retries, sparse passes, one extra lookup per eligible activity view and two statements per enrollment or removal. No new steady connections, idle requests or schedules. Expo push has no per-message charge. Check shared database limits and CPU hours before activation and stay below the existing $5/month ceiling.

A local PostgreSQL 17 sample of 80 devices and 44,800 mostly settled deliveries took about 9.3 MiB including indexes, using synthetic 32-character job keys. Allow additional space for full keys, pending tickets, churn and the activity tables. EXPLAIN ANALYZE used the partial receipt index and primary-key lookups for send eligibility. No additional inbox or move queries are required.
