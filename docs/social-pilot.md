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
