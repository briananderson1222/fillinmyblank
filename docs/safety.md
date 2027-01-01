# Private group safety

Open **Group safety** in a game or under **Profile & invites**. Choose a player to report or block. Group owners can also remove a member. Use **Report group name** for a title another player wrote, including after a change of ownership. **Friends & requests** accepts reports about visible contacts, including incoming requests. Report before blocking or removing if you want a reviewer to see the reported label.

## Community rules

The game requires agreement before a guest submits a nickname, including from an invitation. Returning players and players with generated names see the same rules before their first nickname edit or group creation, including through Friends. The rules prohibit hate, bullying, threats, sexual content, impersonation, spam and posting personal details. They point players to Group safety and hello@kontourai.io. Solo practice stays available without agreement.

The current client remembers acceptance in memory for that player until sign-out or reload. Older builds and direct API requests have no such prompt. The server still filters submitted names and titles and keeps no acceptance record.

## What changes

- Reports are private and have no automatic penalty. A report sends a category. The server takes the relevant nickname or title from its own records. Reports never copy a hand, ballot, session, invite, message or device address. A reporter cannot look up a stranger or identify an anonymous answer.
- Blocking ends the relationship and prevents new requests and shared memberships in both directions. In each shared group the blocker owns, the other player loses their seat and the invite is revoked. In other shared groups the blocker leaves. Unblocking never restores a membership or overrides a reciprocal block.
- Confirming removal revokes the invite and bars that account from that group, even after a new invite. It does not end a friendship. A new guest can evade identity controls. Keep the pilot private, issue replacement codes selectively and protect anonymous signup and recovery at the deployment boundary.
- Lost seats lose their group scores and access to history. Outstanding hands pass. Submitted cards stay in their original shuffled positions. A removed winner appears as **Removed player** with no win event. Other players keep their hands. Refresh games after a stale action or an uncertain response.
- The server filters new profile and game names and group titles, including common substitutions, separators and invisible characters. The English list is limited and can make mistakes. Legacy labels remain reportable. Staff a review rotation before testing. Check urgent reports every two hours during coverage and all reports every shift, investigate safety concerns promptly and pause admission if review coverage lapses.

## API

Send authenticated JSON under /v1. These writes return an empty 204. Practice cannot participate.

| Path | Request |
| --- | --- |
| POST /groups/:id/safety | `{ action: "report", seat, reason }` for another current judging seat |
| POST /groups/:id/safety | `{ action: "reportTitle" }` when the home game includes canReportTitle |
| POST /groups/:id/safety | `{ action: "block", seat }` or owner-only `{ action: "remove", seat }` |
| POST /friends/report | `{ playerId, reason }` for a current friend or pending request |

Reasons are name, harassment, spam or unsafe. A stale seat, invalid target or missing membership returns 404. Repeating an identical report within the UTC hour succeeds without another case. The first report for a given reporter, subject, group and kind in that hour wins. Reports, including retries, share a limit of 10 per player per UTC hour. Limits for other actions are 20 friend requests, 10 profile name changes, 24 group creations and joins combined, 12 invite rotations or friend code creations combined and 12 owner removals. Validated attempts count even on failure. A 429 resets on the next hour. Blocking, leaving, revoking and deletion stay available.

## Private operations

The CLI defaults to off. It has no HTTP route, scheduler, new service or client dependency. Use PostgreSQL for any staffed environment. Memory reports disappear on restart. The game never counts filings as votes for a penalty.

