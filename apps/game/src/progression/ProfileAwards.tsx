import { actionTarget } from '../action-target';
import type { ProfileRewards, RewardDisplay } from '@fimb/contracts';
import { useEffect, useState, type ReactNode } from 'react';
import {
  AccessibilityInfo,
  Animated,
  Platform,
  Pressable,
  StyleSheet,
  Text,
  View,
} from 'react-native';
import { gold, ink, mint, paper, useEntrance } from '../card-motion';
import { Crown } from '../crown';

type Ribbon = ProfileRewards['achievements'][number];
const swatches: Record<string, string> = {
  debut: '#a7eaff',
  host: '#ffa98d',
  edition: '#ffbedd',
  winner: gold,
  favorite: '#ff9380',
  daily: mint,
  judge: '#c9bcff',
  unhinged: '#cdf56e',
  legend: '#ffdd87',
};

function RibbonPin({ ribbon }: { ribbon: Ribbon }) {
  const color = swatches[ribbon.id] ?? gold;
  return (
    <View style={s.pin} aria-hidden>
      {[-1, 1].map((sign) => (
        <View
          key={sign}
          style={[
            s.tail,
            {
              backgroundColor: color,
              transform: [{ translateX: sign * 7 }, { rotate: sign === 1 ? '-18deg' : '18deg' }],
            },
          ]}
        />
      ))}
      <View style={[s.medal, { backgroundColor: color }]}>
        <View style={s.face}>
          <View style={s.eyes}>
            <View style={s.eye} />
            <View style={[s.eye, ribbon.id === 'unhinged' && s.wink]} />
          </View>
          <View style={s.smile} />
        </View>
      </View>
    </View>
  );
}

function Celebration({ text, reduce }: { text: string; reduce: boolean }) {
  const progress = useEntrance(!reduce, 650);
  useEffect(() => {
    if (Platform.OS !== 'web') AccessibilityInfo.announceForAccessibility(text);
  }, [text]);
  const inputRange = [0, 0.35, 0.62, 0.82, 1];
  const rotate = progress.interpolate({
    inputRange,
    outputRange: ['-22deg', '10deg', '-5deg', '2deg', '0deg'],
  });
  const translateY = progress.interpolate({ inputRange, outputRange: [5, -10, 2, -3, 0] });
  const scale = progress.interpolate({ inputRange, outputRange: [0.65, 1.12, 0.95, 1.03, 1] });
  return (
    <View style={s.row}>
      <Animated.View
        aria-hidden
        style={!reduce && { transform: [{ translateY }, { rotate }, { scale }] }}
      >
        <Crown width={70} />
      </Animated.View>
      <Text accessibilityLiveRegion="polite" style={[s.bold, s.details]}>
        {text}
      </Text>
    </View>
  );
}

