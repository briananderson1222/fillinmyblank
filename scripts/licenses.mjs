import { readFileSync } from 'node:fs';
const lock = JSON.parse(readFileSync('package-lock.json', 'utf8'));
const approved = new Set([
  '0BSD',
  'MIT',
  'ISC',
  'Apache-2.0',
  'BlueOak-1.0.0',
  'Python-2.0',
  'BSD-2-Clause',
  'BSD-3-Clause',
  'Unlicense',
  'CC0-1.0',
  'MIT OR Apache-2.0',
  '(MIT OR Apache-2.0)',
  '(MIT OR CC0-1.0)',
  '(BSD-3-Clause OR GPL-2.0)',
]);
let count = 0;
for (const [path, pkg] of Object.entries(lock.packages)) {
  if (!path.includes('node_modules/') || pkg.link) continue;
  const id = path.split('node_modules/').at(-1);
  count++;
  if (approved.has(pkg.license)) continue;
  // Narrow tooling and asset exceptions. See docs/dependencies.md.
  if (id === '@expo-google-fonts/alfa-slab-one' && pkg.license === 'MIT AND OFL-1.1') continue;
  if (id === 'caniuse-lite' && pkg.license === 'CC-BY-4.0') continue;
  if (/^lightningcss($|-)/.test(id) && pkg.license === 'MPL-2.0') continue;
  if (
    pkg.dev &&
    id.startsWith('@img/sharp-') &&
    [
      'LGPL-3.0-or-later',
      'Apache-2.0 AND LGPL-3.0-or-later',
      'Apache-2.0 AND LGPL-3.0-or-later AND MIT',
    ].includes(pkg.license)
  )
    continue;
  console.error('Review license:', path, pkg.license);
  process.exitCode = 1;
}
console.log('Checked license metadata for', count, 'locked packages');
