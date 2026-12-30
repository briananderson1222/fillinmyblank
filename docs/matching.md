# Matching rollout and operations

Matching starts disabled. This change creates no invitations or service bindings. PostgreSQL is required. Node and Workers read the same two **server-only** settings. Keep them identical on every instance and outside the public repository. Remove both settings for a hard stop. The route then returns 404 and the next authenticated home read hides the entry. Deletion continues to work.

| MATCHING_PLAYERS | MATCHING_QUEUE | Access |
| --- | --- | --- |
| unset | unset | Disabled |
| `owner:<one stable profile UUID>` | `owner` | Private bot table for that non-practice profile only |
| `guests` | `bots` | Internal test with a separate private bot table per non-practice guest |
| `consenting` | `enabled` | Explicit human opt-in, private parties and independent bot tables |
| `consenting` | `paused` | Complete open deals, report, block or leave. No human admissions, new posts or backfill. Private bot tables stay available |
| Plain comma-separated list of 1–32 tester UUIDs | `available`, `paused`, `closed` or omitted | Original gated pilot on migration 020. Closed or omitted still allows its private parties |

Malformed settings and unsupported pairs fail closed. Only the two consenting settings expose the new human experience. **Do not enable human matching without release approval**, staffed review, production identity and abuse controls, per-origin request limits, backup and deletion rehearsal, cost checks and device QA. An authenticated guest can create a new identity. Per-profile quotas alone cannot stop mass signup. Only deploy the guest bot setting on an internal instance if access must be private.

## Upgrade and grants

