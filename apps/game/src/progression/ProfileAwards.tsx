import type { ProfileRewards } from '@fimb/contracts';
import { StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { Crown } from '../crown';

export function ProfileAwards({ rewards }: { rewards: ProfileRewards }) {
  const { xp, level, nextLevelXp, streak, challenges, achievements } = rewards;
  const remaining = nextLevelXp - xp;
  const size = nextLevelXp / level;
  return (
    <View style={s.card}>
      <View style={s.header}>
        <View style={s.row}>
          <View style={s.details}>
            <Text accessibilityRole="header" style={s.level}>
              Level {level}
            </Text>
            <Text style={s.bold}>
              {xp} XP · {remaining} to level {level + 1}
            </Text>
          </View>
          <Crown width={56} />
        </View>
        <View
          accessible
          accessibilityRole="progressbar"
          accessibilityLabel="Level progress"
          aria-valuemin={0}
          aria-valuemax={size}
          aria-valuenow={size - remaining}
          style={s.track}
        >
          <View style={[s.fill, { width: `${100 * (1 - remaining / size)}%` }]} />
        </View>
        <Text style={s.bold}>
          {streak.days ? `${streak.days}-day streak` : 'Play today to start a streak'}
          {streak.inGrace ? ' · Play today to keep it' : ''}
        </Text>
      </View>
      <View style={s.body}>
        <Text accessibilityRole="header" style={s.label}>
          Challenges
        </Text>
        {challenges.map(({ period, goal, progress, target, coins }) => (
          <View key={period} style={s.row}>
            <View style={s.details}>
              <Text style={s.bold}>{goal}</Text>
              <Text style={s.note}>
                {period === 'daily' ? 'Today' : 'This week'} · {coins} coins
              </Text>
            </View>
            <Text style={[s.badge, progress === target && s.done]}>
              {progress === target ? 'Done' : `${progress} / ${target}`}
            </Text>
          </View>
        ))}
        <Text style={s.note}>Days start at midnight UTC. Weeks start Monday.</Text>
        <View style={s.divider} />
        <Text accessibilityRole="header" style={s.label}>
          Earned titles
        </Text>
        {achievements.length === 0 && (
          <Text style={s.note}>Answer your first blank to earn Wordsmith.</Text>
        )}
        {achievements.map(({ id, title, name }) => (
          <View key={id} style={s.title}>
            <Text style={s.bold}>{title}</Text>
            <Text style={s.note}>{name}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

const s = StyleSheet.create({
  card: {
    backgroundColor: paper,
    borderColor: ink,
    borderWidth: 2,
    borderRadius: 18,
    overflow: 'hidden',
  },
  header: { backgroundColor: mint, padding: 16, gap: 10, borderBottomWidth: 2, borderColor: ink },
  level: { fontFamily: 'Slab', fontSize: 24, color: ink },
  body: { padding: 16, gap: 14 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  details: { flex: 1, gap: 3 },
  bold: { color: ink, fontSize: 16, fontWeight: '800' },
  note: { color: '#40555e', fontSize: 14 },
  label: {
    color: ink,
    textTransform: 'uppercase',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1,
  },
  track: {
    height: 12,
    backgroundColor: paper,
    borderRadius: 8,
    borderWidth: 2,
    borderColor: ink,
    overflow: 'hidden',
  },
  fill: { backgroundColor: ink, height: '100%' },
  badge: {
    color: ink,
    backgroundColor: gold,
    fontSize: 15,
    fontWeight: '800',
    paddingHorizontal: 10,
    paddingVertical: 6,
    borderRadius: 14,
  },
  done: { backgroundColor: mint },
  divider: { height: 1, backgroundColor: '#14273640' },
  title: { borderLeftWidth: 4, borderColor: gold, paddingLeft: 10, gap: 2 },
});
