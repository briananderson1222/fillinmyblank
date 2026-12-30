# Private group safety

Open **Group safety** in a game or under **Profile & invites**. Choose a player to report or block. Group owners can also remove a member. Use **Report group title** for a title another player wrote, including after a change of ownership. **Friends & requests** accepts reports about visible contacts, including incoming requests. Report before blocking or removing if you want a reviewer to see the reported label.

## What changes

- Reports are private and have no automatic penalty. A report sends a category. The server takes the relevant nickname or title from its own records. Reports never copy a hand, ballot, session, invite, message or device address. A reporter cannot look up a stranger or identify an anonymous answer.
- Blocking ends the relationship and prevents new requests and shared memberships in both directions. In each shared group the blocker owns, the other player loses their seat and the invite is revoked. In other shared groups the blocker leaves. Unblocking never restores a membership or overrides a reciprocal block.
- Confirming removal revokes the invite and bars that account from that group, even after a new invite. It does not end a friendship. A new guest can evade identity controls. Keep the pilot private, issue replacement codes selectively and protect anonymous signup and recovery at the deployment boundary.
- Lost seats lose their group scores and access to history. Outstanding hands pass. Submitted cards stay in their original shuffled positions. A removed winner appears as **Removed player** with no win event. Other players keep their hands. Refresh games after a stale action or an uncertain response.
- The server filters new profile and game names and group titles, including common substitutions, separators and invisible characters. The English list is limited and can make mistakes. Legacy labels remain reportable. Staff a review rotation before testing. Check reports at least daily, investigate safety concerns promptly and pause admission if review coverage lapses.

## API

Send authenticated JSON under /v1. These writes return an empty 204. Practice cannot participate.

| Path | Request |
| --- | --- |
| POST /groups/:id/safety | `{ action: "report", seat, reason }` for another current judging seat |
| POST /groups/:id/safety | `{ action: "reportTitle" }` when the home game includes canReportTitle |
| POST /groups/:id/safety | `{ action: "block", seat }` or owner-only `{ action: "remove", seat }` |
| POST /friends/report | `{ playerId, reason }` for a current friend or pending request |

Reasons are name, harassment, spam or unsafe. A stale seat, invalid target or missing membership returns 404. Repeating an identical report within the UTC hour succeeds without another case. The first report for a given reporter, subject, group and kind in that hour wins. Reports, including retries, share a limit of 10 per player per UTC hour. Limits for other actions are 20 friend requests, 10 profile name changes, 24 group creations and joins combined, 12 invite rotations or friend code creations combined and 12 owner removals. Validated attempts count even on failure. A 429 resets on the next hour. Blocking, leaving, revoking and deletion stay available.

## Deployment and review

Apply migration 090 with the existing migrator. During an upgrade stop writers and run `node apps/api/src/safety/review.ts reconcile` under maintenance credentials until it returns zero pairs. Each call separates up to 20 pre-existing blocked pairs with shared memberships. A new database has none. Check with synthetic profiles before enabling traffic. Use PostgreSQL for a staffed pilot. The memory server keeps temporary reports only until restart.

Give each reviewer a distinct, restricted database login through DATABASE_URL outside the repository. Keep the terminal private and disable output collection. Run these commands from the repo root with Node 24. Substitute a pending case UUID for CASE. Choose one decision per report.

| Arguments after `node apps/api/src/safety/review.ts` | Effect |
| --- | --- |
| list | Oldest 25 pending IDs with kind, reason and filing time in epoch milliseconds |
| show CASE | Also shows the reported label, without player identifiers |
| dismiss CASE | Close a duplicate, unsupported or stale case |
| reset-profile CASE | Replace a still-matching contact profile label with Player. Existing group names remain independent |
| reset-title CASE | Reset a still-matching title to Friends and revoke its code |
| remove CASE | Remove a still-matching member, including a group owner when another member remains. The next member inherits ownership |
| prune | Maintenance only. Delete up to 500 reports older than 30 days, including unresolved ones. Run daily after review and repeat until zero |

Decisions commit with a unique audit record. If a decision fails, inspect the queue again. A competing review or deleted case rolls back changes. Each audit entry records the database login, decision, timestamp and case link. Deleting either profile or the group drops related reports. Pruning and deletion sever the audit link. Audit entries retain no game or player identifier. Per-account quota rows and group bans cascade on account deletion. Group bans also cascade on group deletion. Apply the same erasures after a backup restore. No scheduler runs in the app.

### Grants

Add to existing runtime permissions. Keep reviewer and retention credentials separate from the API. All roles need CONNECT and schema USAGE.

| Role | Grants |
| --- | --- |
| API | INSERT on safety_reports, SELECT and INSERT on safety_removals, SELECT INSERT UPDATE on safety_limits. No access to safety_reviews or new DELETE grants |
| Reviewer | SELECT on safety_reports, SELECT(report) and INSERT(report,decision) on safety_reviews, INSERT on safety_removals |
| Reviewer applying remedies | SELECT(id,name,practice) and UPDATE(name) on players, SELECT(id,title,mode,state,invite,expires) and UPDATE(state,title,invite,expires) on circles, SELECT and DELETE on memberships, SELECT(player,home) and UPDATE(home) on sessions, SELECT(circle_id,verdict) and UPDATE(verdict) on highlights, EXECUTE on highlight_leave(uuid,uuid) |
| Upgrade maintenance | Same circle, membership, session and highlight permissions as remedies, plus SELECT on friendships |
| Retention maintenance | SELECT(id,filed) and DELETE on safety_reports |

Safety uses existing connections, one short-lived CLI connection per invocation and no idle work. Each throttled route adds one statement. Group and contact reports cost six and seven statements respectively including quota, BEGIN and COMMIT. Blocks process shared memberships in one batch. Normal inbox, home and move costs are unchanged. At ten reports a day, expect at most 300 report rows before daily pruning, up to six quota rows per profile, one ban per removed membership and one small audit row per reviewed case. Track review volume, retained rows and storage during the pilot. The optional matching pilot remains separate and disabled by default.
