import { demoPlayer } from '../../review';
import { Directory, File, Paths } from 'expo-file-system';
import type { ImageManipulatorContext } from 'expo-image-manipulator';
import { edge, jpeg, maxBytes, slot, type Picture } from './crop';

// These two SDK modules are used only for portraits. Clear abandoned copies
// after an interrupted pick or a process restart, including before sign-out.
function clearTemporary() {
  for (const name of ['ImagePicker', 'ImageManipulator']) {
    try {
      const directory = new Directory(Paths.cache, name);
      if (directory.exists) {
        for (const entry of directory.list()) {
          if (entry instanceof File && /^[a-f0-9-]{36}\./i.test(entry.name)) entry.delete();
        }
      }
    } catch {}
  }
}

// App-private, purgeable and excluded from backups. One record for the current seat.
let demoPhoto: string | undefined;
export function read() {
  if (demoPlayer()) return demoPhoto ?? null;
  clearTemporary();
  const file = new File(Paths.cache, slot);
  return file.exists && file.size < 70_000 ? file.textSync() : null;
}

export function write(value?: string) {
  if (demoPlayer()) {
    demoPhoto = value;
    clearTemporary();
    return;
  }
  const file = new File(Paths.cache, slot);
  if (value) file.writeSync(value);
  else {
    clearTemporary();
    if (file.exists) file.delete();
  }
}

function temporary(uri: string, name: 'ImagePicker' | 'ImageManipulator') {
  if (!uri.startsWith('file:///')) throw new Error();
  const file = new File(uri);
  const directory = new Directory(Paths.cache, name);
  if (file.parentDirectory.uri !== directory.uri) throw new Error();
  return file;
}

async function render(context: ImageManipulatorContext) {
  try {
    return await context.renderAsync();
  } finally {
    context.release();
  }
}

export async function pick(): Promise<Picture | undefined> {
  const { launchImageLibraryAsync } = await import('expo-image-picker');
  const { ImageManipulator, SaveFormat } = await import('expo-image-manipulator');
  const result = await launchImageLibraryAsync({
    mediaTypes: ['images'],
    allowsEditing: false, // Use PHPicker on iOS, avoiding the legacy editor.
    shouldDownloadFromNetwork: false,
    quality: 1,
    exif: false,
    base64: false,
  });
  if (result.canceled) return;
  const asset = result.assets[0];
  const file = temporary(asset.uri, 'ImagePicker');
  try {
    if (asset.type !== 'image' || !file.size || file.size > maxBytes) throw new Error();
    const image = await render(
      ImageManipulator.manipulate(file.uri, { maxWidth: 768, maxHeight: 768 }),
    );
    return {
      width: image.width,
      height: image.height,
      release: () => image.release(),
      async crop(rect) {
        const edit = ImageManipulator.manipulate(image);
        edit.crop(rect);
        edit.resize({ width: edge, height: edge });
        const pixels = await render(edit);
        try {
          const output = await pixels.saveAsync({
            format: SaveFormat.JPEG,
            compress: 0.8,
            base64: true,
          });
          temporary(output.uri, 'ImageManipulator').delete();
          if (!output.base64) throw new Error();
          return jpeg + output.base64;
        } finally {
          pixels.release();
        }
      },
    };
  } finally {
    file.delete();
  }
}
