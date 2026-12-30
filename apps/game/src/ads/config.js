// Google's public demo IDs. Never read live identifiers into a QA configuration.
const demo = 'ca-app-pub-3940256099942544';
const ios = `${demo}~1458002511`;
const android = `${demo}~3347511713`;

module.exports = function configureAds(config, env) {
  const mode = env.FIMB_ADS_MODE;
  if (!mode) return config;
  const platform = env.FIMB_BUILD_PLATFORM;
  const app = env.FIMB_ADMOB_APP_ID;
  const unit = env.FIMB_ADMOB_REWARDED_UNIT_ID;
  if (mode === 'live') {
    if (
      !['ios', 'android'].includes(platform) ||
      env.EXPO_PUBLIC_BILLING_MODE === 'sandbox' ||
      !/^ca-app-pub-\d{16}~\d{10}$/.test(app) ||
      app.startsWith(demo) ||
      !/^ca-app-pub-\d{16}\/\d{10}$/.test(unit) ||
      !unit.startsWith(`${app.split('~')[0]}/`)
    )
      throw new Error('Expected a dedicated live AdMob app and rewarded unit for this platform');
  } else if (mode !== 'test') throw new Error('Invalid FIMB_ADS_MODE');

  const privacy = config.ios.privacyManifests;
  const collected = privacy.NSPrivacyCollectedDataTypes.map((item) => ({
    ...item,
    NSPrivacyCollectedDataTypePurposes: [...item.NSPrivacyCollectedDataTypePurposes],
  }));
  for (const type of [
    'DeviceID',
    'CoarseLocation',
    'ProductInteraction',
    'AdvertisingData',
    'CrashData',
    'PerformanceData',
    'OtherDiagnosticData',
  ]) {
    const id = `NSPrivacyCollectedDataType${type}`;
    let item = collected.find((entry) => entry.NSPrivacyCollectedDataType === id);
    if (!item) {
      item = {
        NSPrivacyCollectedDataType: id,
        NSPrivacyCollectedDataTypeTracking: false,
        NSPrivacyCollectedDataTypePurposes: [],
      };
      collected.push(item);
    }
    item.NSPrivacyCollectedDataTypeLinked = true;
    item.NSPrivacyCollectedDataTypePurposes.push(
      'NSPrivacyCollectedDataTypePurposeThirdPartyAdvertising',
    );
  }

  return {
    ...config,
    extra: { ...config.extra, rewarded: mode === 'test' ? { mode } : { mode, platform, unit } },
    plugins: [
      ...config.plugins,
      './src/ads/with-work-database.js',
      [
        'react-native-google-mobile-ads',
        {
          iosAppId: mode === 'live' && platform === 'ios' ? app : ios,
          androidAppId: mode === 'live' && platform === 'android' ? app : android,
          androidSdk: 'classic',
          delayAppMeasurementInit: true,
        },
      ],
    ],
    ios: {
      ...config.ios,
      privacyManifests: { ...privacy, NSPrivacyCollectedDataTypes: collected },
    },
    android: {
      ...config.android,
      blockedPermissions: [
        ...config.android.blockedPermissions,
        'android.permission.ACCESS_ADSERVICES_AD_ID',
        'android.permission.ACCESS_ADSERVICES_ATTRIBUTION',
        'android.permission.ACCESS_ADSERVICES_TOPICS',
        'android.permission.ACCESS_ADSERVICES_CUSTOM_AUDIENCE',
      ],
    },
  };
};
