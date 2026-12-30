import { turn as recordTurn } from '../apps/api/src/social/turn.ts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { advance, empty, inbox, join, RuleError } from '@fimb/engine';

const day = 86_400_000;
function deal(players = ['A', 'B', 'C', 'D']) {
  let seq = 0;
  const random = { id: () => String(++seq), index: () => 0 };
  const state = empty();
  for (const guest of players) join(state, guest, guest, random);
  const seat = state.seats[0].id;
  const turn = (now: number, actor = 'A') => inbox(state, actor, 'invite', now).seats[0].turn;
  const play = (actor: string, now: number) =>
    advance(state, actor, { kind: 'play', seat, index: 0 }, random, now);
  const pass = (actor: string, now: number) =>
    advance(state, actor, { kind: 'pass', seat }, random, now);
  advance(state, 'A', { kind: 'post', seat, index: 0 }, random, 0);
  return { state, seat, turn, play, pass, random };
}
test('a 24-hour ballot freezes the hand, then an absent judge forfeits without a star', () => {
  const { turn, play, state, seat, random } = deal();
  play('B', 1);
  play('C', 2);
  assert.equal(turn(day - 1).kind, 'collect');
  const ballot = turn(day);
  assert.ok(ballot.kind === 'judge');
  assert.equal(ballot.answers.length, 2);
  assert.equal(turn(day, 'D').kind, 'idle');
  assert.throws(() => play('D', day), RuleError);
  assert.equal(turn(3 * day - 1).kind, 'judge');
  assert.equal(turn(3 * day).kind, 'expired');
  assert.throws(
    () =>
      advance(state, 'A', { kind: 'crown', seat, answer: ballot.answers[0].id }, random, 3 * day),
    RuleError,
  );
  const other = state.seats[1].id;
  advance(state, 'B', { kind: 'post', seat: other, index: 1 }, random, 3 * day);
  advance(state, 'A', { kind: 'play', seat: other, index: 0 }, random, 3 * day);
  advance(state, 'A', { kind: 'renew', seat }, random, 3 * day);
  assert.equal(turn(3 * day).kind, 'choose');
  assert.notEqual(state.seats[0].id, seat);
  assert.equal(inbox(state, 'A', 'invite', 3 * day).seats[1].turn.kind, 'sent');
  assert.ok(state.players.every((p) => p.stars === 0));
});
test('the second answer may arrive during the extra day but never at expiry', () => {
  for (const delta of [-1, 0]) {
    const { turn, play } = deal();
    play('B', 1);
    assert.equal(turn(day).kind, 'collect');
    const now = 2 * day + delta;
    if (delta === 0) {
      assert.throws(() => play('C', now), RuleError);
      assert.equal(turn(now).kind, 'expired');
    } else {
      play('C', now);
      assert.equal(turn(now).kind, 'judge');
      assert.throws(() => play('D', now), RuleError);
      assert.equal(turn(now + 2 * day).kind, 'expired');
    }
  }
});
test('a pass is final and two cards can win without waiting on a pass', () => {
  const { turn, pass, play } = deal();
  pass('D', 1);
  assert.equal(turn(1, 'D').kind, 'passed');
  assert.throws(() => play('D', 2), RuleError);
  play('B', 3);
  play('C', 4);
  assert.equal(turn(4).kind, 'judge');
  assert.equal(turn(4 + 2 * day).kind, 'expired');
});

test('only the judge can freeze three or more replies early, without exposing another hand', () => {
  const { state, seat, random, turn, play, pass } = deal(['A', 'B', 'C', 'D', 'E', 'F', 'G', 'H']);
  const open = { kind: 'openBallot', seat } as const;
  play('C', 1);
  play('B', 2);
  assert.deepEqual(turn(2), { kind: 'collect', count: 2, total: 7 });
  assert.throws(() => advance(state, 'A', open, random, 2), RuleError);
  play('D', 3);
  assert.deepEqual(turn(3), { kind: 'collect', count: 3, total: 7, canJudge: true });
  assert.throws(() => advance(state, 'E', open, random, 3), RuleError);
  play('F', 4);
  const row = {
    circle: state,
    id: 'circle',
    mode: 'friends',
    player: 'A',
    title: 'Game',
    invite: null,
    expires: null,
  } as const;
  assert.deepEqual(recordTurn(row, open, 5).facts, []);
  const ballot = turn(5);
  assert.ok(ballot.kind === 'judge');
  assert.equal(ballot.closesAt, 5 + 2 * day);
  assert.equal(ballot.answers.length, 4);
  for (const answer of ballot.answers) assert.deepEqual(Object.keys(answer).sort(), ['card', 'id']);
  assert.equal(turn(5, 'E').kind, 'idle');
  assert.throws(() => play('E', 6), RuleError);
  assert.throws(() => pass('E', 6), RuleError);
  assert.throws(() => advance(state, 'A', open, random, 6), RuleError);
  const crown = { kind: 'crown', seat, answer: ballot.answers[0].id } as const;
  const result = recordTurn(row, crown, 7);
  assert.ok(!result.observations.some((obs) => obs.kind === 'missed'));
  assert.throws(() => recordTurn(row, crown, 7), RuleError);
  assert.equal(
    state.players.reduce((sum, p) => sum + p.stars, 0),
    1,
  );
  assert.equal(turn(7).kind, 'choose');
});
