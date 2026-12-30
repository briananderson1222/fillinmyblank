import type { Inbox, Move, Result, Turn } from '@fimb/contracts';

const prompts = [
  'Give me liberty or give me ____.',
  'We spent the entire wedding budget on ____.',
  'The museum just paid millions for ____.',
  'My five-year plan revolves around ____.',
  'The group chat went silent after someone suggested ____.',
  'My landlord now charges extra for ____.',
];
const cards = [
  'a perfectly timed sneeze',
  'my emergency lasagna',
  'a lukewarm apology',
  'a rich uncle',
  'a suspiciously long receipt',
  'a haunted air fryer',
  'a tiny parade',
  'a matching tattoo',
  'a second breakfast',
  'a very persuasive pigeon',
  'a half-priced kayak',
  'a secret handshake',
  'barbecue wings',
  'my emotional support gravy',
  'a voice note from Mom',
  'a shared enemy',
  'one perfect curly fry',
  'a suspiciously cheap boat',
  'a retired racehorse',
  'free refills',
  'a second, smaller couch',
  'a legally binding pinky swear',
  'competitive ghosting',
  'a passport for the dog',
  'an unread terms of service agreement',
  'a jar of airport air',
  'an airtight alibi',
  'a well-timed power outage',
];

// Snapshots keep already-dealt hands stable across releases.
type Entry = { player: string; cards: string[]; answer?: { id: string; card: string } };
type Seat = {
  id: string;
  owner: string;
  prompts: string[];
  prompt?: string;
  entries: Entry[];
  last?: Result;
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
function shuffled<T>(source: T[], random: Random) {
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
function complete(seat: Seat) {
  return seat.entries.length >= 2 && seat.entries.every((e) => e.answer);
}
// Called only with a transaction-local copy. Each action consumes its slot once.
export function advance(state: Circle, actor: string, move: Move, random: Random) {
  const seat = state.seats.find((s) => s.id === move.seat);
  if (!seat) throw new RuleError('Round ended. Refresh your inbox.');
  if (move.kind === 'play') {
    const entry = seat.entries.find((e) => e.player === actor);
    if (!entry || entry.answer || !entry.cards[move.index]) throw new RuleError('Card unavailable');
    entry.answer = { id: random.id(), card: entry.cards[move.index] };
    return;
  }
  if (actor !== seat.owner) throw new RuleError('Only the judge can do that');
  if (move.kind === 'post') {
    if (state.players.length < 3 || seat.prompt || !seat.prompts[move.index])
      throw new RuleError('Cannot post this blank');
    seat.prompt = seat.prompts[move.index];
    const others = state.players.filter((p) => p.id !== actor);
    const deck = shuffled(cards, random);
    seat.entries = shuffled(others, random).map((p) => ({
      player: p.id,
      cards: deck.splice(0, 4),
    }));
    return;
  }
  const winning = seat.entries.find((e) => e.answer?.id === move.answer);
  const player = state.players.find((p) => p.id === winning?.player);
  if (!complete(seat) || !seat.prompt || !winning?.answer || !player)
    throw new RuleError('Verdict unavailable');
  player.stars++;
  const last = { winner: player.name, prompt: seat.prompt, card: winning.answer.card };
  Object.assign(seat, fresh(actor, random, seat.prompt), { prompt: undefined, last });
}
function turn(seat: Seat, actor: string): Turn {
  if (seat.owner === actor) {
    if (!seat.prompt) return { kind: 'choose', prompts: seat.prompts };
    const answers = seat.entries.flatMap((e) => (e.answer ? [e.answer] : []));
    if (complete(seat)) return { kind: 'judge', answers };
    return { kind: 'collect', count: answers.length, total: seat.entries.length };
  }
  const entry = seat.entries.find((e) => e.player === actor);
  if (!entry) return { kind: 'idle' };
  return entry.answer
    ? { kind: 'sent', card: entry.answer.card }
    : { kind: 'answer', cards: entry.cards };
}
export function inbox(state: Circle, actor: string, invite: string): Inbox {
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
      last: s.last,
      turn: turn(s, actor),
    })),
  };
}
