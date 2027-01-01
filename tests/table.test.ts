import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, empty, join } from '@fimb/engine';
import { view, changeGroup, random, type Membership } from '../apps/api/src/social/model.ts';
import { giftMark, winBurst, sets } from '../apps/game/src/shop/sets.ts';
import { badges } from '../apps/api/src/shop/catalog.ts';

test('group style belongs to the current roster and a visible verdict, never the ballot or saved round', () => {
  const circle = empty();
  for (const name of ['Ana', 'Bo', 'Cal']) join(circle, name, name, random);
  const look = { frame: 'eclipse', companion: 'miso' } as const;
  const row: Membership = {
    id: 'friends',
    mode: 'friends',
    title: 'Home',
    player: 'Ana',
    invite: null,
    expires: null,
    circle,
    looks: { Bo: look },
  };
  const bo = { ...row, player: 'Bo' };
  assert.equal(view(row, 1).seats[1].look, undefined);
  assert.throws(() => changeGroup({ ...bo, mode: 'quick' }, 'showStyle', 1));
  changeGroup(bo, 'showStyle', 1);
  assert.deepEqual(view(row, 1).seats[1].look, look);
  const seat = circle.seats[0].id;
  advance(circle, 'Ana', { kind: 'post', seat, index: 0 }, random, 1);
  for (const id of ['Bo', 'Cal']) advance(circle, id, { kind: 'play', seat, index: 0 }, random, 2);
  const ballot = view(row, 3).seats[0];
  assert.equal(ballot.turn.kind, 'judge');
  assert.equal(JSON.stringify(ballot).includes('miso'), false);
  const answer = circle.seats[0].entries.find((e) => e.player === 'Bo')?.answer?.id;
  assert.ok(answer);
  advance(circle, 'Ana', { kind: 'crown', seat, answer }, random, 4);
  join(circle, 'Dee', 'Dee', random);
  assert.equal(view({ ...row, player: 'Dee' }, 5).seats[0].last, undefined);
  assert.deepEqual(view(row, 5).seats[0].last?.look, look);
  assert.equal(view(bo, 5).seats[0].wonLast, true);
  assert.equal(view(row, 5).seats[0].wonLast, undefined);
  assert.equal(circle.seats[0].last?.look, undefined);
  changeGroup(bo, 'hideStyle', 6);
  assert.equal(JSON.stringify(view(row, 7)).includes('miso'), false);
});

test('seasonal effects require a matching equipped back and a permanent companion piece', () => {
  for (const [, back, piece] of sets) {
    assert.ok(badges.some((b) => b.slot === 'cardBack' && b.id === back));
    assert.ok(badges.some((b) => b.id === piece));
    assert.equal(winBurst(back, []), undefined);
    assert.equal(winBurst(undefined, [piece]), undefined);
    assert.equal(winBurst(back, [piece])?.length, 1);
  }
  assert.deepEqual(winBurst('eclipse', ['avatar-miso', 'owl']), ['❄', '✦']);
});

test('a claimed gift decorates private wins until UTC midnight, with or without a set', () => {
  const day = '2027-01-01';
  const now = Date.parse(day);
  const mark = giftMark(day);
  assert.deepEqual(winBurst(undefined, [], day, now), [mark]);
  assert.deepEqual(winBurst('eclipse', ['owl'], day, now + 86399999), ['❄', mark]);
  assert.equal(winBurst(undefined, [], day, now + 86400000), undefined);
});
