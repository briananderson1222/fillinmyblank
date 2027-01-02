import type { ProfileRewards, ShopView, SeasonRankings } from '@fimb/contracts';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, useReducedMotion } from '../card-motion';
import { Bounce } from '../home/avatar';
import { Crown } from '../crown';

type Action = { label: string; act: () => void };
type Objective = { name: string; coins: number; progress: number; target: number; action?: Action };
const points = (n: number) => `${n} point${n === 1 ? '' : 's'}`;

// A personal title lasts for this race only. Scores are settled by the server.
function cupTitle(cup: NonNullable<ProfileRewards['cup']>) {
  const name =
    cup.title === 'Crown chase'
      ? 'Crown Collector'
      : cup.title === 'Bench duty'
        ? 'Chief Justice'
        : 'Crowd Favorite';
  return cup.score >= 3
    ? name + ' · Yours until Monday'
    : 'Earn ' + name + ' for the week at 3 points';
}
function CupTitle({ cup }: { cup: NonNullable<ProfileRewards['cup']> }) {
  const reduce = useReducedMotion();
  const earned = cup.score >= 3;
  return (
    <View style={s.row}>
      <Bounce reduce={!earned || reduce} key={String(earned)}>
        <View aria-hidden style={[s.mark, { backgroundColor: earned ? mint : '#fff5d7' }]}>
          {earned ? <Crown width={32} /> : <Text style={s.bold}>{cup.score}/3</Text>}
        </View>
      </Bounce>
      <Text style={[s.details, s.bold]}>{cupTitle(cup)}</Text>
    </View>
  );
}

function Task({ name, coins, progress, target, action }: Objective) {
  const complete = progress >= target;
  const progressText = complete ? 'Done' : `${progress} / ${target}`;
  const payout = `${coins} ${coins === 1 ? 'coin' : 'coins'}`;
  const row = (
    <View style={s.row}>
      <View aria-hidden style={[s.mark, complete && s.done]}>
        <Text style={s.bold}>{complete ? '✓' : `+${coins}`}</Text>
      </View>
      <View style={s.details}>
        <Text style={s.bold}>{name}</Text>
        <Text style={s.note}>
          {progressText} · {payout}
        </Text>
        {!complete && action && <Text style={s.link}>{action.label}</Text>}
      </View>
    </View>
  );
  return complete || !action ? (
    row
  ) : (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={action.label}
      accessibilityHint={`${name}. ${progressText}. ${payout}.`}
      onPress={action.act}
      style={({ pressed }) => pressed && s.pressed}
    >
      {row}
    </Pressable>
  );
}

export function Goals({
  rewards,
  shop,
  daily,
  gift,
  answer,
  judge,
  openCup,
}: {
  rewards: ProfileRewards;
  shop?: ShopView | null;
  daily: () => void;
  gift: () => void;
  answer: Action;
  judge?: Action;
  openCup: () => void;
}) {
  const { dailyBlank, challenges, cup } = rewards;
  const answers = challenges.find((c) => c.period === 'daily');
  const weekly = challenges.find((c) => c.period === 'weekly');
  const tasks: Objective[] = [];
  if (dailyBlank)
    tasks.push({
      name: `Daily Blank · ${dailyBlank.xp} XP`,
      coins: dailyBlank.coins,
      progress: Number(dailyBlank.completed),
      target: 1,
      action: { label: 'Open Daily Blank →', act: daily },
    });
  // Wallet and profile are read separately. Never combine stamps from different UTC days.
  const stamp = shop?.gift;
  const sameDay = !dailyBlank || dailyBlank.resetsAt === stamp?.resetsAt;
  if (stamp && sameDay)
    tasks.push({
      name: 'Daily gift',
      coins: stamp.coins,
      progress: Number(stamp.claimed),
      target: 1,
      action: { label: 'Open daily gift', act: gift },
    });
  if (answers) tasks.push({ ...answers, name: answers.goal, action: answer });
  const done = tasks.filter((task) => task.progress >= task.target).length;
  return (
    <>
      <Text accessibilityRole="header" style={s.label}>
        Today{tasks.length === 3 ? ` · ${done} of 3 done` : ''}
      </Text>
      {rewards.xp === 0 && (
        <Text style={s.note}>
          Ready for your first ribbon? Lock in a Daily Blank pick, even on your own.
        </Text>
      )}
      {tasks.map((task) => (
        <Task key={task.name} {...task} />
      ))}
      {stamp && !sameDay && (
        <Text style={s.note}>A new day started. Refresh rewards to see your gift.</Text>
      )}
      <Text style={s.note}>
        Claim the gift in Shop. Play rewards arrive automatically. A new day starts at midnight UTC.
      </Text>
      {weekly && (
        <>
          <Text accessibilityRole="header" style={s.label}>
            This week
          </Text>
          <Task {...weekly} name={weekly.goal} action={judge} />
        </>
      )}
      {cup && (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`View weekly cup. ${cup.title}. ${points(cup.score)}. ${cup.criterion} for one point.`}
          accessibilityHint={cupTitle(cup)}
          onPress={openCup}
          style={({ pressed }) => [s.cup, pressed && s.pressed]}
        >
          <Text style={s.label}>Friends’ cup · {points(cup.score)}</Text>
          <Text style={s.title}>{cup.title}</Text>
          <Text style={s.bold}>{cup.criterion} for 1 point.</Text>
          <CupTitle cup={cup} />
          <Text style={s.note}>See standings →</Text>
        </Pressable>
      )}
      <Text style={s.note}>
        Weekly goals and cup scores reset Monday at midnight UTC. Practice and bot matches don’t
        count.
      </Text>
    </>
  );
}

export function CupSummary({ board }: { board: SeasonRankings }) {
  if (!board.race) return null;
  const { entries } = board;
  const mine = entries.find((entry) => entry.mine);
  const lead = entries[0]?.score ?? 0;
  const tied = entries[1]?.rank === 1;
  const chase = mine && mine.rank > 1 ? lead - mine.score : 0;
  return (
    <View style={s.cup}>
      <Text style={s.title}>{board.race.title}</Text>
      <Text style={s.bold}>{board.race.criterion} for 1 point per round.</Text>
      {mine && (
        <Text style={s.bold}>
          {chase
            ? `${points(chase)} to tie for first`
            : tied
              ? 'Tied for first!'
              : entries.length === 1
                ? 'You set the pace!'
                : 'You’re in the lead!'}
        </Text>
      )}
      <Text style={s.note}>Week of {board.season} · Friends top 20</Text>
    </View>
  );
}

const edge = { borderWidth: 2, borderColor: ink };
const s = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: 10, minHeight: 48 },
  link: { fontWeight: '900', color: '#146053', fontSize: 15 },
  details: { flex: 1, minWidth: 0 },
  label: {
    fontWeight: '900',
    fontSize: 14,
    textTransform: 'uppercase',
    letterSpacing: 1,
    color: ink,
  },
  title: { fontFamily: 'Slab', color: ink, fontSize: 22 },
  bold: { color: ink, fontSize: 16, fontWeight: '800' },
  note: { color: '#40555e', fontSize: 14, lineHeight: 20 },
  mark: {
    ...edge,
    minWidth: 40,
    minHeight: 40,
    alignItems: 'center',
    justifyContent: 'center',
    borderRadius: 24,
    backgroundColor: gold,
    padding: 4,
  },
  done: { backgroundColor: mint },
  cup: { ...edge, minHeight: 48, padding: 10, borderRadius: 14, backgroundColor: gold, gap: 4 },
  pressed: { opacity: 0.75 },
});
