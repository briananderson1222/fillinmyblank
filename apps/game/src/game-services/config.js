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
  return {
    ...config,
    plugins: [...config.plugins, ['./src/game-services/with-games.js', { app, client, apple }]],
    ...(apple && {
      ios: {
        ...config.ios,
        entitlements: { ...config.ios.entitlements, 'com.apple.developer.game-center': true },
      },
    }),
  };
};
