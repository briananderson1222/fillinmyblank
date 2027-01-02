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
| POST /friends/code | empty | 201 with code and expiresAt |
| DELETE /friends/code | | 204 |
| POST /friends | request with code, or accept/remove/block/unblock with playerId, or decline with playerId and offer | 204 |
| POST /groups | title and optionally friends (1–7 distinct accepted contact IDs) | 201 GroupInfo |
| POST /groups/join | invite or offer, plus optional local name | 201 GroupInfo |
| POST /groups/:id/sharing | allow boolean, for your current seat only | 204 |
| POST /groups/:id/style | allow boolean, for your own cosmetics in this friends group | 204 |
| GET /groups/:id | | GroupInfo |
| POST /groups/:id/invite | | GroupInfo with rotated invite |
| DELETE /groups/:id/invite | | GroupInfo with empty invite |
| DELETE /groups/:id | | 204 |

- Keep the same session when adding groups. Use **Friends & requests → Create friend code** and privately give the code to someone you know. Request bodies use the 20 lowercase hex characters with separators removed. There is no public player search. Older clients must update to send requests. Setting requests to false stops new requests and revokes the current code. Remove cancels, declines or unfriends. Block removes the relationship and stops requests and new shared memberships in both directions. In shared groups the blocker owns, the other player is removed and the invite revoked. The blocker leaves other shared groups. See [group safety](safety.md) for reporting, moderation, limits and operator grants. A fresh guest identity can bypass identity-level blocks.
- Save a recovery code privately before losing a session. Issuing another invalidates the previous code. Redemption consumes the code, replaces the single bearer and preserves the profile and memberships. Generate a fresh code afterward. Recovery does not use email.
- Pages default to four items and accept 1–8. Pass nextCursor as cursor until absent. Restart pagination on membership changes. Use circleId for game navigation. Replace just the matching inbox on a successful move. Refresh on 409. A 401 invalidates the session. A 404 means the target is unavailable to this caller. Practice uses only the legacy inbox and moves. A 403 excludes practice or requires the group owner.
- The original /inbox and /moves follow the first membership. Leaving it selects the lowest remaining circle ID. An empty account returns an empty home and a 404 for the legacy inbox. Profile names apply to future memberships. Existing seats retain their local names.
- Only the first remaining member owns a group and sees its active invite. Codes expire after seven days, including seven days from upgrade for old invites. Owner departure revokes the code. The next owner can issue a new one. The last departure deletes the group. Leaving discards the seat and score, passes outstanding hands and preserves submitted cards on anonymous ballots. A departed winner's original name remains in the result without awarding a star or win event. Rejoining never restores a previous hand or result audience.

## Private invitations and winning moments

Apply migration 150 before rolling out the new API. It adds nullable columns and indexes to players and friendships. Existing relationships remain intact. Use the existing table grants. Deploy the server before clients and retire old writers together. The server stores one digest and expiration per player. The code uses 80 random bits, expires after seven days and is shown only at creation. Replacement and revocation work even if the issuing screen was closed. Deleting the player clears the code and both directions of pending invitations.

Choose **Play together** on one or more accepted friends, name the new game and press **Create & invite**. The owner gets a fresh judging seat. Only the selected friends see an invitation in Friends when they refresh. They can decline or explicitly join with their nickname. Nothing sends through a provider. Each pair can hold one pending invitation in each direction. A new invitation to that person replaces the earlier offer. The offer is the circle ID, usable only by the intended account with a current invitation. It never exposes the owner's share code. Removing the friendship, blocking, invite expiry, rotation, revocation or owner departure disables the invitation. Accepting twice cannot add another seat. Joining after a post does not reveal that round or its hands.

**Group style.** Each new membership starts with sharing off. The member can toggle it from the group. Only the caller sees their own `inbox.sharingStyle` setting. A shared `look` contains the current sidekick or frame, never the wallet, a photo or an account identifier. The server adds it to roster seats and previously authorized wins at read time. Revocation takes effect on the next read. Anonymous answers never contain a look. This permission is independent of winning line sharing.

On PostgreSQL, open **Winning moments** for a group to react or filter private saved moments among the eight most recent results. **Preview share card** starts with a punchline-free image. Only standard-deck lines with unanimous member permission at the verdict and at preview/export can be included. Choosing **Allow line sharing** affects only your own membership in this group. You can turn it off again. Sharing a line also requires **Include winning line** and an explicit export action. Leave and rejoin resets consent. Local rendering excludes names, group details, identifiers and URLs. The browser passes a PNG to Web Share or offers an explicit download. Native builds capture just the illustration and text into a temporary PNG and remove it after the system sheet closes, allowing a one-minute read window on Android. Crashes can leave a temporary file in OS cache. Other apps and recipients may keep copies.

After the reveal, **Preview share card** opens on the free Classic frame. The panel reads `GET /v1/shop?view=products` once per preview. Classic stays available while the check runs or if it fails. If the current player’s `products` includes `souvenir`, they can choose **High Tide**, **Starstruck** or **Encore**. The bubbles, shooting stars and stage lights play locally. Replay makes no requests. Reduced motion skips the animation. Each export is a still PNG, even during replay.

A Souvenir export requests fresh products alongside the usual line permission check. If ownership is missing or unavailable, the panel switches to Classic and waits for a new export request. A changed or withdrawn line returns to the private caption. No frame changes sharing permissions. The frame choice lasts only for this preview.

## Verified links and web fallback

Internal builds and private web hosts share only the invite code. Never derive an outgoing link from a server address. An existing same-origin link can still be pasted into the game. Both players need access to the same deployment.

