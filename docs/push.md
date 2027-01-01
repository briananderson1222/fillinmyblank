# Native Activity alerts

Delivery defaults off. Players choose independent alerts for turns, verdicts, two-hour reminders and a morning digest. Saving preferences never prompts for system permission. With at least one saved channel and mute off, **Enable on this device** requests permission for one installation for 28 days. Renewal replaces the previous registration. Web can edit preferences and unsubscribe. Practice has no access.

## Operator setup

Apply all migrations including [160_delivery.sql](../apps/api/migrations/160_delivery.sql) before switching writers and drains. Keep old drains stopped. Review the [runtime grants](social-pilot.md#runtime-permissions), including UPDATE on activity_events.happened for early ballots and DELETE on push_devices for unsubscribe and session changes. Maintenance needs DELETE on activity_events. Separate the beta and production databases, origins, app identifiers, projects, keys and credentials. Never copy subscriptions between environments. Leave these settings absent in CI and shared builds.

Supply the same server configuration to the API (Node environment or Worker bindings) and the trusted Node runner. Never put provider credentials, the storage key or tester list in public config.

| Server setting | Contract |
| --- | --- |
| ACTIVITY_DELIVERY | Only `direct-beta` or `direct-production` enables registration and delivery. Unset on the API and stop the runner to disable. |
| ACTIVITY_TESTER_IDS | Required only in beta. Private comma-separated list of 1–80 player UUIDs. Omit in production. |
| ACTIVITY_DEVICE_CAP | Required only in production. Decimal 1–80. Omit in beta. The production pool admits any consenting human until full. |
| PUSH_APP_ID | Exact application identifier, shared by iOS and Android in this environment. |
| PUSH_PROJECT_ID | Independent random UUID shared by these builds and the API. It has no provider authority. |
| PUSH_STORAGE_KEY | Independent 32-byte random secret encoded as 64 hex characters. |
| FCM_PROJECT_ID | Firebase project ID matching the Android client. |

Supply only the isolated sender with a short-lived `APNS_PROVIDER_TOKEN` signed for the game topic and an `FCM_ACCESS_TOKEN` scoped to Firebase Messaging via Workload Identity Federation. The optional `deliver --provider-stdin` command accepts a bounded JSON object with these two fields and `FCM_PROJECT_ID` through a private pipe. Neither the API nor the client needs these credentials. Keep signing material on the operator machine. The production sender uses Apple's production host. Beta requires a separate sandbox key and sandbox build.

Malformed or mixed configuration disables enrollment. Lowering the cap makes slots above it ineligible for delivery. Expired slots are reclaimed by either delivery or maintenance. Concurrent claims of the final slot can return a conflict. Refresh Activity before retrying. Before changing projects or storage keys, disable delivery, remove registrations and require fresh enrollment. Apply the same procedure to restored backups and reconcile account deletions.

Build signed binaries with HTTPS `EXPO_PUBLIC_API_URL`, matching lowercase `EXPO_PUBLIC_PUSH_PROJECT_ID`, and the installed expo-notifications plugin with default channel `activity`. For Android inject the project's matching googleServicesFile privately at prebuild and verify Cloud Messaging API v1. Keep [automatic initialization and analytics disabled](../apps/game/src/activity/with-push-consent.js). For iOS enable Push Notifications, provision the matching profile and topic, set the plugin mode for the intended APNs environment (production for TestFlight and App Store), verify the signed aps-environment entitlement and check the APNs topic. Review merged manifests, privacy labels and provider agreements. Expo Go and web delivery are unsupported.

## One-shot jobs

Run from the repository root with Node 24, installed dependencies and a private DATABASE_URL. Each command opens a single-connection pool, prints counts and exits. Run during active windows under the database budget. No automatic schedule, public endpoint or idle connection is installed. A due date is the earliest possible send. Later passes are required for safe retries.

| Command | One invocation |
| --- | --- |
| `npm run activity:deliver` | Requires complete configuration. Expires up to 80 devices and claims up to four notices. This command can contact Apple and Google. |
| `npm run activity:prune` | Works with delivery disabled. Removes up to 80 expired devices and 500 events older than 28 days including dependent jobs and deliveries. Check reward backlogs and reports first. |
| `npm run pilot:drain` | Claims up to eight reward events only. |
| `npm run pilot:drain -- simulate` | Disposable databases only, with delivery and access token unset. Consumes up to 16 notices into an in-memory sink. Never run against a provider queue. |

## Privacy and lifecycle

- The authenticated Activity feed offers an app ID, project ID and registration status. The client checks these against its own build. On explicit enable, Android creates the quiet Activity channel before prompting. With permission and Activity enabled, the app creates a separate high-importance Your turn channel for new and existing installations. Turns request a banner, sound and vibration subject to Android settings. iOS requests sound permission at enable and only turns carry a sound. Neither platform bypasses Do Not Disturb. The app sends the granted permission, saved preferences revision and native APNs or FCM token to `POST /v1/activity/device`. The API locks the session and settings. Provider tokens are opaque and client declarations cannot attest device ownership. A token already bound to another player conflicts.
- The server stores a player-linked token encrypted with AES-256-GCM, fingerprint for uniqueness, registration UUID, consent time, platform, project, app and optional production slot. SecureStore holds only a registration marker with the local installation time for this feature. The client checks permission and installation on launch and resume. A marker surviving reinstall is revoke-only. Denial or reinstall posts the marker to `/v1/activity/device/remove`, retrying on later foreground transitions if offline. If storage is gone, sign in and enable again. The server cannot detect an offline uninstall instantly.
- The SDK's automatic Expo registration is disabled. On launch, subsequent daily foreground checks and native token changes, the client posts the marker to `/v1/activity/device/status` before refreshing the native token. A matching, unmuted registration permits address refresh using the current marker and revision. Refresh cannot enroll a new installation, change scopes or extend the original consent. If a response is lost, renew explicitly. Only the signed-in installation can renew or rotate the encrypted address.
- Taps accept only the default action with exactly `{screen: 'activity'}`. After a current installation and session check they open Activity. No URL or private destination is accepted. Feed and game reads independently recheck access.
- Unsubscribe and disabling all channels remove the device. Mute cancels outstanding alerts and preserves registration. Logout must invalidate the server session and call `forgetPush()` on the client. Session deletion, recovery and account deletion remove devices and their delivery history through triggers and foreign keys. Removal remains available with delivery off.
- Apple or Google receives only the address, generic visible text, constant routing and a 15-minute TTL. No card, name, invitation, circle, count or private identifier appears in the alert. Keep tokens, tickets, provider responses and request bodies out of logs and telemetry. Changes cannot recall a message already handed to the provider.

## Delivery and failure handling

A [transactional outbox](activity.md) records facts with the move. No network call holds a game lock. Claims use one-minute leases. Recheck current access and playable hands, consent date, mode, channel generation, mute and local quiet hours before sending. A locked preference row limits each player to one alert per 15 minutes and four per UTC day, including across renewals. Extra notices are dropped. Activity still contains the personal history. A private Android pass can narrow claims to one player and bind the reservation to that player, registration and token fingerprint. Renewal or rotation requires new operator approval. Only a durable, unique reservation can send to the platform’s fixed endpoint via APNs HTTP/2 or FCM HTTP v1, with redirects disabled and a five-second timeout.

HTTP 429 releases the reservation and restores the quota. Retries run after one, two and four minutes. Timeouts, connection losses and malformed responses leave the reservation unknown to prevent duplicate delivery. Apple HTTP 200 or a matching Firebase message name records acceptance. Device display is unconfirmed. Apple 410 Unregistered and typed Firebase UNREGISTERED responses remove only the matching registration. Authentication failures stop the pass. No receipt polling is needed. Review aggregate outcomes before another pass.

## Validation and budget

Use disposable PostgreSQL 17, TEST_DATABASE_URL and `npm run ci`. The [delivery journey](../tests/pilot-delivery.test.ts) and [provider tests](../tests/push.test.ts) inject transport and synthetic credentials. Separately verify signed installation, denial, reinstall, rotation, background and cold taps, logout, invalid tokens and provider responses on authorized test devices.

For 80 continuously enrolled players at 20 notification candidates per day, plan for 400 full passes, up to 320 accepted or ambiguous sends per day and no receipt requests. Budget one Google token exchange and one service account impersonation per pass. Keep the existing single connection per pass and monitor the shared database before scheduling. APNs and FCM have no per-message fee. Keep total spend below $5 per month.

On disposable PostgreSQL 17, a synthetic sample of 44,800 events, 44,800 jobs and 40,000 delivery rows used about 54 MiB with indexes. Allow headroom for additional jobs, longer keys, churn and other features. EXPLAIN ANALYZE used activity_due, push_receipts and activity_retention. Slot selection scanned the 80-device table. Inbox and move statement counts are unchanged.
