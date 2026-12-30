import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { test } from 'node:test';
import configure from '../../apps/game/src/ads/config.js';

const { expo } = JSON.parse(readFileSync('apps/game/app.json', 'utf8'));
const plugin = (config) =>
  config.plugins.find(([name]) => name === 'react-native-google-mobile-ads')?.[1];
const live = {
  FIMB_ADS_MODE: 'live',
  FIMB_BUILD_PLATFORM: 'ios',
  FIMB_ADMOB_APP_ID: 'ca-app-pub-1111111111111111~2222222222',
  FIMB_ADMOB_REWARDED_UNIT_ID: 'ca-app-pub-1111111111111111/3333333333',
};

test('the default app has no ad configuration and QA ignores all live identifiers', () => {
  assert.equal(configure(expo, {}), expo);
  assert.equal(plugin(expo), undefined);
  const qa = configure(expo, { ...live, FIMB_ADS_MODE: 'test' });
  assert.ok(qa.plugins.includes('./src/ads/with-work-database.js'));
  assert.ok(!expo.plugins.includes('./src/ads/with-work-database.js'));
  assert.deepEqual(qa.extra.rewarded, { mode: 'test' });
  assert.deepEqual(plugin(qa), {
    androidSdk: 'classic',
    delayAppMeasurementInit: true,
    iosAppId: 'ca-app-pub-3940256099942544~1458002511',
    androidAppId: 'ca-app-pub-3940256099942544~3347511713',
  });
  assert.ok(!JSON.stringify(qa).includes('ca-app-pub-1111111111111111'));
  assert.ok(qa.android.blockedPermissions.includes('com.google.android.gms.permission.AD_ID'));
  assert.ok(qa.android.blockedPermissions.includes('android.permission.ACCESS_ADSERVICES_AD_ID'));
  assert.equal(qa.ios.privacyManifests.NSPrivacyTracking, false);
  assert.equal(qa.ios.infoPlist.NSUserTrackingUsageDescription, undefined);
  const purpose = 'NSPrivacyCollectedDataTypePurposeThirdPartyAdvertising';
  assert.ok(JSON.stringify(qa.ios.privacyManifests).includes(purpose));
  assert.ok(!JSON.stringify(expo.ios.privacyManifests).includes(purpose));
});

test('live IDs are platform and publisher specific and cannot enter sandbox builds', () => {
  const ios = configure(expo, live);
  const android = configure(expo, { ...live, FIMB_BUILD_PLATFORM: 'android' });
  assert.equal(plugin(ios).iosAppId, live.FIMB_ADMOB_APP_ID);
  assert.equal(plugin(android).androidAppId, live.FIMB_ADMOB_APP_ID);
  assert.notEqual(plugin(android).iosAppId, live.FIMB_ADMOB_APP_ID);
  assert.deepEqual(ios.extra.rewarded, {
    mode: 'live',
    platform: 'ios',
    unit: live.FIMB_ADMOB_REWARDED_UNIT_ID,
  });
  for (const change of [
    { FIMB_ADS_MODE: 'qa' },
    { FIMB_BUILD_PLATFORM: 'web' },
    { EXPO_PUBLIC_BILLING_MODE: 'sandbox' },
    { FIMB_ADMOB_APP_ID: '' },
    { FIMB_ADMOB_REWARDED_UNIT_ID: undefined },
    { FIMB_ADMOB_REWARDED_UNIT_ID: 'ca-app-pub-2222222222222222/3333333333' },
    {
      FIMB_ADMOB_APP_ID: 'ca-app-pub-3940256099942544~1458002511',
      FIMB_ADMOB_REWARDED_UNIT_ID: 'ca-app-pub-3940256099942544/1712485313',
    },
  ])
    assert.throws(() => configure(expo, { ...live, ...change }));
});
