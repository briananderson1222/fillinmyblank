import { edge, maxBytes, slot, type Picture } from './crop';

export function read() {
  return sessionStorage.getItem(slot);
}

export function write(value?: string) {
  if (value) sessionStorage.setItem(slot, value);
  else sessionStorage.removeItem(slot);
}

async function workingBitmap(file: File, original: ImageBitmap) {
  if (file.type !== 'image/jpeg' || typeof ImageDecoder !== 'function') return original;
  const { width, height } = original;
  if (width * height <= 4_000_000) return original;
  // Request JPEG scaling in eighths, rounding up to keep 192px even at 3× zoom.
  const scale = Math.ceil((3 * edge * 8) / Math.min(width, height)) / 8;
  if (scale > 0.5) return original;
  const desiredWidth = Math.ceil(width * scale);
  const desiredHeight = Math.ceil(height * scale);
  // Decode a smaller JPEG directly. Resampling the full bitmap can leave a large mipmap cache.
  let decoder: ImageDecoder | undefined;
  let frame: VideoFrame | undefined;
  try {
    decoder = new ImageDecoder({
      data: file.stream(),
      type: file.type,
      desiredWidth,
      desiredHeight,
    });
    frame = (await decoder.decode()).image;
    if (frame.displayWidth !== desiredWidth || frame.displayHeight !== desiredHeight)
      return original;
    const resized = await createImageBitmap(frame);
    original.close();
    return resized;
  } catch {
    return original;
  } finally {
    frame?.close();
    decoder?.close();
  }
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
  const image = await workingBitmap(file, original);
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
