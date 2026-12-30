import type { DailyMove, DailyCard, DailyRound, DailyTurn } from '@fimb/contracts';
import type { Random } from '../index.ts';
import type { editorialDeck } from './deck.ts';

export type DailyDeck = ReturnType<typeof editorialDeck>;
type Candidate = DailyCard & {
  entries: number;
  votes: number;
  appearances: number;
  // Optional aggregate counters keep the old fixed-ballot JSON readable.
  expected?: number;
  missed?: number;
};
export interface DailyState {
  id: string;
  start: number;
  seed: string;
  prompt: string;
  packIds: string[];
  pool: Candidate[];
}
export interface DailyEntry {
  card: string;
  voted: boolean;
}
export class DailyConflict extends Error {}
export const dayMs = 86400000;
export const dailyLimit = 512;
export const dailyStart = (now: number) => Math.floor(now / dayMs) * dayMs;

export function openDaily(now: number, deck: DailyDeck, random: Random): DailyState {
  const { prompt, hands, packIds } = deck.forDaily(now, random);
  return {
    id: random.id(),
    seed: random.id(),
    start: dailyStart(now),
    prompt,
    packIds,
    pool: hands[0].map((text) => ({ id: random.id(), text, entries: 0, votes: 0, appearances: 0 })),
  };
}

// Repeatable Fisher-Yates order for this player. The private seed and frozen
// seven-card pool keep the hand stable without writing a row per visitor.
function ordered(state: DailyState, actor: string, kind: 'enter' | 'vote') {
  let seed = 2166136261;
  for (const char of state.seed + actor + kind) {
    seed = Math.imul(seed ^ char.charCodeAt(0), 16777619);
  }
  const cards = state.pool.map(({ id, text }) => ({ id, text }));
  for (let i = cards.length - 1; i > 0; i--) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const j = Math.floor((seed / 4294967296) * (i + 1));
    [cards[i], cards[j]] = [cards[j], cards[i]];
  }
  return cards;
}

// 60 is divisible by every ballot size (2–6). An even split should score
// the same on a two-choice ballot as a six-choice ballot. Compare integers.
const share = (choices: number) => 60 / choices;
const ballots = (cards: Candidate[]) => cards.reduce((n, c) => n + c.votes, 0);

function ranking(submitted: Candidate[], mine?: DailyEntry) {
  // A new answer can't win a busy day with a single lucky burst, or void
  // everybody else's result. Only ballots before its debut count as missed.
  const cards = submitted.filter((c) => c.appearances >= 2 && c.appearances * 3 >= (c.missed ?? 0));
  if (cards.length < 3) return;
  // Old rounds have no missed counters. Preserve their all-or-nothing gate.
  if (submitted.some((c) => c.appearances < 2 && !c.missed)) return;
  const expected = (c: Candidate) => c.expected ?? c.appearances * share(submitted.length - 1);
  const compare = (a: Candidate, b: Candidate) => a.votes * expected(b) - b.votes * expected(a);
  const best = cards.reduce((a, b) => (compare(a, b) >= 0 ? a : b));
  const winners = cards.filter((c) => compare(c, best) === 0).map((c) => c.text);
  const own = submitted.find((c) => c.id === mine?.card);
  if (!own) return { winners };
  if (!cards.includes(own)) return { winners, unplaced: own.text };
  let total = 0;
  let below = 0;
  for (const card of cards) {
    total += card.entries;
    const diff = compare(card, own);
    below += card.entries * (diff < 0 ? 1 : diff === 0 ? 0.5 : 0);
  }
  return { winners, mine: { card: own.text, percentile: Math.round((100 * below) / total) } };
}

export function dailyView(
  state: DailyState,
  actor: string,
  mine: DailyEntry | undefined,
  now: number,
  deck: DailyDeck,
  live = true,
): DailyRound {
  const { id, start, prompt, pool } = state;
  const phase = Math.floor((now - start) / dayMs);
  if (phase < 0 || phase > 2) throw new DailyConflict();
  const closesAt = start + (phase + 1) * dayMs;
  if (deck.withdrawn(state.packIds, now)) return { id, closesAt, turn: { kind: 'withdrawn' } };
  const submitted = pool.filter((c) => c.entries);
  const own = submitted.find((c) => c.id === mine?.card);
  let turn: DailyTurn;
  if (phase === 2) {
    const result = ranking(submitted, mine);
    turn = result ? { kind: 'results', ...result } : { kind: 'unranked' };
  } else if (!own) {
    if (phase === 1) turn = { kind: 'missed' };
    else if (submitted.reduce((n, c) => n + c.entries, 0) >= dailyLimit) turn = { kind: 'full' };
    else turn = { kind: 'enter', cards: ordered(state, actor, 'enter').slice(0, 4) };
  } else if (submitted.length < 3 || (phase === 0 && !live)) {
    turn = phase === 0 ? { kind: 'entered', card: own.text } : { kind: 'unranked' };
  } else if (mine?.voted) {
    const provisional = live && ballots(submitted) >= 5 ? ranking(submitted, mine) : undefined;
    turn = { kind: 'voted', card: own.text, ...(provisional && { provisional }) };
  } else {
    const options = new Set(submitted.filter((c) => c !== own).map((c) => c.id));
    turn = {
      kind: 'vote',
      card: own.text,
      cards: ordered(state, actor, 'vote').filter((c) => options.has(c.id)),
    };
  }
  const voting = turn.kind === 'vote' || turn.kind === 'voted';
  return { id, closesAt: voting ? start + 2 * dayMs : closesAt, prompt, turn };
}

// Mutate only a transaction-local copy. No record maps a voter to their pick.
export function playDaily(
  state: DailyState,
  actor: string,
  mine: DailyEntry | undefined,
  move: DailyMove,
  now: number,
  deck: DailyDeck,
): DailyEntry {
  const { turn } = dailyView(state, actor, mine, now, deck);
  if (
    state.id !== move.round ||
    turn.kind !== move.kind ||
    !turn.cards.some((c) => c.id === move.card)
  )
    throw new DailyConflict();
  if (move.kind === 'enter') {
    const choice = state.pool.find((c) => c.id === move.card);
    if (!choice) throw new DailyConflict();
    if (!choice.entries) choice.missed = ballots(state.pool);
    choice.entries++;
    return { card: choice.id, voted: false };
  }
  if (!mine || turn.kind !== 'vote') throw new DailyConflict();
  // Submitted distinct choices only grow. Count therefore identifies the
  // exact set shown, even when a ballot stays open across midnight. Accept
  // older clients without a count only on the fixed second-day ballot.
  const size = turn.cards.length;
  if (move.ballotSize !== size && (move.ballotSize !== undefined || now < state.start + dayMs))
    throw new DailyConflict();
  for (const card of state.pool) {
    if (!card.entries || card.id === mine.card) continue;
    card.expected = (card.expected ?? card.appearances * share(size)) + share(size);
    card.appearances++;
    if (card.id === move.card) card.votes++;
  }
  return { ...mine, voted: true };
}
