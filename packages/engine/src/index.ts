import type { Inbox, Move, Result, Turn } from '@fimb/contracts';
import { answers, prompts } from './evergreen.ts';

// Snapshots keep already-dealt hands stable across releases.
type Entry = {
  player: string;
  cards: string[];
  passed?: boolean;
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
  // Membership may change before the verdict. Never serialize this list to clients.
  lastAudience?: string[];
};
export type Circle = {
  version: 1;
  players: { id: string; name: string; stars: number }[];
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
function fresh(owner: string, random: Random, previous?: string): Seat {
  return {
    id: random.id(),
    owner,
    prompts: shuffled(
      prompts.filter((x) => x !== previous),
      random,
    ).slice(0, 3),
    entries: [],
  };
}
export function join(state: Circle, id: string, name: string, random: Random) {
  if (state.players.length >= 8) throw new RuleError('Circle full');
  if (state.players.some((p) => p.id === id || p.name.toLowerCase() === name.toLowerCase()))
    throw new RuleError('Name already in use');
  state.players.push({ id, name, stars: 0 });
  state.seats.push(fresh(id, random));
}
const day = 86_400_000;
function phase(seat: Seat, now: number) {
  if (!seat.prompt) return 'new';
  if (seat.entries.filter((entry) => !entry.passed).length < 2) return 'expired';
  if (seat.ballotAt !== undefined && now >= seat.ballotAt)
    return now >= seat.ballotAt + 2 * day ? 'expired' : 'judge';
  // A completed ballot from an older snapshot remains playable.
  if (seat.entries.every((entry) => entry.answer || entry.passed)) return 'judge';
  if (seat.postedAt !== undefined && now >= seat.postedAt + 2 * day) return 'expired';
  return 'collect';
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
export function advance(state: Circle, actor: string, move: Move, random: Random, now: number) {
  const seat = state.seats.find((s) => s.id === move.seat);
  if (!seat) throw new RuleError('Round ended. Refresh your inbox.');
  const stage = phase(seat, now);
  if (move.kind === 'renew' && stage === 'expired' && actor === seat.owner) {
    state.seats[state.seats.indexOf(seat)] = fresh(actor, random, seat.prompt);
    return;
  }
  if (stage === 'expired' || move.kind === 'renew')
    throw new RuleError('Round unavailable. Refresh your games.');
  if (move.kind === 'play' || move.kind === 'pass') {
    const entry = seat.entries.find((e) => e.player === actor);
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
  if (actor !== seat.owner) throw new RuleError('Only the judge can do that');
  if (move.kind === 'post') {
    if (state.players.length < 3 || seat.prompt || !seat.prompts[move.index])
      throw new RuleError('Cannot post this blank');
    seat.prompt = seat.prompts[move.index];
    seat.postedAt = now;
    const others = state.players.filter((p) => p.id !== actor);
    const deck = shuffled(answers, random);
    seat.entries = shuffled(others, random).map((p) => ({
      player: p.id,
      cards: deck.splice(0, 4),
    }));
    return;
  }
  const winning = seat.entries.find((e) => e.answer?.id === move.answer);
  const player = state.players.find((p) => p.id === winning?.player);
  if (stage !== 'judge' || !seat.prompt || !winning?.answer || !player)
    throw new RuleError('Verdict unavailable');
  player.stars++;
  const last = { winner: player.name, prompt: seat.prompt, card: winning.answer.card };
  const lastAudience = [seat.owner, ...seat.entries.map((entry) => entry.player)];
  state.seats[state.seats.indexOf(seat)] = {
    ...fresh(actor, random, seat.prompt),
    last,
    lastAudience,
  };
}
function turn(seat: Seat, actor: string, now: number): Turn {
  const stage = phase(seat, now);
  if (stage === 'expired') return { kind: seat.owner === actor ? 'expired' : 'idle' };
  if (seat.owner === actor) {
    if (!seat.prompt) return { kind: 'choose', prompts: seat.prompts };
    const answers = seat.entries.flatMap((e) => (e.answer ? [e.answer] : []));
    if (stage === 'judge') return { kind: 'judge', answers };
    return {
      kind: 'collect',
      count: answers.length,
      total: seat.entries.filter((entry) => !entry.passed).length,
    };
  }
  const entry = seat.entries.find((e) => e.player === actor);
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
    invite,
    seats: state.seats.map((s) => ({
      id: s.id,
      owner: state.players.find((p) => p.id === s.owner)?.name ?? '',
      mine: s.owner === actor,
      prompt: s.prompt,
      last: s.lastAudience?.includes(actor) ? s.last : undefined,
      turn: turn(s, actor, now),
    })),
  };
}
