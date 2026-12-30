# Account deletion and pilot data audit

The Expo export includes a [static privacy policy](../apps/game/public/privacy.html) at `https://game.fillinmyblank.com/privacy.html`. Its deletion link opens `/?delete=1` on the same origin. The public site at `https://fillinmyblank.com/privacy/` also links directly to `https://game.fillinmyblank.com/?delete=1`. A signed-in player can also choose **Profile & invites → Account & privacy → Delete account**. In another tab or on another device, use a saved code or generate one from the active profile. Recovery replaces the bearer and consumes the code even if the player cancels deletion. Create a fresh code if keeping the account. Neither URLs nor logs should contain credentials. A nickname or a player ID cannot prove ownership.

The web policy link uses the current origin. Native builds use the configured API origin, with the planned web origin as the fallback. Serve or redirect the policy there. Verify the actual public links, support contact, hosting logs, retention rules, backup handling and store disclosures before publication. These files do not publish a site or configure a store listing.

## Connected profiles

[Apple, Google and email sign-in](identity.md) replaces guest recovery when a provider is connected. The legacy deletion route returns 403 while linked. Use the erase flow with the existing bearer, a fresh proof of the linked subject and explicit DELETE confirmation. Require Apple whenever linked and revoke that grant first. Otherwise use the current method and revoke its grant for Google. A failed exchange or revocation leaves the account intact. On successful erasure the player transaction removes all sign-ins, gaming links and linked attempts. Anonymous one-time attempts expire independently.

## Contract

Send the current bearer and JSON to `DELETE /v1/profile`. The only accepted field is `confirm`. Its value must be `DELETE` for a social profile or `DELETE PRACTICE` for a solo game. Practice has an independent session. **Exit practice & delete game** deletes only that practice game before returning to the saved social profile. If the service is unavailable, retry when connected.

Success returns 204 after commit. Malformed confirmations return 400, a scope mismatch returns 403 and an invalid bearer returns 401. A retry after success cannot delete another account. A lost response followed by a 401 means the old session is invalid. It cannot distinguish deletion from recovery elsewhere. Responses are private and uncached. No automatic retry or queued deletion runs on the device.

The database locks the player, affected circles in ID order and the current session. It rechecks the bearer under lock. If recovery commits first the old bearer fails. If deletion commits first recovery fails. Any error rolls back the transaction. Moves and highlight edits serialize on the affected circles. Matching reauthorizes under its own lock. Reward consumers lock the live player before projection, including when replaying a previously leased event.

## Data by location

