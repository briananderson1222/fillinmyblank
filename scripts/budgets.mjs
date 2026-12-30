import { readFileSync, globSync } from 'node:fs';
import { gzipSync } from 'node:zlib';
import budgets from './budgets.json' with { type: 'json' };
function size(pattern, compressed = false) {
  const paths = globSync(pattern, { withFileTypes: true }).filter((f) => f.isFile());
  if (!paths.length) throw new Error(`Build output missing for ${pattern}`);
  return paths.reduce((sum, file) => {
    const data = readFileSync(`${file.parentPath}/${file.name}`);
    return sum + (compressed ? gzipSync(data) : data).length;
  }, 0);
}
const measured = {
  workerGzip: size('apps/api/dist/worker.js', true),
  webJsGzip: size('apps/game/dist/_expo/static/js/**/*.js', true),
  webAssets: size('apps/game/dist/assets/**/*'),
  iosBytecode: size('apps/game/dist-native/_expo/static/js/ios/**/*.hbc'),
  androidBytecode: size('apps/game/dist-native/_expo/static/js/android/**/*.hbc'),
};
for (const [name, value] of Object.entries(measured)) {
  console.log(name, value, '/', budgets[name], 'bytes');
  if (!(value > 0 && value <= budgets[name])) process.exitCode = 1;
}