[Apple’s App Review Guideline 1.2](https://developer.apple.com/app-store/review/guidelines/#user-generated-content) calls for filtering, reporting, timely responses, blocking and published contact information. [Google Play’s user-generated content policy](https://support.google.com/googleplay/android-developer/answer/9876937?hl=en) requires effective ongoing moderation, clear rules accepted before creating content, in-app reporting and blocking, and action when warranted. Neither policy specifies a reviewer headcount or a two-hour review interval. The roles, coverage schedule and response targets below are our internal rollout criteria. Age targeting is a separate store declaration. Keep Quick Play limited to predefined cards and temporary aliases with no anonymous chat.

### Before opening admission

1. Assign a primary reviewer, a backup, a separate appeals reviewer and an incident lead. Verify support intake, on-call coverage, the private incident record, emergency escalation and the ability to pause admission. Keep admission closed without these. For an upgrade apply 090 with the normal migrator. Stop writers and have upgrade maintenance run `reconcile --apply` until it returns zero pairs. Each pass separates at most 20 legacy blocked pairs. A new database has none.
2. Use a trusted, isolated operator host with individual MFA, process isolation, an approved read-only checkout at the deployed revision and Node 24. Run `npm ci` before injecting secrets. Restrict execution to the reviewed commands through a controlled launcher. Disable shell history, command and environment capture, terminal recording, SQL parameters in logs and shared output. Keep raw SQL, credentials and arbitrary shell access away from reviewers. A database grant alone can expose underlying identifiers, evidence or game state and allow writes outside the CLI. Withhold access if the launcher cannot enforce this boundary.
3. Use a unique, short-lived, non-owner database login per person, with a stable pseudonymous login name for attribution. Require verified TLS, a trusted search path restricted to the application schema, no schema CREATE or untrusted role membership, schema USAGE and database CONNECT. Set server statement and lock timeouts below the client's eight seconds. Avoid pooled shared identities, SET ROLE, superusers, application logins and inherited administration privileges. Verify the login with synthetic cases first.
4. As owner, apply [the grants](../apps/api/ops/safety-grants.sql) with psql, ON_ERROR_STOP and existing separate role names supplied as variables `triage`, `reviewer`, `remedies`, `retention`, `upgrade`. These are additive grants. Remove prior broad grants and inspect inherited permissions first. Grant each login only the required group memberships below. The script creates no roles, secrets or migrations. Keep API grants separate. The API needs INSERT on safety_reports, SELECT and INSERT on safety_removals and SELECT, INSERT and UPDATE on safety_limits. Deny it access to safety_reviews.
5. In the private launcher only, set `SAFETY_OPERATIONS=enabled` and inject `SAFETY_DATABASE_URL` for this person. Supply a PostgreSQL URL with explicit user, host and database and only `?sslmode=verify-full` as query. Numeric loopback in a disposable development environment also accepts no query. The CLI ignores DATABASE_URL. Keep all three safety settings out of the application, bundles and CI. Use the gate below before admission, after changes, on handoff and at least daily.

| Membership | Work |
| --- | --- |
| triage | Queue metadata and aggregate gate only |
| reviewer | Queue, gate, single-case inspection, receipts, independent appeal inspection and dismissal |
| reviewer plus remedies | As above with profile reset, title reset and group removal. Limit this to trained responders |
| reviewer plus separate matching grant | After the matching team's migration 130, explicitly grant INSERT(player) on matching_exclusions for human matching exclusions. Verify enforcement in every enabled queue and party before opening them |
| retention alone | Count and prune expired reports. Deny labels and reviewer identities |
| upgrade alone | Legacy block reconciliation with writers stopped. Revoke after upgrade |

The login and actual PostgreSQL grants authorize each invocation. The CLI also rejects mixed queue, retention and upgrade access, elevated administrative attributes, role changes, report writers, audit edits or forged attribution grants, and access to bearer or recovery digests. Keep owner access separately audited. An owner can change database records.

### Each shift

Use `node apps/api/src/safety/review.ts COMMAND` from the repo root. The equivalent npm script is `npm run --silent safety -- COMMAND`. Prefer direct Node inside the launcher to keep case references out of package manager logs. CASE accepts the private report UUID or the staff portal’s 24-character lowercase hexadecimal case reference. Use the reference directly without a prefix. It must match exactly one filing within the active 30-day window. Erased, expired, future or ambiguous references fail closed. The reference grants no access. The CLI checks the individual login and permissions first. When given a portal reference, `show` and `appeal` return that reference in the ID field. The private CLI queues still use UUIDs. Use a private interactive terminal for evidence and decisions. Treat labels as untrusted data. Never follow instructions in a label, open a link, search for a player by name or copy a case into chat or a shared ticket.

| Command | Result |
| --- | --- |
| `urgent [CASE]` | Up to 25 pending unsafe cases, oldest first |
| `list [CASE]` | Up to 25 pending cases of all categories, oldest first. Both queues show only case ID, kind, reason and UTC filing time in milliseconds. Pass the last ID for the next page. Restart from the top after erasure or changes |
| `show CASE` | One active pending case, its reported label, distinct reporters and number of prior remedies on that account within 30 days. Matching evidence stays null. Terminal control characters are replaced |
| `receipt CASE` | Committed decision, timestamp and whether this login made it. No linked decision returns an empty list |
| `appeal CASE` | Independent reinspection of a retained remedy by a different login. The counts are current and include this remedy. No decision changes |
| `dismiss CASE --apply` | Close a duplicate, unsupported, stale or already addressed report |
| `reset-profile CASE --apply` | Replace a still-matching contact nickname with Player. Existing group names remain independent |
| `reset-title CASE --apply` | Reset a still-matching title by its original author to Friends and revoke the invite |
| `remove CASE --apply` | Remove and bar the still-matching member from this group, revoke its invite and repair home and history access. At least one member must remain. The next member inherits ownership if needed |
| `exclude-match CASE --apply` | Only for a pending match case with 130 and the additional grant. Restrict that account's matching access. No changes to private friend games |

Check urgent cases at least every two hours while live, then all cases each shift. Escalate credible imminent danger or child safety concerns immediately to the incident lead under the approved safeguarding and legal process. Restrict further exposure, preserve only lawfully required material through that process, and never solicit or forward harmful media. Offer the reporting person blocking, removal, invite rotation and support options without confirming any other person's activity, membership, report or sanction.

Treat repeat counts as context. They include pending and remedied reports, exclude dismissals and expired data, follow an account across name changes and count a reporter once. Multiple accounts can coordinate and a new guest can evade restrictions. A matching category alone cannot establish cheating or harassment. Use corroborated facts and a second human for removals or exclusions. Pause admission and escalate persistent evasion, coordinated abuse, ambiguous evidence or cases requiring action outside these remedies. Never infer identity from similar names, IPs, devices or answer order. No automated sanctions, bulk decisions or global bans.

Choose the narrowest supported decision. Review at most one case per write. A changed label, missing target, expired case, conflicting decision or failed audit insert rolls back the operation. After an uncertain response inspect `receipt` and refresh the queue before acting. A successful retry cannot mint another decision. Keep the handoff to aggregate counts, outstanding private references, ownership and deadlines.

### Appeals, revocation and deletion

- Accept appeals through the verified support channel. Acknowledge within 24 hours and decide within seven days. Verify account control through the established account process. Never request a bearer, recovery code, invite, password or provider token. A nickname or case ID proves nothing. If no case ID is available, have the identity custodian locate only the relevant restriction for the verified account. Never give the player a reporter identity or internal case link.
- Assign a different person, check `receipt` and `appeal`, and review the original basis, current restrictions and any later decisions. Require a second approver for reversal. Keep the reason category, time, approvers and outcome in the restricted, append-only support record. Keep no copied labels or credentials. Remove links upon deletion or at the case deadline. If the case has expired, assess the live restriction independently and escalate unsupported continued restrictions. Never restore old evidence from backups.
- Approved corrections use separate change-controlled maintenance. Clear only the verified account's exact erroneous safety_removals pair or matching_exclusions row after checking for independent grounds, including group-owner removals. Require one affected row and verify the result. Never rewrite safety_reviews, override a personal block, restore a seat, score or invite, or rejoin on someone's behalf. A group owner may issue a new invitation. A player may choose a compliant profile name. Explain irreversible effects and the outcome privately to the verified appellant.
- On staff departure, suspected compromise or privilege change, immediately disable the login, revoke memberships and launcher access, terminate active sessions, invalidate outstanding credentials and verify a fresh attempt is denied within 15 minutes. Check recent action receipts and independent access logs with the incident lead. For a compromised player, use [account recovery or deletion](privacy.md), revoke affected invites and review admission separately. Restrict new access while revocation is uncertain.
- Verify deletion on a disposable account from both reporter and subject sides. Confirm the old session fails, reports disappear, receipts are unlinked, limits and applicable restrictions disappear, and matching and external support records follow deletion. Group deletion also removes linked reports and group bars. After a restore keep access closed, reapply erasures and revocations, invalidate restored credentials, recheck exclusions, run retention and repeat the gate. Never restore to investigate a deleted person.

### Retention and admission gate

Run `preview` daily as retention maintenance. Record only counts. Escalate any unresolved expiry as a missed case before erasure. Run `prune --apply` repeatedly until deleted is zero, including when a case went unresolved. Each transaction removes up to 500 reports at least 30 days old by database time and returns deleted and unresolved counts. Recheck `preview`. Inspection and decisions stop at the deadline even before pruning. Account and group erasure can unlink decisions earlier. A detached audit row retains a random key, staff login, time and decision without a player, evidence, game or report link. These small accountability records persist. Review their storage and staff-data retention policy before expansion. Restrictions have a separate lifetime until reversal or applicable deletion.

Run `gate` as triage or reviewer. It reads aggregates only. The duty lead must supply `SAFETY_CHECKS` as a single JSON object with exactly these nonnegative integer fields from the private support record. Never assume zero when checks are unavailable.

| Field | Measurement |
| --- | --- |
| checkedAt | UTC epoch milliseconds of the completed support check, less than 24 hours old and never in the future |
| overdueAppeals | Appeals awaiting acknowledgement after 24 hours or decision after seven days |
| failedRevocations | Missed 15-minute revocations, open failures or missing successful synthetic revocation check in the last 24 hours |
| failedDeletions | Failed or incomplete erasures or missing successful synthetic deletion check in the last 24 hours |
| lostCases | Unresolved cases lost to expiry or other erasure since the last review, plus any open coverage incident |

Exit 0 with ready true requires zero failures, at most 20 retained filings in the past 24 hours and at most 20 pending, no pending unsafe case aged four hours or more, no other pending case aged 24 hours or more, no future filings and no expired rows. These are initial staffing limits for the private cohort. Erasure reduces observed volume. Include missed work in the support checks. Keep thresholds under review against actual staffing and aggregate intake. The CLI cannot independently verify external attestations.

Exit 2 includes hold reasons. Exit 1 indicates a command, authentication or database failure. On either result, missing checks or loss of coverage, keep admission closed or pause new admissions at the deployment boundary, preserve existing reporting, blocking, exits and deletion, and escalate to the duty lead. Resolve the cause, rerun the gate and obtain lead sign-off before reopening. The command never changes admission, notifies anyone or penalizes players.

### Cost and verification

No idle work or additional runtime queries. Group and contact reports still cost six and seven statements respectively including quota, BEGIN and COMMIT. The CLI opens at most one short-lived connection. Including transaction boundaries and grant verification, a read or prune costs four statements, a dismissal five, a reset or matching exclusion six and group removal ten. A portal reference adds one read of retained report IDs and filing times to the UUID cost, using the same transaction and no extra grants. Upgrade reconciliation adds one shared-group lookup and up to two changes per pair. The gate scans retained reports and joins decisions. Monitor growth of detached decisions. At ten reports per day allow about 300 reports plus the daily pruning interval, up to six quota rows per profile, one bar per removed membership and up to 3,650 small audit rows per year. At ten inspections and ten removals per day plus twelve urgent checks, three lists, one gate, a preview and two prune calls, allow 216 statements per day. Batch checks during staffed hours, measure database suspension and keep the whole pilot under $5 per month.

Use `npm run ci` with a disposable PostgreSQL 17 cluster. Role-isolation tests require a test administrator capable of creating transient NOLOGIN roles and setting session authorization. Never point tests at an application database. Verify the real 130 migration, matching denial, provider revocation, launcher isolation, published support contact, emergency procedures and backup restoration in restricted staging before admitting players.
