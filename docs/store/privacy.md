# Privacy and account review

Draft for the Expo client and PostgreSQL pilot in this checkout. The listing describes the shared game and practice features. Disclosure must also cover enabled pilot features, SDKs and service providers. This document is a review aid. Validate the [pilot policy](../../apps/game/public/privacy.html) and deletion process on the public service before submission.

## Player-facing draft

**What the game saves.** When you play with friends, the game creates a guest profile with a player ID and your nickname. Pick a nickname and group names that reveal nothing personal. You can use the same profile in more than one group. Practice creates a separate online game with a generated identity, even if you skip the nickname.

**Who sees your moves.** Other group members can see your game name, your score and the prompts you post. Judges see shuffled answers without the players’ names. The game keeps track of who sent each card to run the round and award stars. A winning line can show the winner’s game name. Share invitations only with people you want to join. Owners can replace or revoke the group code. Under **Friends & requests**, you can pause new requests and block a player. Blocking ends shared play on the current service. You leave shared groups unless you own them, in which case the other player is removed. Report a name or group title before blocking if you want a reviewer to see it.

**Why we save activity.** The service uses memberships, friend requests, blocks, cards and results to run games and control access. The pilot also stores reactions, favorites, challenge entries, rewards, cosmetic selections and activity settings. It records events such as visits, answers and missed turns to measure how often people return and finish games. Turning off reminders leaves these records in place.

**Optional sign-in.** A guest can [link Apple or Google](../identity.md). A provider-scoped account digest is linked to the player for account management and app functionality. Treat it as a User ID on both stores. The app does not request name, email or contact scopes. Review provider policies and any incidental claims processed in memory before submission. Sign-out and replacement revoke the prior session. Disconnect and deletion require verification with the connected provider and revoke access. Guest recovery codes work only while unlinked.

**Keeping access as a guest.** The app stores a session token on your device. Use **Profile & invites → Create recovery code** before switching devices. Keep the code private. Anyone with it can take over the profile. Creating a new code replaces the previous one. Using it signs out the previous session and uses up the code.

**Leaving and deletion.** In **Profile & invites**, choose **Leave group** and confirm to remove your seat and group score. Cards already sent can stay on a ballot and a winning nickname can remain in the result. Changing your profile name affects future groups. Leaving every group still keeps your guest profile. Use **Delete account** in **Profile & invites** and type **DELETE** to confirm permanent deletion. You can also open the web deletion screen at `/?delete=1` on the game host with a session or one-time recovery code. **Exit practice & delete game** erases the separate practice session and its game. Uninstalling alone leaves server records in place. See the pilot policy for retained shared results, transaction records and recovery copies.

## Store questionnaire worksheet

