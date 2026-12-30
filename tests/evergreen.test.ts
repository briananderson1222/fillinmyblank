import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, empty, inbox, join, type Random } from '@fimb/engine';
import { answers, prompts } from '../packages/engine/src/evergreen.ts';

function checkDistinct(lines: readonly string[]) {
  const seen = new Set<string>();
  for (const line of lines) {
    assert.match(line, /\S/);
    assert.equal(line, line.trim().replace(/\s+/g, ' '));
    const key = line.toLowerCase();
    assert.ok(!seen.has(key), `Duplicate card: ${line}`);
    seen.add(key);
  }
}

test('evergreen prompts each have one four-underscore blank', () => {
  checkDistinct(prompts);
  assert.ok(prompts.length >= 4, 'three choices after excluding the previous prompt');
  for (const prompt of prompts) assert.match(prompt, /^[^_]+____[^_]*$/);
});

test('evergreen answers fit inline and cover seven distinct four-card hands', () => {
  checkDistinct(answers);
  assert.ok(answers.length >= 7 * 4);
  for (const answer of answers) assert.doesNotMatch(answer, /_|[.!?,;:]$/);
});

test('eight guests get a unique deal and the judge cannot repeat the posted prompt', () => {
  let id = 0;
  // Leave the deck in order so the posted choice would recur without the exclusion.
  const random: Random = { id: () => String(++id), index: (max) => max - 1 };
  const circle = empty();
  const guests = Array.from({ length: 8 }, (_, i) => `Guest ${i + 1}`);
  for (const guest of guests) join(circle, guest, guest, random);
  const [judge, ...players] = guests;
  const view = (guest: string) =>
    inbox(circle, guest, 'invite', 0).seats.find((s) => s.owner === judge);
  const first = view(judge);
  assert.ok(first?.turn.kind === 'choose');
  assert.equal(first.turn.prompts.length, 3);
  assert.equal(new Set(first.turn.prompts).size, 3);
  const prompt = first.turn.prompts[0];
  const seat = first.id;
  advance(circle, judge, { kind: 'post', seat, index: 0 }, random, 0);

  const dealt = new Set<string>();
  const played = new Set<string>();
  for (const player of players) {
    const hand = view(player);
    assert.ok(hand?.turn.kind === 'answer');
    assert.equal(hand.prompt, prompt);
    assert.equal(hand.turn.cards.length, 4);
    for (const card of hand.turn.cards) dealt.add(card);
    played.add(hand.turn.cards[3]);
    advance(circle, player, { kind: 'play', seat, index: 3 }, random, 0);
  }
  assert.equal(dealt.size, 28);

  const ballot = view(judge)?.turn;
  assert.ok(ballot?.kind === 'judge');
  assert.equal(ballot.answers.length, 7);
  assert.deepEqual(new Set(ballot.answers.map((answer) => answer.card)), played);
  advance(circle, judge, { kind: 'crown', seat, answer: ballot.answers[0].id }, random, 0);
  const next = view(judge);
  assert.ok(next?.turn.kind === 'choose');
  assert.equal(next.last?.prompt, prompt);
  assert.equal(next.last?.card, ballot.answers[0].card);
  assert.equal(next.turn.prompts.length, 3);
  assert.equal(new Set(next.turn.prompts).size, 3);
  assert.ok(!next.turn.prompts.includes(prompt));
});
