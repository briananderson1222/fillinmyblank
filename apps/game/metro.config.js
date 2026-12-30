const { getDefaultConfig } = require('expo/metro-config');
const { join } = require('node:path');
const config = getDefaultConfig(__dirname);

// The package root includes every placement, pool, hook and native view. Limit
// source resolution to the pinned exports used in the rewarded adapter.
const ads = join(__dirname, 'src/ads');
const enabled = ['test', 'live'].includes(process.env.FIMB_ADS_MODE);
const resolve = config.resolver.resolveRequest;
config.resolver.resolveRequest = (context, name, platform) => {
  // The same inert provider serves web and binaries built without the native SDK.
  if (!enabled && context.originModulePath === join(ads, 'index.tsx') && name === './provider')
    return { type: 'sourceFile', filePath: join(ads, 'provider.web.ts') };
  if (
    context.originModulePath === join(ads, 'sdk.js') &&
    name.startsWith('react-native-google-mobile-ads/src/')
  )
    return context.resolveRequest(
      { ...context, unstable_enablePackageExports: false },
      name,
      platform,
    );
  return (resolve ?? context.resolveRequest)(context, name, platform);
};

module.exports = config;
