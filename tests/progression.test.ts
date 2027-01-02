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

test('the private daily card reflects only settled entries for that UTC day', () => {
  const period = rewardPeriod(monday);
  const reward = earnReward('daily_completed', period);
  assert.ok(reward);
  const today = profileRewards(monday, reward.totals, reward.days);
  assert.deepEqual(today.dailyBlank, {
    completed: true,
    xp: reward.totals.xp,
    coins: reward.payouts[0].coins,
    resetsAt: monday + day,
  });
  const tomorrow = profileRewards(monday + day, reward.totals, reward.days);
  assert.equal(tomorrow.dailyBlank?.completed, false);
  assert.equal(tomorrow.dailyBlank?.resetsAt, monday + 2 * day);
  assert.equal(today.cup?.score, 0);
  assert.equal(today.challenges[0].progress, 0);
  assert.equal(today.challenges[1].progress, 0);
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
    [
      'Wordsmith',
      'The Decider',
      'Hot Off the Press',
      'Crown Keeper',
      'Crowd Favorite',
      'Chief Justice',
    ],
  );
});

test('new players have a solo route to a permanent ribbon and a private streak', () => {
  const empty = profileRewards(monday);
  assert.equal(empty.recap, undefined);
  assert.equal(empty.featured, null);
  assert.equal(empty.stats.answers, 0);
  const first = earnReward('daily_completed', rewardPeriod(monday));
  assert.ok(first);
  assert.equal(first.score, 0);
  assert.deepEqual(first.payouts, [{ period: 'daily_blank', coins: 2, resetsAt: monday + day }]);
  const earned = profileRewards(monday, first.totals, first.days, first.run);
  assert.deepEqual(earned.recap, { xp: 100, levels: 0, titles: ['Hot Off the Press'] });
  assert.equal(earned.streak.days, 1);
  const returned = profileRewards(
    monday + 5 * day,
    first.totals,
    {},
    first.run,
    'edition',
    first.totals,
  );
  assert.equal(returned.recap, undefined);
  assert.equal(returned.streak.days, 0);
  assert.equal(returned.featured, 'edition');
  assert.equal(returned.stats.dailies, 1);
});

test('a recap spans level jumps and only celebrates newly earned titles', () => {
  const seen = { xp: 240, counts: { answered: 24 } };
  const next = { xp: 765, counts: { answered: 25, won: 10, reaction_received: 3 } };
  const profile = profileRewards(monday, next, {}, undefined, 'judge', seen);
  assert.equal(profile.levelTitle, 'Headliner');
  assert.equal(profile.featured, null);
  assert.deepEqual(profile.recap, {
    xp: 525,
    levels: 3,
    titles: ['Crown Keeper', 'Crowd Favorite', 'Most Unhinged', 'Comedy Legend'],
  });
  assert.deepEqual(profile.stats, { answers: 25, wins: 10, verdicts: 0, reactions: 3, dailies: 0 });
  assert.ok(profile.upcoming.every((a) => a.progress < a.target));
});

test('ribbons keep improving after the last unlock with one recap per track', () => {
  const last = {
    xp: 1240,
    counts: { judged: 19, won: 10, answered: 25, reaction_received: 3, daily_completed: 7 },
  };
  const next = { xp: 1255, counts: { ...last.counts, judged: 20 } };
  const earned = profileRewards(monday, next, {}, undefined, 'judge', last);
  assert.equal(earned.levelTitle, 'Encore 1');
  assert.equal(earned.featured, 'judge');
  assert.equal(earned.achievements.length, 9);
  assert.deepEqual(earned.recap?.titles, ['Chief Justice ×2']);
  assert.deepEqual(earned.achievements.find((r) => r.id === 'judge')?.edition, {
    number: 2,
    progress: 0,
    target: 10,
  });
  const later = { xp: 2250, counts: { ...next.counts, judged: 53 } };
  const repeat = profileRewards(monday, later, {}, undefined, 'judge', next);
  assert.deepEqual(repeat.recap?.titles, ['Chief Justice ×5']);
  assert.deepEqual(repeat.achievements.find((r) => r.id === 'judge')?.edition, {
    number: 5,
    progress: 3,
    target: 10,
  });
  assert.equal(profileRewards(monday, later, {}, undefined, 'judge', later).recap, undefined);
  assert.deepEqual(repeat.challenges, earned.challenges);
});
