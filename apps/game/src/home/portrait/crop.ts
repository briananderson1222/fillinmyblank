export const edge = 192;
export const maxBytes = 12 * 1024 * 1024;
export const jpeg = 'data:image/jpeg;base64,';
export const slot = 'fimb.portrait.v1';

export function isPortrait(value: unknown): value is string {
  return (
    typeof value === 'string' &&
    value.length <= jpeg.length + 65536 &&
    value.startsWith(`${jpeg}/9j/`) &&
    /^[A-Za-z0-9+/]+={0,2}$/.test(value.slice(jpeg.length))
  );
}

export interface Picture {
  width: number;
  height: number;
  crop: (rect: Square) => Promise<string>;
  release: () => void;
}

export type Square = { originX: number; originY: number; width: number; height: number };
export type Adjustment = 'left' | 'right' | 'up' | 'down' | 'closer' | 'wider';

// Keep the center fixed when zooming, clamping the entire square inside the source.
export function square(
  { width, height }: Pick<Picture, 'width' | 'height'>,
  current?: Square,
  action?: Adjustment,
): Square {
  const full = Math.min(width, height);
  if (!Number.isSafeInteger(full) || full < 1) throw new Error();
  const before = current?.width ?? full;
  const step = Math.max(1, Math.round(full / 6));
  const scale = action === 'closer' ? -step : action === 'wider' ? step : 0;
  const size = Math.min(full, Math.max(Math.ceil(full / 3), before + scale));
  const x = current ? current.originX + before / 2 : width / 2;
  const y = current ? current.originY + before / 2 : height / 2;
  const dx = action === 'left' ? -step : action === 'right' ? step : 0;
  const dy = action === 'up' ? -step : action === 'down' ? step : 0;
  return {
    originX: Math.min(width - size, Math.max(0, Math.round(x + dx - size / 2))),
    originY: Math.min(height - size, Math.max(0, Math.round(y + dy - size / 2))),
    width: size,
    height: size,
  };
}
