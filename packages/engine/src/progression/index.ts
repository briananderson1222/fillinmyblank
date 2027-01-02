import type { ProfileRewards, RewardChallenge } from '@fimb/contracts';

export const rewardRules = {
  xp: { answered: 10, judged: 15, won: 50, reaction_received: 5, daily_completed: 100 },
  dailyLimit: { answered: 20, judged: 10, won: 5, reaction_received: 5, daily_completed: 1 },
  levelSize: 250,
  dailyBlankCoins: 2,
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

// Only settled, public results can score. No anonymous answer or Daily entry
// changes a named friend's standing. Reuse the existing capped day counters.
export function weeklyRace(week: number) {
  const rounds = [
    ['won', 'Crown chase', 'Win a round'],
    ['judged', 'Bench duty', 'Crown a winner'],
    ['reaction_received', 'Crowd work', 'Get a reaction on a win'],
  ] as const;
  const [kind, title, criterion] = rounds[((Math.floor(week / 7) % 3) + 3) % 3];
  return { kind, title, criterion, endsAt: (week + 7) * dayMs };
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

function weeklyCount(days: RewardWeek, kind: RewardKind) {
  return Object.values(days).reduce((total, counts) => total + (counts[kind] ?? 0), 0);
}

function challenges(day: number, week: number, days: RewardWeek): RewardChallenge[] {
  return (['daily', 'weekly'] as const).map((period) => {
    const { kind, goal, target, coins } = rewardRules.challenges[period];
    const daily = period === 'daily';
    const progress = daily ? (days[day]?.[kind] ?? 0) : weeklyCount(days, kind);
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

// Counts only increase within a UTC day. Once capped, a fresh fact of
// this kind cannot change any projection or generate a payout.
export function rewardCapped(kind: RewardKind, count: number) {
  return count >= rewardRules.dailyLimit[kind];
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
  if (rewardCapped(kind, count)) return;
  const xp = rewardRules.xp[kind];
  const next = { ...days, [day]: { ...days[day], [kind]: count + 1 } };
  const previous = challenges(day, week, days);
  const payouts =
    kind === 'daily_completed'
      ? [
          {
            period: 'daily_blank' as const,
            coins: rewardRules.dailyBlankCoins,
            resetsAt: (day + 1) * dayMs,
          },
        ]
      : challenges(day, week, next).filter(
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
    score: kind === 'answered' || kind === 'daily_completed' ? 0 : xp,
    payouts,
  };
}

// These are collectible profile decorations. Only permanent, receipt-backed
// counts can unlock them, so losing a streak never takes a ribbon away.
const ribbons = [
  ['debut', 'Wordsmith', 'Answer a blank', 'answered', 1],
  ['host', 'The Decider', 'Crown a winner', 'judged', 1],
  ['edition', 'Hot Off the Press', 'Enter the Daily Blank', 'daily_completed', 1],
  ['winner', 'Crown Keeper', 'Win a round', 'won', 1],
  ['favorite', 'Crowd Favorite', 'Get reactions in 3 rounds', 'reaction_received', 3],
  ['daily', 'Regular', 'Enter 7 Daily Blanks', 'daily_completed', 7],
  ['judge', 'Chief Justice', 'Crown 10 winners', 'judged', 10],
  ['unhinged', 'Most Unhinged', 'Play 25 answers', 'answered', 25],
  ['legend', 'Comedy Legend', 'Win 10 rounds', 'won', 10],
] as const;

// Keep one ribbon per track. Old accounts get credit from existing totals,
// without reading receipts, issuing more coins or changing a leaderboard.
const repeating = new Set(['favorite', 'daily', 'judge', 'unhinged', 'legend']);
const levelNames = ['Open Mic', 'Warm-up Act', 'Scene Stealer', 'Headliner', 'Hall of Fame'];
const levelAt = (xp: number) => 1 + Math.floor(xp / rewardRules.levelSize);

export function profileRewards(
  ms: number,
  { xp, counts }: RewardTotals = { xp: 0, counts: {} },
  days: RewardWeek = {},
  latest?: PlayRun,
  featured: string | null = null,
  seen: RewardTotals | null = null,
): ProfileRewards {
  const { day, week } = rewardPeriod(ms);
  const level = levelAt(xp);
  const { kind, title: cupTitle, criterion, endsAt } = weeklyRace(week);
  const gap = latest ? day - latest.end : Infinity;
  const achievements: ProfileRewards['achievements'] = [];
  const upcoming: ProfileRewards['upcoming'] = [];
  const titles: string[] = [];
  for (const [id, title, name, kind, target] of ribbons) {
    const total = counts[kind] ?? 0;
    const progress = Math.min(target, total);
    const ribbon = { id, title, name, progress, target };
    if (progress < target) upcoming.push(ribbon);
    else {
      const step = repeating.has(id);
      const number = step ? Math.floor(total / target) : 1;
      const label = number > 1 ? `${title} ×${number}` : title;
      achievements.push({
        ...ribbon,
        title: label,
        ...(step && { edition: { number, progress: total % target, target } }),
      });
      if ((seen?.counts[kind] ?? 0) < number * target) titles.push(label);
    }
  }
  const previous = seen?.xp ?? 0;
  return {
    xp,
    level,
    levelTitle:
      level <= levelNames.length ? levelNames[level - 1] : `Encore ${level - levelNames.length}`,
    nextLevelXp: level * rewardRules.levelSize,
    streak: { days: latest && gap <= 2 ? latest.days : 0, inGrace: gap === 2 },
    challenges: challenges(day, week, days),
    // Read-only views of settled facts. Payouts still come only from earnReward.
    dailyBlank: {
      completed: !!days[day]?.daily_completed,
      xp: rewardRules.xp.daily_completed,
      coins: rewardRules.dailyBlankCoins,
      resetsAt: (day + 1) * dayMs,
    },
    cup: { title: cupTitle, criterion, score: weeklyCount(days, kind), endsAt },
    stats: {
      answers: counts.answered ?? 0,
      wins: counts.won ?? 0,
      verdicts: counts.judged ?? 0,
      reactions: counts.reaction_received ?? 0,
      dailies: counts.daily_completed ?? 0,
    },
    achievements,
    upcoming,
    featured: achievements.find((r) => r.id === featured)?.id ?? null,
    ...(xp > previous && {
      recap: { xp: xp - previous, levels: level - levelAt(previous), titles },
    }),
  };
}
