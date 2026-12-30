// The classic Ads SDK pulls in WorkManager. Room 2.2.5 reflects on this
// constructor, which its class-only keep rule lets R8 full mode discard.
const { withDangerousMod } = require('expo/config-plugins');
const { readFile, appendFile } = require('node:fs/promises');
const { join } = require('node:path');

module.exports = (config) =>
  withDangerousMod(config, [
    'android',
    async (mod) => {
      const file = join(mod.modRequest.platformProjectRoot, 'app/proguard-rules.pro');
      const rule = '-keep class androidx.work.impl.WorkDatabase_Impl { public <init>(); }';
      if (!(await readFile(file, 'utf8')).includes(rule)) await appendFile(file, `\n${rule}\n`);
      return mod;
    },
  ]);
