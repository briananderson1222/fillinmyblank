import assert from 'node:assert/strict';
import { test } from 'node:test';
import { dailyCalendar, type DailyPack } from '@fimb/contracts';
import {
  cardKey,
  DailyConflict,
  dailyView,
  openDaily,
  playDaily,
  editorialDeck,
} from '@fimb/engine';
import { answers, prompts } from '../packages/engine/src/evergreen.ts';
import { calendarDeck, editCalendar, releaseDeck } from '../apps/api/src/daily/calendar.ts';
import drafts from '../docs/daily-calendar.json' with { type: 'json' };

const random = { id: () => crypto.randomUUID(), index: (max: number) => max - 1 };
const [season, topical] = dailyCalendar.parse(drafts);
const sample = (pack: DailyPack) =>
  dailyCalendar.parse(
    editCalendar([pack], pack.id, 'schedule', pack.startsAt - 1, 'test-editor'),
  )[0];

test('preview ten pairings per card, require explicit review and reject malformed input', () => {
  for (const pack of [season, topical]) {
    const preview = editCalendar([pack], pack.id, 'preview', 0);
    assert.equal(preview.length, 10 * (pack.answers.length + pack.prompts.length));
    assert.ok(preview.every((s) => typeof s === 'string' && !s.includes('____')));
    assert.throws(() => editCalendar([pack], pack.id, 'schedule', 0));
    assert.throws(() => editCalendar([pack], pack.id, 'schedule', pack.expiresAt, 'editor'));
    assert.throws(() => editCalendar([sample(pack)], pack.id, 'schedule', 0, 'editor'));
    const duplicate = { ...pack, answers: ['a tiny parade', 'A tiny   parade!'] };
    assert.throws(() => editCalendar([duplicate], pack.id, 'schedule', 0, 'editor'));
  }
  for (const invalid of [
    { answers: ['<script>'] },
    { prompts: ['____ plus ____'] },
    { eventDate: '2027-02-30' },
    { sourceUrl: 'javascript:alert(1)' },
    { endsAt: 0 },
    { release: { status: 'scheduled' } },
  ]) {
    assert.throws(() => calendarDeck([{ ...season, ...invalid }]));
  }
  assert.throws(() => calendarDeck([season, season]));
});

test('inclusive start, exclusive end and expiry, locale, drafts and evergreen fallback', () => {
  for (const pack of [season, topical]) {
    const approved = sample(pack);
    const fallback = editorialDeck().forCircle(0, random, 7);
    for (const now of [
      pack.startsAt - 1,
      Math.min(pack.endsAt, pack.expiresAt),
      pack.expiresAt + 1,
    ]) {
      assert.deepEqual(calendarDeck([approved]).forCircle(now, random, 7), fallback);
    }
    for (const now of [pack.startsAt, Math.min(pack.endsAt, pack.expiresAt) - 1]) {
      assert.deepEqual(calendarDeck([pack]).forCircle(now, random, 7), fallback);
      assert.deepEqual(calendarDeck([approved], 'fr-CA').forCircle(now, random, 7), fallback);
      const deck = calendarDeck([approved]);
      const choices = deck.prompts(now, random, prompts[0]);
      assert.equal(choices.length, 3);
      assert.ok(choices.every((c) => c.text !== prompts[0]));
      assert.deepEqual(
        choices.filter((c) => c.pack),
        [{ text: pack.prompts[0], pack: pack.id }],
      );
      assert.ok(deck.prompts(now, random, pack.prompts[0]).every((c) => !c.pack));
      const deal = deck.forCircle(now, random, 7, choices[2]);
      assert.deepEqual(deal.packIds, [pack.id]);
      assert.ok(deal.hands.flat().includes(pack.answers[0]));
    }
  }
});

test('deduplicate across packs and evergreen, one fresh card per hand with 28 distinct answers', () => {
  const source = sample(season);
  const other = {
    ...source,
    id: 'another',
    prompts: [prompts[0]],
    answers: [answers[0].toUpperCase(), `${source.answers[0]}!`, ...topical.answers],
  };
  const { hands } = calendarDeck([source, other]).forCircle(season.startsAt, random, 7);
  assert.equal(hands.length, 7);
  for (const hand of hands) {
    assert.equal(hand.length, 4);
    assert.ok(hand.filter((c) => !answers.includes(c)).length <= 1);
  }
  assert.equal(new Set(hands.flat().map(cardKey)).size, 28);
  assert.equal(hands.flat().filter((c) => !answers.includes(c)).length, 4);
  assert.ok(!hands.flat().includes(answers[0].toUpperCase()));
  assert.throws(() => calendarDeck([]).forCircle(0, random, 8));
});

test('deal stays pinned across calendar edits, emergency withdrawal voids the round without leaking text', () => {
  const pack = sample(season);
  const deck = calendarDeck([pack]);
  const now = pack.startsAt;
  const state = openDaily(now, deck, random);
  const view = dailyView(state, 'actor', undefined, now, deck);
  assert.equal(view.prompt, pack.prompts[0]);
  assert.ok(view.turn.kind === 'enter');
  const card = view.turn.cards[0].id;
  assert.deepEqual(dailyView(state, 'actor', undefined, now, editorialDeck()), view);
  const recalled = calendarDeck(editCalendar([pack], pack.id, 'withdraw', now + 1));
  assert.deepEqual(dailyView(state, 'actor', undefined, now, recalled), view);
  assert.deepEqual(dailyView(state, 'actor', undefined, now + 1, recalled), {
    id: state.id,
    closesAt: view.closesAt,
    turn: { kind: 'withdrawn' },
  });
  assert.throws(
    () =>
      playDaily(
        state,
        'actor',
        undefined,
        { kind: 'enter', round: state.id, card },
        now + 1,
        recalled,
      ),
    DailyConflict,
  );
  assert.deepEqual(recalled.forDaily(now + 1, random), editorialDeck().forDaily(now + 1, random));
});

test('release calendar rejects drafts and recognizes scheduled and recalled packs', () => {
  assert.throws(() => releaseDeck(drafts), /drafts/);
  const scheduled = [sample(season)];
  const daily = releaseDeck(scheduled).forDaily(season.startsAt, random);
  assert.equal(daily.prompt, season.prompts[0]);
  assert.deepEqual(daily.packIds, [season.id]);
  const recalled = editCalendar(scheduled, season.id, 'withdraw', season.startsAt + 1);
  assert.equal(releaseDeck(recalled).withdrawn(daily.packIds, season.startsAt + 1), true);
  assert.deepEqual(releaseDeck([]).forDaily(season.startsAt, random).packIds, []);
});
