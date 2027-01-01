const configureGames = require('./src/game-services/config');
const configureAds = require('./src/ads/config');
const { readFileSync } = require('node:fs');
const { isAbsolute } = require('node:path');

// Only an Android client configuration belongs in the app. Never bundle
// server credentials, a second app's client or an unrelated project.
function firebaseFile(path, projectId, applicationId) {
  if (!path || !isAbsolute(path)) throw new Error('Set an absolute FIMB_GOOGLE_SERVICES_FILE');
  const json = readFileSync(path, 'utf8');
  const data = JSON.parse(json);
  if (
    !projectId ||
    data.project_info?.project_id !== projectId ||
    !Array.isArray(data.client) ||
    data.client.length !== 1 ||
    data.client[0]?.client_info?.android_client_info?.package_name !== applicationId ||
    !data.client[0]?.client_info?.mobilesdk_app_id ||
    !data.client[0]?.api_key?.[0]?.current_key ||
    /private_key|service_account|client_secret/i.test(json)
  )
    throw new Error('Expected the dedicated game Firebase Android client');
  return path;
}

module.exports = ({ config }) => {
  const build = process.env.FIMB_BUILD_NUMBER ?? '1';
  if (!/^[1-9][0-9]{0,7}$/.test(build)) throw new Error('Invalid FIMB_BUILD_NUMBER');
  const android = { ...config.android, versionCode: Number(build) };
  const project = process.env.EXPO_PUBLIC_PUSH_PROJECT_ID;
  const file = process.env.FIMB_GOOGLE_SERVICES_FILE;
  if (project && !/^[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}$/.test(project))
    throw new Error('Expected a lowercase Expo project UUID');
  if (file && !project) throw new Error('Firebase needs a push project');
  if (file || (project && process.env.FIMB_BUILD_PLATFORM === 'android'))
    android.googleServicesFile = firebaseFile(
      file,
      process.env.FIMB_FIREBASE_PROJECT_ID,
      android.package,
    );
  // Declare only the capabilities in this binary. Ads add their own purposes below.
  const privacy = config.ios.privacyManifests;
  const collected = [...privacy.NSPrivacyCollectedDataTypes];
  const functionality = (type) => ({
    NSPrivacyCollectedDataType: 'NSPrivacyCollectedDataType' + type,
    NSPrivacyCollectedDataTypeLinked: true,
    NSPrivacyCollectedDataTypeTracking: false,
    NSPrivacyCollectedDataTypePurposes: ['NSPrivacyCollectedDataTypePurposeAppFunctionality'],
  });
  if (project) collected.push(functionality('DeviceID'));
  if (['live', 'sandbox'].includes(process.env.EXPO_PUBLIC_BILLING_MODE))
    collected.push(functionality('PurchaseHistory'));

  const plugins = config.plugins?.map((plugin) =>
    Array.isArray(plugin) &&
    plugin[0] === 'expo-notifications' &&
    process.env.FIMB_BUILD_PLATFORM === 'ios'
      ? [plugin[0], { ...plugin[1], mode: 'production' }]
      : plugin,
  );
  return configureGames(
    configureAds(
      {
        ...config,
        plugins,
        ios: {
          ...config.ios,
          buildNumber: build,
          privacyManifests: { ...privacy, NSPrivacyCollectedDataTypes: collected },
        },
        android,
      },
      process.env,
    ),
    process.env,
  );
};