export function ProfileAwards({
  rewards,
  reduce,
  save,
  pending,
  error,
  wallet,
  children,
  play,
}: {
  rewards: ProfileRewards;
  reduce: boolean;
  save: (change: RewardDisplay) => void;
  pending: boolean;
  error: string;
  wallet: ReactNode;
  children: ReactNode;
  play: { label: string; act: () => void };
}) {
  const [tab, setTab] = useState('Goals');
  const {
    xp,
    level,
    nextLevelXp,
    levelTitle,
    streak,
    challenges,
    achievements,
    featured,
    recap,
    stats,
  } = rewards;
  const remaining = nextLevelXp - xp;
  const size = nextLevelXp / level;
  const worn = achievements.find((r) => r.id === featured);
  const recapText =
    recap &&
    [
      `+${recap.xp} XP`,
      recap.levels ? `Level up! You’re now ${levelTitle}.` : '',
      recap.titles.length ? `Unlocked ${recap.titles.join(' · ')}` : '',
    ]
      .filter(Boolean)
      .join('\n');
  return (
    <View style={s.card}>
      <View style={s.header}>
        <View style={s.row}>
          <View style={s.details}>
            <Text style={s.label}>Level {level}</Text>
            <Text accessibilityRole="header" style={s.level}>
              {levelTitle ?? 'Rewards'}
            </Text>
          </View>
          {!recap && <Crown width={66} />}
        </View>
        {worn && (
          <View style={[s.row, s.featured, { backgroundColor: swatches[worn.id] }]}>
            <RibbonPin ribbon={worn} />
            <Text accessibilityLiveRegion="polite" style={[s.bold, s.details]}>
              Wearing {worn.title}
            </Text>
          </View>
        )}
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
          {xp} XP · {remaining} to level {level + 1}
        </Text>
        <Text style={s.bold}>
          {streak.days ? `${streak.days}-day streak` : 'Play today to start a streak'}
          {streak.inGrace ? ' · Play today to keep it!' : ''}
        </Text>
      </View>
      {recap && recapText && (
        <View style={s.recap}>
          <Celebration key={xp} text={recapText} reduce={reduce} />
          <Pressable
            accessibilityRole="button"
            disabled={pending}
            onPress={() => save({ kind: 'dismiss', xp })}
            style={({ pressed }) => [s.action, pressed && s.pressed]}
          >
            <Text style={s.bold}>Nice!</Text>
          </Pressable>
        </View>
      )}
      {!!error && (
        <Text accessibilityRole="alert" style={s.error}>
          {error}
        </Text>
      )}
      <View style={s.tabs}>
        {['Goals', 'Stats', 'Ribbons', 'Ranks'].map((name) => (
          <Pressable
            key={name}
            accessibilityRole="button"
            accessibilityState={{ selected: tab === name }}
            onPress={() => setTab(name)}
            style={({ pressed }) => [s.tab, tab === name && s.active, pressed && s.pressed]}
          >
            <Text style={s.tabText}>{name}</Text>
          </Pressable>
        ))}
      </View>
      <View style={s.body}>
        {tab === 'Goals' && (
          <>
            {wallet}
            {xp === 0 && (
              <Text style={s.bold}>
                Ready for your first ribbon? Answer a friend’s blank, crown a winner, or jump into
                the Daily Blank.
              </Text>
            )}
            <Pressable
              accessibilityRole="button"
              onPress={play.act}
              style={({ pressed }) => [s.action, s.active, pressed && s.pressed]}
            >
              <Text style={s.bold}>{play.label}</Text>
            </Pressable>
            <Text accessibilityRole="header" style={s.label}>
              Challenges
            </Text>
            {challenges.map(({ period, goal, progress, target, coins }) => (
              <View key={period} style={s.row}>
                <View style={s.details}>
                  <Text style={s.bold}>{goal}</Text>
                  <View
                    style={{
                      height: 6,
                      backgroundColor: '#d1dcd4',
                      borderRadius: 4,
                      overflow: 'hidden',
                    }}
                    aria-hidden
                  >
                    <View
                      style={{
                        height: 6,
                        backgroundColor: '#167865',
                        width: `${Math.min(100, (100 * progress) / target)}%`,
                      }}
                    />
                  </View>
                  <Text style={s.note}>
                    {period === 'daily' ? 'Today' : 'This week'} · {coins} coins
                  </Text>
                </View>
                <Text style={[s.badge, progress === target && s.done]}>
                  {progress === target ? 'Done' : `${progress} / ${target}`}
                </Text>
              </View>
            ))}
            <Text style={s.note}>
              Daily goals reset at midnight UTC and weekly goals on Monday. Spend Laugh Coins in the
              Shop.
            </Text>
            <Text style={s.note}>
              Answer a blank, judge a round, or play the Daily Blank to keep your streak going. Miss
              a day? We give you one free pass.
            </Text>
          </>
        )}
        {tab === 'Stats' && stats && (
          <>
            <Text accessibilityRole="header" style={s.label}>
              Recent form
            </Text>
            <View style={s.scorecard}>
              {rewards.recent ? (
                <>
                  <Text style={s.level}>
                    {Math.round((100 * rewards.recent.wins) / rewards.recent.results)}% win rate
                  </Text>
                  <Text style={s.bold}>
                    Won {rewards.recent.wins} of {rewards.recent.results} judged{' '}
                    {rewards.recent.results === 1 ? 'answer' : 'answers'}
                  </Text>
                  <Text style={s.note}>
                    Friend games from your last 100 activity events. Pending answers stay out.
                  </Text>
                </>
              ) : (
                <Text style={s.note}>
                  Play an answer with friends. Your win rate appears once the judge decides.
                </Text>
              )}
            </View>
            <Text accessibilityRole="header" style={s.label}>
              Your stats
            </Text>
            {Object.entries({
              'Answers sent': stats.answers,
              'Rounds won': stats.wins,
              'Winners crowned': stats.verdicts,
              'Rounds with reactions': stats.reactions,
              'Daily entries': stats.dailies,
            }).map(([name, count]) => (
              <View key={name} style={s.row}>
                <Text style={[s.note, s.details]}>{name}</Text>
                <Text style={s.bold}>{count}</Text>
              </View>
            ))}
            <Text style={s.note}>
              Counts XP-earning plays. Daily caps apply and practice stays separate.
            </Text>
          </>
        )}
        {tab === 'Ribbons' && (
          <>
            <Text accessibilityRole="header" style={s.label}>
              Your collection · {achievements.length}/
              {achievements.length + (rewards.upcoming?.length ?? 0)}
            </Text>
            {!!achievements.length && (
              <View aria-hidden style={s.rack}>
                {[...achievements]
                  .sort((a, b) => (b.edition?.number ?? 1) - (a.edition?.number ?? 1))
                  .slice(0, 3)
                  .map((ribbon) => (
                    <View
                      key={ribbon.id}
                      style={[s.stand, { backgroundColor: swatches[ribbon.id] }]}
                    >
                      <RibbonPin ribbon={ribbon} />
                      <Text style={s.label}>
                        {ribbon.edition ? `×${ribbon.edition.number}` : '★'}
                      </Text>
                    </View>
                  ))}
              </View>
            )}
            <Text style={s.note}>
              Pin a ribbon to the top of your Rewards page. Only you can see it. Wear it to formal
              occasions.
            </Text>
            {achievements.map((ribbon) => {
              const selected = featured === ribbon.id;
              return (
                <Pressable
                  key={ribbon.id}
                  accessibilityRole="button"
                  accessibilityLabel={`${selected ? 'Remove' : 'Wear'} ${ribbon.title}. ${ribbon.name}.`}
                  accessibilityState={{ selected }}
                  disabled={pending}
                  onPress={() =>
                    save({ kind: 'wear', id: selected ? null : ribbon.id, previous: featured })
                  }
                  style={({ pressed }) => [
                    s.row,
                    s.ribbon,
                    selected && s.done,
                    pressed && s.pressed,
                  ]}
                >
                  <RibbonPin ribbon={ribbon} />
                  <View style={s.details}>
                    <Text style={s.bold}>{ribbon.title}</Text>
                    <Text style={s.note}>{ribbon.name}</Text>
                    {ribbon.edition && (
                      <Text style={s.bold}>
                        Next ×{ribbon.edition.number + 1} · {ribbon.edition.progress} /{' '}
                        {ribbon.edition.target}
                      </Text>
                    )}
                    <Text style={s.label}>{selected ? 'Remove ribbon' : 'Wear ribbon →'}</Text>
                  </View>
                </Pressable>
              );
            })}
            {!!rewards.upcoming?.length && (
              <Text accessibilityRole="header" style={s.label}>
                Still to earn
              </Text>
            )}
            {rewards.upcoming?.map(({ id, title, name, progress, target }) => (
              <View key={id} style={s.row}>
                <View style={s.details}>
                  <Text style={s.bold}>{title}</Text>
                  <Text style={s.note}>{name}</Text>
                </View>
                <Text style={s.badge}>
                  {progress} / {target}
                </Text>
              </View>
            ))}
          </>
        )}
        {tab === 'Ranks' && children}
      </View>
    </View>
  );
}

