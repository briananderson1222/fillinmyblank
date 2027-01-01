# Optional native gaming profiles

A player who has already signed in opens **Account & privacy** on a supported device and chooses **Connect**. One profile per service can be attached. Verify that same gaming profile to disconnect, then connect again to choose a different one. A profile owned elsewhere stays there. This flow never creates a game account, issues a session, moves progress, posts scores or requests friends. Apple, Google and email remain the sign-in methods. Use the OS account settings to switch gaming profiles. Removing a game link does not change an OS account or revoke a provider grant.

Both services are off by default. Use a private build, an HTTPS API, PostgreSQL migrated through 210 and the matching multi-login API that sets the current session provider. The runtime needs SELECT, INSERT and DELETE on game_identities and game_proofs in addition to normal login permissions. Keep service settings out of source control. The standalone memory API, web client and Expo Go do not offer the connection controls.

## Android

1. Configure [Play Games Services](https://developer.android.com/games/pgs/console/setup) for the game in Play Console. Link its Cloud project, enable the Games API, configure consent, register testers and create an Android credential for com.fillinmyblank.game and the SHA-1 of each permitted signing certificate. For a Play-distributed build use the Play app signing certificate. Add a dedicated **game server** web OAuth credential to the same game. Keep it separate from ordinary Google sign-in.
2. Supply the numeric application/project ID as `FIMB_PLAY_GAMES_APP_ID` and the **web** client ID as `FIMB_PLAY_GAMES_CLIENT_ID` during prebuild. Supply those same values as `PLAY_GAMES_APP_ID` and `PLAY_GAMES_CLIENT_ID` to Node or the Worker. Only the server receives `PLAY_GAMES_CLIENT_SECRET`. Never include a client secret in Expo configuration.
3. The [v2 SDK](https://developer.android.com/games/pgs/android/android-signin) can authenticate a platform account at launch. For this opt-in pilot the manifest removes PlayGamesInitProvider and suppresses automatic profile creation. The module calls [initialize](https://developers.google.com/android/reference/com/google/android/gms/games/PlayGamesSdk) only after a tap. Google recommends cold-start initialization for production games using dependent platform features. Review that guidance and the opt-in requirement before any public release.
4. The module requests [one-use server access](https://developer.android.com/games/pgs/android/server-access) without requesting offline access or extra scopes. The API exchanges the code at oauth2.googleapis.com and takes the player ID only from [applications.verify](https://developer.android.com/games/services/web/api/rest/v1/applications/verify) at games.googleapis.com for the configured game. Do not log request bodies or authorization headers.

The optional [22.1.0 SDK](https://dl.google.com/dl/android/maven2/com/google/android/gms/play-services-games-v2/22.1.0/play-services-games-v2-22.1.0.pom) declares Play services base, basement and tasks under the [Android SDK terms](https://developer.android.com/studio/terms). Review the merged dependency tree, notices, data safety declarations and Play Games requirements for the signed variant. No additional npm package is required.

## iOS

1. Enable Game Center for the existing com.fillinmyblank.game App ID and game version in App Store Connect. Refresh the signed provisioning profile with the Game Center capability. Use `FIMB_GAME_CENTER=1` for prebuild and set `GAME_CENTER_BUNDLE_ID=com.fillinmyblank.game` on the API. The system GameKit framework handles authentication. No Sign in with Apple key is used.
2. Provision trusted signing certificates **out of band**. Obtain the GameKit publicKeyURL from a controlled native test build using Apple's [identity verification API](https://developer.apple.com/documentation/gamekit/gklocalplayer/fetchitems%28foridentityverificationsignature%3A%29). Retrieve the signing certificate over validated HTTPS from Apple's Game Center service, without redirects. Verify its origin, intended Game Center signing use, validity, chain and revocation status with the appropriate issuing authority before trusting it. Never accept an arbitrary client URL, a self-signed test key or the site's TLS certificate as a production pin.
3. Set `GAME_CENTER_CERTIFICATES` on the server to one or two comma-separated, single-line base64 DER RSA signing leaf certificates (at least 2048 bits, at most 8192 characters each). For example, encode an independently verified DER file with `openssl base64 -A -in signing.cer`. Overlap verified old and new leaves during rotation. Monitor Apple rotation, expiry and revocation externally and remove revoked pins immediately. New or expired keys fail closed. There is no runtime certificate download or automatic trust update.
4. This non-Arcade app requires a persistent teamPlayerID. The server verifies the GameKit signature with Node crypto on Node and Workers, binding that ID to the configured bundle ID, big-endian UInt64 millisecond timestamp and salt. Proofs expire in two minutes with ten seconds of future clock tolerance. A unique digest prevents reuse across unlink, contention and deletion. GameKit does not sign a custom challenge. Keep the proof private and send it only over HTTPS.

## Optional achievement sync

Connecting alone shares no achievements. On a native build with a catalog, choose **Sync achievements** under **Account & privacy** to send earned ribbons to the connected service. Open Rewards first to settle pending events. A sync only reads committed progress. It never grants coins, XP or a second in-game reward. Platform achievements remain with the platform after disconnect or account deletion.

For each platform configure standard, non-incremental achievements and pass `FIMB_ACHIEVEMENTS` as a JSON object mapping a subset of these keys to unique platform achievement identifiers. Use the identifier from Game Center or the generated Play Games ID, never its localized title. The build script selects the platform. Omit the map for link-only builds.

| Key | Milestone | Platform points |
| --- | --- | ---: |
| debut | Answer a blank | 5 |
| host | Crown a winner | 5 |
| edition | Enter Daily Blank | 5 |
| winner | Win a round | 10 |
| favorite | Receive reactions in three rounds | 15 |
| daily | Enter seven Daily Blanks | 20 |
| judge | Crown ten winners | 20 |
| unhinged | Answer 25 blanks | 25 |
| legend | Win ten rounds | 30 |

`POST /v1/game-services/achievements` takes the same fresh proof as linking. It rechecks the signed-in session, owner, provider and subject after verification. One indexed join reads the linked player's totals. The private response includes only the verified platform player ID, provider and earned ribbon keys. Never log or cache either body. Check that the OS player still matches before reporting. A later edition or a retry submits the same completed achievement. No automatic sync, background task, extra storage or persistent provider token is required.

Test a new account, existing awards, repeat sync, offline retry, a switched platform account, unlink during verification and account deletion. Check that each platform reports a single completion, even after a partial failure. At 500 taps per day allow 500 API calls, up to 3,500 SQL statements, 1,000 Google verification requests and at most nine platform unlocks per tap. Keep the private build and provider dashboard drafts separate from publication.

## Verification and operation

- Set `EXPO_PUBLIC_API_URL` to the private HTTPS API, then run a clean Expo prebuild for the selected platform in the game workspace. Inspect the final merged Android manifest for the Games app ID, suppression flag and absence of PlayGamesInitProvider. On iOS inspect the signed entitlement and matching profile. Remove the opt-ins and clean-prebuild again to omit both modules. Never publish as a verification step.
- With synthetic testers, check guest and practice exclusion, no prompt on launch or opening settings, cancellation, incorrect credentials, interrupted requests, disconnect with a different OS account, reconnect, contention across game profiles, final sign-in removal and account erasure. Verify on narrow devices with enlarged text. Check that ordinary sign-in, sessions, wallet and games are unchanged. Only an explicit sync sends achievement progress. Keep scores, friends and private game content out of platform reports.
- GET /v1/game-services is one authenticated query on opening settings in an enabled native build. POST /v1/game-services/link and /unlink each use a fresh proof, six database statements for Google or seven for Game Center including BEGIN and COMMIT. Keep the 2048-byte request limit, no-store responses, rate limits and redaction at ingress. Both services disabled return 404. Missing sessions return 401 when configured. No scheduled work, extra pool or idle requests. At 500 players opening settings daily and changing one link each, allow 1,000 requests and at most 4,000 SQL statements per day plus up to 1,000 outbound Google requests. No new hosted service. Validate provider quotas, CPU and privacy disclosures before enabling.
- Store only provider-scoped application and player digests in up to two connection rows per player. Expired signature digests have no player reference and are pruned in batches of up to 32 on later valid Game Center writes. They can remain at idle. Keep the application identity stable. If credentials or trust need review, remove server settings to pause verification, retain existing links and restore the same application after validation.
