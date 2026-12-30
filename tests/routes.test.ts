import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { linkedPage, paths, pageOf, resolvePage } from '../apps/game/src/home/routes.ts';
import { publicGame } from '../apps/game/src/social/invite.ts';

test('verified game links match Android and accept only exact destinations', () => {
  const { expo } = JSON.parse(readFileSync('apps/game/app.json', 'utf8'));
  const data = expo.android.intentFilters[0].data;
  assert.deepEqual(
    data
      .map(
        (item: { scheme: string; host: string; path: string }) =>
          `${item.scheme}://${item.host}${item.path}`,
      )
      .sort(),
    ['/join', ...Object.values(paths).filter((path) => path !== '/')]
      .map((path) => publicGame + path)
      .sort(),
  );
  for (const [target, path] of Object.entries(paths)) {
    assert.equal(linkedPage(publicGame + path, publicGame), target);
  }
  for (const url of [
    publicGame + '.example.com/shop',
    publicGame + '/shop/other',
    publicGame + '/join#join=secret',
    publicGame + '/profile?delete=1',
    publicGame + '/identity.html',
    publicGame + '/shop#token',
    publicGame + '/delete',
    'https://fillinmyblank.com/shop',
  ]) {
    assert.equal(linkedPage(url, publicGame), undefined);
  }
  assert.equal(pageOf('delete'), 'profile');
  assert.equal(pageOf({ circleId: 'private', invites: true }), 'profile');
  const empty = { profile: { id: 'id', name: 'Name' }, games: [] };
  assert.equal(resolvePage('turn', empty), 'home');
  assert.equal(resolvePage('shop', empty), 'home');
  assert.equal(resolvePage('matching', { ...empty, pilot: { matching: false } }), 'home');
});
