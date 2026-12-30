import assert from 'node:assert/strict';
import { test } from 'node:test';
import { createHash } from 'node:crypto';
import {
  dailyChallenge,
  dayMs,
  empty,
  inbox,
  join,
  playTurn,
  packCatalog,
  selectPacks,
  editorialDeck,
  openDaily,
  dailyView,
  playDaily,
  RuleError,
  cardKey,
} from '@fimb/engine';
import { packs } from '../packages/engine/src/evergreen.ts';
import { audit, reviewCards, checkLines, playtest } from '../scripts/editorial/quality.ts';
import { topics } from '../scripts/editorial/topics.ts';
import { weekly } from '../scripts/editorial/discover.ts';
import { approve, preview } from '../scripts/editorial/review.ts';
import moon from './editorial/moon.json' with { type: 'json' };
import seasons from './editorial/seasons.json' with { type: 'json' };

const start = Date.UTC(2027, 0, 1);
const fixture: typeof fetch = async (url) =>
  Response.json(String(url).includes('seasons') ? seasons : moon);

test('edition has stable card IDs, ten sample pairings per line and no duplicate or flagged copy', () => {
  const summary = audit();
  assert.equal(summary.packs.length, 17);
  assert.equal(summary.prompts, 1000);
  assert.equal(summary.answers, 4000);
  assert.equal(summary.distinct, 5000);
  assert.equal(summary.pairings, 52555);
  const cards = reviewCards();
  assert.equal(new Set(cards.map((c) => c.id)).size, 5000);
  assert.ok(cards.every((c) => new Set(c.sentences).size === 10));
  // Pin the ordered ID-to-copy mapping. Never reorder or reuse a released slot.
  assert.equal(
    createHash('sha256')
      .update(JSON.stringify(cards.map((c) => [c.id, c.text])))
      .digest('hex'),
    '0378c0f4f7d47f53d0c21f65665429091c33dfa7d190c7de50a5c97905e36661',
  );
  assert.throws(() => reviewCards('unknown'));
  for (const pack of Object.values(topics)) checkLines(pack);
  for (const prompt of [
    'I want a ____.',
    'I see ____and you.',
    'I had ____ and ____.',
    'I hid the ____.',
    'There ____ is.',
  ])
    assert.throws(() => checkLines({ prompts: [prompt], answers: [] }));
  for (const answers of [
    ['a drum', 'the drum'],
    ['a tragedy'],
    ['a link https://example.org'],
    ['an unfinished line!'],
  ])
    assert.throws(() => checkLines({ prompts: [], answers }));
});

test('only trusted pack IDs extend the free pool and prior snapshots survive expiry', () => {
  const free = selectPacks();
  assert.equal(free.prompts.length, 878);
  assert.equal(free.answers.length, 3508);
  assert.equal(free, selectPacks(['club', 'detour-pack', '__proto__', 'unknown']));
  assert.deepEqual(
    packCatalog.filter((p) => p.restricted).map((p) => p.id),
    ['detour', 'snow-day'],
  );
  for (const id of ['detour', 'snow-day']) {
    const pool = selectPacks([id]);
    assert.equal(pool, selectPacks([id, id]));
    const pack = packs.find((p) => p.id === id);
    assert.ok(pack);
    for (const field of ['prompts', 'answers'] as const) {
      assert.equal(pool[field].length, free[field].length + pack[field].length);
      assert.ok(
        pack[field].every((text) => pool[field].includes(text) && !free[field].includes(text)),
      );
    }
    let draws = 0;
    let next = 0;
    const random = {
      id: () => String(++next),
      index: (n: number) => {
        draws++;
        // Put the first paid prompt and answer in the first draw of each deal.
        if (n === pool.prompts.length) return n - 1 - pool.prompts.indexOf(pack.prompts[0]);
        if (n === pool.answers.length) return n - 1 - pool.answers.indexOf(pack.answers[0]);
        return n - 1;
      },
    };
    const state = empty();
    for (let j = 0; j < 8; j++) join(state, String(j), `Guest ${j}`, random, [id]);
    const seat = state.seats[0].id;
    assert.equal(state.seats[0].prompts[0], pack.prompts[0]);
    playTurn(state, '0', { kind: 'post', index: 0, seat }, random, 0, [id]);
    assert.equal(draws, 8 * 3 + 28 + 6);
    const snapshot = structuredClone(state);
    const entries = snapshot.seats[0].entries;
    assert.equal(new Set(entries.flatMap((e) => e.cards)).size, 28);
    assert.equal(entries[0].cards[0], pack.answers[0]);
    const judge = inbox(snapshot, '0', '', 1).seats[0];
    assert.deepEqual(judge.turn, { kind: 'collect', count: 0, total: 7 });
    assert.equal(JSON.stringify(judge).includes(pack.answers[0]), false);
    for (const e of entries)
      playTurn(snapshot, e.player, { kind: 'play', seat, index: 0 }, random, 1);
    const answer = entries[0].answer?.id;
    assert.ok(answer);
    playTurn(snapshot, '0', { kind: 'crown', seat, answer }, random, 2);
    assert.equal(snapshot.seats[0].last?.card, pack.answers[0]);
    assert.ok(snapshot.seats[0].prompts.every((p) => free.prompts.includes(p)));
    assert.throws(
      () => playTurn(snapshot, '0', { kind: 'crown', seat, answer }, random, 2),
      RuleError,
    );
    assert.equal(snapshot.players[1].stars, 1);
  }
});

