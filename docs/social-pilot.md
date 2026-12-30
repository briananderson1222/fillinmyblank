# Private social pilot

The first end-to-end journey starts with a guest joining two groups. They can judge one blank, answer another, see the winner, react, collect a reward once and equip a cosmetic. Solo practice remains immediate and separate. The next journey adds opt-in matchmaking, the daily challenge and return reminders.

## Shared interfaces

- A stable player ID is distinct from a bearer token, membership and rotating invitation. Authorize every operation using the session and current membership. The existing guest API stays available. GET /v1/home returns HomeFeed with a bounded page of authorized groups. POST /v1/games/:circleId/moves accepts Move and returns the updated Inbox. The legacy inbox invite is private, never a navigation identifier. Practice stays on the existing separate session.
- GameEvent in apps/api/src/events.ts is a private server fact. Use stable event IDs, milliseconds since Unix epoch and idempotent consumers. Write facts inside the authoritative transaction and deliver outside it. No free text or tokens in analytics. Practice and automated actors never contribute to real rewards, public rankings or human activity counts.
- Feature code lives under its own folder in apps/api/src, apps/game/src and packages as needed. Each thread owns its tests and numbered migrations. Re-export new public types from the relevant index only when needed. Use dependency injection for cross-feature adapters. Implement a working slice with tests in isolation and connect it during integration. No dummy users or fake production data in the app.

## Ownership

| Area | Folder | Migration range |
| --- | --- | --- |
| Identity, profiles, friendships, blocks and groups, home API and shared store | social | 010–019 |
| Expo home, game switching, navigation and client | home | none |
| Quick play, party mode and bot seating | matching | 020–029 |
| Results, reactions and opt-in sharing | highlights | 030–039 |
| XP, challenges, streaks, titles and rankings | progression | 040–049 |
| Currency, catalog, entitlements and cosmetics | shop | 050–059 |
| Daily competition, editorial packs and events | daily | 060–069 |
| Outbox, notification preferences and privacy-safe metrics | activity | 070–079 |

Social owns the existing API entry points. Home owns the Expo route tree. Other modules expose mountable routers, components and tested services. Use separate feature test files. Integrate social and home first, then activity and feature consumers. Test combined migrations from both an empty database and the original schema. Keep SQL work bounded and measure the combined payload and bundles before promotion.

## Release boundary

Changes remain in development branches until combined verification. Keep live delivery, ads, real checkout, automatic publishing of cards and public matchmaking disabled. Authenticate synthetic testers only in isolated test fixtures. Do not change live data, publish to stores, push to production, or introduce paid infrastructure.

## Operating the combined pilot

Use the [local setup](../README.md) and [upgrade procedure](architecture.md#database-upgrades). The in-memory app supports social play and practice. The PostgreSQL app adds the other screens through the same router on Node and Workers. The client renders the features advertised by the authenticated home response.

**Private games.** Create two groups in Profile & invites. Give the owner’s code to the other players privately. Join another group with the existing profile to keep both judging seats. Each post needs two friends. Replies and verdicts are independent across groups. A winning moment is available to its original audience while still authorized. [Friend codes, invitations and sharing](social-api.md) use explicit actions. Images omit the winning line by default. Recovery replaces the previous bearer. Store recovery codes like passwords.

**Matching.** Omit `MATCHING_PLAYERS` to disable the route. In a disposable test environment only, supply the same private comma-separated list of up to 32 tester profile UUIDs to every instance. Invalid or oversized lists disable matching. Invited testers can use private parties. Only `MATCHING_QUEUE=available` opens quick play to those testers. Set it to `paused` to let active games finish without refills. No setting admits the public. Computer replies require consent and disqualify the deal from rewards. Reports require manual review. Matching-local safety records remain separate from friendship blocks.

**Outbox.** With DATABASE_URL pointing to the intended pilot database, run `npm run pilot:drain` manually. One invocation claims up to eight reward events and prints counts. Use the separate [Activity commands](push.md) for optional native delivery, pruning or isolated simulation. There is no scheduler or public drain endpoint. Repeat as needed during active testing. Opening Rewards processes up to eight committed events for that viewer before fetching their progress. Refresh if there is a backlog. Answering three blanks on one UTC day earns five coins, enough for the first badge. Challenge credit retries reuse the original key. The sandbox purchase adapter is exercised only by test fixtures. There is no checkout or provider configuration.

**Observations.** The client signals entry into the database-backed home and foreground returns after fifteen minutes. The API rechecks the first eight authorized games and counts at most one observation per player per UTC quarter hour. It skips ambiguous empty pages. This costs at most one additional request and two statements per measured visit, separate from the one-query home read. A missed turn is observed on a subsequent verdict or renewal. Unvisited deadlines do not wake the database. Use [activity maintenance](activity.md) for aggregate reports, retry limits and retention. See [Daily](daily.md) for the reviewed release calendar. Drafts remain outside the shipped calendar.

### Runtime permissions

Use a migration owner for schema changes, table ownership, SQL functions, indexes, triggers and the identity column. Stop legacy writers before migration 010. The runtime needs CONNECT and schema USAGE. The following grants describe the combined application and manual drain. Use the actual application role and schema outside source control.

| Objects | Permissions |
| --- | --- |
| circles, friendships, highlights, progression_runs, daily_rounds | SELECT, INSERT, UPDATE, DELETE |
| sessions, players, progression_profiles, progression_weeks, progression_scores, shop_wallet, daily_entries, activity_preferences, activity_outbox | SELECT, INSERT, UPDATE |
| memberships | SELECT, INSERT, DELETE and UPDATE on the circle column for the shared row lock |
| shop_ledger, progression_receipts | SELECT, INSERT |
| activity_events | SELECT, INSERT and UPDATE on happened |
| push_devices, push_deliveries | SELECT, INSERT, UPDATE, DELETE |
| matching_pilot | SELECT, UPDATE |
| shop_receipt | SELECT |
| activity_append(jsonb), highlight_append(uuid,jsonb), highlight_leave(uuid,uuid) | EXECUTE |

PostgreSQL must allow transaction advisory locks and timezone lookup. The runtime does not need DDL, schema ownership or ledger modification rights. Separate maintenance needs DELETE on activity_events for pruning. A sandbox receipt writer needs INSERT and UPDATE on shop_receipt in its isolated test database. CI needs permission to create and drop disposable schemas. Never use the application role or a live database for CI.
