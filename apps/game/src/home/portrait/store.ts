import { isPortrait } from './crop';
import { read, write } from './local';

// Session teardown must finish even if storage has been disabled or evicted.
export function forgetPortrait() {
  try {
    write();
  } catch {}
}

export function restorePortrait(owner?: string): string | undefined {
  try {
    const raw = read();
    if (!raw) return;
    const saved = JSON.parse(raw);
    if (owner && saved?.owner === owner && isPortrait(saved.photo)) return saved.photo;
  } catch {}
  forgetPortrait();
}

export function savePortrait(owner: string, photo?: string) {
  if (!owner || (photo !== undefined && !isPortrait(photo))) throw new Error();
  write(photo ? JSON.stringify({ owner, photo }) : undefined);
}
