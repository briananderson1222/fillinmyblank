// The native SDK requires an app ID at process startup, even before a JS call.
module.exports = {
  dependencies: ['test', 'live'].includes(process.env.FIMB_ADS_MODE)
    ? {}
    : { 'react-native-google-mobile-ads': { platforms: { android: null, ios: null } } },
};
