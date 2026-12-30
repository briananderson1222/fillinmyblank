import { edge, maxBytes, slot, type Picture } from './crop';

export function read() {
  return sessionStorage.getItem(slot);
}

export function write(value?: string) {
  if (value) sessionStorage.setItem(slot, value);
  else sessionStorage.removeItem(slot);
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
  const image = await createImageBitmap(file);
  return {
    width: image.width,
    height: image.height,
    release: () => image.close(),
    async crop({ originX, originY, width, height }) {
      const canvas = document.createElement('canvas');
      canvas.width = canvas.height = edge;
      const ctx = canvas.getContext('2d');
      if (!ctx) throw new Error();
      ctx.drawImage(image, originX, originY, width, height, 0, 0, edge, edge);
      return canvas.toDataURL('image/jpeg', 0.8);
    },
  };
}
