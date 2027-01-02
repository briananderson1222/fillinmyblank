import type { MatchGame, MatchingView, Turn } from '@fimb/contracts';
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { lobbyTurns, rematchSeat } from '../apps/game/src/matching/lobby.ts';

function game(circleId: string, turn: Turn): MatchGame {
  return {
    circleId,
    title: 'Quick play',
    mode: 'quick',
    people: 1,
    others: [],
    bots: [],
    inbox: {
      invite: '',
      name: 'Player 1',
      stars: 0,
      seats: [{ id: 'fresh', mine: circleId === 'mine', owner: 'Player 1', turn }],
    },
  };
}

const quick = { circleId: 'mine', expiresAt: 1234, botFill: false };
const view: MatchingView = { access: 'members', games: [], queue: 'available', quick };

test('a regular prompt never implicitly targets the last results roster', () => {
  const mine = game('mine', { kind: 'choose', prompts: ['____'] });
  const rival = { name: 'Player 2', member: 'favorite', wins: 1, losses: 0, favorite: true };
  const scored = { ...view, quick: { ...quick, rivals: [rival] } };
  assert.equal(rematchSeat(scored, mine), undefined);
  mine.rematch = true;
  assert.equal(rematchSeat(scored, mine), 'fresh');
  assert.equal(rematchSeat({ ...view, queue: 'paused' }, mine), undefined);
  assert.equal(rematchSeat({ ...view, access: 'bots' }, mine), undefined);
  assert.equal(rematchSeat(view, { ...mine, circleId: 'another' }), undefined);
  assert.equal(rematchSeat(view, { ...mine, bots: ['Pip · BOT'] }), undefined);
  mine.inbox.seats[0].turn = { kind: 'idle' };
  assert.equal(rematchSeat(view, mine), undefined);
});

test('private bots never displace a live ballot, hand, or off-page quick turn', () => {
  const mine = game('mine', { kind: 'idle' });
  mine.waiting = true;
  const bots = game('bots', { kind: 'answer', cards: [] });
  bots.solo = true;
  const answer = game('reply', { kind: 'answer', cards: [] });
  const judge = game('cover', { kind: 'judge', answers: [] });
  const games = [mine, bots, answer, judge];
  const lobby = lobbyTurns({ ...view, games, nextQuick: judge.circleId });
  assert.deepEqual(lobby.games, [judge, answer, mine]);
  assert.equal(lobby.next, undefined);
  assert.equal(lobby.waiting, undefined);
  const page = { ...view, games: [mine, bots] };
  assert.equal(lobbyTurns(page).waiting, mine);
  const next = lobbyTurns({ ...page, nextQuick: answer.circleId });
  assert.equal(next.next, answer.circleId);
  assert.equal(next.waiting, undefined);
  assert.equal(lobbyTurns({ ...page, quick: undefined }).waiting, undefined);
});
