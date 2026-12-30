# Progression integration

Apply migration 040 with the existing migrator. Use the existing pool and pass a verified human session resolver and current visible human roster lookup to the router. The roster must include the viewer and respect blocks. Return `undefined` for unavailable sessions or groups.

```ts
const rewards = progression(pool);
app.route('/v1/rewards', rewardsApi({ rewards, authenticate, members }));
```

- `GET /v1/rewards` returns the viewer's `ProfileRewards`. Render it with `<ProfileAwards rewards={rewards} />` from the game's `src/progression/ProfileAwards.tsx` on the private profile. Clear it on a session change.
- `GET /v1/rewards/rankings` returns the anonymous monthly top 20. The `/rankings/:circleId` variant shows only current visible members and their circle-local scores. Ties share a rank and sort by stable player ID. Answer XP stays private because a score change could reveal a submission.
- Feed committed `GameEvent` facts to `await rewards.consume(event)` outside the turn transaction. Use stable event IDs per beneficiary and a unique round ID per blank or daily challenge. Mark automated activity at the source. Daily mode awards only `daily_completed`.
- Pass each returned `CoinReward` to the shop ledger with its original player, amount and idempotency key. Acknowledge delivery only after all credits succeed. If a write or credit fails, retry the original event. A replay returns the stored instructions, so the ledger must enforce key uniqueness. Do not expose these instructions as client input.

## Defaults and cost

Tune XP, caps, level size and challenge payouts in the engine's `rewardRules`. Each kind pays at most once per player and round. The daily caps apply across groups. UTC days, Monday weeks and calendar months use the fact's timestamp. Answering, judging or completing the daily counts as a visit. One missed day between visits preserves the streak without adding a day.

No timer, service or extra pool is required. Each profile or board read adds one SQL statement beyond authorization. A new event takes five statements including BEGIN and COMMIT. Exact replay takes four. For 80 players with 20 rewarded facts and three reward reads each per day, allow 8,240 statements plus auth, outbox, shop and retries. There are no idle queries. At 500 players the same pattern would add 51,500 statements daily, so remeasure combined usage before expanding.

Retain one receipt per awarded fact for deduplication, one row per active player-week, one per streak and one per scored scope/player/month. At the pilot volume that is about 48,000 receipts per month. Coordinate deletion and retention with the outbox replay window and account removal before public rollout. The migrator needs table and index creation rights. The runtime needs SELECT, INSERT and UPDATE on the projections, DELETE on runs for merging, and transaction advisory locks. The integration tests create and drop isolated schemas in the disposable database.
