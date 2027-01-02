import {
  botNames,
  defaultBotCount,
  minBotCount,
  maxBotCount,
  type Inbox,
  type Move,
  type Result,
  type Turn,
} from '@fimb/contracts';
import { packs, selectPacks } from './evergreen.ts';
import { draw } from './draw.ts';
export { packCatalog, selectPacks } from './evergreen.ts';

// Snapshots keep already-dealt hands stable across releases.
type Entry = {
  player: string;
  cards: string[];
  passed?: boolean;
  departed?: string;
  answer?: { id: string; card: string };
};
type Seat = {
  id: string;
  owner: string;
  prompts: string[];
  prompt?: string;
  entries: Entry[];
  postedAt?: number;
  ballotAt?: number;
  last?: Result;
  // Private attribution survives ordinary departure and name reuse.
  lastWinner?: string;
  // Membership may change before the verdict. Never serialize this list to clients.
  lastAudience?: string[];
};
export type Circle = {
  version: 1;
  titleAuthor?: string;
  bots?: string[];
  players: { id: string; name: string; stars: number; shareLines?: boolean; shareStyle?: true }[];
  seats: Seat[];
};
export type Random = { id: () => string; index: (max: number) => number };
export class RuleError extends Error {}
export function empty(): Circle {
  return { version: 1, players: [], seats: [] };
}
function shuffled<T>(source: readonly T[], random: Random) {
  const list = [...source];
  for (let i = list.length - 1; i > 0; i--) {
    const j = random.index(i + 1);
    [list[i], list[j]] = [list[j], list[i]];
  }
  return list;
}
function fresh(
  owner: string,
  random: Random,
  eligible: readonly string[],
  previous?: string,
): Seat {
  return {
    id: random.id(),
    owner,
    prompts: draw(selectPacks(eligible).prompts, 3, random, previous),
    entries: [],
  };
}
// Admission only appends this pair. It never redeals an existing hand or audience.
export type Join = { player: Circle['players'][number]; seat: Seat };
export function prepareJoin(
  state: Pick<Circle, 'players' | 'bots'>,
  id: string,
  name: string,
  random: Random,
  eligible: readonly string[] = [],
): Join {
  if (state.bots) throw new RuleError('Practice is solo');
  if (state.players.length >= 8) throw new RuleError('This group is full (8 players max).');
  if (state.players.some((p) => p.id === id || p.name.toLowerCase() === name.toLowerCase()))
    throw new RuleError('That nickname is taken in this group. Try another.');
  return { player: { id, name, stars: 0 }, seat: fresh(id, random, eligible) };
}
export function applyJoin(state: Circle, addition: Join) {
  state.players.push(addition.player);
  state.seats.push(addition.seat);
}
export function join(
  state: Circle,
  id: string,
  name: string,
  random: Random,
  eligible: readonly string[] = [],
) {
  applyJoin(state, prepareJoin(state, id, name, random, eligible));
}
const day = 86_400_000;
export function roundDeadline(start: number) {
  return start + 2 * day;
}
// A visit needs only the presence of a prompt, submitted answers and the
// viewer’s outstanding hand. Use the same clock and ballot rules as a move.
export type VisitSeat = {
  mine: boolean;
  prompt: boolean;
  postedAt: number | null;
  ballotAt: number | null;
  entries: { passed?: true; answer?: true; pending?: true }[];
};

function phase(seat: Seat | VisitSeat, now: number) {
  if (!seat.prompt) return 'new';
  if (seat.entries.filter((entry) => !entry.passed).length < 2) return 'expired';
  if (seat.ballotAt != null && now >= seat.ballotAt)
    return now >= roundDeadline(seat.ballotAt) ? 'expired' : 'judge';
  // A completed ballot from an older snapshot remains playable.
  if (seat.entries.every((entry) => entry.answer || entry.passed)) return 'judge';
  if (seat.postedAt != null && now >= roundDeadline(seat.postedAt)) return 'expired';
  return 'collect';
}

function enoughToClose(seat: Seat | VisitSeat) {
  return seat.entries.filter((entry) => entry.answer).length >= 3;
}

export function busyInbox(seats: VisitSeat[], now: number) {
  return seats.some((seat) => {
    const stage = phase(seat, now);
    if (!seat.mine) return stage === 'collect' && seat.entries.some((entry) => entry.pending);
    if (stage === 'new') return seats.length >= 3;
    return stage === 'judge' || stage === 'expired' || enoughToClose(seat);
  });
}

function scheduleBallot(seat: Seat, now: number) {
  seat.postedAt ??= now;
  if (seat.entries.filter((entry) => entry.answer).length < 2) return;
  // A second answer during the grace day opens the ballot immediately.
  seat.ballotAt = seat.entries.every((entry) => entry.answer || entry.passed)
    ? now
    : Math.max(now, seat.postedAt + day);
}

