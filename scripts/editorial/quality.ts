import { cardKey, safeLabel, dayMs, dailyChallenge, packCatalog } from '@fimb/engine';
import { slots } from '../../packages/engine/src/evergreen.ts';

type Copy = { prompts: readonly string[]; answers: readonly string[] };

export const wordingKey = (text: string) => cardKey(text.replace(/^(?:a|an|my|the) /i, ''));

// A triage aid. A human still has to judge context, provenance and taste.
export function checkLines(copy: Copy) {
  const seen = new Set<string>();
  for (const field of ['prompts', 'answers'] as const) {
    for (const text of copy[field]) {
      if (
        !safeLabel(text) ||
        /\b(?:murder|tragedy|victims?|allegations?|suicide|massacre|overdose)\b/i.test(text)
      )
        throw new Error('Flagged copy requires revision');
      if (
        text !== text.trim() ||
        /\s{2}|[^\p{L}\p{M}\p{N} .,?!'’“”–—_-]/u.test(text) ||
        text.length > 96
      )
        throw new Error('Invalid spacing, characters or length');
      if (field === 'prompts') {
        if (
          !/^[^_]+ ____(?:[ .,!?”][^_]*)?$/u.test(text) ||
          /\b(?:a|an|the|my|your|our|their|some|much|many|enough) ____|____ (?:is|are|was|were|has|does)\b/i.test(
            text,
          )
        )
          throw new Error('Use one inline noun phrase without a fixed article or number');
      } else if (/_|[.!?,]$/.test(text)) throw new Error('Use an inline answer');
      const key = wordingKey(text);
      if (!key || seen.has(key)) throw new Error('Duplicate wording');
      seen.add(key);
    }
  }
}

export function activeCards(source: typeof slots) {
  return {
    prompts: source.flatMap((p) => p.prompts).filter((text) => text !== null),
    answers: source.flatMap((p) => p.answers).filter((text) => text !== null),
  };
}

export function reviewCards(packId?: string, source = slots) {
  const pool = activeCards(source);
  const cards = [];
  for (const pack of source) {
    if (packId && pack.id !== packId) continue;
    for (const field of ['prompts', 'answers'] as const) {
      const isPrompt = field === 'prompts';
      const matches = isPrompt ? pool.answers : pool.prompts;
      for (const [index, text] of pack[field].entries()) {
        if (text === null) continue;
        const id = `${pack.id}-${isPrompt ? 'p' : 'a'}${index + 1}`;
        const sentences = Array.from({ length: 10 }, (_, i) => {
          const other =
            matches[(index * 31 + Math.floor((i * matches.length) / 10)) % matches.length];
          return isPrompt ? text.replace('____', other) : other.replace('____', text);
        });
        cards.push({ id, text, sentences });
      }
    }
  }
  if (!cards.length) throw new Error('Unknown pack');
  return cards;
}

export function edition() {
  return Array.from({ length: 365 }, (_, i) => {
    const now = Date.UTC(2027, 0, 1) + i * dayMs;
    const { id, prompt, answers } = dailyChallenge(now);
    return {
      date: new Date(now).toISOString().slice(0, 10),
      id,
      prompt,
      answers,
      sentences: answers.map((answer) => prompt.replace('____', answer)),
    };
  });
}

export function audit(exhaustive = false) {
  const pool = activeCards(slots);
  checkLines(pool);
  const cards = reviewCards();
  const challenges = edition();
  for (const challenge of challenges) {
    const words = new Set(challenge.prompt.toLowerCase().split(/[^a-z]+/));
    if (
      challenge.answers.some((answer) =>
        answer
          .toLowerCase()
          .split(/[^a-z]+/)
          .some((word) => word.length >= 5 && words.has(word)),
      )
    )
      throw new Error(`Repeated word in ${challenge.id}`);
  }
  const checks = [...cards, ...challenges].flatMap((c) => c.sentences);
  for (const text of checks)
    if (text.includes('_') || !safeLabel(text)) throw new Error(`Flagged pairing: ${text}`);
  if (exhaustive) {
    for (const prompt of pool.prompts)
      for (const answer of pool.answers) {
        const sentence = prompt.replace('____', answer);
        if (!safeLabel(sentence)) throw new Error(`Flagged pairing: ${sentence}`);
      }
  }
  return {
    packs: packCatalog,
    prompts: pool.prompts.length,
    answers: pool.answers.length,
    distinct: new Set(cards.map((c) => cardKey(c.text))).size,
    challenges: challenges.length,
    pairings: exhaustive ? pool.prompts.length * pool.answers.length : checks.length,
    longestPrompt: Math.max(...pool.prompts.map((s) => s.length)),
    longestAnswer: Math.max(...pool.answers.map((s) => s.length)),
  };
}

// Optional offline aggregates from a playtest. Never accept player rows or free text.
export function playtest(input: unknown) {
  const known = new Set(reviewCards().map((c) => c.id));
  if (!Array.isArray(input) || input.length > known.size) throw new Error('Expected card totals');
  return input.map((row) => {
    if (
      !row ||
      typeof row !== 'object' ||
      Object.keys(row).sort().join() !== 'id,impressions,plays,reports,wins'
    )
      throw new Error('Only anonymous card totals are allowed');
    const { id, impressions, plays, reports, wins } = row;
    if (
      !known.delete(id) ||
      ![impressions, plays, reports, wins].every((n) => Number.isSafeInteger(n) && n >= 0) ||
      plays > impressions ||
      wins > plays
    )
      throw new Error('Invalid card totals');
    return {
      id,
      impressions,
      plays,
      wins,
      reports,
      playsPerImpression: impressions ? plays / impressions : null,
      winsPerPlay: plays ? wins / plays : null,
    };
  });
}
