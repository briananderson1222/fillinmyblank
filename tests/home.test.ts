import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { HomeFeed, HomeGame, Turn } from '@fimb/contracts';
import { createInboxCache } from '../apps/game/src/inbox-cache.ts';
import {
  createHomeChecks,
  turns,
  updateGame,
  nextTurn,
  waitingOn,
  mergeCheck,
} from '../apps/game/src/home/feed.ts';

function group(circleId: string, mine: Turn, other: Turn = { kind: 'idle' }): HomeGame {
  return {
    circleId,
    title: circleId,
    mode: 'friends',
    inbox: {
      name: 'Guest',
      stars: 0,
      invite: 'private',
      seats: [
        { id: 'same', owner: 'Guest', mine: true, turn: mine },
        { id: 'friend', owner: 'A', mine: false, turn: other },
        { id: 'late', owner: 'B', mine: false, turn: { kind: 'idle' } },
      ],
    },
  };
}
const profile = { id: 'local', name: 'Guest' };

test('ballots come first and hands and last results remain independent of the owner’s turn', () => {
  const first = group('one', { kind: 'choose', prompts: [] }, { kind: 'answer', cards: [] });
  const second = group('two', { kind: 'judge', answers: [] }, { kind: 'answer', cards: [] });
  const waiting = group('three', { kind: 'collect', count: 1, total: 2 });
  waiting.inbox.seats[1].last = { winner: 'Guest', prompt: '____!', card: 'yes' };
  const short = group('four', { kind: 'choose', prompts: [] });
  short.inbox.seats.pop();
  const { judging, hands, results } = turns([first, second, waiting, short]);
  assert.deepEqual(
    judging.map((t) => t.game.circleId),
    ['two', 'one'],
  );
  assert.deepEqual(
    hands.map((t) => t.game.circleId),
    ['one', 'two'],
  );
  assert.deepEqual(
    results.map((t) => t.game.circleId),
    ['three'],
  );
  assert.deepEqual(turns([]), { judging: [], hands: [], results: [] });
});

test('an identical automatic read renews freshness with the exact displayed page', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const cache = createInboxCache<HomeFeed>();
  t.after(() => cache.clear());
  const checks = createHomeChecks();
  const page = { profile, games: [group('one', { kind: 'expired' })] };
  const shown = await cache.read('guest', async () => page);
  t.mock.timers.tick(5000);
  const check = async () => checks.snapshot(shown, structuredClone(page), new Set());
  assert.equal(await cache.read('guest', check, true), shown);
  assert.equal(cache.updatedAt(), 6000);
  t.mock.timers.tick(11000);
  assert.equal(await cache.read('guest', async () => assert.fail('still fresh')), shown);
});

test('a profile save retains Home fields, group names and the original cache expiry', async (t) => {
  t.mock.timers.enable({ apis: ['Date'], now: 1000 });
  const cache = createInboxCache<HomeFeed>();
  t.after(() => cache.clear());
  const checks = createHomeChecks();
  const page: HomeFeed = {
    profile: { ...profile, provider: 'email', companion: 'miso', frame: 'ripple' },
    games: [group('one', { kind: 'expired' })],
    wallet: { balance: 5, pieces: [] },
    nextCursor: 'next',
  };
  await cache.read('guest', async () => page);
  t.mock.timers.tick(14999);
  assert.ok(cache.isFresh('guest', page));
  assert.ok(!cache.isFresh('other', page));
  const saved = { ...profile, name: 'Ren', requests: true };
  const next = checks.withProfile(page, saved);
  assert.ok(next);
  assert.deepEqual(next, { ...page, profile: { ...page.profile, name: 'Ren' } });
  assert.equal(next.games, page.games);
  cache.patch('guest', next);
  assert.ok(!cache.isFresh('guest', page));
  assert.ok(cache.isFresh('guest', next));
  assert.equal(cache.updatedAt(), 1000);
  t.mock.timers.tick(1);
  assert.ok(!cache.isFresh('guest', next));

  checks.markOverride(page.profile);
  assert.equal(checks.withProfile(page, saved), undefined);
  assert.equal(checks.withProfile(next, { ...saved, id: 'other' }), undefined);
  await cache.read('guest', async () => next, true);
  const offline = () => Promise.reject(new Error('offline'));
  await assert.rejects(cache.read('guest', offline, true), /offline/);
  assert.ok(!cache.isFresh('guest', next));
});

