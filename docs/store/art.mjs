// Run from the repository root. See README.md for the local rendering tools.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { readFileSync, writeFileSync } from 'node:fs';
import sharp from 'sharp';

const check = process.argv.includes('--check');
assert(
  process.argv.slice(2).every((arg) => arg === '--check'),
  'Usage: node docs/store/art.mjs [--check]',
);
const ink = '#142736',
  mint = '#63ebc1',
  paper = '#fff9eb',
  coral = '#ff775d';
const source = readFileSync('docs/design/crown.svg', 'utf8');
const mascot = source.slice(source.indexOf('>') + 1, source.indexOf('</svg>'));
const face = mascot
  .match(/<g transform="rotate\(-9 [\s\S]*?<\/g><\/g>(?=<\/g>)/)[0]
  .replace('class="eye"', 'class="eye" transform="translate(0 -2.2)" stroke-width="3"');
const outline = `stroke="${ink}" stroke-width="3" fill="${paper}" stroke-linecap="round" stroke-linejoin="round"`;

function glint(x, y, size) {
  return `<path transform="translate(${x} ${y}) scale(${size})"
    d="M0 -10 Q1 -1 8 0 Q1 1 0 10 Q-1 1 -8 0 Q-1 -1 0 -10Z"/>`;
}

// Exaggerate the ink edges at launcher sizes. The tilted face is centered optically.
const portrait = `<g ${outline} transform="translate(-74 -57)">
  <g stroke-width="4.2">
    <path transform="translate(0 3) rotate(-9 74 61)" fill="${ink}" stroke-width="5"
      d="M44 89q34 9 63-2l-1 8q-30 10-60 0z"/>
    ${face}
  </g>
  <path d="M66.5 48.5L74 36M79 43l2 4" transform="rotate(-9 74 61)" stroke="#fff094" stroke-width="3.2"/>
  ${glint(28, 81, 0.86)}${glint(95, 20, 0.85)}
  <path d="M39 25l-6 -5M47 22l-2 -8M121 72l7 1M119 80l5 4" stroke-width="3.6"/>
</g>`;
const launch = `<g ${outline} transform="translate(512 512) scale(5.45) translate(-80 -73)">${mascot}</g>`;
const backdrop = `<rect width="1024" height="1024" fill="${mint}"/>`;
const icon = `${backdrop}<g transform="translate(512 512) scale(7.75)">${portrait}</g>`;
const adaptive = `<g transform="translate(512 512) scale(5.05)">${portrait}</g>`;

// Convert the bundled display type to paths so system font substitution cannot alter the logo.
function word(label, x, y) {
  const font =
    'node_modules/@expo-google-fonts/alfa-slab-one/400Regular/AlfaSlabOne_400Regular.ttf';
  const svg = execFileSync(
    'hb-view',
    [
      font,
      label,
      '--font-size=100',
      '--margin=0',
      '--background=00000000',
      '--foreground=142736',
      '--output-format=svg',
    ],
    { encoding: 'utf8' },
  );
  assert(svg.includes('<defs>') && svg.includes('glyph-'), 'Expected outlined text from hb-view');
  const body = svg
    .slice(svg.indexOf('<defs>'), svg.indexOf('</svg>'))
    .replaceAll('glyph-', label + '-');
  return `<g transform="translate(${x} ${y})">${body}</g>`;
}

const title = `<g transform="rotate(-5 323 250)" ${outline} style="stroke-width:6">
  <rect x="88" y="108" width="476" height="302" rx="28" fill="${ink}"/>
  <rect x="88" y="95" width="476" height="302" rx="28"/>
  <g stroke="none">${word('FILL', 124, 116)}${word('BLANK', 124, 223)}</g>
  <g transform="translate(384 155) rotate(-6) skewX(-12) scale(.98 1)" stroke="#087e6d" stroke-width="9" fill="none">
    <path d="M2 18V44Q2 54 16 40M2 3v1M19 17V48Q29 8 39 19C46 27 31 61 51 44
      M75 18V48Q82 14 91 18Q97 20 92 47Q101 13 109 18C117 23 102 58 122 42
      M125 17Q121 49 131 47Q141 46 146 17V52C146 85 109 70 134 56L156 44"/>
  </g>
  <path fill="${mint}" stroke="none" d="M121 350Q304 334 530 341L520 356Q291 350 122 365Z"/>
</g>`;

const confetti = [
  [49, 101, -37, coral],
  [206, 56, 16, paper],
  [476, 32, -19, ink],
  [610, 86, 28, coral],
  [838, 47, 33, paper],
  [965, 154, -38, ink],
  [936, 389, 25, coral],
  [707, 450, -27, ink],
  [515, 463, 51, paper],
  [321, 460, -33, coral],
  [71, 422, 21, ink],
]
  .map(
    ([x, y, angle, color]) => `<rect transform="translate(${x} ${y}) rotate(${angle})"
  x="-6" y="-13" width="12" height="26" rx="3" fill="${color}"/>`,
  )
  .join('');
const feature = `${backdrop}
  <g stroke="${ink}" stroke-width="6" transform="rotate(5 330 250)">
    <rect x="89" y="111" width="476" height="300" rx="28" fill="${ink}"/>
    <rect x="89" y="102" width="476" height="300" rx="28" fill="${coral}"/>
  </g>
  ${title}
  <g ${outline} transform="translate(577 74) scale(2.46)">${mascot}</g>
  ${confetti}
  <g ${outline} style="stroke-width:1.9">${glint(39, 265, 2.1)}${glint(920, 93, 2)}${glint(597, 410, 1.8)}</g>`;

async function render(file, art, width, height, alpha) {
  const svg = `<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink"
    width="${width * 3}" height="${height * 3}" viewBox="0 0 1024 ${(1024 * height) / width}">${art}</svg>`;
  const raster = sharp(Buffer.from(svg)).resize(width, height);
  if (!alpha) raster.removeAlpha();
  const png = await raster.png({ compressionLevel: 9 }).toBuffer();
  const info = await sharp(png).metadata();
  assert.deepEqual([info.width, info.height, info.hasAlpha], [width, height, alpha]);
  if (alpha) {
    const data = await sharp(png).extractChannel('alpha').raw().toBuffer();
    assert(data.includes(255));
    if (file.endsWith('play-icon.png')) {
      assert(data.every((a) => a === 255) && png.length <= 1024 * 1024);
    } else {
      assert(data.includes(0));
    }
    if (file.endsWith('adaptive.png')) {
      // Every visible pixel must fit Android's central 66 dp circle in a 108 dp layer.
      const radius = (width * 33) / 108;
      assert(
        data.every(
          (a, i) =>
            !a ||
            Math.hypot((i % width) + 0.5 - width / 2, Math.floor(i / width) + 0.5 - height / 2) <
              radius,
        ),
      );
    }
  }
  if (check) assert(readFileSync(file).equals(png), 'Render differs from ' + file);
  else writeFileSync(file, png);
  console.log(file, png.length);
}

await render('apps/game/assets/icon.png', icon, 1024, 1024, false);
await render('apps/game/assets/adaptive.png', adaptive, 1024, 1024, true);
await render('apps/game/assets/splash.png', launch, 1024, 1024, true);
await render('docs/store/play-icon.png', icon, 512, 512, true);
await render('docs/store/play-feature.png', feature, 1024, 500, false);
