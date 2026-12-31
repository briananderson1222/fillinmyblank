import type { MatchGame, MatchingView } from '@fimb/contracts';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { gold, ink, paper } from '../card-motion';
import { BotStart } from './BotStart';
import { Button, s } from '../home/play';
import { BotFace, botFor, cast, Lineup } from './cast';
import { Avatar } from '../home/avatar';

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
      <View style={art.row}>
        {solo.circleId && <Lineup bots={cast.slice(0, 2)} size={44} />}
        <Text accessibilityRole="header" style={s.h2}>
          Bot table
        </Text>
      </View>
      <Text style={s.label}>
        Bot level {solo.level} · {solo.wins} wins · {solo.rounds} rounds
      </Text>
      <Text style={s.body}>Play 10 rounds to level up. A win counts as 3.</Text>
      {solo.circleId ? (
        <Button title="Resume bot table" color={gold} act={resume} disabled={busy} />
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
      {game.inbox.practice?.scores.map((player, i) => {
        const bot = player.bot && botFor(player.name);
        return (
          <Pressable
            key={player.name}
            accessibilityRole="tab"
            accessibilityState={{ selected: i === selected, disabled: busy }}
            accessibilityLabel={`${player.name}, ${player.stars} stars${bot ? `, ${bot.taste}` : ''}`}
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
            {bot ? <BotFace bot={bot} size={38} /> : <Avatar id="sprout" size={38} />}
            <Text style={[s.label, { fontSize: 14, color: i === selected ? ink : paper }]}>
              {player.name.replace(' · BOT', '')} ★ {player.stars}
            </Text>
          </Pressable>
        );
      })}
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
    alignItems: 'center',
    minHeight: 48,
    minWidth: 62,
    maxWidth: '100%',
    justifyContent: 'center',
    borderRadius: 14,
    padding: 4,
  },
  row: {
    flexDirection: 'row',
    justifyContent: 'center',
    alignItems: 'center',
    gap: 10,
    flexWrap: 'wrap',
  },
});
