// A private build may supply Firebase config. Keep FCM token creation behind
// the explicit Enable button even then, including on the first app launch.
const { AndroidConfig, withAndroidManifest } = require('expo/config-plugins');

module.exports = (config) =>
  withAndroidManifest(config, (mod) => {
    const { getMainApplicationOrThrow, addMetaDataItemToMainApplication } = AndroidConfig.Manifest;
    const app = getMainApplicationOrThrow(mod.modResults);
    for (const key of [
      'firebase_messaging_auto_init_enabled',
      'firebase_analytics_collection_enabled',
    ])
      addMetaDataItemToMainApplication(app, key, 'false', 'value');
    return mod;
  });
