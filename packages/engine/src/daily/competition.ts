import type { DailyMove, DailyCard, DailyRound, DailyTurn } from '@fimb/contracts';
import type { Random } from '../index.ts';
import type { editorialDeck } from './deck.ts';

export type DailyDeck = ReturnType<typeof editorialDeck>;
type Candidate = DailyCard & { entries: number; votes: number; appearances: number };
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

// Rank by votes per eligible ballot. Equal text shares a score and all
// tied entrants get the midpoint of their percentile interval.
function results(cards: Candidate[], mine?: DailyEntry): DailyTurn {
  if (cards.length < 3 || cards.some((c) => c.appearances < 2)) return { kind: 'unranked' };
  const compare = (a: Candidate, b: Candidate) => a.votes * b.appearances - b.votes * a.appearances;
  const best = cards.reduce((a, b) => (compare(a, b) >= 0 ? a : b));
  const winners = cards.filter((c) => compare(c, best) === 0).map((c) => c.text);
  const own = cards.find((c) => c.id === mine?.card);
  if (!own) return { kind: 'results', winners };
  let total = 0;
  let below = 0;
  for (const card of cards) {
    total += card.entries;
    const diff = compare(card, own);
    below += card.entries * (diff < 0 ? 1 : diff === 0 ? 0.5 : 0);
  }
  return {
    kind: 'results',
    winners,
    mine: { card: own.text, percentile: Math.round((100 * below) / total) },
  };
}

export function dailyView(
  state: DailyState,
  actor: string,
  mine: DailyEntry | undefined,
  now: number,
  deck: DailyDeck,
): DailyRound {
  const { id, start, prompt, pool } = state;
  const phase = Math.floor((now - start) / dayMs);
  if (phase < 0 || phase > 2) throw new DailyConflict();
  const closesAt = start + (phase + 1) * dayMs;
  if (deck.withdrawn(state.packIds, now)) return { id, closesAt, turn: { kind: 'withdrawn' } };
  const submitted = pool.filter((c) => c.entries);
  const own = submitted.find((c) => c.id === mine?.card);
  let turn: DailyTurn;
  if (phase === 0) {
    if (own) turn = { kind: 'entered', card: own.text };
    else if (submitted.reduce((n, c) => n + c.entries, 0) >= dailyLimit) turn = { kind: 'full' };
    else turn = { kind: 'enter', cards: ordered(state, actor, 'enter').slice(0, 4) };
  } else if (phase === 1) {
    if (!own) turn = { kind: 'missed' };
    else if (submitted.length < 3) turn = { kind: 'unranked' };
    else if (mine?.voted) turn = { kind: 'voted' };
    else {
      const options = new Set(submitted.filter((c) => c !== own).map((c) => c.id));
      turn = {
        kind: 'vote',
        cards: ordered(state, actor, 'vote').filter((c) => options.has(c.id)),
      };
    }
  } else turn = results(submitted, mine);
  return { id, closesAt, prompt, turn };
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
    choice.entries++;
    return { card: choice.id, voted: false };
  }
  if (!mine) throw new DailyConflict();
  for (const card of state.pool) {
    if (!card.entries || card.id === mine.card) continue;
    card.appearances++;
    if (card.id === move.card) card.votes++;
  }
  return { ...mine, voted: true };
}
