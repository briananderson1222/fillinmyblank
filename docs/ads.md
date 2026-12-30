# Optional rewarded video

The PostgreSQL Node API offers two Laugh Coins once per UTC day to a linked human player in the rollout. A supporter gets the same bonus without an ad. This bonus has its own ledger entry. Daily Blank, other gameplay rewards and the free daily gift remain independent. Skipping a video or declining consent never changes those rewards.

## Server settings

Omit `ADS_MODE` to leave all three routes unmounted. Memory and Worker runtimes have no ad routes. Explicit test or live mode with incomplete or inconsistent settings fails startup. Keep test and live databases, endpoints and keys separate.

| Variable | Required value when enabled |
| --- | --- |
| `ADS_MODE` | `test` or `live` |
| `ADS_PLAYERS` | One to 32 comma-separated player UUIDs. Live mode also accepts `all` for a deliberate broad rollout. |
| `ADS_VIDEO_REVIEW` | Optional list of up to 32 unique `player-uuid:adult` or `player-uuid:teen` entries within the bonus cohort, separated by commas. Default is no videos, even when `ADS_PLAYERS=all`. Use synthetic approvals in test mode. |
| `ADS_KEY` | A dedicated random 32-byte key encoded as standard padded base64. Keep it server-side and identical across replicas. Rotation invalidates pending claims. |
| `ADS_IOS_UNIT` | Full rewarded unit ID for iOS. The test value is `ca-app-pub-3940256099942544/1712485313`. |
| `ADS_ANDROID_UNIT` | Full rewarded unit ID for Android. The test value is `ca-app-pub-3940256099942544/5224354917`. |

Set at least one platform unit. Use distinct unit numbers. Test mode accepts only [Google's iOS](https://developers.google.com/admob/ios/rewarded) and [Android](https://developers.google.com/admob/android/rewarded) samples. Those demo units let testers exercise the player flow but cannot be pointed at our callback. A demo completion cannot confirm a wallet credit. Use local signed fixtures to exercise verification. Live mode rejects Google's demo publisher. Before a rollout validate a dedicated unit on a registered test device with test traffic.

Use the existing pilot schema and runtime permissions, including reads of sessions, players, identities and receipts, SELECT and INSERT on shop_ledger and shop_receipt, and SELECT, INSERT and UPDATE on shop_wallet. No migration or additional database pool is required.

## Age and regional review

The pilot uses manual approval. Verify the linked player’s age group and regional eligibility separately before adding a video entry. Leave out children, anyone below the applicable consent age, and anyone whose age, region or eligibility is uncertain. Teen access requires a separate review of regional restrictions, device consent, withdrawal and teen treatment on each supported platform. No birthday, region or identity document belongs in this setting. Do not log settings or status bodies. Remove the approval if circumstances change. Recheck it before any rollback.

The server only returns the treatment category for a reviewed player on a supported platform. The client sends `review=1` to indicate that it understands these controls. It cannot select a category. Older builds cannot start videos. The SDK applies teen treatment to approved teen requests and clears it for reviewed adults. All requests still require the consent flow and use general-audience, non-personalized inventory. Supporter bonuses are independent of this review. No additional queries, scheduled work or external age service are used.

## Client flow

1. Send a bearer-authenticated `GET /v1/ads/status?platform=ios&review=1` with the current platform (`ios`, `android` or `web`). The response contains `eligible`, `claimed`, `coins` (2), `mode` and `resetsAt` (next UTC midnight in epoch milliseconds). This read never grants coins. Hide the offer if the service is off or unavailable.
2. For a current `supporter` owner, skip the ad SDK entirely. The server reports `eligible: false`. If unclaimed, automatically send `POST /v1/ads/claim?platform=ios&review=1` with the same platform, bearer and JSON `{}`. An active, unrefunded supporter receipt grants the daily bonus and returns 204, including on web. Repeated supporter requests return 204 without adding coins again. Refresh the wallet.
3. For everyone else, require an eligible native platform, explicit choice to watch for two coins and the required age and consent checks before requesting an ad. Apply the SDK's consent requirements on the device. The authenticated POST represents that choice to the server. The API cannot independently verify device consent. Never condition the reward on tracking permission.
4. POST the same empty object. A 200 response has the same reviewed `treatment` as the status response, `claim`, `adUnit` and `expiresAt` in epoch milliseconds. Use only the matching platform and mode, set the exact opaque claim as SSV `customData`, and leave the ad user ID unset. Discard expired claims. Keep just one video in progress. Cancellation leaves the bonus available. Concurrent claims can exist but only one can pay. A 409 indicates a previously credited bonus.
5. A client completion event can prompt a bounded refresh of status and wallet. It cannot mint coins. An authenticated claim is valid for 15 minutes including callback delivery. A callback across midnight credits the **issuance day**. Refresh the wallet even if the new day shows an available bonus. Session replacement, unlinking, deletion or removal from the rollout invalidates pending grants.

## AdMob setup and privacy

Set each live rewarded unit to amount `2` and reward item `coins`. In [AdMob server-side verification settings](https://support.google.com/admob/answer/9603226) use the public HTTPS API origin followed by `/v1/ads/ssv`. Leave User ID blank. For Verify URL only, set Custom data to `fimb-verify`. A signed check with that value returns 200 without accessing PostgreSQL. Apply SSV to every network used by the unit. Confirm the URL check and a test-device delivery before enabling the offer.

Forward the original GET query intact through the edge. Disable caching and redact query strings, bearers, claims and response bodies in access logs, errors and telemetry. Apply edge request limits to all routes. Use a synchronized server clock. Allow outbound HTTPS GET to [Google's verifier keys](https://www.gstatic.com/admob/reward/verifier-keys.json). Verification uses Node crypto with [AdMob's ECDSA/SHA-256 signature](https://developers.google.com/admob/android/ssv) over the original bytes before the final signature and key ID. Reject user IDs, extra grant parameters, wrong units, altered rewards and expired claims. Signed event times allow 30 seconds of clock skew.

The claim uses AES-256-GCM over a session digest and issuance time, bound to the mode and unit with a fresh nonce. No ad identifier or plaintext player identifier is sent. A verified callback rechecks the linked session and rollout. It writes the SHA-256 digest of the transaction ID in an expired `admob` receipt, the `ad-bonus/YYYY-MM-DD` ledger entry and the wallet increment atomically. Existing uniqueness constraints deduplicate both the transaction and the daily award. [Shop retention](privacy.md) applies. A valid delivery receives 200 even for a duplicate or retired account. Invalid callbacks receive 400. Database and key service failures receive 503.

## Cost and verification

For 500 daily participants, one status, one claim, one callback and one follow-up status each would add 2,000 API requests and 2,000 SQL statements per day, plus wallet refreshes and retries. A supporter skips the callback. Typical completed videos add one ledger row and one receipt per player per day, about 30,000 rows per 30 days at that volume. Track table and index growth alongside the existing database budget. There are no background timers, dedicated connections or idle requests. A process fetches keys on demand, caches for six hours and shares refreshes. Unknown keys can trigger at most one refresh per minute. Responses are limited to 16 KiB and three seconds.

Run `node_modules/.bin/tsx --test tests/ads.test.ts tests/performance.test.ts` with `TEST_DATABASE_URL` set to a disposable PostgreSQL database. The suite signs synthetic callbacks locally and requires no provider account.