// Called only with a transaction-local copy. Each action consumes its slot once.
export function advance(
  state: Circle,
  actor: string,
  move: Move,
  random: Random,
  now: number,
  eligible: readonly string[] = [],
) {
  const seat = state.seats.find((s) => s.id === move.seat);
  if (!seat) throw new RuleError('That round already wrapped up. Refresh your games to catch up.');
  const stage = phase(seat, now);
  if (move.kind === 'renew' && stage === 'expired' && actor === seat.owner) {
    state.seats[state.seats.indexOf(seat)] = fresh(actor, random, eligible, seat.prompt);
    return;
  }
  if (stage === 'expired' || move.kind === 'renew')
    throw new RuleError('Round unavailable. Refresh your games.');
  if (move.kind === 'play' || move.kind === 'pass') {
    const entry = seat.entries.find((e) => e.player === actor && !e.departed);
    if (stage !== 'collect' || !entry || entry.answer || entry.passed)
      throw new RuleError('Round changed. Refresh your games.');
    if (move.kind === 'pass') entry.passed = true;
    else {
      if (!entry.cards[move.index]) throw new RuleError('Card unavailable');
      entry.answer = { id: random.id(), card: entry.cards[move.index] };
    }
    scheduleBallot(seat, now);
    return;
  }
  if (actor !== seat.owner) throw new RuleError('Only this blank’s judge can do that.');
  if (move.kind === 'openBallot') {
    if (state.bots || stage !== 'collect' || !enoughToClose(seat))
      throw new RuleError('Round changed. Refresh your games.');
    seat.ballotAt = now;
    return;
  }
  if (move.kind === 'post') {
    if (state.players.length < 3 || seat.prompt || !seat.prompts[move.index])
      throw new RuleError('Can’t post this blank right now. Refresh your games to check.');
    seat.prompt = seat.prompts[move.index];
    seat.postedAt = now;
    const others = state.players.filter((p) => p.id !== actor);
    const deck = draw(selectPacks(eligible).answers, others.length * 4, random);
    seat.entries = shuffled(others, random).map((p) => ({
      player: p.id,
      cards: deck.splice(0, 4),
    }));
    return;
  }
  const winning = seat.entries.find((e) => e.answer?.id === move.answer);
  const player = state.players.find((p) => p.id === winning?.player);
  const winner = winning?.departed ?? player?.name;
  if (stage !== 'judge' || !seat.prompt || !winning?.answer || !winner)
    throw new RuleError('Can’t crown a winner yet. Refresh your games to check.');
  if (player && !winning.departed) player.stars++;
  const last = { winner, prompt: seat.prompt, card: winning.answer.card };
  const lastAudience = [
    seat.owner,
    ...seat.entries.filter((entry) => !entry.departed).map((entry) => entry.player),
  ];
  state.seats[state.seats.indexOf(seat)] = {
    ...fresh(actor, random, eligible, seat.prompt),
    last,
    lastWinner: winning.player,
    lastAudience,
  };
}
function ballotAnswers(seat: Seat) {
  return seat.entries.flatMap((e) => (e.answer ? [e.answer] : []));
}
function turn(seat: Seat, actor: string, now: number, timed = false): Turn {
  const stage = phase(seat, now);
  if (stage === 'expired') return { kind: seat.owner === actor ? 'expired' : 'idle' };
  if (seat.owner === actor) {
    if (!seat.prompt) return { kind: 'choose', prompts: seat.prompts };
    const answers = ballotAnswers(seat);
    if (stage === 'judge')
      return {
        kind: 'judge',
        answers,
        ...(timed && seat.ballotAt !== undefined && { closesAt: roundDeadline(seat.ballotAt) }),
      };
    return {
      kind: 'collect',
      count: answers.length,
      ...(enoughToClose(seat) && { canJudge: true as const }),
      total: seat.entries.filter((entry) => !entry.passed).length,
    };
  }
  const entry = seat.entries.find((e) => e.player === actor && !e.departed);
  if (!entry || (stage === 'judge' && !entry.answer)) return { kind: 'idle' };
  if (entry.passed) return { kind: 'passed' };
  return entry.answer
    ? { kind: 'sent', card: entry.answer.card }
    : { kind: 'answer', cards: entry.cards };
}
export function inbox(state: Circle, actor: string, invite: string, now: number): Inbox {
  const me = state.players.find((p) => p.id === actor);
  if (!me) throw new RuleError('Unknown player');
  return {
    name: me.name,
    stars: me.stars,
    invite: state.bots ? '' : invite,
    practice: state.bots
      ? {
          scores: state.players.map(({ id, name, stars }) => ({
            name,
            stars,
            bot: state.bots?.includes(id) ?? false,
          })),
        }
      : undefined,
    seats: state.seats.map((s) => ({
      id: s.id,
      owner: state.players.find((p) => p.id === s.owner)?.name ?? '',
      mine: s.owner === actor,
      prompt: s.prompt,
      last: s.lastAudience?.includes(actor) ? s.last : undefined,
      turn: turn(s, actor, state.bots ? 0 : now, !state.bots),
    })),
  };
}

// Each bot recognizes its themed deck as well as related cards in the house mix.
// Build the index once from shipped text, never from players' hands or identities.
function preference(packId: string, taste: RegExp) {
  const pack = packs.find(({ id }) => id === packId);
  if (!pack) throw new Error('Missing bot deck');
  const theme = new Set([...pack.prompts, ...pack.answers]);
  return (card: string) => theme.has(card) || taste.test(card);
}

