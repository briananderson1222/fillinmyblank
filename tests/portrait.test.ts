import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isPortrait, jpeg, square } from '../apps/game/src/home/portrait/crop.ts';

test('crop centers the short edge and stays within portrait, landscape and tiny images', () => {
  assert.deepEqual(square({ width: 600, height: 299 }), {
    originX: 151,
    originY: 0,
    width: 299,
    height: 299,
  });
  assert.throws(() => square({ width: 0, height: 400 }));
  for (const image of [
    { width: 1, height: 1 },
    { width: 120, height: 600 },
    { width: 504, height: 301 },
  ]) {
    const full = Math.min(image.width, image.height);
    let rect = square(image);
    for (const action of ['closer', 'left', 'up', 'right', 'down', 'wider'] as const) {
      for (let i = 0; i < 40; i++) {
        rect = square(image, rect, action);
        assert.equal(rect.width, rect.height);
        assert.ok(rect.width >= full / 3 && rect.width <= full);
        assert.ok(rect.originX >= 0 && rect.originX + rect.width <= image.width);
        assert.ok(rect.originY >= 0 && rect.originY + rect.height <= image.height);
      }
      if (action === 'closer') assert.equal(rect.width, Math.ceil(full / 3));
      if (action === 'wider') assert.equal(rect.width, full);
    }
  }
});

test('local portrait storage rejects external URLs, unsupported formats and oversized data', () => {
  for (const value of [
    null,
    {},
    'https://example.invalid/user.jpg',
    'file:///user.jpg',
    'data:image/svg+xml;base64,/9j/',
    `${jpeg}/9j/\n`,
    `${jpeg}/9j/${'A'.repeat(65533)}`,
  ]) {
    assert.equal(isPortrait(value), false);
  }
});
