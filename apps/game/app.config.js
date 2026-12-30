// Expo reads the same reviewed application ID on both platforms.
module.exports = ({ config }) => {
  const build = process.env.FIMB_BUILD_NUMBER ?? '1';
  if (!/^[1-9][0-9]{0,7}$/.test(build)) throw new Error('Invalid FIMB_BUILD_NUMBER');
  return {
    ...config,
    ios: { ...config.ios, buildNumber: build },
    android: { ...config.android, versionCode: Number(build) },
  };
};
