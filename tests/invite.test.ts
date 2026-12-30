import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameOrigin } from '../apps/game/src/social/game-origin.native.ts';
import { inviteCode, inviteLink } from '../apps/game/src/social/invite.ts';

test('invites use only the game origin, a fragment and a single opaque code', () => {
  const origin = gameOrigin('https://api.fillinmyblank.com');
  const code = '9188c2ba-79ae-4cf2-8a45-d0dede59f035';
  const link = inviteLink(code, origin);
  assert.equal(link, `https://game.fillinmyblank.com/join#join=${code}`);
  assert.equal(inviteCode(link, origin), code);
  assert.equal(gameOrigin(), origin);
  assert.equal(inviteCode(code.toUpperCase(), origin), code);
  assert.equal(inviteLink(code, 'http://example.org'), undefined);
  assert.equal(inviteLink('invalid', origin), undefined);
  const pilot = gameOrigin('https://pilot.example.org:1234');
  assert.equal(inviteCode(link, pilot), undefined);
  for (const url of [
    `https://fillinmyblank.com/join#join=${code}`,
    `https://fillinmyblank.app/join#join=${code}`,
    `${origin}/#join=${code}`,
    `fillinmyblank://join#${code}`,
    `${origin}.test/join#join=${code}`,
    `${origin}/?join=${code}`,
    `${link}&next=x`,
    `${link}\n`,
    `fillinmyblank://join?${code}`,
    link + code,
    `${origin}/join/?code=${code}`,
    `${origin}/join#join=${code}&ref=track`,
    `${origin}/join-more#join=${code}`,
    `${origin}@example.org/join#join=${code}`,
  ]) {
    assert.equal(inviteCode(url, origin), undefined);
  }
});

test('only the game host can share links, private builds accept same-origin invites', () => {
  const code = '9188c2ba-79ae-4cf2-8a45-d0dede59f035';
  for (const origin of [
    gameOrigin('https://pilot.example.org:1234'),
    'https://fillinmyblank.com',
    'https://fillinmyblank.app',
    'https://game.fillinmyblank.com.example.org',
    'https://game.fillinmyblank.com:444',
    'https://api.fillinmyblank.com',
    'https://game.fillinmyblank.com@elsewhere.example',
    'http://localhost:8081',
  ]) {
    assert.equal(inviteLink(code, origin), undefined);
    assert.equal(inviteCode(`${origin}/join#join=${code}`, origin), code);
    assert.equal(inviteCode(code, origin), code);
  }
});