const edge = { borderWidth: 2, borderColor: ink };
const s = StyleSheet.create({
  card: { backgroundColor: paper, ...edge, borderRadius: 18, overflow: 'hidden' },
  header: { backgroundColor: mint, padding: 11, gap: 5, borderBottomWidth: 2, borderColor: ink },
  level: { fontFamily: 'Slab', fontSize: 24, color: ink },
  body: { padding: 12, gap: 9 },
  row: { flexDirection: 'row', alignItems: 'center', gap: 10 },
  details: { flex: 1, gap: 3, minWidth: 0 },
  bold: { color: ink, fontSize: 16, fontWeight: '800' },
  note: { color: '#40555e', fontSize: 14, lineHeight: 20 },
  label: {
    color: ink,
    textTransform: 'uppercase',
    fontSize: 13,
    fontWeight: '900',
    letterSpacing: 1,
  },
  track: { height: 12, backgroundColor: paper, borderRadius: 8, ...edge, overflow: 'hidden' },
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
  scorecard: { backgroundColor: gold, ...edge, borderRadius: 12, padding: 10, gap: 4 },
  rack: { flexDirection: 'row', gap: 7, justifyContent: 'center', flexWrap: 'wrap' },
  stand: {
    ...edge,
    paddingHorizontal: 7,
    paddingVertical: 4,
    borderRadius: 12,
    borderBottomWidth: 4,
    alignItems: 'center',
  },

  recap: { backgroundColor: gold, padding: 9, gap: 5, borderBottomWidth: 2, borderColor: ink },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', backgroundColor: ink, gap: 2, paddingBottom: 2 },
  tab: {
    flexGrow: 1,
    minWidth: 48,
    maxWidth: '100%',
    minHeight: 48,
    backgroundColor: paper,
    justifyContent: 'center',
    paddingVertical: 6,
  },
  tabText: { fontWeight: '900', fontSize: 15, color: ink, textAlign: 'center' },
  active: { backgroundColor: gold },
  pressed: { opacity: 0.75 },
  error: { color: '#862a1e', padding: 12, fontWeight: '700' },
  action: {
    ...actionTarget,
    ...edge,
    backgroundColor: paper,
    borderBottomWidth: 4,
    borderRadius: 12,
    paddingVertical: 8,
    paddingHorizontal: 14,
    alignItems: 'center',
  },
  featured: { ...edge, borderRadius: 14, padding: 6 },
  ribbon: {
    ...edge,
    borderBottomWidth: 4,
    borderRadius: 14,
    padding: 10,
    backgroundColor: '#fffdf7',
  },
  pin: { width: 44, height: 54, alignItems: 'center', transform: [{ rotate: '-8deg' }] },
  tail: { ...edge, width: 14, height: 24, position: 'absolute', bottom: 2 },
  medal: {
    ...edge,
    borderBottomWidth: 4,
    width: 42,
    height: 42,
    borderRadius: 22,
    alignItems: 'center',
    justifyContent: 'center',
  },
  face: {
    width: 31,
    height: 31,
    borderRadius: 16,
    borderWidth: 1,
    borderColor: ink,
    alignItems: 'center',
    justifyContent: 'center',
    gap: 2,
  },
  eyes: { flexDirection: 'row', gap: 7, alignItems: 'center' },
  eye: { backgroundColor: ink, width: 4, height: 7, borderRadius: 2 },
  wink: { width: 7, height: 3, transform: [{ rotate: '20deg' }] },
  smile: {
    width: 11,
    height: 5,
    backgroundColor: ink,
    borderBottomLeftRadius: 7,
    borderBottomRightRadius: 7,
  },
});