1. Stop old writers. Verify an encrypted backup on an isolated restore. Run the existing migration runner through [130_matching.sql](../apps/api/migrations/130_matching.sql) as schema owner. It seeds 768 empty slots, adds a private block reference to friendships and extends report and review constraints. It creates no profiles or sessions.
2. Keep [baseline grants](social-pilot.md#runtime-permissions), [safety grants](safety.md#grants) and [deletion grants](privacy.md#database-rollout-and-checks). Apply the following additional grants using the actual role and schema. The API requires queue and party access even with matching off for profile deletion. No new sequences or security-definer functions are required.

```sql
GRANT SELECT, UPDATE ON matching_queue TO app_runtime;
GRANT SELECT, INSERT, UPDATE, DELETE ON matching_parties TO app_runtime;
GRANT SELECT, INSERT, UPDATE ON matching_bots, matching_limits TO app_runtime;
GRANT SELECT ON matching_exclusions TO app_runtime;
GRANT INSERT ON matching_exclusions TO safety_reviewer;
```

3. Table-level grants on friendships already cover its new columns. For column-level grants add SELECT, INSERT and UPDATE on anonymous_block and block_ref. Keep SELECT and UPDATE on matching_pilot for the legacy pilot and deletion. Indexed matching consults its old block list without locking or updating that snapshot. Old tickets, parties, consent and reports stay in the old pilot. Finish or expire those games and review old reports before moving testers. Players must opt in afresh.
4. Use synthetic profiles to verify access, recovery, bot resume and deletion with the restricted role. Check an excluded profile, shared groups, pending offers and a competing verdict before human rollout. Always deploy compatible clients and writers together. If needed, disable admission and roll forward. An old writer can expose anonymous blocks and skip cleanup of new rooms.

## App and API

Home advertises `pilot.matching` only for eligible profiles. Open **Bots** or **Quick play**, choose 2–7 bots and tap **Play**. The picker starts at four. Tap **You** to judge or a bot’s name to answer its blank. The bots use the same deck and have distinct tastes. Pip likes odd characters, Dot food, Kit space, Ace sports, Bea school, Max fairy tales and Lou show business. Each completed answer or verdict earns one point toward the next level, with two bonus points per win. Every ten points earn a level. Bot-only deployments hide human controls and reject human matchmaking commands.

**Resume bot table** keeps the same players, hands and scores. A confirmed rematch keeps the table size and resets the deal and table scores. End the table to choose a different size. Career wins and levels survive both actions. Practice uses an independent session and score.

The app sends an integer `botCount` in a practice session request to `POST /v1/sessions` with `practice: true` or in a `startBots` command to `POST /v1/matching`. Older builds omit the count and receive two bots on a new table. A repeated start resumes the existing table even when the requested count differs. Rematches take the previous circle ID and reject a count override. Counts never affect human quick play or party capacity. Existing snapshots require no migration.

Use a bearer on GET or POST `/v1/matching`. Responses are private and uncached. The [contract](../packages/contracts/src/matching/index.ts) defines strict commands. Use nextCursor for more games, keep party codes in the POST body and reuse the move response. On conflict refresh before trying again. No retries, poller, cron, external model or persistent client cache are needed.

- Quick play requires explicit consent for seven days. Computer fill is off initially. Joining again preserves expiry and consent. Leave to cancel and change either. Bot fill can share a deal with another human only if both opted in. No deal with any bot writes human activity, rewards or standings. Private tables always allow immediate play.
- Each quick ticket owns one judging seat. The oldest waiting blank gets the largest compatible group of 2–4 human respondents available right now. Within groups of the same size, prefer fewer open hands and then less recently assigned players. Check blocks in both directions between every participant. The legacy pilot still deals to two respondents. If fewer than two humans are compatible, wait or use the existing consent rules to fill a two-answer round with bots.
- A quick player can hold three hands plus seven in a party. A pass, expiry or exit never substitutes a new player into a dealt hand. Only an all-human verdict can offer a rematch. It needs every original respondent’s ticket to remain active, compatible and below the hand limit. Selecting a rematch reserves nobody. Posting rechecks the whole group and returns a conflict if it changed. Leaving and joining again creates a different ticket.
- Waiting posts expire after 24 hours. Once dealt, a full set of responses opens the ballot immediately if at least two answered. With responses still outstanding, two replies open it after 24 hours or as soon as the second arrives after that. The judge can also open an anonymous ballot as soon as three replies arrive. Opening a ballot closes any unanswered hands. A deal with fewer than two answers expires after 48 hours. A ballot expires 48 hours after opening. Expiry of any participant’s seven-day ticket can end a deal sooner. On the next successful queue operation, an expired deal frees its hands and gives the active judge a fresh blank without awarding a win. A new seat invalidates old moves.
- A private party lasts 24 hours and admits up to eight humans across queue buckets. Only its host sees the code. Late arrivals wait for new blanks. Host departure closes the party. Players can judge while answering elsewhere.
- Anonymous ballots contain card text and opaque answer IDs only. The separate roster uses room aliases and opaque member references. A block ends shared rounds and uses the same relationship, membership removal and invite revocation as a social block. A private block stays out of Friends. Unblock by private reference in Matches. An opposite block survives. Reports never imply a block.
- Each profile has hourly limits of 12 party code attempts, 24 admissions or bot starts/rematches, 240 moves or quick rematches and ten shared reports. Failed validly shaped attempts count. Blocking, leaving and unblocking remain available. Reports enter safety_reports with kind `match`, NULL social circle, category and opaque room UUID as evidence. Never apply name or group remedies to an alias. A reviewer may exclude the subject in matching_exclusions with decision `exclude-match`. This denies access in consenting mode and drops ineligible seats on the next successful room operation. Review and prune as in [safety](safety.md).
- Profile deletion locks the affected bucket and party, cancels dependent hands, closes hosted parties and erases references even with rollout disabled. Bot careers, limits, exclusions, friendships and reports cascade. Completed synthetic aliases may remain. Treat the server snapshots, reports and codes as private.

## Bounds and verification

A queue operation locks one indexed bucket of 24 slots, in slot order. Allocation uses the first vacancy or, at capacity, an expired ticket. There are 32 independent buckets. Matchmaking stays within the assigned bucket. Sparse buckets may wait even with players elsewhere. If contenders race for the last vacancy, refresh and opt in again. Parties use separate indexed membership and code lookups. Only changed snapshots are written. Expiry is checked under lock on access. Creating a party also prunes up to eight expired parties. Inactive rows can remain until touched or pruned. Ended bot tables keep only two counters. There is at most one career, three match counters and one active party membership per profile.

Disposable PostgreSQL 17 with 744 occupied slots used the unique player index and queue primary key for 24 locked rows. With 3,500 synthetic parties, EXPLAIN ANALYZE with buffers used a bitmap union of the membership GIN and unique code indexes. The integration tests hold one full bucket locked while playing in another. No live write plans are needed.

Including authentication, BEGIN and COMMIT, a bot-only read uses one statement and a typical bot move seven. An indexed human refresh uses nine before cleanup, a post eleven and an answer or verdict twelve including the outbox. Safety, expiry, party edits and additional pages add work. For 32 profiles each making ten reads and ten human moves daily, estimate 640 requests and 6,720 SQL statements before extra operations and reward processing. At 500 profiles this alone exceeds 100,000 statements per day. Capacity is a storage bound, not a traffic target. Keep the pilot below $5 per month, share the existing bounded pool and verify hosted CPU, storage, idle suspend and combined query volume before expansion.