test('a check replaces the page on changes, overlapping plays or local overrides', () => {
  const checks = createHomeChecks();
  const page = { profile, games: [group('one', { kind: 'expired' })] };
  const fresh = structuredClone(page);
  const idle = new Set<string>();
  for (const changed of [
    { ...fresh, games: [] },
    { ...fresh, profile: { ...profile, id: 'other' } },
    { ...fresh, nextCursor: 'next' },
    updateGame(fresh, 'one', { ...fresh.games[0].inbox, stars: 1 }),
  ]) {
    assert.equal(checks.snapshot(page, changed, idle), changed);
  }
  assert.equal(checks.snapshot(page, fresh, new Set(['one'])), fresh);
  checks.markOverride(page.profile);
  const moved = updateGame(page, 'one', fresh.games[0].inbox);
  assert.equal(checks.snapshot(moved, fresh, idle), fresh);
  assert.equal(checks.snapshot(fresh, structuredClone(fresh), idle), fresh);
});

test('an overlapping read honors membership, preserves played circles by id and isolates profiles', () => {
  const a = group('a', { kind: 'choose', prompts: [] });
  const b = group('b', { kind: 'expired' });
  const c = group('c', { kind: 'expired' });
  const d = group('d', { kind: 'expired' });
  const latest = { profile, games: [a, b, c, d] };
  const fresh = group('c', { kind: 'choose', prompts: [] });
  const old = group('a', { kind: 'expired' });
  const read = { profile, games: [fresh, old, group('b', { kind: 'idle' })] };
  const played = new Set(['a', 'b', 'd']);
  assert.deepEqual(mergeCheck(latest, read, played).games, [fresh, a, b]);
  const other = { ...read, profile: { id: 'other', name: 'Other' } };
  assert.equal(mergeCheck(latest, other, played), latest);
});

test('a late read cannot roll back a move or put one player’s groups into another session', async (t) => {
  const cache = createInboxCache<HomeFeed>();
  t.after(() => cache.clear());
  const a = group('a', { kind: 'choose', prompts: [] });
  const b = group('b', { kind: 'expired' });
  const feed = { profile, games: [a, b], nextCursor: 'next' };
  const read = async () => feed;
  await cache.read('guest', read);
  let finish!: (feed: HomeFeed) => void;
  const delayed = new Promise<HomeFeed>((resolve) => {
    finish = resolve;
  });
  const stale = assert.rejects(cache.read('guest', () => delayed, true));
  const next = updateGame(feed, 'b', { ...b.inbox, stars: 1 });
  await cache.accept('guest', next, true);
  finish(feed);
  await stale;
  const fresh = await cache.read('guest', read);
  assert.equal(fresh.games[1].inbox.stars, 1);
  assert.equal(fresh.games[0], a);
  assert.equal(fresh.nextCursor, 'next');
  const empty = { profile: { id: 'second', name: 'Second' }, games: [] };
  await cache.read('second', async () => empty);
  await cache.accept('guest', next, true);
  assert.deepEqual(await cache.read('second', read), empty);
});

test('next turn wraps between groups, skips pending circles and never falls back to a wait', () => {
  const judging = group('a', { kind: 'judge', answers: [] }, { kind: 'answer', cards: [] });
  const playing = group(
    'b',
    { kind: 'collect', count: 0, total: 2 },
    { kind: 'answer', cards: [] },
  );
  const waiting = group(
    'c',
    { kind: 'collect', count: 1, total: 2 },
    { kind: 'sent', card: 'a card' },
  );
  waiting.inbox.seats[2].turn = { kind: 'passed' };
  const games = [playing, waiting, judging];
  const board = turns(games);
  const ready = [...board.judging, ...board.hands];
  const pending = new Map<string, string>();
  assert.equal(nextTurn(ready, pending), ready[0]);
  assert.equal(nextTurn(ready, pending, ready[1]), ready[2]);
  assert.equal(nextTurn(ready, pending, ready[2]), ready[0]);
  pending.set('a', 'same');
  assert.equal(nextTurn(ready, pending), ready[1]);
  assert.equal(nextTurn(ready, pending, ready[1]), undefined);
  pending.set('b', 'friend');
  assert.equal(nextTurn(ready, pending), undefined);
  assert.equal(nextTurn([], pending), undefined);
  assert.deepEqual(
    waitingOn(games).map(({ seat }) => seat.turn.kind),
    ['collect', 'collect', 'sent', 'passed'],
  );
});
