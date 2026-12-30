import { test } from 'node:test';
import assert from 'node:assert/strict';
import { gameOrigin } from '../apps/game/src/social/game-origin.native.ts';
import { inviteCode, inviteLink } from '../apps/game/src/social/invite.ts';

test('invites use only the game origin, a fragment and a single opaque code', () => {
  const origin = gameOrigin('https://api.fillinmyblank.com');
  const code = '9188c2ba-79ae-4cf2-8a45-d0dede59f035';
  const link = inviteLink(code, origin);
  assert.equal(link, `https://fillinmyblank.com/join#join=${code}`);
  assert.equal(inviteCode(link, origin), code);
  assert.equal(inviteCode(`${origin}/#join=${code}`, origin), code);
  assert.equal(inviteCode(`fillinmyblank://join#${code}`, origin), code);
  assert.equal(inviteCode(code.toUpperCase(), origin), code);
  assert.equal(inviteLink(code, 'http://example.org'), undefined);
  assert.equal(inviteLink('invalid', origin), undefined);
  const pilot = gameOrigin('https://pilot.example.org:1234');
  assert.equal(inviteCode(link, pilot), undefined);
  for (const url of [
    `${origin}.test/#join=${code}`,
    `${origin}/?join=${code}`,
    `${link}&next=x`,
    `${link}\n`,
    `fillinmyblank://join?${code}`,
    link + code,
    `${origin}/join/?code=${code}`,
    `${origin}/join#join=${code}&ref=track`,
    `${origin}/join-more#join=${code}`,
    `${origin}@example.org/#join=${code}`,
  ]) {
    assert.equal(inviteCode(url, origin), undefined);
  }
});