| Location | Effect of successful deletion |
| --- | --- |
| Device | Clear that session from SecureStore, encrypted browser storage or guest sessionStorage, drop the in-memory feed and unmount private panels. Other clients lose access on their next authenticated request. Copies already seen, copied or captured by others cannot be recalled. |
| players, sessions, memberships, friendships | Remove the profile, bearer and recovery digests, memberships, both directions of requests, friendships and blocks involving the retired ID. Other pairs are unaffected. A new guest has a new ID. Identity-level blocks cannot identify a new guest. |
| circles | Remove the seat and stars, pass unplayed hands and strip dealt cards, IDs and names from departed entries, including former groups. Keep submitted deck cards and opaque ballot IDs in place to prevent revealing the author by comparison. A deleted winner earns nothing. Surviving players can complete existing hands below three members. New posts still need three. Revoke an outgoing owner’s invite, promote the next member and remove empty and solo games. Reset attributable custom titles to Friends. Legacy shared titles without creator metadata can persist. |
| Prior verdicts and highlights | Replace the winner’s label if deleted, including old name-only results without a remaining author. Remove the deleted player from audiences, replies, favorites and reactions. Remove highlights whose judge or winner disappeared. Other viewers’ spent reactions remain spent so another recipient cannot be rewarded. |
| matching_pilot | Remove tickets, hosted parties, room references, blocks and reports involving the player even when admission is disabled. Cancel deals that require them. Synthetic matching aliases may remain in completed results. Remove obsolete tester IDs from any separate operator-managed allowlist during maintenance. |
| daily_entries, daily_rounds | Remove the entry and voted flag. Preserve aggregated card counts, votes and appearances so existing ballots and scores stay consistent. |
| activity_preferences, activity_events, activity_outbox | Delete preferences, observations, feed events and dependent jobs including leases. Other players’ earned events remain. External delivery is disabled by default. |
| progression_receipts, progression_profiles, progression_weeks, progression_runs, progression_scores | Delete the player’s reward instructions, progress, streaks and scores in every scope. A stale worker cannot rebuild them. |
| safety_reports, safety_removals, safety_limits, safety_reviews | Delete reports by or about the player and remove their restrictions and limits. Reviewer decisions can remain without the case link. |
| push_devices, push_deliveries, billing_binding, billing_reference | Delete registrations, associated deliveries and sandbox lookup bindings through foreign keys. Separately review provider retention before activating integrations. |
| Optional feedback | Settings → Give feedback sends only platform, topic and score on explicit submission. Anonymous counts have no profile link and survive account deletion. |
| Optional diagnostics | The device-local switch applies across profiles. Reports omit account identifiers and expire with log rotation. See [diagnostics](diagnostics.md). |
| shop_wallet, shop_ledger, shop_receipt | Delete wallet and equipment. Keep immutable credits and purchases, transaction and refund records and their retired IDs for audit and duplicate prevention. Treat IDs and source keys as pseudonymous. They cannot restore a session. No live checkout is enabled. |

A lost practice token or a historic standalone row without a linked identity cannot be attributed safely to a social account. Review orphan retention separately. Restricted backups may contain earlier records. Before restoring service, reconcile deletions since the backup and prevent restored credentials and jobs from becoming active. The application does not erase offline copies or maintain a separate deletion journal.

## Database rollout and checks

Apply [080](../apps/api/migrations/080_player_deletion.sql) as the migration owner before enabling the new API. Use a maintenance window for the foreign keys and indexes. The four player foreign keys use `NOT VALID` to tolerate older standalone rows without a social identity. New writes are checked and deleting an existing player cascades. Audit historical orphans before validating constraints later. Never infer a link by nickname.

In addition to the prior pilot grants, the runtime needs DELETE on players, progression_receipts, progression_profiles, progression_weeks and progression_scores. Keep DELETE on progression_runs, UPDATE including title on circles, existing highlight access and SELECT and UPDATE on matching_pilot even if admission is disabled. Cascades need no new child-table grants. Preserve the shop ledger trigger and restricted receipt access.

Guest deletion uses one request and one connection with at most 13 statements including BEGIN and COMMIT. There is no new service, standing connection or scheduled work. To catch departed players, the social deletion path scans pilot circle and highlight snapshots. Locked rows and changes are batched. Revisit indexing and memory bounds before growing past the private pilot. Check the restricted role against an isolated upgrade and run `npm run ci` with a disposable TEST_DATABASE_URL. Exercise both confirmation scopes, recovery and failures, anonymity, reward retries and the exported web policy link.

## Feedback rollout

Apply 200_feedback.sql after 190 with the migration runner. Grant the API role SELECT, INSERT and UPDATE on feedback_totals only. Verify a rating with a disposable database before distributing clients. The PostgreSQL pilot serves the endpoint. The memory demo cannot confirm ratings. Remove the UI first to pause submissions and keep the table through any rollback. Review store disclosures and ingress logging before release.

One explicit tap makes one small anonymous POST and one atomic upsert. There is no automatic retry, background traffic or extra pool. The server limits accepted requests to 30 per minute per process. Treat counts as directional because repeats are possible. At most 3,480 combinations occupy 29 UTC slots per platform, topic and score. Reuse resets that slot, older untouched totals and backups can persist. There is no free text, player identifier or per-response timestamp in storage.
