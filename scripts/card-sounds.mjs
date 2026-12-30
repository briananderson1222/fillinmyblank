// Rebuild the two original, mono PCM card effects with node scripts/card-sounds.mjs.
// A paper brush and a short knock, synthesized entirely from damped noise.
import { writeFileSync } from 'node:fs';

const rate = 24000;
function render(name, duration, sample) {
  const frames = Math.round(duration * rate);
  const wav = Buffer.alloc(44 + 2 * frames);
  wav.write('RIFF');
  wav.writeUInt32LE(wav.length - 8, 4);
  wav.write('WAVEfmt ', 8);
  wav.writeUInt32LE(16, 16);
  wav.writeUInt16LE(1, 20);
  wav.writeUInt16LE(1, 22);
  wav.writeUInt32LE(rate, 24);
  wav.writeUInt32LE(rate * 2, 28);
  wav.writeUInt16LE(2, 32);
  wav.writeUInt16LE(16, 34);
  wav.write('data', 36);
  wav.writeUInt32LE(frames * 2, 40);
  let seed = 719;
  let low = 0;
  let mid = 0;
  for (let i = 0; i < frames; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    const noise = seed / 2 ** 31 - 1;
    low += 0.07 * (noise - low);
    mid += 0.54 * (noise - mid);
    const fade = Math.min(1, i / 20, (frames - 1 - i) / 120);
    wav.writeInt16LE(Math.round(15000 * fade * sample(i / rate, low, mid - low)), 44 + i * 2);
  }
  writeFileSync(new URL(`../apps/game/assets/${name}.wav`, import.meta.url), wav);
}
render(
  'flick',
  0.075,
  (t, low, brush) => (brush * 0.42 + low) * Math.exp(-Math.abs(t - 0.014) * 82),
);
render(
  'stamp',
  0.135,
  (t, low, brush) =>
    (low * 1.8 + brush * 0.58) * Math.exp(-t * 49) +
    (low + brush * 0.4) * Math.exp(-Math.abs(t - 0.051) * 93),
);
