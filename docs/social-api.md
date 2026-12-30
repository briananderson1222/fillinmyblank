# Private social API

Run the existing migration command before starting this API. Migration 010 needs ownership of the 001 tables and permission to create tables and indexes. It changes the circle primary key and replaces sessions.invite with sessions.home. Stop old writers for the migration. Rolling back to the original server requires restoring the old schema and data. No new service, credentials, extension, timer or permanent connection is required.

## Client flow

Use JSON under /v1 and send the existing bearer header. Keep responses, codes, tokens and cursors out of logs. Only session creation and recovery redemption are anonymous. The exported schemas and response types live in @fimb/contracts.

| Request | Body or query | Success |
| --- | --- | --- |
| POST /sessions | name plus at most one of title, invite or practice=true | 201 Session |
| GET /home | optional limit and cursor | HomeFeed |
| POST /games/:circleId/moves | Move | Inbox for this game |
| GET /profile | | Profile |
| PATCH /profile | name and/or requests boolean | Profile |
| POST /profile/recovery | | 201 with code |
| POST /sessions/recover | code | 201 Session |
| GET /friends | optional limit and cursor | Contacts |
| POST /friends | playerId and action (request, accept, remove, block, unblock) | 204 |
| POST /groups | title | 201 GroupInfo |
| POST /groups/join | invite and optional local name | 201 GroupInfo |
| GET /groups/:id | | GroupInfo |
| POST /groups/:id/invite | | GroupInfo with rotated invite |
| DELETE /groups/:id/invite | | GroupInfo with empty invite |
| DELETE /groups/:id | | 204 |

- Keep the same session when adding groups. Share your own profile ID directly to receive requests. There is no public player search. Setting requests to false stops new requests. Remove cancels, declines or unfriends. Block removes the relationship and stops requests and new shared memberships in both directions. In shared groups the blocker owns, the other player is removed and the invite revoked. The blocker leaves other shared groups. See [group safety](safety.md) for reporting, moderation, limits and operator grants. A fresh guest identity can bypass identity-level blocks.
- Save a recovery code privately before losing a session. Issuing another invalidates the previous code. Redemption consumes the code, replaces the single bearer and preserves the profile and memberships. Generate a fresh code afterward. Recovery does not use email.
- Pages default to four items and accept 1–8. Pass nextCursor as cursor until absent. Restart pagination on membership changes. Use circleId for game navigation. Replace just the matching inbox on a successful move. Refresh on 409. A 401 invalidates the session. A 404 means the target is unavailable to this caller. Practice uses only the legacy inbox and moves. A 403 excludes practice or requires the group owner.
- The original /inbox and /moves follow the first membership. Leaving it selects the lowest remaining circle ID. An empty account returns an empty home and a 404 for the legacy inbox. Profile names apply to future memberships. Existing seats retain their local names.
- Only the first remaining member owns a group and sees its active invite. Codes expire after seven days, including seven days from upgrade for old invites. Owner departure revokes the code. The next owner can issue a new one. The last departure deletes the group. Leaving discards the seat and score, passes outstanding hands and preserves submitted cards on anonymous ballots. A departed winner's original name remains in the result without awarding a star or win event. Rejoining never restores a previous hand or result audience.

## Server composition

Mount Hono routers in apps/api/src/http.ts after the store guard alongside app.route('/v1', social(store, clock)). Use relative routes and inject services at construction. In a protected handler use sessionDigest(c) from social/router.ts and await store.profile(digest) for the human identity. For circle reads use store.get(digest, undefined, circleId) and project a minimal response. Membership rows contain hidden hands and private invite material. Never serialize them directly. For feature writes check sessions.digest, sessions.player and memberships(player,circle) in the same transaction as the change. Keep the circle lock for snapshot changes. Register new real memberships in both memberships and the engine snapshot. Keep bot seats sessionless.

The Store.get edit callback receives the locked membership. social/turn.ts applies the move and returns private GameEvent facts for answered, judged, won and immediately ready turns. Timed transitions on reads and leave actions emit no facts. Practice emits none. Before enabling other modes with automated players, wire their actor classification into this producer.

Pass a writer as postgres(pool, countQuery, recordEvents) at both Node and Worker construction sites. Its signature is (tx: PoolClient, facts: GameEvent[]) => Promise<void>. Use that exact client for idempotent outbox inserts keyed by fact ID. A thrown error rolls the move back. Perform delivery only after commit. For isolated memory tests use new Memory(facts => ...) with a synchronous batch sink. The default constructors have no event storage or delivery. Event IDs are opaque strings. Do not use them as UUIDs.

One home page costs one statement. The scoped move costs four including BEGIN and COMMIT before adding a writer. A separate outbox statement adds to that cost. Combine it with the state update in a data-modifying CTE when integrating the SQL outbox to preserve the four-statement limit. Count the writer's SQL too. Reuse the request's single Worker connection and the existing Node pool. The independent social tests cover rollback and query counts. Run the full CI command with TEST_DATABASE_URL against a disposable database whose user can create a temporary test schema.

### Private avatar preference

A human profile can save a built-in character with `PATCH /v1/profile`, for example `{"avatar":"miso"}`. Choose sprout, miso, sunny or pipkin. Omitting avatar preserves the current value. The optional field is returned by the owner's profile and home reads, including after recovery. It is omitted for older profiles with no choice. Ballots, contacts and circle state never include it. Migration 180 adds a nullable column under existing player permissions. Removing the player erases it. No files, image URLs or extra home queries are involved.
