import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  earnReward,
  profileRewards,
  rewardPeriod,
  rewardRules,
  type RewardKind,
} from '@fimb/engine';

const monday = Date.parse('2024-01-01T00:00:00Z');
const day = 86_400_000;

test('UTC counters reset at midnight, Monday and month start, including leap day', () => {
  const last = rewardPeriod(monday - 1);
  const next = rewardPeriod(monday);
  assert.equal(last.season, '2023-12');
  assert.equal(last.endsAt, monday);
  assert.equal(next.season, '2024-01');
  assert.equal(last.day + 1, next.day);
  assert.equal(last.week + 7, next.week);
  assert.equal(
    rewardPeriod(Date.parse('2024-02-29T23:59:59.999Z')).endsAt,
    Date.parse('2024-03-01Z'),
  );
  assert.deepEqual(
    profileRewards(monday).challenges.map((c) => c.resetsAt),
    [monday + day, monday + 7 * day],
  );
});

test('all earning paths have daily ceilings and use the awarded XP for levels', () => {
  const period = rewardPeriod(monday);
  let state: ReturnType<typeof earnReward>;
  for (const [key, xp] of Object.entries({
    answered: 10,
    judged: 15,
    won: 50,
    reaction_received: 5,
    daily_completed: 100,
  })) {
    const kind = key as RewardKind;
    for (let i = 0; i < rewardRules.dailyLimit[kind]; i++) {
      const prior = state?.totals.xp ?? 0;
      state = earnReward(kind, period, state?.totals, state?.days);
      assert.ok(state);
      assert.equal(state.totals.xp, prior + xp);
    }
    assert.equal(earnReward(kind, period, state?.totals, state?.days), undefined);
    assert.ok(earnReward(kind, rewardPeriod(monday + day), state?.totals, state?.days));
  }
  assert.equal(profileRewards(monday, { xp: 249, counts: {} }).level, 1);
  const level = profileRewards(monday, { xp: 250, counts: {} });
  assert.equal(level.level, 2);
  assert.equal(level.nextLevelXp, 500);
  assert.deepEqual(
    profileRewards(monday, state?.totals).achievements.map((a) => a.title),
    ['Wordsmith', 'Crown Keeper', 'Chief Justice'],
  );
});