Keep the game at `https://game.fillinmyblank.com` with the production API at `https://api.fillinmyblank.com`. Internally serve the exported game index at **/join** with HTTP 200, no redirect, preserving the fragment in the browser. Share `https://game.fillinmyblank.com/join#join=<invite>`. Only the game host handles public invites. The landing sites do not accept or forward invite links. The fragment is removed from browser history on receipt. Confirm the nickname before joining. Never log the full URL or pass it to analytics, shorteners or redirects. A recipient can paste a link or code if the messaging client drops the fragment.

On `game.fillinmyblank.com`, serve both files directly over HTTPS without redirects, authentication, cookies or the SPA fallback. Use `application/json`. Supply the real signed identifiers outside git.

- At `/.well-known/apple-app-site-association` use the application identifier prefix from the signed entitlement, usually the Team ID. Enable Associated Domains for the App ID and regenerate the provisioning profile with `applinks:game.fillinmyblank.com`.

```json
{"applinks":{"details":[{"appIDs":["<APP_ID_PREFIX>.com.fillinmyblank.game"],"components":[{"/":"/join"}]}]}}
```

- At `/.well-known/assetlinks.json` use the colon-separated SHA-256 fingerprint of the distributed app signing certificate from Play App Signing. Include every active signing certificate. Do not use the upload key.

```json
[{"relation":["delegate_permission/common.handle_all_urls"],"target":{"namespace":"android_app","package_name":"com.fillinmyblank.game","sha256_cert_fingerprints":["<SHA256_FINGERPRINT>"]}}]
```

Rebuild both native apps for the new modules and link registration. Verify cold and warm opens from another app on signed devices, web fallback without an install, cancel, manual paste, expired invite and explicit join. Confirm that the OS share sheet receives only a PNG and cancel dismisses it. JavaScript exports cannot exercise native registration or delivery.

## Server composition

Mount Hono routers in apps/api/src/http.ts after the store guard alongside app.route('/v1', social(store, clock)). Use relative routes and inject services at construction. In a protected handler use sessionDigest(c) from social/router.ts and await store.profile(digest) for the human identity. For circle reads use store.get(digest, undefined, circleId) and project a minimal response. Membership rows contain hidden hands and private invite material. Never serialize them directly. For feature writes check sessions.digest, sessions.player and memberships(player,circle) in the same transaction as the change. Keep the circle lock for snapshot changes. Register new real memberships in both memberships and the engine snapshot. Keep bot seats sessionless.

The Store.get edit callback receives the locked membership. social/turn.ts applies the move and returns private GameEvent facts for answered, judged, won and immediately ready turns. Timed transitions on reads and leave actions emit no facts. Practice emits none. Before enabling other modes with automated players, wire their actor classification into this producer.

Pass a writer as postgres(pool, countQuery, recordEvents) at both Node and Worker construction sites. Its signature is (tx: PoolClient, facts: GameEvent[]) => Promise<void>. Use that exact client for idempotent outbox inserts keyed by fact ID. A thrown error rolls the move back. Perform delivery only after commit. For isolated memory tests use new Memory(facts => ...) with a synchronous batch sink. The default constructors have no event storage or delivery. Event IDs are opaque strings. Do not use them as UUIDs.

One home page costs one statement. The scoped move costs four including BEGIN and COMMIT before adding a writer. A separate outbox statement adds to that cost. Combine it with the state update in a data-modifying CTE when integrating the SQL outbox to preserve the four-statement limit. Count the writer's SQL too. Reuse the request's single Worker connection and the existing Node pool. The independent social tests cover rollback and query counts. Run the full CI command with TEST_DATABASE_URL against a disposable database whose user can create a temporary test schema.

The new flows reuse the same pool and add no idle work or media storage on the server. A Friends visit uses two requests and three statements. Code creation uses two statements. A request uses six including the rate check and transaction. A new group with up to seven offers uses eight. Joining by offer takes eleven. Preview and final authorization each use four. At 80 players opening Friends twice, issuing a code, sending a request, creating one group, accepting one offer and exporting once per day this adds 800 requests and about 3,280 statements before UI refreshes. Include subsequent reads and other features in the shared budget.

### Private avatar preference

A human profile can save a built-in character with `PATCH /v1/profile`, for example `{"avatar":"miso"}`. Choose sprout, miso, sunny or pipkin. Omitting avatar preserves the current value. The optional field is returned by the owner's profile and home reads, including after recovery. It is omitted for older profiles with no choice. Ballots, contacts and circle state never include it. Migration 180 adds a nullable column under existing player permissions. Removing the player erases it. No files, image URLs or extra home queries are involved.

### Optional local portrait

A linked player can open **Profile & invites → Choose photo**, adjust the square crop and select **Use photo**. **Cancel crop** leaves the old choice intact. **Remove photo** restores the illustrated avatar. Only the owner's home button and profile show the photo. The existing **Save avatar** action still sends only a character ID.

On iOS and Android the system picker supplies one image without a general photo library, camera or microphone grant. The app processes only the picker's local cache copy. Web uses a file input, ImageBitmap and canvas. The input limit is 12 MiB. The app redraws the selected pixels as a 192 × 192 JPEG of at most 48 KiB, discarding source metadata. Only a confirmed crop and its owner ID are saved in the app's purgeable cache or the current browser tab's session storage. Removing it, signing out, disconnecting, deleting the account or detecting an expired session clears the local record. Another device cannot erase an offline copy remotely. The original stays in the player's library.

There are no photo requests, remote image URLs, additional database queries, telemetry fields, server storage or background jobs. The native implementation uses Expo SDK 58's MIT-licensed image picker and image manipulator with the MIT-licensed Expo image loader. Recheck system picker cancellation, interrupted picks, orientation and cache cleanup on both native platforms before release. The [browser tests](../tests/home.smoke.ts) use generated pixels and intercepted API responses.
