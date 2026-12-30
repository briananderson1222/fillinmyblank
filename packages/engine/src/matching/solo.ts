import type { MatchingCommand, MatchingView } from '@fimb/contracts';
import {
  type Circle,
  empty,
  inbox,
  join,
  playTurn,
  type Random,
  RuleError,
  startPractice,
} from '../index.ts';

export type BotCareer = {
  rounds: number;
  wins: number;
  table?: { id: string; circle: Circle };
};

// A persistent table shares practice's deck and characters.
// No bot gets a session, a player row, an event, or a human leaderboard entry.
export function botTable(
  career: BotCareer,
  actor: string,
  command: MatchingCommand | undefined,
  random: Random,
  view: MatchingView,
) {
  const current = career.table;
  const stale = () => new RuleError('Table changed. Refresh your games.');
  if (command?.kind === 'startBots' || command?.kind === 'rematchBots') {
    if (command.kind === 'rematchBots' && current?.id !== command.circleId) throw stale();
    if (!current || command.kind === 'rematchBots') {
      const circle = empty();
      join(circle, actor, 'You', random);
      const count = command.kind === 'startBots' ? command.botCount : current?.circle.bots?.length;
      startPractice(circle, random, count);
      career.table = { id: random.id(), circle };
    }
  } else if (command) {
    if (!current || !('circleId' in command) || command.circleId !== current.id) throw stale();
    if (command.kind === 'leave') delete career.table;
    else if (command.kind === 'move') {
      const circle = current.circle;
      const before = circle.players[0].stars;
      playTurn(circle, actor, command.move, random, 0);
      if (command.move.kind === 'crown' || command.move.kind === 'play') career.rounds++;
      career.wins += circle.players[0].stars - before;
    } else throw stale();
  }
  view.solo = {
    circleId: career.table?.id,
    rounds: career.rounds,
    wins: career.wins,
    level: 1 + Math.floor((career.rounds + career.wins * 2) / 10),
  };
  if (career.table) {
    const { id, circle } = career.table;
    view.games.push({
      circleId: id,
      title: 'Bot table',
      mode: 'quick',
      people: 1,
      solo: true,
      bots: circle.players.slice(1).map((p) => p.name),
      others: [],
      inbox: inbox(circle, actor, '', 0),
    });
  }
}
