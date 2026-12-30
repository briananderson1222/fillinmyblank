import type { DailyPack as Pack } from '@fimb/contracts';
import { answers, prompts, packs } from '../evergreen.ts';
import { draw } from '../draw.ts';
import { dailyChallenge } from './rotation.ts';
import type { Random } from '../index.ts';

type Card = { text: string; pack?: string };

export function cardKey(text: string) {
  return text
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '');
}

let evergreen: Set<string> | undefined;

function freshCards(scheduled: Pack[], field: 'prompts' | 'answers') {
  if (!scheduled.length) return [];
  evergreen ??= new Set(packs.flatMap((p) => [...p.prompts, ...p.answers]).map(cardKey));
  const seen = new Set<string>();
  const cards: Card[] = [];
  for (const pack of scheduled) {
    for (const text of pack[field]) {
      const key = cardKey(text);
      if (!key || evergreen.has(key) || seen.has(key)) continue;
      seen.add(key);
      cards.push({ text, pack: pack.id });
    }
  }
  return cards;
}

// Capture text and provenance once. Normal calendar changes only affect future deals.
export function editorialDeck(calendar: readonly Pack[] = [], locale = 'en-US') {
  function active(now: number) {
    return calendar.filter(
      (p) =>
        p.release.status === 'scheduled' &&
        p.release.reviewedBy.trim() &&
        p.release.reviewedAt <= now &&
        p.locale === locale &&
        p.startsAt <= now &&
        now < p.endsAt &&
        now < p.expiresAt,
    );
  }
  function promptChoices(now: number, random: Random, count: number, previous?: string) {
    const exclude = cardKey(previous ?? '');
    const special = freshCards(active(now), 'prompts').filter((c) => cardKey(c.text) !== exclude);
    const choices: Card[] = draw(prompts, count + 1, random)
      .filter((text) => cardKey(text) !== exclude)
      .slice(0, count)
      .map((text) => ({ text }));
    if (special.length) choices[random.index(count)] = special[random.index(special.length)];
    return choices;
  }
  function deal(
    now: number,
    random: Random,
    players: number,
    size: number,
    prompt?: Card,
    daily?: string[],
  ) {
    const fresh = draw(freshCards(active(now), 'answers'), players, random);
    const base = daily ?? draw(answers, players * size, random);
    const packs = new Set<string>();
    if (prompt?.pack) packs.add(prompt.pack);
    const hands = Array.from({ length: players }, () => {
      const card = fresh.pop();
      if (card?.pack) packs.add(card.pack);
      const hand = base.splice(0, size - Number(!!card));
      if (card) hand.splice(random.index(size), 0, card.text);
      return hand;
    });
    return { hands, packIds: [...packs] };
  }
  return {
    prompts(now: number, random: Random, previous?: string) {
      return promptChoices(now, random, 3, previous);
    },
    forCircle(now: number, random: Random, respondents: number, posted?: Card) {
      if (!Number.isInteger(respondents) || respondents < 1 || respondents > 7)
        throw new RangeError('Expected 1–7 hands');
      return deal(now, random, respondents, 4, posted);
    },
    forDaily(now: number, random: Random) {
      const challenge = dailyChallenge(now);
      const special = freshCards(active(now), 'prompts');
      const prompt = special.length
        ? special[random.index(special.length)]
        : { text: challenge.prompt };
      return { prompt: prompt.text, ...deal(now, random, 1, 7, prompt, challenge.answers) };
    },
    withdrawn(packIds: readonly string[], now: number) {
      return calendar.some(
        (p) =>
          p.release.status === 'withdrawn' &&
          p.release.withdrawnAt <= now &&
          packIds.includes(p.id),
      );
    },
  };
}

export function previewPack(pack: Pack) {
  return [
    ...pack.answers.flatMap((card) =>
      prompts.slice(0, 10).map((prompt) => prompt.replace('____', () => card)),
    ),
    ...pack.prompts.flatMap((prompt) =>
      answers.slice(0, 10).map((card) => prompt.replace('____', () => card)),
    ),
  ];
}
