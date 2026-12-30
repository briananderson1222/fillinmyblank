import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import { decodePreferences } from '../apps/game/src/feedback/preferences.ts';

test('only a missing native preference record defaults to taps', () => {
  assert.deepEqual(decodePreferences(null, true), {
    sound: false,
    haptics: true,
    reduce: false,
    diagnostics: false,
  });
  for (const stored of ['{"haptics":false}', '{"sound":true}', 'null', '{'])
    assert.equal(decodePreferences(stored, true).haptics, false);
  assert.equal(decodePreferences('{"haptics":true}', true).haptics, true);
});

test('web feedback stays opt-in, even with corrupted device storage', () => {
  const quiet = { sound: false, haptics: false, reduce: false, diagnostics: false };
  for (const value of [null, '{', 'null', '{"sound":"true","haptics":1}'])
    assert.deepEqual(decodePreferences(value), quiet);
  assert.deepEqual(decodePreferences('{"sound":true,"reduce":true,"unknown":true}'), {
    sound: true,
    haptics: false,
    reduce: true,
    diagnostics: false,
  });
});

test('card effects are short, bounded PCM with silent edges and no recording or background modes', () => {
  const config = JSON.parse(readFileSync('apps/game/app.json', 'utf8')).expo;
  const [, audio] = config.plugins.find(([plugin]: [string]) => plugin === 'expo-audio');
  for (const key of [
    'microphonePermission',
    'recordAudioAndroid',
    'enableBackgroundRecording',
    'enableBackgroundPlayback',
  ])
    assert.equal(audio[key], false);
  for (const permission of ['VIBRATE', 'RECORD_AUDIO'])
    assert.ok(config.android.blockedPermissions.includes(`android.permission.${permission}`));
  for (const name of ['flick', 'stamp']) {
    const wav = readFileSync(`apps/game/assets/${name}.wav`);
    assert.equal(wav.toString('ascii', 8, 16), 'WAVEfmt ');
    assert.equal(wav.readUInt16LE(20), 1);
    assert.equal(wav.readUInt16LE(22), 1);
    assert.equal(wav.readUInt16LE(34), 16);
    const duration = (wav.length - 44) / wav.readUInt32LE(28);
    assert.ok(duration > 0 && duration <= 0.15);
    assert.equal(wav.readInt16LE(44), 0);
    assert.equal(wav.readInt16LE(wav.length - 2), 0);
    let peak = 0;
    for (let i = 44; i < wav.length; i += 2) peak = Math.max(peak, Math.abs(wav.readInt16LE(i)));
    assert.ok(peak > 1000 && peak < 24000);
  }
});
