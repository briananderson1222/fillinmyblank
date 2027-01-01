// Source modules live outside Expo's default modules directory. Only an
// explicitly configured prebuild stages one for platform autolinking.
module.exports = function configureGames(config, env) {
  const app = env.FIMB_PLAY_GAMES_APP_ID;
  const client = env.FIMB_PLAY_GAMES_CLIENT_ID;
  const apple = env.FIMB_GAME_CENTER;
  if (
    (app || client) &&
    (!/^[1-9][0-9]{0,19}$/.test(app ?? '') ||
      !/^[A-Za-z0-9_-]{1,200}\.apps\.googleusercontent\.com$/.test(client ?? ''))
  )
    throw new Error('Set both the Play Games application ID and web client ID');
  if (apple && apple !== '1') throw new Error('Expected FIMB_GAME_CENTER=1');
  const mapping = env.FIMB_ACHIEVEMENTS;
  let achievements;
  if (mapping) {
    const ios = env.FIMB_BUILD_PLATFORM === 'ios';
    if (ios ? !apple : env.FIMB_BUILD_PLATFORM !== 'android' || !app)
      throw new Error('Achievements need a platform and its gaming service');
    const ids = JSON.parse(mapping);
    const allowed = [
      'debut',
      'host',
      'edition',
      'winner',
      'favorite',
      'daily',
      'judge',
      'unhinged',
      'legend',
    ];
    const format = ios ? /^[A-Za-z0-9._-]{1,100}$/ : /^Cg[A-Za-z0-9_-]{8,126}$/;
    if (
      !ids ||
      typeof ids !== 'object' ||
      Array.isArray(ids) ||
      !Object.keys(ids).length ||
      Object.entries(ids).some(
        ([key, id]) => !allowed.includes(key) || typeof id !== 'string' || !format.test(id),
      ) ||
      new Set(Object.values(ids)).size !== Object.keys(ids).length
    )
      throw new Error('Expected a unique platform achievement for each selected ribbon');
    achievements = { provider: ios ? 'gameCenter' : 'playGames', ids };
  }
  return {
    ...config,
    ...(achievements && { extra: { ...config.extra, achievements } }),
    plugins: [...config.plugins, ['./src/game-services/with-games.js', { app, client, apple }]],
    ...(apple && {
      ios: {
        ...config.ios,
        entitlements: { ...config.ios.entitlements, 'com.apple.developer.game-center': true },
      },
    }),
  };
};