Treat the server records below as collected and linked to a player ID. A random identifier and a nameless ballot still allow the service to connect events to a player. Check the final answers against [Apple’s App Privacy definitions](https://developer.apple.com/app-store/app-privacy-details/) and [Google Play’s Data safety definitions](https://support.google.com/googleplay/android-developer/answer/10787469).

| Data and purpose | Apple candidates | Play candidates |
| --- | --- | --- |
| Stable guest and practice IDs, nickname, session and recovery data for authentication and access | User ID, app functionality | User IDs and Name (nickname), account management and app functionality |
| Group memberships, requests, friends and blocks for private play and access control | Contacts (social graph), app functionality | Contacts (social graph), app functionality |
| Group titles supplied by players | Other User Content | Other user-generated content |
| Hands, moves, results, reactions, favorites, Daily entries and voting status, rankings, earned coins and cosmetics for game state | Gameplay Content | Other actions (gameplay) |
| Visit and turn events with player, time and sometimes group, used for rewards, activity and pilot measurements | Product Interaction, app functionality and analytics | App interactions and Other actions, app functionality and analytics |
| Optional launch and failure categories with build number and platform, without a player ID | Crash Data, Other Diagnostic Data, Product Interaction for launches | Crash logs, Diagnostics, App interactions |
| Name and title reports with category and relevant user text | Other User Content, app functionality | Other user-generated content, abuse prevention |
| Saved time zone, quiet hours, mute and reminder preferences | Review Other Data Types | Review Other personal info or Other actions for saved settings |

- Apply app functionality to game content and settings. Include analytics for the identifiers and event types used to measure participation. A nickname functions as a screen name. Revisit Apple Name if real names are requested. The social graph comes from in-game relationships. The client does not import the phone address book.
- Play requires a server identity and game actions even in practice. A player can skip entering a nickname by practicing. Friend play needs a nickname and group membership. Friend requests, custom group names, saved activity settings and Daily entries are elective. The pilot records eligible home visits automatically. Evaluate required versus optional across all distributed versions and regions. Persistent saves are outside ephemeral processing.
- No advertising, cross-app tracking, live checkout, external push delivery or public matchmaking appears in this configuration. The shop spends earned coins. Only specifically admitted testers can access matching. If enabled, include party membership, safety reports and blocks in the review. In-app preferences do not demonstrate notification delivery.
- No third-party tracking use is apparent in the game code. Confirm actual recipients and permitted uses before answering either tracking or sharing questions. Check provider processing, expected player-to-player disclosures, network logs, diagnostics, device identifiers, IP handling, crash reporting, backups and encryption in transit against the distributed binaries and deployment.

Check [optional diagnostics](../diagnostics.md) against the shipped build and network configuration. The in-game switch is independent of platform crash sharing. Do not claim all gameplay analytics are optional. If push is enabled later, review device tokens, the delivery service and revocation. Before any purchase test or launch, review financial and purchase history disclosures against each provider.

## Retention evidence

- Native sessions use [SecureStore](../../apps/game/src/client.ts). The service stores token and recovery digests. [Group invitations](../social-api.md) expire after seven days and can be revoked. Invite expiry says nothing about profile or session lifetime.
- The [group store](../../apps/api/src/postgres.ts) deletes the circle and its highlights when the last member leaves. The [highlight history](../../apps/api/migrations/030_highlights.sql) holds up to eight verdicts per group. Neither limit covers other player records.
- [Daily](../../apps/api/src/daily/store.ts) prunes rounds outside a three-day window when creating a new round. [Activity cleanup](../../apps/api/src/activity/metrics.ts) can remove up to 500 events older than 28 days per invocation. These mechanisms do not guarantee deletion on a specific date.
- [Practice exit and profile deletion](../../apps/game/src/home/use-session.ts) request server erasure before clearing credentials. [Database cleanup](../../apps/api/src/social/delete.ts) revokes sessions and removes player records in one transaction. Restricted backups can predate deletion. Reconcile deletions before any restore. No automatic profile expiry or fixed backup retention period is promised.

## Before public submission

1. Treat the recoverable guest profile as an account. [Apple explicitly includes automatically generated guests](https://developer.apple.com/help/app-review/guideline-reference/5-1-1-account-deletion). Test both the profile and practice deletion controls on signed devices. [Google Play also requires a working web request path for in-scope apps](https://support.google.com/googleplay/android-developer/answer/13327111). Identify the app on that page and permit requests after uninstall. Confirm that the public deletion URL works with a saved recovery code and that the published help channel handles lost access.
2. Verify ownership safely, including lost-device cases. Explain consequences, timing, exceptions and completion. Test revocation of credentials and invitations, cleanup of memberships, saved names, shared results, social links, pilot tables, metrics, provider copies and backup restoration. Define retention periods and legal exceptions before promising them.
3. Publish an accessible policy and support channel, link the policy in the app and both listings, and provide the deletion URL for Play. Supply the responsible publisher, contact, effective date, recipients, retention, rights and applicable audience details outside this draft. Verify that the public contact can answer privacy requests.
4. Review user-entered names and group titles for filtering, reporting, blocking and timely abuse response. Confirm both the older client and updated safety screens enforce server blocks. Verify the private moderation queue and review coverage. Verify audience and age ratings, privacy manifests and SDK disclosures, production session security and review access on the signed builds.
