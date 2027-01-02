# Progression integration

Open **Rewards & standings** on a persistent human profile. Goals combines the existing three-answer challenge, settled Daily Blank entry and the gift stamp from Shop. Claiming a gift stays in Shop. The private cup score uses this week’s settled counters, including when the viewer is outside the friends’ top 20. The 20-coin weekly reward for crowning three winners is independent of rank. No additional payouts, queries or identifiers are introduced. A first Daily entry unlocks Hot Off the Press without waiting on friends. Entry pays 100 XP and 2 Laugh Coins once per UTC day, separately from the three-answer daily challenge. The recap celebrates earned XP, level changes and new ribbons until dismissed. The player can wear or remove a ribbon privately. Shop pins and Laugh Coins remain separate. No purchase changes a score, reward or ballot.

## Upgrade and permissions

Apply migrations through `140_progression.sql` with `npm run db:migrate` as the schema owner before deploying the API, then update the client. Follow the [backup and restore procedure](../../../../docs/architecture.md#database-upgrades). Allow for a write lock while the partial index builds on progression_scores. The two nullable columns on progression_profiles need no backfill. Existing players see their earned collection and one cumulative recap on their first visit. There is no replay of grants. Legacy anonymous monthly totals can include prior Daily points until the month rolls over. The new friends board sums only nonempty scopes, excluding those points from its first read.

Existing [table-level runtime grants](../../../../docs/social-pilot.md#runtime-permissions) and [deletion grants](../../../../docs/privacy.md) suffice. A column-restricted installation additionally needs the following on the application schema, substituting the runtime role.

```sql
GRANT SELECT (featured, seen), UPDATE (featured, seen)
  ON progression_profiles TO app_runtime;
```

Friends standings read players (id, name, practice), friendships (low_id, high_id, status) and progression_scores (season, scope, player_id, score). The weekly cup also reads progression_weeks (player_id, week_start, days). The private profile reads activity_events (player, happened, event_key, mode, kind). The index needs no grant. Account deletion already removes both new fields with the profile. No extra environment variables, credentials, providers, jobs or pools are needed.

## API and privacy

- `GET /v1/rewards` processes up to eight committed events for the viewer before returning the private profile. Opening Shop also processes up to eight events for the viewer before reading the wallet. Refresh to catch up a backlog. Personal counts, streaks, ribbon progress and recaps reflect XP-eligible events under the daily caps. No card text or reaction choices are stored here.
- `POST /v1/rewards/display` accepts a wear command with the desired ribbon ID or null and the previously featured ID, or a dismiss command with the XP total shown. The API verifies ownership and compares the current state before writing. A retry of the same selection is safe. Refresh after a 409 or an unconfirmed write. The client cannot submit XP changes or unlocks.
- `GET /v1/rewards/rankings` returns the anonymous monthly top 20. The `/rankings/friends` variant includes the viewer and current accepted human friends with scores, ranked across groups. The `/rankings/:circleId` variant uses visible current members and circle-local scores. Ties share a rank and sort by stable ID. No IDs, titles, stats or reply timing are returned. Only verdicts, wins and post-verdict reactions earn board points. New Daily entries and answers grant private XP.
- `GET /v1/rewards/rankings/weekly` returns the top 20 among the viewer and current accepted human friends with a positive score. Monday at midnight UTC rotates the contest between wins, verdicts given and rounds with reactions received. Each qualifying round counts once, subject to daily XP caps. There is no additional payout.
- Stats shows the viewer’s own win rate for settled answers in friend games from their latest 100 activity entries. Pending answers, judging, other game modes and future events are excluded. No extra history is saved. Career totals use XP-eligible counts.
- Feed committed GameEvent facts to `rewards.consume` outside the turn transaction. Use stable event IDs per beneficiary and a unique round ID per blank or daily challenge. Mark automated activity at the source. Daily mode awards only daily_completed. Pass each CoinReward to the ledger with its original player, amount and idempotency key before acknowledging delivery. Retries return the same instructions.

## Defaults and cost

The engine owns XP, caps, level size and payouts in rewardRules. Each kind pays at most once per player and round. UTC days, Monday weeks and calendar months use the fact's timestamp. Answering, judging or entering Daily counts as a visit. A single absent day between visits preserves a streak without adding a day.

A profile or board read costs one projection statement beyond authorization, group membership and outbox processing. Goals reads the wallet separately after settlement. Ranks loads a board on demand. Dismiss takes one update and wear takes one read plus one conditional update. Fresh awards use five statements including BEGIN and COMMIT, exact replays four.

On a Rewards or Shop visit, the claim checks this player's UTC day counters and probes at most eight receipt keys. A first attempt for today without a receipt can skip its transaction if its kind was already capped at claim time. Counters can only increase while the account exists. Retries and existing receipts still go through the normal consumer so a missed wallet credit can replay. A full capped Rewards visit takes four statements including authentication, claim, settlement and profile.

No idle queries run. At 80 players with 20 rewarded facts, three projection reads, one wear and one dismissal daily, allow 8,480 statements plus auth, outbox, wallet, membership and retries. Measure combined use before expanding.

Retain one receipt per rewarded fact, one row per active player-week, one per streak and one per scored scope/player/month. At the pilot volume that is about 48,000 receipts per month. The new fields retain only a ribbon ID and one bounded snapshot of totals per player. On disposable PostgreSQL 17 with 500 synthetic players, 3,964 relationships and 30,000 scores, EXPLAIN ANALYZE used both friendship indexes and progression_friend_rounds to visit 68 scoped scores for a viewer with 16 friends. The top 20 bounds output. Work scales with the viewer's accepted friends and their scored groups that month.
