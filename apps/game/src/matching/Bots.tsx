import type { MatchGame, MatchingView } from '@fimb/contracts';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { Crown } from '../crown';
import { BotStart } from './BotStart';
import { Button, s } from '../home/play';

// Two paper robots. Their mood and taste are permanent, never a clue
// about which submission came from which opponent.
function Robot({ dot = false }: { dot?: boolean }) {
  return (
    <View
      style={[
        art.head,
        {
          backgroundColor: dot ? gold : mint,
          borderRadius: dot ? 30 : 14,
          transform: [{ rotate: dot ? '9deg' : '-9deg' }],
        },
      ]}
    >
      <View style={art.antenna} />
      <View style={art.lamp} />
      <View style={art.eyes}>
        <View style={art.eye} />
        <View style={[art.eye, dot && art.wink]} />
      </View>
      <View style={[art.mouth, dot && { borderRadius: 9 }]} />
    </View>
  );
}

export function BotCard({
  solo,
  start,
  resume,
  busy,
}: {
  solo: NonNullable<MatchingView['solo']>;
  start: (botCount: number) => void;
  resume: () => void;
  busy: boolean;
}) {
  return (
    <View style={art.card}>
      <View style={art.row} aria-hidden>
        <Robot />
        <Crown width={44} />
        <Robot dot />
      </View>
      <Text accessibilityRole="header" style={s.h2}>
        Bot table
      </Text>
      <Text style={s.label}>
        Bot level {solo.level} · {solo.wins} wins · {solo.rounds} rounds
      </Text>
      <Text style={s.body}>
        Unranked. Level up every 10 rounds. Each win counts for 2 extra rounds.
      </Text>
      {solo.circleId ? (
        <Button compact title="Resume bot table" color={gold} act={resume} disabled={busy} />
      ) : (
        <BotStart play={start} busy={busy} />
      )}
    </View>
  );
}

export function BotSeats({
  game,
  selected,
  choose,
  busy,
}: {
  game: MatchGame;
  selected: number;
  busy: boolean;
  choose: (n: number) => void;
}) {
  return (
    <View style={art.tabs}>
      {game.inbox.practice?.scores.map((player, i) => (
        <Pressable
          key={player.name}
          accessibilityRole="tab"
          accessibilityState={{ selected: i === selected, disabled: busy }}
          accessibilityLabel={`${player.name}, ${player.stars} stars`}
          disabled={busy}
          style={({ pressed }) => [
            art.tab,
            {
              backgroundColor: i === selected ? gold : '#243f50',
              opacity: pressed ? 0.8 : 1,
            },
          ]}
          onPress={() => choose(i)}
        >
          <Text style={[s.label, { fontSize: 14, color: i === selected ? ink : paper }]}>
            {player.name.replace(' · BOT', '')} ★ {player.stars}
          </Text>
        </Pressable>
      ))}
    </View>
  );
}

const art = StyleSheet.create({
  card: {
    gap: 10,
    backgroundColor: paper,
    padding: 16,
    borderRadius: 20,
    borderWidth: 2,
    borderBottomWidth: 5,
    borderColor: ink,
  },
  tabs: { flexDirection: 'row', flexWrap: 'wrap', gap: 4 },
  tab: {
    flexGrow: 1,
    minHeight: 48,
    minWidth: 72,
    maxWidth: 140,
    justifyContent: 'center',
    borderRadius: 14,
    padding: 6,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    marginTop: 13,
  },
  head: {
    width: 60,
    height: 50,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 3,
    borderBottomWidth: 6,
    borderColor: ink,
  },
  eyes: { flexDirection: 'row', gap: 12, alignItems: 'center' },
  eye: { width: 7, height: 11, borderRadius: 4, backgroundColor: ink },
  wink: { height: 4, width: 10, transform: [{ rotate: '-15deg' }] },
  antenna: { position: 'absolute', width: 3, height: 12, top: -13, backgroundColor: ink },
  lamp: {
    position: 'absolute',
    top: -18,
    width: 12,
    height: 12,
    borderRadius: 6,
    borderColor: ink,
    borderWidth: 3,
    backgroundColor: paper,
  },
  mouth: {
    marginTop: 4,
    width: 16,
    height: 8,
    borderBottomLeftRadius: 10,
    borderBottomRightRadius: 10,
    backgroundColor: ink,
  },
});
