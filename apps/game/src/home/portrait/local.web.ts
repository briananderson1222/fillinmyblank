import { edge, maxBytes, slot, type Picture } from './crop';

export function read() {
  return sessionStorage.getItem(slot);
}

export function write(value?: string) {
  if (value) sessionStorage.setItem(slot, value);
  else sessionStorage.removeItem(slot);
}

async function workingBitmap(original: ImageBitmap) {
  // A second resample costs more than it saves on small photos.
  if (original.width * original.height <= 4_000_000) return original;
  // At maximum zoom square() uses a third of the shorter side.
  const scale = (3 * edge) / Math.min(original.width, original.height);
  if (scale >= 1) return original;
  const resizeWidth = Math.round(original.width * scale);
  const resizeHeight = Math.round(original.height * scale);
  let resized: ImageBitmap;
  try {
    resized = await createImageBitmap(original, {
      resizeWidth,
      resizeHeight,
      resizeQuality: 'high',
    });
  } catch {
    return original;
  }
  // Some browsers accept the options but ignore them.
  if (resized.width !== resizeWidth || resized.height !== resizeHeight) {
    resized.close();
    return original;
  }
  original.close();
  return resized;
}

export async function pick(): Promise<Picture | undefined> {
  const input = document.createElement('input');
  input.type = 'file';
  input.accept = 'image/jpeg,image/png,image/webp';
  if (!('oncancel' in input) || typeof createImageBitmap !== 'function') throw new Error();
  const file = await new Promise<File | undefined>((resolve) => {
    input.onchange = () => resolve(input.files?.[0]);
    input.oncancel = () => resolve(undefined);
    input.click();
  });
  if (!file) return;
  if (!file.size || file.size > maxBytes || !input.accept.split(',').includes(file.type))
    throw new Error();
  const original = await createImageBitmap(file);
  // Keep the oriented source coordinates for every pan, zoom and edge clamp.
  const { width, height } = original;
  const image = await workingBitmap(original);
  const scaleX = image.width / width;
  const scaleY = image.height / height;
  return {
    width,
    height,
    release: () => image.close(),
    async crop(rect) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = edge;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(
        image,
        rect.originX * scaleX,
        rect.originY * scaleY,
        rect.width * scaleX,
        rect.height * scaleY,
        0,
        0,
        edge,
        edge,
      );
      return canvas.toDataURL('image/jpeg', 0.8);
    },
  };
}