test('365 UTC challenges cycle through leap day with distinct free prompts and 2,555 distinct answers', () => {
  const free = selectPacks();
  const deck = editorialDeck();
  const ids = new Set(),
    prompts = new Set(),
    answers = new Set();
  for (let i = 0; i < 365; i++) {
    const now = start + dayMs * (365 + i);
    const challenge = dailyChallenge(now);
    assert.deepEqual(dailyChallenge(now + dayMs - 1), challenge);
    assert.deepEqual(dailyChallenge(now - 365 * dayMs), challenge);
    const random = { id: () => crypto.randomUUID(), index: () => 0 };
    const round = openDaily(now, deck, random);
    assert.equal(round.prompt, challenge.prompt);
    assert.ok(free.prompts.includes(round.prompt));
    assert.deepEqual(
      round.pool.map((c) => c.text),
      challenge.answers,
    );
    for (const c of round.pool) {
      assert.ok(free.answers.includes(c.text));
      answers.add(cardKey(c.text));
    }
    ids.add(challenge.id);
    prompts.add(round.prompt);
    const turn = dailyView(round, 'player', undefined, now, deck).turn;
    assert.ok(turn.kind === 'enter');
    assert.equal(turn.cards.length, 4);
    const mine = playDaily(
      round,
      'player',
      undefined,
      { kind: 'enter', round: round.id, card: turn.cards[0].id },
      now,
      deck,
    );
    assert.equal(mine.card, turn.cards[0].id);
  }
  assert.deepEqual([ids.size, prompts.size, answers.size], [365, 365, 2555]);
});

test('weekly alternatives are deterministic, human gated, deduplicated, time bounded and fail closed', async () => {
  const now = start + dayMs;
  const { drafts, failures } = await weekly(now, [], fixture);
  assert.deepEqual(failures, []);
  assert.equal(drafts.length, 36);
  assert.deepEqual((await weekly(now, [], fixture)).drafts, drafts);
  assert.ok(drafts.some((p) => p.id.includes('first-quarter')));
  assert.equal(new Set(drafts.flatMap((d) => [...d.prompts, ...d.answers]).map(cardKey)).size, 36);
  for (const d of drafts) {
    assert.equal(d.release.status, 'draft');
    assert.equal(d.expiresAt - d.startsAt, 3 * dayMs);
    const review = preview(drafts, d.id, [], now);
    assert.equal(review.sentences.length, 10);
    assert.equal(review.daily.length, d.answers.length ? 3 : 21);
    assert.throws(() => approve(drafts, d.id, [], now, '', review.digest));
    assert.throws(() => approve(drafts, d.id, [], d.expiresAt, 'editor', review.digest));
  }
  const first = drafts[0];
  const checked = preview(drafts, first.id, [], now);
  const released = approve(drafts, first.id, [], now, 'editor', checked.digest);
  const sibling = drafts.find((d) => d.id !== first.id && d.eventDate === first.eventDate);
  assert.ok(sibling);
  assert.throws(() => preview(drafts, sibling.id, released, now), /Duplicate source event/);
  assert.ok(
    !(await weekly(now, released, fixture)).drafts.some((d) => d.eventDate === first.eventDate),
  );
  const restricted = packs.find((p) => p.id === 'detour');
  assert.ok(restricted);
  assert.throws(
    () => preview([{ ...first, answers: [restricted.answers[0]] }], first.id, [], now),
    /evergreen/,
  );
  const partial = await weekly(now, [], async (url) =>
    String(url).includes('moon') ? Response.error() : Response.json(seasons),
  );
  assert.equal(partial.drafts.length, 25);
  assert.equal(partial.failures.length, 1);
  const failed = await weekly(now, [], async () => Response.error());
  assert.equal(failed.failures.length, 2);
  assert.deepEqual(failed.drafts, []);
});

test('offline quality report accepts only anonymous known-card aggregates', () => {
  const row = { id: 'starter-a1', impressions: 40, plays: 10, wins: 3, reports: 1 };
  assert.deepEqual(playtest([row]), [{ ...row, playsPerImpression: 0.25, winsPerPlay: 0.3 }]);
  assert.equal(playtest([{ ...row, plays: 0, wins: 0 }])[0].winsPerPlay, null);
  for (const change of [
    { id: 'house-a1' },
    { player: 'guest' },
    { text: 'private' },
    { reports: -1 },
    { wins: 11 },
    { plays: 41 },
  ])
    assert.throws(() => playtest([{ ...row, ...change }]));
  assert.throws(() => playtest([row, row]));
});
