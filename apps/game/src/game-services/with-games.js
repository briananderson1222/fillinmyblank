const { withDangerousMod } = require('expo/config-plugins');
const { cp, mkdir, rm, writeFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = (config, { app, client, apple }) => {
  for (const platform of ['ios', 'android']) {
    config = withDangerousMod(config, [
      platform,
      async (mod) => {
        const root = join(mod.modRequest.platformProjectRoot, 'fimb-modules/game-services');
        const source = join(mod.modRequest.projectRoot, 'game-services');
        // Also clear stale SDKs when opting back out in a non-clean prebuild.
        await rm(root, { recursive: true, force: true });
        if (platform === 'ios' ? apple : app && client) {
          await cp(join(source, platform), join(root, platform), { recursive: true });
          await cp(join(source, 'expo-module.config.json'), join(root, 'expo-module.config.json'));
          if (platform === 'android') {
            const dir = join(root, 'android/src/main/res/values');
            await mkdir(dir, { recursive: true });
            await writeFile(
              join(dir, 'games.xml'),
              `<resources>
  <string name="fimb_games_app_id" translatable="false">${app}</string>
  <string name="fimb_games_client_id" translatable="false">${client}</string>
</resources>`,
            );
          }
        }
        return mod;
      },
    ]);
  }
  return config;
};
