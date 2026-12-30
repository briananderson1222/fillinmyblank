import type { MatchGame, MatchingView } from '@fimb/contracts';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, mint, paper } from '../card-motion';
import { Crown } from '../crown';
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
  play,
  busy,
}: {
  solo: NonNullable<MatchingView['solo']>;
  play: () => void;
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
        Pip &amp; Dot
      </Text>
      <Text style={s.body}>
        Play against two bots across three blanks. Pip loves weird characters; Dot’s a sucker for
        food and everyday disasters.
      </Text>
      <Text style={s.label}>
        Bot level {solo.level} · {solo.wins} wins · {solo.rounds} rounds
      </Text>
      <Text style={s.body}>
        Unranked. Level up every 10 rounds. Each win counts for 2 extra rounds.
      </Text>
      <Button
        title={solo.circleId ? 'Resume bot table' : 'Play with 2 bots'}
        color={gold}
        act={play}
        disabled={busy}
      />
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
            s.button,
            {
              flexGrow: 1,
              backgroundColor: i === selected ? gold : paper,
              opacity: pressed ? 0.8 : 1,
            },
          ]}
          onPress={() => choose(i)}
        >
          <Text style={s.label}>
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