const preferences = {
  Pip: preference(
    'paws',
    /pigeon|goose|dog|horse|raccoon|squirrel|hamster|parrot|kitten|puppy|\bcat\b/i,
  ),
  Dot: preference(
    'leftovers',
    /cake|cheese|gravy|fry|fries|food|lasagna|olive|ravioli|egg|snack|fridge|kitchen/i,
  ),
  Kit: preference(
    'space',
    /space|moon|rocket|orbit|planet|star|asteroid|galax|robot|laser|satellite|mars|cosmic|gravity|alien/i,
  ),
  Ace: preference(
    'sports',
    /coach|trophy|score|team|ball|medal|race|stadium|helmet|sport|gym|game|champion|goal|skate/i,
  ),
  Bea: preference(
    'school',
    /school|teacher|homework|class|book|lesson|report|desk|test|library|principal|recess|pencil/i,
  ),
  Max: preference(
    'castle',
    /king|queen|castle|dragon|knight|wizard|throne|crown|royal|magic|treasure|sword|potion/i,
  ),
  Lou: preference(
    'show',
    /stage|show|band|sing|song|music|dance|party|concert|parade|piano|drum|movie|comedy|audience/i,
  ),
} satisfies Record<(typeof botNames)[number], (card: string) => boolean>;

// A single human and sessionless computer players. Freeze their clock between turns.
export function startPractice(state: Circle, random: Random, count = defaultBotCount) {
  if (state.players.length !== 1) throw new RuleError('Practice requires a new game');
  if (!Number.isInteger(count) || count < minBotCount || count > maxBotCount)
    throw new RuleError('Choose 2 to 7 bots.');
  state.bots = botNames.slice(0, count).map((name) => {
    const id = random.id();
    join(state, id, `${name} · BOT`, random);
    return id;
  });
  playBots(state, random);
}

// Ranking sees only the available text. A ballot never carries author information.
export function favorite(cards: string[], persona: number, random: Random) {
  const likes = preferences[botNames[persona]];
  const weights = cards.map((card) => 1 + random.index(5) + (likes(card) ? 4 : 0));
  const best = Math.max(...weights);
  const ties = weights.flatMap((weight, i) => (weight === best ? [i] : []));
  return ties[random.index(ties.length)];
}

function playBots(state: Circle, random: Random) {
  const bots = state.bots;
  if (!bots) return;
  // Finish the current ballot, deal a new prompt, then submit each bot hand once.
  // No recursive turns, fake sessions, extra queries, or background jobs.
  for (const [persona, bot] of bots.entries()) {
    const seat = state.seats.find((s) => s.owner === bot);
    if (!seat) throw new RuleError('Missing practice seat');
    const stage = phase(seat, 0);
    if (stage === 'judge') {
      const answers = ballotAnswers(seat);
      const index = favorite(
        answers.map((a) => a.card),
        persona,
        random,
      );
      advance(state, bot, { kind: 'crown', seat: seat.id, answer: answers[index].id }, random, 0);
    } else if (stage === 'expired') {
      advance(state, bot, { kind: 'renew', seat: seat.id }, random, 0);
    }
  }
  for (const [persona, bot] of bots.entries()) {
    const seat = state.seats.find((s) => s.owner === bot);
    if (seat && !seat.prompt)
      advance(
        state,
        bot,
        { kind: 'post', seat: seat.id, index: favorite(seat.prompts, persona, random) },
        random,
        0,
      );
  }
  // Only submissions remain. Keep bot and seat order for random draws.
  const pending = state.seats.filter((seat) =>
    seat.entries.some((entry) => !entry.answer && !entry.passed && bots.includes(entry.player)),
  );
  for (const [persona, bot] of bots.entries()) {
    for (const seat of pending) {
      const view = turn(seat, bot, 0);
      if (view.kind === 'answer')
        advance(
          state,
          bot,
          { kind: 'play', seat: seat.id, index: favorite(view.cards, persona, random) },
          random,
          0,
        );
    }
  }
}

export function playTurn(
  state: Circle,
  actor: string,
  move: Move,
  random: Random,
  now: number,
  eligible: readonly string[] = [],
) {
  advance(state, actor, move, random, state.bots ? 0 : now, state.bots ? [] : eligible);
  if (state.bots) playBots(state, random);
}

export { leave, erasePlayer } from './leave.ts';
export {
  earnReward,
  profileRewards,
  rewardCapped,
  rewardPeriod,
  weeklyRace,
  rewardRules,
  type PlayRun,
  type RewardKind,
  type RewardTotals,
  type RewardWeek,
} from './progression/index.ts';
export * from './highlights/index.ts';
export { editorialDeck, previewPack, cardKey } from './daily/deck.ts';
export {
  dailyStart,
  dayMs,
  dailyLimit,
  openDaily,
  dailyView,
  playDaily,
  DailyConflict,
  type DailyDeck,
  type DailyEntry,
  type DailyState,
} from './daily/competition.ts';
export * from './matching/index.ts';
export * from './safety.ts';
export { dailyChallenge } from './daily/rotation.ts';
