import { readFileSync, writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import appConfig from '../../apps/game/app.config.js';

export function validate(env) {
  const url = new URL(env.EXPO_PUBLIC_API_URL);
  if (url.port === '0' || url.protocol !== 'https:' || url.origin !== env.EXPO_PUBLIC_API_URL)
    throw new Error('Set EXPO_PUBLIC_API_URL to an HTTPS origin with no path or trailing slash');
  if (!env.FIMB_BUILD_NUMBER) throw new Error('Set FIMB_BUILD_NUMBER');
}

// Stop on Expo template drift. Only the isolated signing job can sign release builds.
export function unsigned(source) {
  const release = /^ {8}release \{\n(?:[ \t]*\/\/.*\n)* {12}signingConfig signingConfigs\.debug$/gm;
  if (source.match(release)?.length !== 1 || source.match(/^\s*signingConfig\s/gm)?.length !== 2)
    throw new Error('Unexpected Gradle signing configuration');
  return source.replace(release, (block) => block.replace('signingConfigs.debug', 'null'));
}

export function wrapper(source) {
  const url = 'distributionUrl=https\\://services.gradle.org/distributions/gradle-9.4.1-bin.zip';
  if (!source.split('\n').includes(url) || source.includes('distributionSha256Sum'))
    throw new Error('Review Gradle version and checksum');
  return source.replace(
    url,
    url +
      '\ndistributionSha256Sum=2ab2958f2a1e51120c326cad6f385153bb11ee93b3c216c5fccebfdfbb7ec6cb',
  );
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  validate(process.env);
  appConfig({ config: JSON.parse(readFileSync('app.json', 'utf8')).expo });
  if (process.argv[2] === 'android') {
    for (const [file, transform] of [
      ['android/app/build.gradle', unsigned],
      ['android/gradle/wrapper/gradle-wrapper.properties', wrapper],
    ])
      writeFileSync(file, transform(readFileSync(file, 'utf8')));
  }
}
