import { test } from 'node:test';
import assert from 'node:assert/strict';
import { reviewerLogin } from '@fimb/contracts';
import {
  demoGuest,
  demoPlayer,
  demoRoute,
  reviewPassword,
  reviewUsername,
  saveDemo,
} from '../apps/game/src/review.ts';

test('Store review selects the native store and validates the entire pasted password', () => {
  const password = 'Aa1-_zZ0'.repeat(4);
  for (const [platform, username] of [
    ['ios', 'apple-review'],
    ['android', 'play-review'],
  ]) {
    const login = {
      username: reviewUsername(platform),
      password: reviewPassword(`  ${password}\n`),
    };
    assert.deepEqual(reviewerLogin.parse(login), { username, password });
  }
  for (const other of ['web', 'unknown']) assert.equal(reviewUsername(other), undefined);
  for (const bad of ['', password.slice(1), `${password}1`, `${password.slice(1)}=`])
    assert.equal(reviewPassword(bad), undefined);
});

test('reviewers can leave practice, sign out while playing and sign back in without crossing into personal sessions', (t) => {
  t.after(() => saveDemo(null, false));
  assert.equal(demoRoute('review/start').path, 'review/start');
  saveDemo('demo.first', false);
  assert.deepEqual(demoRoute('sessions', demoPlayer()), {
    path: 'review/sessions',
    token: 'first',
  });
  saveDemo('demo.solo', true);
  assert.deepEqual(demoRoute('profile', demoGuest(true)), {
    path: 'review/profile',
    token: 'solo',
  });
  saveDemo(null, true);
  assert.equal(demoGuest(true), undefined);
  assert.deepEqual(demoRoute('home', demoGuest(false)), { path: 'review/home', token: 'first' });
  saveDemo('demo.another', true);
  assert.deepEqual(demoRoute('exit', demoPlayer()), { path: 'review/exit', token: 'first' });
  assert.throws(() => demoRoute('review/start'));
  saveDemo(null, false);
  assert.equal(demoPlayer(), undefined);
  assert.equal(demoGuest(true), undefined);
  assert.throws(() => demoRoute('account', 'personal'));
  assert.throws(() => demoRoute('account'));
  assert.throws(() => demoRoute('exit'));
  assert.equal(demoRoute('review/start').path, 'review/start');
  saveDemo('demo.next', false);
  assert.deepEqual(demoRoute('account', demoPlayer()), { path: 'review/account', token: 'next' });
  assert.throws(() => demoRoute('identity/start'));
  saveDemo(null, false);
  assert.deepEqual(demoRoute('identity/start'), { path: 'identity/start', token: undefined });
});
