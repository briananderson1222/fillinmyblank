import type { ProfileRewards, RewardChallenge } from '@fimb/contracts';

export const rewardRules = {
  xp: { answered: 10, judged: 15, won: 50, reaction_received: 5, daily_completed: 100 },
  dailyLimit: { answered: 20, judged: 10, won: 5, reaction_received: 5, daily_completed: 1 },
  levelSize: 250,
  challenges: {
    daily: { kind: 'answered', goal: 'Answer three blanks', target: 3, coins: 5 },
    weekly: { kind: 'judged', goal: 'Crown three winners', target: 3, coins: 20 },
  },
} as const;
export type RewardKind = keyof typeof rewardRules.xp;
type Counts = Partial<Record<RewardKind, number>>;
export type RewardWeek = Record<number, Counts>;
export type RewardTotals = { xp: number; counts: Counts };
export type PlayRun = { start: number; end: number; days: number };

const dayMs = 86_400_000;
export function rewardPeriod(ms: number) {
  const date = new Date(ms);
  const day = Math.floor(ms / dayMs);
  return {
    day,
    week: day - ((date.getUTCDay() + 6) % 7),
    season: date.toISOString().slice(0, 7),
    endsAt: Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 1),
  };
}

// A single absent day between visits is free. Count only days actually played.
// A late delivery can extend either run or bridge the two.
function extendRun(day: number, before?: PlayRun, after?: PlayRun) {
  if (before && day <= before.end) return { ...before, days: before.days + 1 };
  const left = before && day - before.end <= 2 ? before : undefined;
  const right = after && after.start - day <= 2 ? after : undefined;
  return {
    start: left?.start ?? day,
    end: right?.end ?? day,
    days: (left?.days ?? 0) + 1 + (right?.days ?? 0),
  };
}

function challenges(day: number, week: number, days: RewardWeek): RewardChallenge[] {
  return (['daily', 'weekly'] as const).map((period) => {
    const { kind, goal, target, coins } = rewardRules.challenges[period];
    const daily = period === 'daily';
    const progress = daily
      ? (days[day]?.[kind] ?? 0)
      : Object.values(days).reduce((n, counts) => n + (counts[kind] ?? 0), 0);
    return {
      period,
      goal,
      target,
      coins,
      progress: Math.min(progress, target),
      resetsAt: (daily ? day + 1 : week + 7) * dayMs,
    };
  });
}

export function earnReward(
  kind: RewardKind,
  { day, week }: ReturnType<typeof rewardPeriod>,
  totals: RewardTotals = { xp: 0, counts: {} },
  days: RewardWeek = {},
  before?: PlayRun,
  after?: PlayRun,
) {
  const count = days[day]?.[kind] ?? 0;
  if (count >= rewardRules.dailyLimit[kind]) return;
  const xp = rewardRules.xp[kind];
  const next = { ...days, [day]: { ...days[day], [kind]: count + 1 } };
  const previous = challenges(day, week, days);
  const completed = challenges(day, week, next).filter(
    (task, i) => task.progress === task.target && previous[i].progress < task.target,
  );
  // Incoming reactions and winning while away don't count as visits.
  const today = days[day];
  const active = kind === 'answered' || kind === 'judged' || kind === 'daily_completed';
  const visited = today?.answered || today?.judged || today?.daily_completed;
  return {
    totals: {
      xp: totals.xp + xp,
      counts: { ...totals.counts, [kind]: (totals.counts[kind] ?? 0) + 1 },
    },
    days: next,
    run: active && !visited ? extendRun(day, before, after) : undefined,
    // Even a change in score could identify an anonymous submission.
    score: kind === 'answered' ? 0 : xp,
    completed,
  };
}

export function profileRewards(
  ms: number,
  { xp, counts }: RewardTotals = { xp: 0, counts: {} },
  days: RewardWeek = {},
  latest?: PlayRun,
): ProfileRewards {
  const { day, week } = rewardPeriod(ms);
  const level = 1 + Math.floor(xp / rewardRules.levelSize);
  const gap = latest ? day - latest.end : Infinity;
  const achievements = [];
  if (counts.answered)
    achievements.push({ id: 'debut', name: 'Answered a blank', title: 'Wordsmith' });
  if (counts.won) achievements.push({ id: 'winner', name: 'Won a round', title: 'Crown Keeper' });
  if ((counts.judged ?? 0) >= 10)
    achievements.push({ id: 'judge', name: 'Judged ten rounds', title: 'Chief Justice' });
  if ((counts.daily_completed ?? 0) >= 7)
    achievements.push({ id: 'daily', name: 'Finished seven dailies', title: 'Regular' });
  return {
    xp,
    level,
    nextLevelXp: level * rewardRules.levelSize,
    streak: { days: latest && gap <= 2 ? latest.days : 0, inGrace: gap === 2 },
    challenges: challenges(day, week, days),
    achievements,
  };
}
