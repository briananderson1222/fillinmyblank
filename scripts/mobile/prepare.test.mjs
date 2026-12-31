import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readFileSync } from 'node:fs';
import appConfig from '../../apps/game/app.config.js';
import { unsigned, validate, wrapper } from './prepare.mjs';

test('build identifiers and platform versions agree', () => {
  const { expo: config } = JSON.parse(readFileSync('apps/game/app.json', 'utf8'));
  const previous = process.env.FIMB_BUILD_NUMBER;
  try {
    for (const value of ['0', '-1', '01', '1.0', '12a', '100000000', '']) {
      process.env.FIMB_BUILD_NUMBER = value;
      assert.throws(() => appConfig({ config }));
    }
    process.env.FIMB_BUILD_NUMBER = '1234';
    const { android, ios } = appConfig({ config });
    assert.equal(config.orientation, 'default');
    assert.equal(ios.bundleIdentifier, 'com.fillinmyblank.game');
    assert.equal(android.package, ios.bundleIdentifier);
    assert.equal(ios.buildNumber, '1234');
    assert.equal(android.versionCode, 1234);
    assert.equal(android.allowBackup, false);
    assert.deepEqual(ios.associatedDomains, ['applinks:game.fillinmyblank.com']);
    assert.deepEqual(android.intentFilters, [
      {
        action: 'VIEW',
        autoVerify: true,
        category: ['BROWSABLE', 'DEFAULT'],
        data: [
          '/join',
          '/profile',
          '/friends',
          '/daily',
          '/rewards',
          '/shop',
          '/activity',
          '/moments',
          '/play',
          '/turn',
        ].map((path) => ({ scheme: 'https', host: 'game.fillinmyblank.com', path })),
      },
    ]);
    assert.equal(ios.privacyManifests.NSPrivacyTracking, false);
    const email = ios.privacyManifests.NSPrivacyCollectedDataTypes.find(
      (entry) => entry.NSPrivacyCollectedDataType === 'NSPrivacyCollectedDataTypeEmailAddress',
    );
    assert.equal(email.NSPrivacyCollectedDataTypeLinked, true);
    assert.equal(email.NSPrivacyCollectedDataTypeTracking, false);
    assert.deepEqual(email.NSPrivacyCollectedDataTypePurposes, [
      'NSPrivacyCollectedDataTypePurposeAppFunctionality',
    ]);
  } finally {
    if (previous === undefined) delete process.env.FIMB_BUILD_NUMBER;
    else process.env.FIMB_BUILD_NUMBER = previous;
  }
});

test('release builds need an explicit HTTPS origin and build number', () => {
  const valid = { EXPO_PUBLIC_API_URL: 'https://api.example.invalid:4433', FIMB_BUILD_NUMBER: '1' };
  validate(valid);
  assert.throws(() => validate({ ...valid, FIMB_BUILD_NUMBER: undefined }));
  for (const origin of [
    undefined,
    'http://example.com',
    'https://name:pass@example.com',
    'https://example.com/',
    'https://example.com/path',
    'https://example.com?key=x',
    'https://example.com#x',
    'https://example.com:0',
  ])
    assert.throws(() => validate({ ...valid, EXPO_PUBLIC_API_URL: origin }));
});

test('strip only Expo release debug signing and refuse template drift', () => {
  const debug = '        debug {\n            signingConfig signingConfigs.debug\n        }\n';
  const release =
    '        release {\n            // Placeholder\n            signingConfig signingConfigs.debug\n        }';
  assert.equal(unsigned(debug + release), debug + release.replace('signingConfigs.debug', 'null'));
  for (const source of [
    debug,
    release,
    debug + release + release,
    debug + release.replace('.debug', '.other'),
  ])
    assert.throws(() => unsigned(source));
});

test('checksum applies to the reviewed Gradle distribution only', () => {
  const url = 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip';
  assert.match(wrapper(url), /distributionSha256Sum=[a-f0-9]{64}$/);
  assert.throws(() => wrapper(wrapper(url)));
  assert.throws(() => wrapper(url.replace('9.4.1', '9.5.0')));
});
